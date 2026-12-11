/**
 * Trains the classification heads of the precise understanding model.
 *
 *   node --import tsx scripts/train-understanding.ts           train, choose settings, write weights and the run record
 *   node --import tsx scripts/train-understanding.ts --test    also score the test split (totals only; run it once, at the end)
 *
 * The encoder is an open-source multilingual sentence model (multilingual-e5-small,
 * MIT licence) run exactly as the browser runs it: the same ONNX file, quantised to
 * 8 bits, through transformers.js. This script does not change the encoder. It
 * trains one small linear head per task on the encoder's sentence vectors, and
 * chooses how much weight the head gets next to the built-in engine's own
 * classifier (hashed features, trained by scripts/train-engine.ts).
 *
 * Protocol
 * - Training sentences: the same sets the built-in engine learns from, messenger
 *   messages included. A generated phrasing that is repeated with different names
 *   counts a few times, not dozens.
 * - The head's regularisation is chosen by grouped five-fold cross-validation on
 *   the training sentences. A group is one phrasing, so a fold is tested on wording
 *   it was not trained on.
 * - The mixing weight between head and built-in classifier is the one with the
 *   lowest loss on the dev split of ai/data/understanding-eval.json.
 * - The test split of that file is scored only with --test and only as totals.
 *   No sentence, rule or setting is changed because of a test result.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { env, pipeline } from "@huggingface/transformers";
import { featurize, featurizeReply } from "../src/domain/ai/features";
import { deserialize, rank, type SerializedSoftmax } from "../src/domain/ai/softmax";
import { ENCODER, HEAD_SCALE, fuseScores, headScores, type Head, type Task } from "../src/domain/ai/understanding";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const TASKS: Task[] = ["relation", "event", "intent", "reply"];
const withTest = process.argv.includes("--test");

// ---- sentences -------------------------------------------------------------------------------------------------
type Row = { text: string; label: string; group: string };
/** At most `limit` sentences of one generated phrasing: the head should learn the phrasing once, not its 24 name variants. */
function capped(rows: Row[], limit = 4) {
  const used = new Map<string, number>();
  return rows.filter((row) => {
    const count = used.get(row.group) ?? 0;
    used.set(row.group, count + 1);
    return count < limit;
  });
}
const byLabel = (source: Record<string, string[]>, prefix: string): Row[] =>
  Object.entries(source).flatMap(([label, texts]) => texts.map((text, i) => ({ text, label, group: `${prefix}:${label}:${i}` })));
const chat = read("ai/data/chat-supervision.json"), wider = read("ai/data/understanding-supervision.json"), messages = read("ai/data/message-supervision.json");
const phrasing = (text: string) => text.replace(/[.!?]+$/, "").split(/\s+/).slice(-1)[0];
const training: Record<Task, Row[]> = {
  relation: [
    ...capped(read("ai/data/relation-supervision.json").filter((r: { split: string }) => r.split === "train")
      .map((r: { text: string; label: string }) => ({ text: r.text, label: r.label, group: r.label + ":" + phrasing(r.text) }))),
    ...byLabel(chat.relation, "chat"), ...byLabel(wider.relation, "wider"), ...byLabel(messages.relation, "message"),
  ],
  event: [
    ...capped(read("ai/data/supervision.json").filter((r: { split: string }) => r.split === "train")
      .map((r: { text: string; label: string; family: string }) => ({ text: r.text, label: r.label, group: r.family }))),
    ...byLabel(chat.event, "chat"), ...byLabel(wider.event, "wider"), ...byLabel(messages.event, "message"),
  ],
  intent: [...byLabel(read("ai/data/interview-intents.json").train, "first"), ...byLabel(chat.intent, "chat"), ...byLabel(wider.intent, "wider")],
  reply: [...byLabel(read("ai/data/reply-acts.json").train, "first"), ...byLabel(wider.reply, "wider")],
};
const evaluation = read("ai/data/understanding-eval.json");
const split = (name: "dev" | "test", task: Task): Row[] => byLabel(evaluation[name][task], name);

// ---- encoder ---------------------------------------------------------------------------------------------------
const cacheDirectory = path.join(root, "ai/models/cache/understanding");
mkdirSync(cacheDirectory, { recursive: true });
env.cacheDir = path.join(cacheDirectory, "transformers");
const vectorFile = path.join(cacheDirectory, `vectors-${ENCODER.revision.slice(0, 8)}-${ENCODER.dtype}.json`);
const vectors: Record<string, number[]> = existsSync(vectorFile) ? JSON.parse(readFileSync(vectorFile, "utf8")) : {};
type Encode = (input: string[], options: object) => Promise<{ tolist(): number[][] }>;
// The library's own type for pipeline() is a union over every task; this is the one shape used here.
const load = pipeline as unknown as (task: "feature-extraction", id: string, options: object) => Promise<Encode>;
let encode: Encode | undefined;
async function embed(texts: string[]) {
  const missing = [...new Set(texts.filter((text) => !vectors[text]))];
  if (missing.length) {
    encode ??= await load("feature-extraction", ENCODER.id, { dtype: ENCODER.dtype, revision: ENCODER.revision });
    for (let i = 0; i < missing.length; i += 32) {
      const batch = missing.slice(i, i + 32);
      const output = await encode(batch.map((text) => ENCODER.prefix + text), { pooling: "mean", normalize: true });
      output.tolist().forEach((vector, k) => { vectors[batch[k]] = vector.map((x) => +x.toFixed(6)); });
    }
    writeFileSync(vectorFile, JSON.stringify(vectors));
  }
  return texts.map((text) => vectors[text]);
}

// ---- head ------------------------------------------------------------------------------------------------------
/** Multinomial logistic regression on the scaled sentence vector, full-batch Adam, L2 on the weights. */
function fitHead(rows: Row[], labels: string[], l2: number, epochs = 400): Head {
  const X = rows.map((row) => vectors[row.text].map((x) => x * HEAD_SCALE)), y = rows.map((row) => labels.indexOf(row.label));
  const D = X[0].length, K = labels.length, N = X.length;
  const W = Array.from({ length: K }, () => new Float64Array(D)), b = new Float64Array(K);
  const mW = W.map(() => new Float64Array(D)), vW = W.map(() => new Float64Array(D)), mb = new Float64Array(K), vb = new Float64Array(K);
  const rate = 0.02, b1 = 0.9, b2 = 0.999;
  // Every label counts the same, however many sentences it has.
  const count = labels.map((_, k) => y.filter((v) => v === k).length), weight = y.map((k) => N / (K * count[k]));
  for (let step = 1; step <= epochs; step++) {
    const gW = W.map(() => new Float64Array(D)), gb = new Float64Array(K);
    for (let n = 0; n < N; n++) {
      const z = W.map((w, k) => { let s = b[k]; for (let d = 0; d < D; d++) s += w[d] * X[n][d]; return s; });
      const peak = Math.max(...z), p = z.map((v) => Math.exp(v - peak)), total = p.reduce((a, c) => a + c, 0);
      for (let k = 0; k < K; k++) {
        const g = (p[k] / total - (y[n] === k ? 1 : 0)) * weight[n];
        gb[k] += g;
        for (let d = 0; d < D; d++) gW[k][d] += g * X[n][d];
      }
    }
    const fix1 = 1 - b1 ** step, fix2 = 1 - b2 ** step;
    for (let k = 0; k < K; k++) {
      const g0 = gb[k] / N;
      mb[k] = b1 * mb[k] + (1 - b1) * g0; vb[k] = b2 * vb[k] + (1 - b2) * g0 * g0;
      b[k] -= (rate * (mb[k] / fix1)) / (Math.sqrt(vb[k] / fix2) + 1e-8);
      for (let d = 0; d < D; d++) {
        const g = gW[k][d] / N + l2 * W[k][d];
        mW[k][d] = b1 * mW[k][d] + (1 - b1) * g; vW[k][d] = b2 * vW[k][d] + (1 - b2) * g * g;
        W[k][d] -= (rate * (mW[k][d] / fix1)) / (Math.sqrt(vW[k][d] / fix2) + 1e-8);
      }
    }
  }
  return { labels, weights: W.map((w) => Array.from(w, (x) => +x.toFixed(4))), bias: Array.from(b, (x) => +x.toFixed(4)), alpha: 1 };
}

// ---- built-in classifiers, as they are now and as they were before this work ---------------------------------------
const weightsOf = (name: string) => deserialize(read(`src/domain/ai/models/${name}.json`) as SerializedSoftmax);
/** The built-in classifier's weights at the commit before the wider training sentences were added, for comparison. */
const BEFORE = "270ae77";
const earlier = (name: string) => deserialize(JSON.parse(execFileSync("git", ["show", `${BEFORE}:src/domain/ai/models/${name}.json`], { cwd: root, maxBuffer: 1 << 26 }).toString()) as SerializedSoftmax);
const builtIn = (models: Record<Task, ReturnType<typeof weightsOf>>, task: Task, text: string) =>
  rank(models[task], task === "reply" ? featurizeReply(text) : featurize(text));
const current = Object.fromEntries(TASKS.map((task) => [task, weightsOf(task)])) as Record<Task, ReturnType<typeof weightsOf>>;

type Tally = { examples: number; correct: number; accuracy: number; interval95: [number, number]; perClass: Record<string, { examples: number; correct: number }> };
function wilson(correct: number, n: number): [number, number] {
  if (!n) return [0, 0];
  const z = 1.96, p = correct / n, centre = p + (z * z) / (2 * n), spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n)), scale = 1 + (z * z) / n;
  return [+((centre - spread) / scale).toFixed(4), +((centre + spread) / scale).toFixed(4)];
}
function tally(rows: Row[], predict: (text: string) => string): Tally & { mistakes: Array<{ text: string; expected: string; predicted: string }> } {
  const perClass: Tally["perClass"] = {}, mistakes: Array<{ text: string; expected: string; predicted: string }> = [];
  let correct = 0;
  for (const row of rows) {
    const got = predict(row.text), entry = (perClass[row.label] ??= { examples: 0, correct: 0 });
    entry.examples++;
    if (got === row.label) { entry.correct++; correct++; } else mistakes.push({ text: row.text, expected: row.label, predicted: got });
  }
  return { examples: rows.length, correct, accuracy: +(correct / rows.length).toFixed(4), interval95: wilson(correct, rows.length), perClass, mistakes };
}
const top = (scores: Array<{ label: string; score: number }>) => scores[0].label;
const percent = (t: { accuracy: number }) => (t.accuracy * 100).toFixed(1) + "%";

// ---- run -------------------------------------------------------------------------------------------------------
const started = performance.now();
await embed([...TASKS.flatMap((task) => [...training[task], ...split("dev", task), ...(withTest ? split("test", task) : [])])].map((row) => row.text));
const heads = {} as Record<Task, Head>;
const report: Record<string, unknown> = {};
for (const task of TASKS) {
  const rows = training[task], labels = [...new Set(rows.map((row) => row.label))].sort();
  // Grouped five-fold cross-validation for the regularisation strength.
  const groups = [...new Set(rows.map((row) => row.group))].sort(), fold = new Map(groups.map((group, i) => [group, (i * 7919) % 5]));
  const tried = [1e-5, 1e-4, 1e-3].map((l2) => {
    let right = 0;
    for (let k = 0; k < 5; k++) {
      const head = fitHead(rows.filter((row) => fold.get(row.group) !== k), labels, l2, 250);
      for (const row of rows) if (fold.get(row.group) === k && top(headScores(head, vectors[row.text])) === row.label) right++;
    }
    return { l2, accuracy: +(right / rows.length).toFixed(4) };
  });
  const chosen = tried.reduce((a, b) => (b.accuracy > a.accuracy ? b : a));
  const head = fitHead(rows, labels, chosen.l2);

  // How much the head counts next to the built-in classifier: the share with the lowest loss on dev. Loss, not
  // accuracy, because on a few dozen sentences many shares tie on accuracy and one sentence would decide.
  const dev = split("dev", task);
  const mixes = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((alpha) => {
    const fused = (text: string) => fuseScores(headScores(head, vectors[text]), builtIn(current, task, text), alpha);
    const loss = dev.reduce((sum, row) => sum - Math.log(Math.max(fused(row.text).find((s) => s.label === row.label)?.score ?? 0, 1e-6)), 0) / dev.length;
    return { alpha, loss: +loss.toFixed(4), ...tally(dev, (text) => top(fused(text))) };
  });
  const best = mixes.reduce((a, b) => (b.loss < a.loss ? b : a));
  head.alpha = best.alpha;
  heads[task] = head;

  const before = Object.fromEntries(TASKS.map((t) => [t, earlier(t)])) as typeof current;
  const scores = (name: "dev" | "test") => {
    const rowsOf = split(name, task);
    const strip = ({ mistakes: _mistakes, ...rest }: ReturnType<typeof tally>) => rest;
    return {
      builtInBefore: strip(tally(rowsOf, (text) => top(builtIn(before, task, text)))),
      builtIn: strip(tally(rowsOf, (text) => top(builtIn(current, task, text)))),
      headOnly: strip(tally(rowsOf, (text) => top(headScores(head, vectors[text])))),
      combined: strip(tally(rowsOf, (text) => top(fuseScores(headScores(head, vectors[text]), builtIn(current, task, text), head.alpha)))),
    };
  };
  const devScores = scores("dev");
  report[task] = {
    labels, trainingSentences: rows.length,
    crossValidation: { folds: 5, grouping: "one phrasing", tried, chosen: chosen.l2 },
    mixing: { chosenOn: "dev", alpha: head.alpha, tried: mixes.map((m) => ({ alpha: m.alpha, accuracy: m.accuracy, loss: m.loss })) },
    dev: devScores,
    // Dev mistakes may be read and used: dev is for choosing. Test mistakes are never written.
    devMistakes: tally(dev, (text) => top(fuseScores(headScores(head, vectors[text]), builtIn(current, task, text), head.alpha))).mistakes,
    ...(withTest ? { test: scores("test") } : {}),
  };
  console.log(`${task}: ${rows.length} sentences · CV ${tried.map((t) => `${t.l2}:${(t.accuracy * 100).toFixed(1)}`).join(" ")} · alpha ${head.alpha} · dev built-in before ${percent(devScores.builtInBefore)} → now ${percent(devScores.builtIn)} · head ${percent(devScores.headOnly)} · combined ${percent(devScores.combined)}`);
  if (withTest) {
    const t = (report[task] as { test: ReturnType<typeof scores> }).test;
    console.log(`   test (${t.combined.examples}): built-in before ${percent(t.builtInBefore)} → now ${percent(t.builtIn)} · head ${percent(t.headOnly)} · combined ${percent(t.combined)}`);
  }
}

// A few real sentence vectors with what the combined model makes of them, so the unit tests can check the
// arithmetic and the weights without downloading the encoder. None of them is a test-split sentence.
const samples: Array<{ task: Task; text: string }> = [
  { task: "relation", text: "회사 주차장에서 김민수가 저를 밀쳤어요." },
  { task: "relation", text: "버스가 20분이나 늦게 왔어요." },
  { task: "relation", text: "제가 인사팀 길하준 대리에게 메일로 경위서를 보냈습니다." },
  { task: "event", text: "출근길에 회사 건물만 보여도 심장이 두근거립니다." },
  { task: "event", text: "화요일에는 재택근무를 했습니다." },
  { task: "intent", text: "아까 3시라고 했는데 4시가 맞아요." },
  { task: "intent", text: "이건 제가 그때그때 적어 둔 메모장이에요." },
  { task: "reply", text: "내일 찾아서 올릴게" },
  { task: "reply", text: "아니 필요 없어" },
  { task: "reply", text: "네 맞습니다" },
];
await embed(samples.map((sample) => sample.text));
const fixture = samples.map(({ task, text }) => {
  const vector = vectors[text].map((x) => +x.toFixed(4));
  return { task, text, vector, builtIn: top(builtIn(current, task, text)), combined: top(fuseScores(headScores(heads[task], vector), builtIn(current, task, text), heads[task].alpha)) };
});
writeFileSync(path.join(root, "src/domain/ai/models/understanding-fixture.json"), JSON.stringify({ note: "Real vectors from the pinned encoder for unit tests; written by scripts/train-understanding.ts.", encoder: ENCODER.id + "@" + ENCODER.revision.slice(0, 8), samples: fixture }));
for (const sample of fixture) console.log(`   fixture · ${sample.task} · ${sample.text} → built-in ${sample.builtIn}, combined ${sample.combined}`);

const body = JSON.stringify({ encoder: ENCODER, scale: HEAD_SCALE, heads });
writeFileSync(path.join(root, "src/domain/ai/models/understanding.json"), body);
const previous = existsSync(path.join(root, "ai/training/understanding-run.json")) ? read("ai/training/understanding-run.json") : null;
const run = {
  model: "eum-understanding",
  description: "오픈소스 문장 인코더(multilingual-e5-small, 8비트 ONNX)의 문장 벡터 위에 분류 헤드를 학습하고, 내장 엔진의 분류기와 결합한 결과.",
  encoder: { ...ENCODER, note: "인코더 가중치는 바꾸지 않았다. 브라우저와 같은 파일을 transformers.js로 실행해 학습 벡터를 만들었다." },
  data: {
    training: ["ai/data/relation-supervision.json", "ai/data/supervision.json", "ai/data/interview-intents.json", "ai/data/reply-acts.json", "ai/data/chat-supervision.json", "ai/data/understanding-supervision.json", "ai/data/message-supervision.json"],
    evaluation: "ai/data/understanding-eval.json",
    evaluationSha256: sha(readFileSync(path.join(root, "ai/data/understanding-eval.json"))),
    builtInBefore: BEFORE,
  },
  weights: { file: "src/domain/ai/models/understanding.json", bytes: Buffer.byteLength(body), sha256: sha(body) },
  tasks: report,
  // The test totals are kept from the run that scored them; a later run without --test does not erase them.
  ...(withTest ? { testScoredAt: new Date().toISOString() } : previous?.testScoredAt ? { testScoredAt: previous.testScoredAt, testNote: "test totals below are from that run" } : {}),
  limitation: "평가 문장은 모델 작업 전에 써서 고정했지만 학습 문장과 같은 사람이 썼으므로 완전히 독립된 평가는 아니다. 합성 문장에서의 정확도이며 실제 상담 문장에서의 정확도나 법적 판단 성능을 뜻하지 않는다.",
  seconds: +((performance.now() - started) / 1000).toFixed(1),
};
if (!withTest && previous?.testScoredAt) for (const task of TASKS) (run.tasks[task] as Record<string, unknown>).test = previous.tasks[task].test;
writeFileSync(path.join(root, "ai/training/understanding-run.json"), JSON.stringify(run, null, 1));
console.log(`wrote src/domain/ai/models/understanding.json (${(Buffer.byteLength(body) / 1024).toFixed(1)} KB) and ai/training/understanding-run.json in ${run.seconds}s`);
