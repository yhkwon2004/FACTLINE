/**
 * Trains the spacing model of src/domain/ai/spacing.ts: where a run of Hangul written without spaces breaks into
 * words ("어제민수가저를밀쳤어요" → 어제 · 민수가 · 저를 · 밀쳤어요).
 *
 *   node --import tsx scripts/train-spacing.ts            train, choose the split, write the model and the report
 *   node --import tsx scripts/train-spacing.ts --dry      train and report without writing
 *   --l1 --l2 --alpha --epochs                            the training settings (defaults below)
 *
 * Text. Correctly spaced sentences that need no permission: the training sentences of ai/data written for this
 * project (never an evaluation file), the conversation patterns of ai/llm/dialogue.ts and the knowledge sentences of
 * src/domain/ai/llm/knowledge.ts expanded, sentences that put the hand-written names of ai/data/names.json in the
 * places a name takes, and the official statutes and court decisions in ai/data (public works).
 *
 * Examples. Each sentence is cut into runs of words written together, the way a person leaves spaces out: with no
 * space at all, with every space kept or dropped at even odds, with a fifth of them dropped, and as written. Each
 * place between two syllables of a run is an example: a word starts there, or it does not. How the whole sentence
 * is then spaced is part of every example of it (spacing.ts spacingContext).
 *
 * Model. Logistic regression over the features of spacing.ts boundaryFeatures, trained with FTRL-Proximal: the L1
 * term leaves most of the million features at zero, so the model keeps the ones that carry over to new text. A
 * tenth of the sentences of each source is held out by a hash of the sentence; the held-out text gives the scores
 * in the report. The log-odds a split must reach is chosen so that almost no word written correctly is cut, which
 * matters more than finding every missing space: on the dev half of ai/data/spacing-eval.json when that file is
 * there (its test half is never read here), otherwise on the casual held-out text.
 *
 * Outputs src/domain/ai/models/spacing.json and ai/training/spacing-run.json. Deterministic.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasFinal } from "../src/domain/ai/hangul";
import { expand } from "../src/domain/ai/llm/pattern";
import { boundaryFeatures, boundaryPlace, spacingContext, startsOf, type SpacingContext } from "../src/domain/ai/spacing";
import { SURNAMES } from "../src/domain/ai/lexicon";
import { bareWord, splitSentences } from "../src/domain/ai/text";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
const used = new Map<string, string>();
const readText = (file: string) => {
  const body = readFileSync(path.join(root, file), "utf8");
  used.set(file, sha(body));
  return body;
};
const readData = (file: string) => JSON.parse(readText(file));

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashOf = (text: string) => parseInt(sha(text).slice(0, 8), 16);

// ---- text ------------------------------------------------------------------------------------------------------
/** Every string under `value`, leaving out the keys that hold no sentence. */
function strings(value: unknown, skip = new Set(["provenance", "purpose", "written", "labels", "split", "family", "label", "id", "keywords", "output", "synthetic", "group"])): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((item) => strings(item, skip));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, item]) => (skip.has(key) ? [] : strings(item, skip)));
  return [];
}
const clean = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim();
const hangulShare = (text: string) => (text.match(/[가-힣]/g)?.length ?? 0) / Math.max(1, text.replace(/\s/g, "").length);

const written: string[] = [
  ...readData("ai/data/supervision.json").filter((r: { split: string }) => r.split === "train").map((r: { text: string }) => r.text),
  ...readData("ai/data/relation-supervision.json").filter((r: { split: string }) => r.split === "train").map((r: { text: string }) => r.text),
  ...strings(readData("ai/data/understanding-supervision.json")),
  ...strings(readData("ai/data/chat-supervision.json")),
  ...strings(readData("ai/data/interview-intents.json").train),
  ...strings(readData("ai/data/reply-acts.json").train),
  ...strings(readData("ai/data/message-supervision.json")),
  ...strings(readData("public/demo/scenario.json").files.map((file: { text: string }) => file.text)),
  // Casual sentences written for this model after ai/data/spacing-eval.json was fixed, when they are there.
  ...(existsSync(path.join(root, "ai/data/spacing-supervision.json")) ? strings(readData("ai/data/spacing-supervision.json")) : []),
];

const random = mulberry32(20261211);
const names: string[] = readData("ai/data/names.json").given;
const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];

// The conversation patterns, each expanded a few times. A $value other than a name is filled with a plain one.
const dialogue = (await import("../ai/llm/dialogue")) as Record<string, unknown>;
readText("ai/llm/dialogue.ts");
const VALUES = {
  name: names, amount: ["5만 원", "30만 원", "만 원", "100만 원"], date: ["3월 5일", "지난주 금요일", "어제"], n: ["3", "두", "세"],
  count: ["세 번", "두 번"], unit: ["원", "번"], topic: ["내용증명", "학교폭력", "임금 체불", "전세 보증금"], cause: ["친구 때문에", "회사 일 때문에"],
};
const patterns = Object.entries(dialogue).filter(([key]) => !["SURNAMES", "GIVEN_NAMES"].includes(key)).flatMap(([, value]) => strings(value, new Set(["id", "topics", "reflect"])));
const conversation = patterns.flatMap((pattern) => {
  const out = new Set<string>();
  for (let k = 0; k < 20; k++) out.add(expand(pattern, random, VALUES));
  return [...out];
});

// The knowledge sentences: what is said as written, and the questions after their patterns are expanded.
const knowledge = (await import("../src/domain/ai/llm/knowledge")) as Record<string, unknown>;
readText("src/domain/ai/llm/knowledge.ts");
const knowledgeText = Object.values(knowledge).flatMap((value) => strings(value)).flatMap((pattern) => {
  const out = new Set<string>();
  for (let k = 0; k < 5; k++) out.add(expand(pattern.replace(/\((이|을|은|과|으로|이나)\/(가|를|는|와|로|나)\)/g, "{$1|$2}"), random, VALUES));
  return [...out];
});

// Names in the places a name takes. The particles agree with the name, and a name ending in a consonant often
// takes the 이 people add when they say it (채율이가).
const linked = (name: string) => (hasFinal(name) ? name + "이" : name);
const josa = (name: string, closed: string, open: string) => name + (hasFinal(name) ? closed : open);
const FRAMES: Array<(n: string) => string> = [
  (n) => `${linked(n)}가 저를 밀쳤어요.`, (n) => `${josa(n, "이", "가")} 먼저 때렸어요.`, (n) => `어제 ${linked(n)}가 제 가방을 숨겼어요.`,
  (n) => `${linked(n)}는 그날 학교에 안 왔어요.`, (n) => `${josa(n, "은", "는")} 사과하지 않았습니다.`, (n) => `선생님이 ${linked(n)}를 불렀어요.`,
  (n) => `제가 ${josa(n, "을", "를")} 말렸어요.`, (n) => `${linked(n)}한테 돈을 빌려줬어요.`, (n) => `${n}에게 사과를 받았어요.`,
  (n) => `${linked(n)}한테서 문자가 왔어요.`, (n) => `${linked(n)}랑 싸웠어요.`, (n) => `${josa(n, "과", "와")} 같이 집에 갔어요.`,
  (n) => `${n}하고 통화했어요.`, (n) => `${josa(n, "아", "야")} 그만해.`, (n) => `${linked(n)} 엄마가 학교에 왔어요.`,
  (n) => `${n} 씨가 회의에서 소리를 질렀어요.`, (n) => `${n} 선배가 저를 불렀어요.`, (n) => `${linked(n)}네 집에서 놀았어요.`,
  (n) => `${linked(n)}가 내일 온다고 했어요.`, (n) => `${linked(n)}도 같이 웃었어요.`, (n) => `${linked(n)}만 사과했어요.`,
  (n) => `제 친구 ${linked(n)}가 다 봤어요.`, (n) => `같은 반 ${linked(n)}가 저를 놀렸어요.`, (n) => `3월 5일에 ${linked(n)}가 제 필통을 던졌어요.`,
  (n) => `${linked(n)}랑 민수가 저를 따돌렸어요.`, (n) => `범인은 ${n}${hasFinal(n) ? "이었어요" : "였어요"}.`, (n) => `다들 ${josa(n, "이라고", "라고")} 불렀어요.`,
  (n) => `쉬는 시간에 ${linked(n)}가 갑자기 욕을 했어요.`, (n) => `${linked(n)} 휴대폰을 봤어요.`, (n) => `${linked(n)}가 단톡방에서 저를 강퇴했어요.`,
  (n) => `팀장님이 ${n} 대리한테 일을 다 넘겼어요.`, (n) => `${linked(n)}가 30만 원을 안 갚았어요.`, (n) => `${linked(n)}는 못 봤다고 했어요.`,
  (n) => `야 ${linked(n)} 너 어디야?`, (n) => `${linked(n)}가 나 때렸어 ㅠㅠ`, (n) => `김${n}이 저한테 욕을 했어요.`,
  (n) => `박${n} 과장님이 회의 때 저만 빼고 말했어요.`, (n) => `이${n} 씨한테 연락이 왔어요.`,
  (n) => `${linked(n)}하고 같이 밥을 먹었어요.`, (n) => `${linked(n)}한테 말했는데 안 들어요.`, (n) => `${linked(n)}랑 저랑 같은 반이에요.`,
  (n) => `${linked(n)}보다 제가 먼저 왔어요.`, (n) => `${linked(n)}까지 저를 놀렸어요.`, (n) => `${linked(n)}처럼 하면 안 돼요.`,
  (n) => `${n}의 휴대폰에 사진이 남아 있어요.`, (n) => `${n} 쌤이 저만 혼냈어요.`, (n) => `${linked(n)}한테만 말했어요.`,
  (n) => `${linked(n)}랑은 이제 연락 안 해요.`, (n) => `${linked(n)}도 그 자리에 있었어요.`, (n) => `${linked(n)}가 보낸 메시지를 캡처했어요.`,
];
// Each name four times alone and twice after a surname: a full name is one word, though 이 and 한 are words too.
const surnames = [...SURNAMES];
const nameText = names.flatMap((name) => [
  pick(FRAMES)(name), pick(FRAMES)(name), pick(FRAMES)(name), pick(FRAMES)(name), pick(FRAMES)(pick(surnames) + name), pick(FRAMES)(pick(surnames) + name),
]);

// The official texts in ai/data, cut into sentences; a heading or a list of numbers is not a sentence.
const officialFiles = readdirSync(path.join(root, "ai/data")).filter((file) => /(?:-law|-decree|^precedent-.*)\.txt$/.test(file)).sort();
const official = officialFiles.flatMap((file) =>
  splitSentences(readText(`ai/data/${file}`).replace(/<[^>]*>/g, " ").replace(/[【】［］\[\]]/g, " "))
    .map((sentence) => sentence.text)
    .filter((text) => text.split(/\s+/).length >= 4 && hangulShare(text) >= 0.6),
);

type Source = { name: string; weight: number; sentences: string[] };
const sources: Source[] = [
  { name: "written", weight: 3, sentences: written },
  { name: "conversation", weight: 1, sentences: conversation },
  { name: "knowledge", weight: 1, sentences: knowledgeText },
  { name: "names", weight: 1, sentences: nameText },
  { name: "official", weight: 0.3, sentences: official },
].map((source) => ({ ...source, sentences: [...new Set(source.sentences.map(clean).filter((text) => /[가-힣]{2}/.test(text)))] }));

// ---- examples --------------------------------------------------------------------------------------------------
type Run = { chars: string[]; starts: Set<number> };
type Written = { runs: Run[]; context: SpacingContext };
/** The sentence as written with `keep` the chance that a space is kept: its runs of words written together. */
function writtenAs(sentence: string, keep: number, chance: () => number): Written {
  const words = sentence.split(" ");
  const runs: Run[] = [];
  const chunks: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (!current.length) return;
    // The quotes and marks around a run are cut before the model sees it, as the tokenizer does.
    const joined = current.join("");
    chunks.push(joined);
    const { text, lead } = bareWord(joined);
    const chars = Array.from(text);
    const starts = new Set<number>();
    let at = -lead;
    for (const word of current.slice(0, -1)) {
      at += Array.from(word).length;
      if (at > 0 && at < chars.length) starts.add(at);
    }
    if (chars.length) runs.push({ chars, starts });
    current = [];
  };
  words.forEach((word, i) => {
    current.push(word);
    if (i === words.length - 1 || chance() < keep) flush();
  });
  flush();
  return { runs, context: spacingContext(chunks.join(" ")) };
}

const heldOut = (sentence: string) => hashOf(sentence) % 10 === 0;
const KEEPS = [0, 0.5, 0.8, 1];

// Features as numbers: every place of every run of every training sentence, its feature ids end to end.
const featureIds = new Map<string, number>();
const idOf = (feature: string) => {
  let id = featureIds.get(feature);
  if (id === undefined) featureIds.set(feature, (id = featureIds.size));
  return id;
};
let ids = new Int32Array(1 << 22), filled = 0;
const ends: number[] = [];
const labels: number[] = [];
const weights: number[] = [];
const push = (id: number) => {
  if (filled === ids.length) {
    const grown = new Int32Array(ids.length * 2);
    grown.set(ids);
    ids = grown;
  }
  ids[filled++] = id;
};
const chance = mulberry32(7);
const counts: Record<string, { sentences: number; heldOut: number; places: number; starts: number }> = {};
for (const source of sources) {
  const count = (counts[source.name] = { sentences: source.sentences.length, heldOut: 0, places: 0, starts: 0 });
  for (const sentence of source.sentences) {
    if (heldOut(sentence)) {
      count.heldOut++;
      continue;
    }
    for (const keep of KEEPS) {
      const { runs, context } = writtenAs(sentence, keep, chance);
      for (const run of runs)
        for (let at = 1; at < run.chars.length; at++) {
          if (!boundaryPlace(run.chars, at)) continue;
          for (const feature of boundaryFeatures(run.chars, at, context)) push(idOf(feature));
          ends.push(filled);
          const start = run.starts.has(at) ? 1 : 0;
          labels.push(start);
          weights.push(source.weight);
          count.places++;
          count.starts += start;
        }
    }
  }
}
const places = labels.length;
console.log(`examples: ${places} places, ${featureIds.size} features`, counts);

// ---- training: FTRL-Proximal -----------------------------------------------------------------------------------
const option = (name: string, fallback: number) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? Number(process.argv[at + 1]) : fallback;
};
const ALPHA = option("alpha", 0.1), BETA = 1, L1 = option("l1", 1), L2 = option("l2", 1), EPOCHS = option("epochs", 3);
const z = new Float64Array(featureIds.size), n2 = new Float64Array(featureIds.size);
let zBias = 0, nBias = 0;
const weightOf = (id: number) => {
  const zi = z[id];
  return Math.abs(zi) <= L1 ? 0 : -(zi - Math.sign(zi) * L1) / ((BETA + Math.sqrt(n2[id])) / ALPHA + L2);
};
const biasNow = () => -zBias / ((BETA + Math.sqrt(nBias)) / ALPHA);
const order = Array.from({ length: places }, (_, i) => i);
const shuffle = mulberry32(11);
const current = new Float64Array(64);
for (let epoch = 0; epoch < EPOCHS; epoch++) {
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(shuffle() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  let loss = 0, total = 0;
  for (const n of order) {
    const from = n ? ends[n - 1] : 0, to = ends[n];
    const bias = biasNow();
    let score = bias;
    for (let k = from; k < to; k++) score += current[k - from] = weightOf(ids[k]);
    const p = 1 / (1 + Math.exp(-score));
    const y = labels[n], weight = weights[n];
    loss -= weight * (y ? Math.log(p + 1e-12) : Math.log(1 - p + 1e-12));
    total += weight;
    const g = (p - y) * weight;
    for (let k = from; k < to; k++) {
      const id = ids[k];
      const sigma = (Math.sqrt(n2[id] + g * g) - Math.sqrt(n2[id])) / ALPHA;
      z[id] += g - sigma * current[k - from];
      n2[id] += g * g;
    }
    const sigma = (Math.sqrt(nBias + g * g) - Math.sqrt(nBias)) / ALPHA;
    zBias += g - sigma * bias;
    nBias += g * g;
  }
  console.log(`epoch ${epoch + 1}: loss ${(loss / total).toFixed(4)}`);
}

// ---- the weights kept ------------------------------------------------------------------------------------------
const kept = [...featureIds]
  .map(([feature, id]) => [feature, +weightOf(id).toFixed(3)] as const)
  .filter(([, weight]) => weight !== 0)
  .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const pruned = new Map(kept);
const roundedBias = +biasNow().toFixed(3);
const score = (chars: string[], at: number, context: SpacingContext) => {
  let sum = roundedBias;
  for (const feature of boundaryFeatures(chars, at, context)) sum += pruned.get(feature) ?? 0;
  return sum;
};

// ---- scores and the split threshold ------------------------------------------------------------------------------
type Tally = { tp: number; fp: number; fn: number; words: number; cutWords: number; loss: number; examples: number };
function tally(split: number, sentences: string[], keep: number, seed: number): Tally {
  const t: Tally = { tp: 0, fp: 0, fn: 0, words: 0, cutWords: 0, loss: 0, examples: 0 };
  const draw = mulberry32(seed);
  for (const sentence of sentences) {
    const { runs, context } = writtenAs(sentence, keep, draw);
    for (const run of runs) {
      let cut = false;
      const scores = run.chars.map((_, at) => (boundaryPlace(run.chars, at) ? score(run.chars, at, context) : -Infinity));
      const found = new Set(startsOf(run.chars, (at) => scores[at], split));
      for (let at = 1; at < run.chars.length; at++) {
        if (!boundaryPlace(run.chars, at)) continue;
        const predicted = found.has(at);
        const truth = run.starts.has(at);
        const p = 1 / (1 + Math.exp(-scores[at]));
        t.loss -= truth ? Math.log(p + 1e-12) : Math.log(1 - p + 1e-12);
        t.examples++;
        if (predicted && truth) t.tp++;
        else if (predicted) { t.fp++; cut = true; }
        else if (truth) t.fn++;
      }
      // A run of one word: was it cut although it was written correctly?
      if (!run.starts.size) {
        t.words++;
        if (cut) t.cutWords++;
      }
    }
  }
  return t;
}
const rates = (t: Tally) => ({
  precision: +(t.tp / Math.max(1, t.tp + t.fp)).toFixed(4),
  recall: +(t.tp / Math.max(1, t.tp + t.fn)).toFixed(4),
  f1: +((2 * t.tp) / Math.max(1, 2 * t.tp + t.fp + t.fn)).toFixed(4),
  loss: +(t.loss / Math.max(1, t.examples)).toFixed(4),
});
const cutRate = (t: Tally) => +(t.cutWords / Math.max(1, t.words)).toFixed(5);
const heldOutSentences = Object.fromEntries(sources.map((source) => [source.name, source.sentences.filter(heldOut)]));
const casual = [...heldOutSentences.written, ...heldOutSentences.conversation, ...heldOutSentences.names];

// The dev half of the spacing evaluation, when it is there: correctly spaced sentences written apart from all the
// text above. The test half is not read.
const evalFile = path.join(root, "ai/data/spacing-eval.json");
const dev: string[] = existsSync(evalFile) ? JSON.parse(readFileSync(evalFile, "utf8")).dev.map((item: { text: string }) => clean(item.text)) : [];
if (dev.length) used.set("ai/data/spacing-eval.json#dev", sha(JSON.stringify(dev)));

// The split: the lowest log-odds at which at most one correctly written word in 1,000 is cut, on the dev text when
// there is one and on the casual held-out text either way. Words people write correctly are far more common than runs
// they write together.
const CANDIDATES = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5];
const sweep = CANDIDATES.map((split) => {
  const row: Record<string, unknown> = {
    split,
    heldOutCut: cutRate(tally(split, casual, 1, 1)),
    heldOutGlued: rates(tally(split, casual, 0, 2)),
    heldOutHalf: rates(tally(split, casual, 0.5, 3)),
  };
  if (dev.length) {
    row.devCut = cutRate(tally(split, dev, 1, 4));
    row.devGlued = rates(tally(split, dev, 0, 5));
    row.devHalf = rates(tally(split, dev, 0.5, 6));
  }
  return row;
});
const chosen =
  sweep.find((row) => (row.heldOutCut as number) <= 0.001 && (!dev.length || (row.devCut as number) <= 0.001)) ?? sweep[sweep.length - 1];
console.log(sweep.map((row) => JSON.stringify(row)).join("\n"));

const evaluation = Object.fromEntries(
  sources.map((source) => {
    const sentences = heldOutSentences[source.name];
    return [source.name, {
      sentences: sentences.length,
      correctlyWrittenWordsCut: cutRate(tally(chosen.split as number, sentences, 1, 3)),
      noSpaces: rates(tally(chosen.split as number, sentences, 0, 4)),
      halfTheSpaces: rates(tally(chosen.split as number, sentences, 0.5, 5)),
    }];
  }),
);

// ---- output ----------------------------------------------------------------------------------------------------
const body = JSON.stringify({ bias: roundedBias, split: chosen.split, weights: Object.fromEntries(pruned) }) + "\n";
const report = {
  model: "spacing",
  description:
    "Logistic regression over the characters around each place between two Hangul syllables, the ordinary words of words.json around it and how the text is spaced, trained with FTRL-Proximal on correctly spaced text with spaces taken out. No pretrained weights.",
  data: Object.fromEntries([...used].sort()),
  sources: Object.fromEntries(sources.map((source) => [source.name, { weight: source.weight, ...counts[source.name] }])),
  examples: { places, features: featureIds.size, keptSpaces: KEEPS },
  training: { method: "FTRL-Proximal", epochs: EPOCHS, alpha: ALPHA, beta: BETA, l1: L1, l2: L2 },
  weights: { kept: pruned.size },
  split: {
    chosen: chosen.split,
    rule: dev.length
      ? "lowest log-odds at which at most 0.1% of correctly written words are cut, both on the dev half of ai/data/spacing-eval.json and on the casual held-out text"
      : "lowest log-odds at which at most 0.1% of correctly written words of the casual held-out text are cut",
    sweep,
  },
  heldOut: evaluation,
  output: { file: "src/domain/ai/models/spacing.json", bytes: Buffer.byteLength(body), sha256: sha(body) },
};
console.log(JSON.stringify({ split: chosen, heldOut: evaluation, kept: pruned.size, bytes: Buffer.byteLength(body) }, null, 1));
if (!process.argv.includes("--dry")) {
  writeFileSync(path.join(root, "src/domain/ai/models/spacing.json"), body);
  writeFileSync(path.join(root, "ai/training/spacing-run.json"), JSON.stringify(report, null, 1) + "\n");
}
