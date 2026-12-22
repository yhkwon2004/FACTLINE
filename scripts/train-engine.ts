/**
 * Builds the bundled resources of the in-house engine and trains its
 * classifiers on the repository's supervision data.
 *
 *   node --import tsx scripts/train-engine.ts
 *
 * Outputs src/domain/ai/models/*.json and ai/training/engine-run.json. The
 * weights follow from the data, the seed and the settings the last run chose,
 * which this run reads from ai/training/engine-run.json before rewriting it
 * (see "Settings" below): the same three give byte-identical weights. Each
 * classifier's report names the setting it took as the last one.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitJosa } from "../src/domain/ai/text";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const models = path.join(root, "src/domain/ai/models");
mkdirSync(models, { recursive: true });
const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

// 1. Everyday vocabulary of the legal corpus. Real names never occur there, so a
//    word that is frequent in it is not a personal name.
const corpus: Array<{ content: string }> = read("ai/data/corpus.json");
const frequency = new Map<string, number>();
for (const entry of corpus) {
  for (const word of entry.content.match(/[가-힣]+/g) ?? []) {
    const { stem, josa, agrees } = splitJosa(word);
    const base = josa && agrees && stem.length >= 2 ? stem : word;
    if (base.length >= 2 && base.length <= 4) frequency.set(base, (frequency.get(base) ?? 0) + 1);
  }
}
const stems = [...frequency].filter(([, count]) => count >= 3).map(([word]) => word).sort();
writeFileSync(
  path.join(models, "common-stems.json"),
  JSON.stringify({ source: "ai/data/corpus.json", minimumCount: 3, count: stems.length, stems: stems.join(" ") }),
);

// 2. Classifiers. Imported after the vocabulary exists because feature
//    extraction masks participants and that depends on it.
//
//    Protocol
//    - Training data: the generated supervision sets, conversational
//      sentences (chat-supervision.json), the wider hand-written sentences
//      (understanding-supervision.json) and messenger messages
//      (message-supervision.json). Event and relation sentences other than
//      the messages may also be added in the other speech levels;
//      cross-validation decides.
//    - Settings are chosen by grouped five-fold cross-validation on the
//      training data only. A group is one phrasing with all its variants, so
//      a fold is always tested on wording it was not trained on. The setting
//      of the last run (read from the report) stays unless another is right
//      on more of the same out-of-fold sentences by over one standard error
//      of the difference, and then the one with the largest lead replaces
//      it: the settings score within a sentence or two of each other, and
//      one sentence should not swap them at every retraining. With no last
//      run, the highest accuracy is taken, ties to the lower loss.
//    - The weights are the mean over the second half of training.
//    - A temperature is fitted on the out-of-fold predictions so the reported
//      probability matches how often the model is right.
//    - Two evaluation sets are scored once, after everything is fixed: the
//      original held-out phrasings, and conversational sentences written
//      before the training sentences and never used for any choice.
const { featurize, featurizeReply, FEATURE_DIMENSION } = await import("../src/domain/ai/features");
const { trainSoftmax, predict, logits, serialize, withTemperature, mulberry32 } = await import("../src/domain/ai/softmax");
const { styleVariants } = await import("../src/domain/ai/style");
type SparseVector = ReturnType<typeof featurize>;
type SoftmaxModel = ReturnType<typeof trainSoftmax>["model"];

type Row = { text: string; label: string; split: "train" | "test"; group: string; variant?: boolean };
type Setting = { epochs: number; learningRate: number; l2: number; augment: boolean };

// Which feature extractor the classifier being trained uses; set before each fit.
let extract: (text: string) => SparseVector = featurize;
let vectors = new Map<string, SparseVector>();
const vectorOf = (text: string) => {
  let vector = vectors.get(text);
  if (!vector) vectors.set(text, (vector = extract(text)));
  return vector;
};
const using = <T>(extractor: (text: string) => SparseVector, run: () => T) => {
  extract = extractor;
  vectors = new Map();
  return run();
};
const fitModel = (rows: Row[], setting: Setting) =>
  trainSoftmax(rows.map((r) => ({ vector: vectorOf(r.text), label: r.label })), {
    dimension: FEATURE_DIMENSION, seed: 42, epochs: setting.epochs, learningRate: setting.learningRate, l2: setting.l2, average: true,
  });
const softmax = (values: ArrayLike<number>, temperature = 1) => {
  let peak = -Infinity;
  for (let i = 0; i < values.length; i++) if (values[i] / temperature > peak) peak = values[i] / temperature;
  const out = Array.from(values, (v) => Math.exp(v / temperature - peak));
  const total = out.reduce((a, b) => a + b, 0);
  return out.map((v) => v / total);
};
/** Wilson score interval for a proportion, 95%. */
function wilson(correct: number, n: number): [number, number] {
  if (!n) return [0, 0];
  const z = 1.96, p = correct / n;
  const centre = p + (z * z) / (2 * n), spread = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n)), scale = 1 + (z * z) / n;
  return [+((centre - spread) / scale).toFixed(4), +((centre + spread) / scale).toFixed(4)];
}
/** Expected calibration error over ten equal-width confidence bins. */
function calibrationError(predictions: Array<{ confidence: number; correct: boolean }>) {
  const bins = Array.from({ length: 10 }, () => ({ n: 0, confidence: 0, correct: 0 }));
  for (const p of predictions) {
    const bin = bins[Math.min(9, Math.floor(p.confidence * 10))];
    bin.n++;
    bin.confidence += p.confidence;
    if (p.correct) bin.correct++;
  }
  return bins.reduce((sum, b) => sum + (b.n ? Math.abs(b.correct - b.confidence) / predictions.length : 0), 0);
}

/** Assign whole groups to folds, spreading each label's groups evenly. */
function foldsOf(rows: Row[], k: number) {
  const byLabel = new Map<string, string[]>();
  for (const row of rows) {
    const groups = byLabel.get(row.label) ?? [];
    if (!groups.includes(row.group)) groups.push(row.group);
    byLabel.set(row.label, groups);
  }
  const fold = new Map<string, number>();
  const random = mulberry32(7);
  for (const groups of byLabel.values()) {
    const order = [...groups].sort();
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    order.forEach((group, i) => fold.set(group, i % k));
  }
  return fold;
}

function score(model: SoftmaxModel, rows: Array<{ text: string; label: string }>) {
  const labels = model.labels;
  const confusion = labels.map(() => labels.map(() => 0));
  const predictions: Array<{ confidence: number; correct: boolean }> = [];
  const mistakes: Array<{ text: string; expected: string; predicted: string }> = [];
  for (const row of rows) {
    const probabilities = predict(model, vectorOf(row.text));
    let best = 0;
    for (let i = 1; i < probabilities.length; i++) if (probabilities[i] > probabilities[best]) best = i;
    const gold = labels.indexOf(row.label);
    if (gold < 0) continue;
    confusion[gold][best]++;
    predictions.push({ confidence: probabilities[best], correct: best === gold });
    if (best !== gold) mistakes.push({ text: row.text, expected: row.label, predicted: labels[best] });
  }
  const correct = confusion.reduce((sum, line, i) => sum + line[i], 0);
  return {
    examples: rows.length,
    accuracy: rows.length ? correct / rows.length : null,
    interval95: wilson(correct, rows.length),
    calibrationError: +calibrationError(predictions).toFixed(4),
    confusionMatrix: confusion,
    perClass: Object.fromEntries(labels.map((label, i) => [label, { examples: confusion[i].reduce((a, b) => a + b, 0), correct: confusion[i][i] }])),
    mistakes,
  };
}

// The setting each classifier was trained with last time, read from the report before this run rewrites it. No report
// means a first run; one that does not parse is an error, not a first run, since the weights depend on what it names.
const lastRuns: Array<{ name: string; optimizer?: Partial<Setting> }> = existsSync(path.join(root, "ai/training/engine-run.json"))
  ? read("ai/training/engine-run.json").runs ?? []
  : [];
const lastSetting = (name: string) => lastRuns.find((run) => run.name === name)?.optimizer;
const sameSetting = (a: Setting, b: Partial<Setting> | undefined) =>
  !!b && a.epochs === b.epochs && a.learningRate === b.learningRate && a.l2 === b.l2 && a.augment === b.augment;
const isRight = (row: { gold: number; logits: number[] }) => row.logits.indexOf(Math.max(...row.logits)) === row.gold;
/**
 * How much more often one setting is right than another on the same out-of-fold sentences, and the standard error of
 * that. `ahead` is the net number of sentences the first is right on and the second is not, `differing` the number of
 * sentences on which only one of them is right.
 */
function pairedGain(a: Array<{ gold: number; logits: number[] }>, b: Array<{ gold: number; logits: number[] }>) {
  const n = a.length;
  let ahead = 0, differing = 0;
  for (let i = 0; i < n; i++) {
    const d = Number(isRight(a[i])) - Number(isRight(b[i]));
    ahead += d;
    differing += d * d;
  }
  const difference = ahead / n;
  return { ahead, differing, difference, standardError: Math.sqrt(Math.max(differing - n * difference * difference, 0) / Math.max(n - 1, 1) / n) };
}
/**
 * The lead is over one standard error of the difference. In whole sentences that is ahead² > differing, whatever the
 * number of sentences, so a lead of exactly one standard error (1 of 1, 2 of 4, 5 of 25) is no lead and rounding has no say.
 */
const leads = (gain: { ahead: number; differing: number }) => gain.ahead > 0 && gain.ahead * gain.ahead > gain.differing;

function fit(name: string, all: Row[], chat: Record<string, string[]>, grid: Setting[]) {
  const started = performance.now();
  const originals = all.filter((r) => r.split === "train" && !r.variant);
  const withVariants = all.filter((r) => r.split === "train");
  const test = all.filter((r) => r.split === "test");
  const pool = (setting: Setting) => (setting.augment ? withVariants : originals);
  const K = 5;
  const fold = foldsOf(originals, K);

  // Cross-validate every setting. Each fold is scored on original sentences only, so settings compare like with like.
  const outOfFold = (setting: Setting) => {
    const rows: Array<{ gold: number; logits: number[] }> = [];
    const accuracies: number[] = [];
    let labels: string[] = [];
    for (let k = 0; k < K; k++) {
      const { model } = fitModel(pool(setting).filter((r) => fold.get(r.group) !== k), setting);
      labels = model.labels;
      let correct = 0, n = 0;
      for (const row of originals) {
        if (fold.get(row.group) !== k) continue;
        const values = Array.from(logits(model, vectorOf(row.text)));
        const gold = model.labels.indexOf(row.label);
        rows.push({ gold, logits: values });
        if (values.indexOf(Math.max(...values)) === gold) correct++;
        n++;
      }
      accuracies.push(n ? correct / n : 0);
    }
    const mean = accuracies.reduce((a, b) => a + b, 0) / K;
    const deviation = Math.sqrt(accuracies.reduce((sum, a) => sum + (a - mean) ** 2, 0) / K);
    const loss = rows.reduce((sum, r) => sum - Math.log(Math.max(softmax(r.logits)[r.gold], 1e-12)), 0) / rows.length;
    return { rows, labels, mean, deviation, loss };
  };
  const tried = grid.map((setting) => ({ setting, ...outOfFold(setting) }));
  // Highest cross-validated accuracy; ties go to the lower loss.
  const best = tried.reduce((a, b) => (b.mean > a.mean + 1e-9 || (Math.abs(b.mean - a.mean) <= 1e-9 && b.loss < a.loss) ? b : a));
  // The settings of the grid score within a sentence or two of each other, so which one is highest turns on a single
  // sentence that a change elsewhere (a name read, a word spaced) happens to move. The setting of the last run stays
  // unless another is right on more of the same out-of-fold sentences by over one standard error of that difference;
  // of those that are, the one with the largest lead replaces it (then the higher accuracy, then the lower loss).
  const named = lastSetting(name);
  const last = tried.find((t) => sameSetting(t.setting, named));
  const rivals = last
    ? tried.filter((t) => t !== last).map((t) => ({ t, gain: pairedGain(t.rows, last.rows) })).filter(({ gain }) => leads(gain))
        .sort((a, b) => b.gain.ahead - a.gain.ahead || b.t.mean - a.t.mean || a.t.loss - b.t.loss)
    : [];
  const chosen = last ? rivals[0]?.t ?? last : best;
  // What is reported: the lead of the setting that replaced the last one, or of the highest one that did not.
  const compared = last ? (rivals[0] ? rivals[0] : last !== best ? { t: best, gain: pairedGain(best.rows, last.rows) } : null) : null;

  // One temperature for the out-of-fold predictions of the chosen setting.
  const nll = (t: number) => chosen.rows.reduce((sum, r) => sum - Math.log(Math.max(softmax(r.logits, t)[r.gold], 1e-12)), 0) / chosen.rows.length;
  let low = 0.25, high = 6;
  for (let i = 0; i < 60; i++) {
    const a = low + (high - low) / 3, b = high - (high - low) / 3;
    if (nll(a) < nll(b)) high = b;
    else low = a;
  }
  const fitted = +((low + high) / 2).toFixed(3);
  const calibration = (t: number) =>
    calibrationError(chosen.rows.map((r) => {
      const p = softmax(r.logits, t);
      const best = p.indexOf(Math.max(...p));
      return { confidence: p[best], correct: best === r.gold };
    }));
  // The loss picks the temperature; it is kept only where it brings the reported probability closer to how often the
  // prediction is right, which is what the calibration is for. Otherwise the probabilities stay as the model gives them.
  const temperature = calibration(fitted) <= calibration(1) ? fitted : 1;

  const { model: raw, trace } = fitModel(pool(chosen.setting), chosen.setting);
  const model = withTemperature(raw, temperature);
  const heldOut = score(model, test);
  const conversational = score(model, Object.entries(chat).flatMap(([label, texts]) => texts.map((text) => ({ text, label }))));
  const serialized = serialize(model);
  const body = JSON.stringify(serialized);
  writeFileSync(path.join(models, name + ".json"), body);
  return {
    /** Out-of-fold predictions of the chosen setting, calibrated; used to set decision thresholds. Not written to the report. */
    outOfFold: chosen.rows.map((r) => ({ gold: chosen.labels[r.gold], probabilities: softmax(r.logits, temperature) })),
    model,
    held: test,
    name,
    trainingExamples: originals.length,
    trainingExamplesWithVariants: pool(chosen.setting).length,
    heldOutExamples: test.length,
    accuracy: heldOut.accuracy,
    interval95: heldOut.interval95,
    labels: model.labels,
    confusionMatrix: heldOut.confusionMatrix,
    perClass: heldOut.perClass,
    mistakes: heldOut.mistakes.slice(0, 12),
    conversational: {
      note: "Sentences in the way people type in the chat, written before the conversational training sentences and used for no choice.",
      examples: conversational.examples, accuracy: conversational.accuracy, interval95: conversational.interval95,
      calibrationError: conversational.calibrationError, perClass: conversational.perClass, confusionMatrix: conversational.confusionMatrix,
    },
    crossValidation: {
      folds: K, grouping: "one phrasing with all its variants",
      accuracy: +chosen.mean.toFixed(4), deviation: +chosen.deviation.toFixed(4), loss: +chosen.loss.toFixed(4),
      tried: tried.map((t) => ({ ...t.setting, accuracy: +t.mean.toFixed(4), deviation: +t.deviation.toFixed(4), loss: +t.loss.toFixed(4) })),
      selection: {
        rule: "the setting of the last run stays unless another is right on more of the same out-of-fold sentences by over one standard error of the difference (ahead² > differing), and then the one with the largest lead replaces it; with no last run, the highest accuracy, ties to the lower loss",
        // The setting the report of the last run named, and whether this grid still has it.
        last: named ? { epochs: named.epochs, learningRate: named.learningRate, l2: named.l2, augment: named.augment } : null,
        ...(named && !last ? { lastNotInGrid: true } : {}),
        highest: { ...best.setting, accuracy: +best.mean.toFixed(4) },
        keptLast: !!last && chosen === last,
        ...(compared
          ? {
              comparedWithLast: { ...compared.t.setting, accuracy: +compared.t.mean.toFixed(4) },
              gainOverLast: +compared.gain.difference.toFixed(4), standardError: +compared.gain.standardError.toFixed(4),
              sentencesAhead: compared.gain.ahead, sentencesDiffering: compared.gain.differing,
            }
          : {}),
      },
    },
    calibration: { temperature, fittedTemperature: fitted, errorBefore: +calibration(1).toFixed(4), errorAfter: +calibration(temperature).toFixed(4), measuredOn: "out-of-fold predictions" },
    activeFeatures: model.rows.length,
    bytes: Buffer.byteLength(body),
    sha256: sha(body),
    optimizer: {
      algorithm: "per-example AdaGrad, softmax cross-entropy, L2, mean of the second half of training",
      ...chosen.setting, seed: 42, dimension: FEATURE_DIMENSION,
    },
    loss: trace.filter((_, i) => i === 0 || (i + 1) % 10 === 0).map((t) => ({ epoch: t.epoch, loss: +t.loss.toFixed(5), trainAccuracy: +t.accuracy.toFixed(4) })),
    seconds: +((performance.now() - started) / 1000).toFixed(2),
  };
}

const chatTraining = read("ai/data/chat-supervision.json");
const chatEvaluation = read("ai/data/chat-eval.json");
const chatRows = (task: "event" | "relation" | "intent"): Row[] =>
  Object.entries(chatTraining[task] as Record<string, string[]>).flatMap(([label, texts]) =>
    texts.map((text, i) => ({ text, label, split: "train" as const, group: `chat:${label}:${i}` })),
  );
// Sentences written to widen the training data (situations and ways of speaking the generated sets do not have).
// Each is its own group: none is a variant of another.
const widerTraining = read("ai/data/understanding-supervision.json");
const widerRows = (task: "event" | "relation" | "intent" | "reply"): Row[] =>
  Object.entries(widerTraining[task] as Record<string, string[]>).flatMap(([label, texts]) =>
    texts.map((text, i) => ({ text, label, split: "train" as const, group: `wider:${label}:${i}` })),
  );
/** Add the other speech levels of every training sentence, in the same group. */
const withStyles = (rows: Row[], copulaLabels: string[] = []): Row[] =>
  rows.flatMap((row) =>
    row.split !== "train"
      ? [row]
      : [row, ...styleVariants(row.text, { copula: copulaLabels.includes(row.label) }).map((text) => ({ ...row, text, variant: true }))],
  );
// Generated sentences repeat one phrasing with different names; the phrasing is the group.
const phrasing = (text: string) => text.replace(/[.!?]+$/, "").split(/\s+/).slice(-1)[0];
// Messages as people send them in a messenger, written after ai/data/message-eval.json was fixed. A message keeps
// its own way of speaking, so it is not converted to the other speech levels; each is its own group.
const messages = read("ai/data/message-supervision.json");
const messageRows = (task: "event" | "relation"): Row[] =>
  Object.entries(messages[task] as Record<string, string[]>).flatMap(([label, texts]) =>
    texts.map((text, i) => ({ text, label, split: "train" as const, group: `message:${label}:${i}` })),
  );

const eventRows = [
  ...withStyles([
    ...read("ai/data/supervision.json").map((r: { text: string; label: string; split: "train" | "test"; family: string }) => ({
      text: r.text, label: r.label, split: r.split, group: r.family,
    })),
    ...chatRows("event"),
    ...widerRows("event"),
  ]),
  ...messageRows("event"),
];
const relationRows = [
  ...withStyles(
    [
      ...read("ai/data/relation-supervision.json").map((r: { text: string; label: string; split: "train" | "test" }) => ({
        text: r.text, label: r.label, split: r.split, group: r.label + ":" + phrasing(r.text),
      })),
      ...chatRows("relation"),
      ...widerRows("relation"),
    ],
    ["family", "work"],
  ),
  ...messageRows("relation"),
];
const intents = read("ai/data/interview-intents.json");
// Endings are what tells a question from a statement, so intent sentences are not converted.
const intentRows: Row[] = [
  ...(["train", "test"] as const).flatMap((split) =>
    Object.entries(intents[split] as Record<string, string[]>).flatMap(([label, texts]) =>
      texts.map((text) => ({ text, label, split, group: text })),
    ),
  ),
  ...chatRows("intent"),
  ...widerRows("intent"),
];

const replies = read("ai/data/reply-acts.json");
const replyRows: Row[] = [
  ...(["train", "test"] as const).flatMap((split) =>
    Object.entries(replies[split] as Record<string, string[]>).flatMap(([label, texts]) =>
      texts.map((text) => ({ text, label, split, group: text })),
    ),
  ),
  ...widerRows("reply"),
];

const gridOf = (augment: boolean[]) =>
  augment.flatMap((a) => [1e-4, 3e-4, 1e-3].flatMap((l2) => [30, 60].map((epochs) => ({ epochs, learningRate: 0.5, l2, augment: a }))));
const fitted = [
  fit("event", eventRows, chatEvaluation.event, gridOf([false, true])),
  fit("relation", relationRows, chatEvaluation.relation, gridOf([false, true])),
  fit("intent", intentRows, chatEvaluation.intent, gridOf([false])),
  using(featurizeReply, () => fit("reply", replyRows, {}, gridOf([false]))),
];

// A short answer is acted on ("네" files a record), so the reply classifier only
// speaks when it is sure. The threshold is the lowest confidence at which its
// out-of-fold answers other than "other" were right at least 97% of the time,
// or the strictest one tried when none reaches that.
const reply = fitted[3];
const sure = (rows: Array<{ gold: string; probabilities: number[] }>, labels: string[], threshold: number) => {
  let said = 0, right = 0, askedFor = 0, wrongAffirm = 0;
  for (const row of rows) {
    const best = row.probabilities.indexOf(Math.max(...row.probabilities));
    if (row.gold !== "other") askedFor++;
    if (labels[best] === "other" || row.probabilities[best] < threshold) continue;
    said++;
    if (labels[best] === row.gold) right++;
    else if (labels[best] === "affirm") wrongAffirm++;
  }
  return { said, right, precision: said ? right / said : 1, coverage: askedFor ? right / askedFor : 0, wrongAffirm };
};
const thresholds = Array.from({ length: 10 }, (_, i) => +(0.5 + i * 0.05).toFixed(2));
const reached = thresholds.find((t) => sure(reply.outOfFold, reply.labels, t).precision >= 0.97);
const threshold = reached ?? 0.95;
extract = featurizeReply;
vectors = new Map();
const replyHeld = sure(
  reply.held.map((row) => ({ gold: row.label, probabilities: Array.from(predict(reply.model, vectorOf(row.text))) })),
  reply.labels, threshold,
);
const replyDecision = {
  threshold,
  rule: "lowest confidence from 0.50 to 0.95 at which out-of-fold answers other than ‘other’ were right at least 97% of the time; 0.95 when none reaches that",
  reachedTarget: reached !== undefined,
  outOfFold: (({ said, precision, coverage, wrongAffirm }) => ({ said, precision: +precision.toFixed(4), coverage: +coverage.toFixed(4), wrongAffirm }))(sure(reply.outOfFold, reply.labels, threshold)),
  heldOut: { said: replyHeld.said, precision: +replyHeld.precision.toFixed(4), coverage: +replyHeld.coverage.toFixed(4), wrongAffirm: replyHeld.wrongAffirm },
};
// The file carries the threshold, so the report gives the size and the hash of the file as written.
const replyBody = JSON.stringify({ ...serialize(reply.model), threshold });
writeFileSync(path.join(models, "reply.json"), replyBody);
const runs = fitted.map(({ outOfFold: _o, model: _m, held: _h, ...run }) =>
  run.name === "reply" ? { ...run, bytes: Buffer.byteLength(replyBody), sha256: sha(replyBody), decision: replyDecision } : run,
);

const report = {
  engine: "eum-engine",
  version: 2,
  description:
    "Hashed n-gram, lexicon-concept and grammatical-role features with a softmax classifier implemented in TypeScript. No pretrained weights. Settings chosen by grouped cross-validation; probabilities calibrated by a temperature.",
  data: Object.fromEntries(
    ["ai/data/supervision.json", "ai/data/relation-supervision.json", "ai/data/interview-intents.json", "ai/data/chat-supervision.json", "ai/data/understanding-supervision.json", "ai/data/message-supervision.json", "ai/data/chat-eval.json", "ai/data/reply-acts.json", "ai/data/corpus.json"]
      .map((file) => [file, sha(readFileSync(path.join(root, file)))]),
  ),
  commonStems: stems.length,
  runs,
  limitation:
    "저장소의 합성 문장에서 학습했습니다. 설정은 학습 문장의 그룹 교차검증으로만 골랐고, 평가 문장은 고르는 데 쓰지 않았습니다. 대화 말투 평가 문장은 학습 문장을 쓰기 전에 고정했지만 같은 사람이 같은 분야의 어휘로 썼으므로 완전히 독립된 평가는 아닙니다. 개념 사전은 사람이 작성했습니다. 실제 상담·사건 문장에서의 정확도나 법적 판단 성능을 뜻하지 않습니다.",
};
writeFileSync(path.join(root, "ai/training/engine-run.json"), JSON.stringify(report, null, 2) + "\n");
writeFileSync(
  path.join(models, "metrics.json"),
  JSON.stringify({
    engine: report.engine,
    version: report.version,
    commonStems: report.commonStems,
    limitation: report.limitation,
    runs: runs.map(({ name, trainingExamples, heldOutExamples, accuracy, labels, perClass, activeFeatures, bytes, sha256, conversational, crossValidation, calibration }) => ({
      name, trainingExamples, heldOutExamples, accuracy, labels, perClass, activeFeatures, bytes, sha256,
      conversationalExamples: conversational.examples, conversationalAccuracy: conversational.accuracy,
      crossValidatedAccuracy: crossValidation.accuracy, temperature: calibration.temperature,
    })),
  }),
);

const percent = (value: number | null) => (value === null ? "n/a" : (value * 100).toFixed(2) + "%");
for (const run of runs)
  console.log(
    `${run.name}: ${run.trainingExamples} train (+variants ${run.trainingExamplesWithVariants}) · CV ${percent(run.crossValidation.accuracy)} ±${(run.crossValidation.deviation * 100).toFixed(1)} · held-out ${percent(run.accuracy)} (${run.heldOutExamples}) · conversational ${percent(run.conversational.accuracy)} (${run.conversational.examples}) · l2 ${run.optimizer.l2} epochs ${run.optimizer.epochs} augment ${run.optimizer.augment} · T ${run.calibration.temperature} ECE ${run.calibration.errorBefore}→${run.calibration.errorAfter} · ${(run.bytes / 1024).toFixed(1)} KB · ${run.seconds}s`,
  );
console.log(`reply decision: threshold ${replyDecision.threshold} · out-of-fold precision ${replyDecision.outOfFold.precision} coverage ${replyDecision.outOfFold.coverage} · held-out precision ${replyDecision.heldOut.precision} coverage ${replyDecision.heldOut.coverage} wrong “yes” ${replyDecision.heldOut.wrongAffirm}`);
if (process.env.SHOW_MISTAKES) for (const run of runs) for (const miss of run.mistakes) console.log(`  [${run.name}] ${miss.expected} → ${miss.predicted} | ${miss.text}`);
