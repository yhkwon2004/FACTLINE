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
 * space at all, with every space kept or dropped at even odds, with a fifth of them dropped, and as written; and one
 * of its words is written alone, as a message of one word is (채율이요), so that text with no space is not always
 * taken to be many words. Each place between two syllables of a run is an example: a word starts there, or it does
 * not. How the whole sentence is then spaced is part of every example of it (spacing.ts spacingContext).
 *
 * Model. Logistic regression over the features of spacing.ts boundaryFeatures, trained with FTRL-Proximal: the L1
 * term leaves most of the million features at zero, so the model keeps the ones that carry over to new text. A
 * tenth of the sentences of each source is held out by a hash of the sentence; the held-out text gives the scores
 * in the report. The log-odds a split must reach in text spaced as people space is chosen so that almost no word
 * written correctly is cut, which matters more there than finding every missing space; text with no space or few gets
 * its own, lower one (spacing.ts splitOf). Both are chosen on the dev half of
 * ai/data/spacing-eval.json when that file is there (its test half is never read here, but for its names, which are
 * left out of the sentences made up below), and on the held-out text.
 *
 * Outputs src/domain/ai/models/spacing.json and ai/training/spacing-run.json. Deterministic.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasFinal } from "../src/domain/ai/hangul";
import { expand } from "../src/domain/ai/llm/pattern";
import { boundaryFeatures, boundaryPlace, spacingContext, splitOf, startsOf, type SpacingContext } from "../src/domain/ai/spacing";
import { SURNAMES } from "../src/domain/ai/lexicon";
import { bareWord, piecesOf, splitSentences } from "../src/domain/ai/text";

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
// The names of ai/data/spacing-eval.json, both halves (the names only, not the sentences), are left out of the names
// put in sentences below, as scripts/train-names.ts leaves out those of name-eval.json: the evaluation then reads names
// this model never saw in a sentence.
const evalFile = path.join(root, "ai/data/spacing-eval.json");
const evalData = existsSync(evalFile) ? JSON.parse(readFileSync(evalFile, "utf8")) : undefined;
const evalNames = new Set<string>(
  ["dev", "test"].flatMap((half) => (evalData?.[half] ?? []).flatMap((item: { names: string[] }) => item.names)).flatMap((name: string) => [name, name.slice(-2)]),
);
const names: string[] = readData("ai/data/names.json").given.filter((name: string) => !evalNames.has(name));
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
// The words a name is written next to: a kinship or job word before it (동생 채율이가), a title or kinship word after
// it (로하 선배가, 다온 팀장님이), the end of a clause before it (…했더니 해솔이가) and other names (채율이랑 로하가).
const BEFORE = [
  "동생", "남동생", "여동생", "언니", "오빠", "누나", "형", "사촌", "사촌 언니", "사촌 동생", "남편", "아내", "우리 딸", "우리 아들",
  "시누이", "조카", "친구", "제 친구", "같은 반", "옆 반", "회사 동기", "입사 동기", "후배", "신입", "알바생", "점장", "판매자",
  "집주인", "옆집", "윗집", "전 남자 친구", "전 여자 친구", "남자 친구", "여자 친구", "반장", "학원 친구", "룸메이트",
];
const AFTER = ["씨", "님", "선배", "선배님", "언니", "오빠", "누나", "형", "쌤", "선생님", "팀장님", "과장님", "부장님", "대리님", "주임님", "매니저님", "사장님", "실장님", "엄마", "아빠"];
const OPENINGS = [
  "제가 그만하라고 했더니", "가만히 있었는데", "점심시간에", "쉬는 시간마다", "학원 끝나고", "어제 퇴근하는데", "지난 금요일에", "회의가 끝나자마자",
  "모르는 척하니까", "그날 밤에", "버스에서 내리는데", "제가 없을 때", "아무 말도 안 했는데", "4월 2일에", "단톡방에서",
];
const DOES = [
  "제 물건을 가져갔어요.", "저한테 욕을 했어요.", "제 사진을 단톡방에 올렸어요.", "돈을 빌려 가고 안 갚아요.", "문을 발로 찼어요.", "소리를 질렀어요.",
  "거짓말을 퍼뜨렸어요.", "저를 따돌렸어요.", "제 휴대폰을 던졌어요.", "모른 척했어요.", "밤마다 연락해요.", "저만 빼고 밥을 먹었어요.",
  "그런 적 없다고 했어요.", "제 가방을 뒤졌어요.", "다 봤대요.", "먼저 시비를 걸었어요ㅡㅡ", "나 때렸어 ㅠㅠ", "자꾸 놀려",
  "빌려 간 책을 안 돌려줘요.", "제 물건을 돌려줬어요.", "동생을 데려다줬어요.", "제 일을 떠넘겼어요.", "저를 몰아붙였어요.",
];
const TOLD = ["돈을 빌려줬어요.", "사과를 받고 싶어요.", "그만하라고 말했어요.", "문자를 보냈는데 답이 없어요.", "다 얘기했어요.", "돈을 돌려달라고 했어요."];
const WITH = ["싸웠어요.", "같이 집에 갔어요.", "연락을 끊었어요.", "같은 반이에요.", "같이 저를 놀렸어요."];
const subject = (n: string) => pick([linked(n) + "가", josa(n, "이", "가"), linked(n) + "는", linked(n) + "도", linked(n) + "만"]);
const PLACED: Array<(n: string) => string> = [
  (n) => `${pick(BEFORE)} ${subject(n)} ${pick(DOES)}`,
  (n) => `${pick(BEFORE)} ${linked(n)}${pick(["한테", "에게"])} ${pick(TOLD)}`,
  (n) => `${pick(BEFORE)} ${linked(n)}${pick(["랑", "하고"])} ${pick(WITH)}`,
  (n) => { const title = pick(AFTER); return `${n} ${title}${pick([josa(title, "이", "가"), josa(title, "은", "는"), "한테", "도"])} ${pick(DOES)}`; },
  (n) => `${pick(OPENINGS)} ${subject(n)} ${pick(DOES)}`,
  (n) => `${linked(n)}랑 ${linked(pick(names))}가 ${pick(DOES)}`,
  (n) => `${linked(pick(names))}하고 ${subject(n)} ${pick(DOES)}`,
  (n) => `${n}, ${pick(names)}, ${linked(pick(names))}가 ${pick(DOES)}`,
];
// Each name four times alone, twice after a surname (a full name is one word, though 이 and 한 are words too) and
// three times next to the words above.
const surnames = [...SURNAMES];
const nameText = names.flatMap((name) => [
  pick(FRAMES)(name), pick(FRAMES)(name), pick(FRAMES)(name), pick(FRAMES)(name), pick(FRAMES)(pick(surnames) + name), pick(FRAMES)(pick(surnames) + name),
  pick(PLACED)(name), pick(PLACED)(name), pick(PLACED)(name),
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
    const joined = current.join("");
    chunks.push(joined);
    // Where the words of the run meet, in UTF-16 units.
    const meets: number[] = [];
    let unit = 0;
    for (const word of current.slice(0, -1)) meets.push((unit += word.length));
    // The quotes and marks around a run, and the quotes, commas, ㅋㅋ and emoji that part the words of one, are cut
    // before the model sees it, as the tokenizer does.
    for (const piece of piecesOf(joined)) {
      const { text, lead } = bareWord(piece.text);
      if (!text) continue;
      const from = piece.at + lead, to = from + text.length;
      const starts = new Set<number>();
      for (const meet of meets) if (meet > from && meet < to) starts.add(Array.from(joined.slice(from, meet)).length);
      runs.push({ chars: Array.from(text), starts });
    }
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
    // The sentence spaced four ways, and one of its words alone, as a message of one word is written (알겠습니다,
    // 채율이요): text with no space that is still one word.
    const words = sentence.split(" ").filter((word) => (word.match(/[가-힣]/g)?.length ?? 0) >= 2);
    const variants = KEEPS.map((keep) => writtenAs(sentence, keep, chance));
    if (words.length > 1) variants.push(writtenAs(words[Math.floor(chance() * words.length)], 1, chance));
    for (const { runs, context } of variants) {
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
const ALPHA = option("alpha", 0.1), BETA = 1, L1 = option("l1", 20), L2 = option("l2", 1), EPOCHS = option("epochs", 3);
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
/** The splits: for text spaced as people space, and for text with no space or few (spacing.ts splitOf). */
type Splits = { split: number; glued: number };
const splitIn = (splits: Splits, context: SpacingContext) => splitOf(context, splits);
function tally(splits: Splits, sentences: string[], keep: number, seed: number): Tally {
  const t: Tally = { tp: 0, fp: 0, fn: 0, words: 0, cutWords: 0, loss: 0, examples: 0 };
  const draw = mulberry32(seed);
  for (const sentence of sentences) {
    const { runs, context } = writtenAs(sentence, keep, draw);
    for (const run of runs) {
      let cut = false;
      const scores = run.chars.map((_, at) => (boundaryPlace(run.chars, at) ? score(run.chars, at, context) : -Infinity));
      const found = new Set(startsOf(run.chars, (at) => scores[at], splitIn(splits, context)));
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
const dev: string[] = evalData ? evalData.dev.map((item: { text: string }) => clean(item.text)) : [];
if (dev.length) used.set("ai/data/spacing-eval.json#dev", sha(JSON.stringify(dev)));

// The split for text with spaces: the lowest log-odds at which at most one correctly written word in 1,000 is cut, on
// the dev text when there is one and on the casual and the official held-out text either way: the official text has
// the long words of news and notices (신용평가사, 전국철도노동조합) that casual text lacks. Words people write
// correctly are far more common than runs they write together.
const CANDIDATES = Array.from({ length: 33 }, (_, i) => i * 0.25 - 3);
const both = (split: number): Splits => ({ split, glued: split });
const sweep = CANDIDATES.filter((split) => split >= 0).map((split) => {
  const row: Record<string, unknown> = {
    split,
    heldOutCut: cutRate(tally(both(split), casual, 1, 1)),
    officialCut: cutRate(tally(both(split), heldOutSentences.official, 1, 8)),
    heldOutHalf: rates(tally(both(split), casual, 0.5, 3)),
  };
  if (dev.length) {
    row.devCut = cutRate(tally(both(split), dev, 1, 4));
    row.devHalf = rates(tally(both(split), dev, 0.5, 6));
  }
  return row;
});
const split = (sweep.find((row) => (row.heldOutCut as number) <= 0.001 && (row.officialCut as number) <= 0.001 && (!dev.length || (row.devCut as number) <= 0.001)) ?? sweep[sweep.length - 1]).split as number;
console.log(sweep.map((row) => JSON.stringify(row)).join("\n"));

// The split for text with no space at all, or with five or more syllables a word (spacing.ts splitOf): there every
// place is the model's to decide, so the one that gets most places right (F1, the highest within half a point of the
// best) on the dev text with its spaces taken out, or on the casual held-out text when there is no dev text. Never
// above the split for spaced text, and only where at most one word in 50 of the casual held-out text that stands
// alone (a message of one word, 알겠습니다) is cut: some of those are cuts the standard spacing makes, since the text
// was not all written to it (음성메시지 for 음성 메시지), so the bound cannot be that of spaced text.
const ALONE_CUT = 0.02;
const alone = [...new Set(casual.flatMap((sentence) => sentence.split(" ")).map((word) => bareWord(word).text).filter((word) => (word.match(/[가-힣]/g)?.length ?? 0) >= 3))];
const gluedSweep = CANDIDATES.filter((glued) => glued <= split).map((glued) => {
  const row: Record<string, unknown> = {
    glued,
    aloneCut: cutRate(tally({ split, glued }, alone, 1, 7)),
    heldOutGlued: rates(tally({ split, glued }, casual, 0, 2)),
    heldOutHalf: rates(tally({ split, glued }, casual, 0.5, 3)),
  };
  if (dev.length) {
    row.devGlued = rates(tally({ split, glued }, dev, 0, 5));
    row.devHalf = rates(tally({ split, glued }, dev, 0.5, 6));
  }
  return row;
});
/**
 * Of `rows` (from the highest split down), the highest one whose F1 is within half a point of the best: where F1 is
 * about the same, fewer cuts.
 */
const NEAR_BEST = 0.005;
function nearBest(rows: Array<Record<string, unknown>>, f1: (row: Record<string, unknown>) => number) {
  const best = Math.max(...rows.map(f1));
  return rows.find((row) => f1(row) >= best - NEAR_BEST);
}
const f1Of = (row: Record<string, unknown>) => ((dev.length ? row.devGlued : row.heldOutGlued) as { f1: number }).f1;
const glued = (nearBest([...gluedSweep].reverse().filter((row) => (row.aloneCut as number) <= ALONE_CUT), f1Of) ?? gluedSweep[gluedSweep.length - 1]).glued as number;
console.log(gluedSweep.map((row) => JSON.stringify(row)).join("\n"));

const chosen: Splits = { split, glued };

const evaluation = Object.fromEntries(
  sources.map((source) => {
    const sentences = heldOutSentences[source.name];
    return [source.name, {
      sentences: sentences.length,
      correctlyWrittenWordsCut: cutRate(tally(chosen, sentences, 1, 3)),
      noSpaces: rates(tally(chosen, sentences, 0, 4)),
      halfTheSpaces: rates(tally(chosen, sentences, 0.5, 5)),
    }];
  }),
);

// ---- output ----------------------------------------------------------------------------------------------------
const body = JSON.stringify({ bias: roundedBias, split: chosen.split, glued: chosen.glued, weights: Object.fromEntries(pruned) }) + "\n";
const report = {
  model: "spacing",
  description:
    "Logistic regression over the characters around each place between two Hangul syllables, the ordinary words of words.json around it and how the text is spaced, trained with FTRL-Proximal on correctly spaced text with spaces taken out. No pretrained weights.",
  data: Object.fromEntries([...used].sort()),
  sources: Object.fromEntries(sources.map((source) => [source.name, { weight: source.weight, ...counts[source.name] }])),
  namesLeftOut: { file: "ai/data/spacing-eval.json", names: evalNames.size, from: "ai/data/names.json", given: readData("ai/data/names.json").given.length - names.length },
  examples: { places, features: featureIds.size, keptSpaces: KEEPS },
  training: { method: "FTRL-Proximal", epochs: EPOCHS, alpha: ALPHA, beta: BETA, l1: L1, l2: L2 },
  weights: { kept: pruned.size },
  split: {
    chosen: chosen.split,
    rule: dev.length
      ? "lowest log-odds at which at most 0.1% of correctly written words are cut on the dev half of ai/data/spacing-eval.json, on the casual held-out text and on the official held-out text"
      : "lowest log-odds at which at most 0.1% of correctly written words of the casual and of the official held-out text are cut",
    sweep,
  },
  glued: {
    chosen: chosen.glued,
    rule: dev.length
      ? `for text with no space at all or five or more syllables a word: the log-odds, at most the split above, with the best F1 (the highest within ${NEAR_BEST * 100} points of the best) on the dev half of ai/data/spacing-eval.json with its spaces taken out, among those that cut at most ${ALONE_CUT * 100}% of the words of 3+ syllables of the casual held-out text written alone`
      : `for text with no space at all or five or more syllables a word: the log-odds, at most the split above, with the best F1 (the highest within ${NEAR_BEST * 100} points of the best) on the casual held-out text with its spaces taken out, among those that cut at most ${ALONE_CUT * 100}% of its words of 3+ syllables written alone`,
    alone: alone.length,
    sweep: gluedSweep,
  },
  heldOut: evaluation,
  output: { file: "src/domain/ai/models/spacing.json", bytes: Buffer.byteLength(body), sha256: sha(body) },
};
console.log(JSON.stringify({ split: chosen, heldOut: evaluation, kept: pruned.size, bytes: Buffer.byteLength(body) }, null, 1));
if (!process.argv.includes("--dry")) {
  writeFileSync(path.join(root, "src/domain/ai/models/spacing.json"), body);
  writeFileSync(path.join(root, "ai/training/spacing-run.json"), JSON.stringify(report, null, 1) + "\n");
}
