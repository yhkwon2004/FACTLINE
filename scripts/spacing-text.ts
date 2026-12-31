/**
 * The text the spacing model is trained on, and how a sentence is written with some of its spaces left out: shared by
 * scripts/train-spacing.ts and the scripts that look at the same text. See train-spacing.ts for what the text is.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hasFinal } from "../src/domain/ai/hangul";
import { expand } from "../src/domain/ai/llm/pattern";
import { spacingContext, type SpacingContext } from "../src/domain/ai/spacing";
import { headOf, isListedOnly, learnWords } from "../src/domain/ai/spacing-lattice";
import { SURNAMES } from "../src/domain/ai/lexicon";
import { bareWord, piecesOf, splitSentences } from "../src/domain/ai/text";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
export const used = new Map<string, string>();
export const readText = (file: string) => {
  const body = readFileSync(path.join(root, file), "utf8");
  used.set(file, sha(body));
  return body;
};
export const readData = (file: string) => JSON.parse(readText(file));

export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hashOf = (text: string) => parseInt(sha(text).slice(0, 8), 16);

// ---- text ------------------------------------------------------------------------------------------------------
/** Every string under `value`, leaving out the keys that hold no sentence. */
function strings(value: unknown, skip = new Set(["provenance", "purpose", "written", "labels", "split", "label", "id", "keywords", "output", "synthetic", "group"])): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((item) => strings(item, skip));
  if (value && typeof value === "object")
    return Object.entries(value).flatMap(([key, item]) => (skip.has(key) ? [] : strings(item, skip)));
  return [];
}
export const clean = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim();
const hangulShare = (text: string) => (text.match(/[가-힣]/g)?.length ?? 0) / Math.max(1, text.replace(/\s/g, "").length);

// The generated sentences of supervision.json and relation-supervision.json write one particle after every name,
// whatever its last sound (지훈가 팔을 때렸다, 이서연는 박지훈를 때렸다): nobody writes that, and a model taught that
// 지훈가 is one word learns the particle of a name wrong. Here the particle agrees with the name (지훈이, 이서연은,
// 박지훈을), as the names in the frames below do.
const AGREEING: Record<string, string> = { 가: "이", 는: "은", 를: "을", 와: "과", 라는: "이라는" };
const agreeing = (text: string, slots: Iterable<string>) => {
  for (const slot of slots) if (slot && hasFinal(slot)) text = text.replaceAll(new RegExp(`${slot}(라는|가|는|를|와)(?![가-힣])`, "g"), (_, particle: string) => slot + AGREEING[particle]);
  return text;
};
const relationRows: Array<{ text: string; split: string }> = readData("ai/data/relation-supervision.json");
/** The full names the relation sentences are generated with: what starts three or more of them before 는, 가 or 와. */
const relationNames = (() => {
  const starts = new Map<string, number>();
  for (const row of relationRows) {
    const name = /^([가-힣]{3})(?:는|가|와)(?= )/.exec(row.text)?.[1];
    if (name) starts.set(name, (starts.get(name) ?? 0) + 1);
  }
  return [...starts].filter(([, count]) => count >= 3).map(([name]) => name);
})();
const written: string[] = [
  ...readData("ai/data/supervision.json").filter((r: { split: string }) => r.split === "train").map((r: { text: string; output?: { actor?: string } }) => agreeing(r.text, [r.output?.actor ?? ""])),
  ...relationRows.filter((r) => r.split === "train").map((r) => agreeing(r.text, relationNames)),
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
export const evalData = existsSync(evalFile) ? JSON.parse(readFileSync(evalFile, "utf8")) : undefined;
export const evalNames = new Set<string>(
  ["dev", "test"].flatMap((half) => (evalData?.[half] ?? []).flatMap((item: { names: string[] }) => item.names)).flatMap((name: string) => [name, name.slice(-2)]),
);
export const names: string[] = readData("ai/data/names.json").given.filter((name: string) => !evalNames.has(name));
const pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)];

// The conversation patterns, each expanded a few times. A $value other than a name is filled with a plain one.
const dialogue = (await import("../ai/llm/dialogue")) as Record<string, unknown>;
readText("ai/llm/dialogue.ts");
const VALUES = {
  name: names, amount: ["5만 원", "30만 원", "만 원", "100만 원"], date: ["3월 5일", "지난주 금요일", "어제"], n: ["3", "두", "세"],
  count: ["세 번", "두 번"], unit: ["원", "번"], topic: ["내용증명", "학교폭력", "임금 체불", "전세 보증금"], cause: ["친구 때문에", "회사 일 때문에"],
};
/** The patterns under `value`, each with the topics of the family it is in: its $topic is one of those (증거를 조작하|는 법). */
function patternsOf(value: unknown, topics?: string[]): Array<{ pattern: string; topics?: string[] }> {
  if (typeof value === "string") return [{ pattern: value, topics }];
  if (Array.isArray(value)) return value.flatMap((item) => patternsOf(item, topics));
  if (!value || typeof value !== "object") return [];
  const own = (value as { topics?: unknown }).topics;
  const inFamily = Array.isArray(own) && own.every((topic) => typeof topic === "string") ? (own as string[]) : topics;
  return Object.entries(value).flatMap(([key, item]) => (["id", "topics", "reflect"].includes(key) ? [] : patternsOf(item, inFamily)));
}
const patterns = Object.entries(dialogue).filter(([key]) => !["SURNAMES", "GIVEN_NAMES"].includes(key)).flatMap(([, value]) => patternsOf(value));
const conversation = patterns.flatMap(({ pattern, topics }) => {
  const out = new Set<string>();
  for (let k = 0; k < 20; k++) out.add(expand(pattern, random, topics ? { ...VALUES, topic: topics } : VALUES));
  return [...out];
});

// The knowledge sentences: what is said as written, and the questions after their patterns are expanded. A particle
// written as (이/가) is the pair {이|가}, and so is one written once after a choice of words that do not all take it
// ({상대|상대방}가, {메시지|카톡}를, {서버|밖}로): the pattern would write 상대방가, 카톡를 and 밖로, which nobody
// does, and the pair is the form that agrees with the word chosen.
const AFTER_CHOICE: Record<string, string> = { 이: "{이|가}", 가: "{이|가}", 을: "{을|를}", 를: "{을|를}", 으로: "{으로|로}", 로: "{으로|로}" };
const agreeingPattern = (pattern: string) =>
  pattern
    .replace(/\((이|을|은|과|으로|이나)\/(가|를|는|와|로|나)\)/g, "{$1|$2}")
    .replace(/\}(으로|이|가|을|를|로)(?=[\s,.?!])/g, (_, particle: string) => "}" + AFTER_CHOICE[particle]);
/** 뭘 is 무엇을 already: a pattern whose word for what is chosen writes 뭘을. */
const drawnIn = (sentence: string) => sentence.replace(/뭘[을를](?![가-힣])/g, "뭘");
const knowledge = (await import("../src/domain/ai/llm/knowledge")) as Record<string, unknown>;
readText("src/domain/ai/llm/knowledge.ts");
const knowledgeText = Object.values(knowledge).flatMap((value) => strings(value)).flatMap((pattern) => {
  const out = new Set<string>();
  for (let k = 0; k < 5; k++) out.add(drawnIn(expand(agreeingPattern(pattern), random, VALUES)));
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
  (n) => `야 ${linked(n)} 너 어디야?`, (n) => `${linked(n)}가 나 때렸어 ㅠㅠ`, (n) => `${josa("김" + n, "이", "가")} 저한테 욕을 했어요.`,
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
// 민수형이, 채율쌤한테, 지호엄마가: the titles and family words people write on to a name as often as apart from it. A
// sentence written so has one word there, so where the text is spaced as people space the model leaves it one.
const ON_NAME = ["형", "오빠", "언니", "누나", "쌤", "선배", "선배님", "님", "엄마", "아빠", "선생님", "팀장님", "대리님", "매니저님"];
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
  (n) => { const title = pick(AFTER); return `${n} ${pick([josa(title, "이", "가"), josa(title, "은", "는"), title + "한테", title + "도"])} ${pick(DOES)}`; },
  (n) => { const title = pick(ON_NAME); return `${n}${pick([josa(title, "이", "가"), josa(title, "은", "는"), title + "한테", title + "도"])} ${pick(DOES)}`; },
  (n) => `${pick(OPENINGS)} ${subject(n)} ${pick(DOES)}`,
  (n) => `${linked(n)}랑 ${linked(pick(names))}가 ${pick(DOES)}`,
  (n) => `${linked(pick(names))}하고 ${subject(n)} ${pick(DOES)}`,
  (n) => `${n}, ${pick(names)}, ${linked(pick(names))}가 ${pick(DOES)}`,
];
// Each name four times alone, twice after a surname (a full name is one word, though 이 and 한 are words too) and
// three times next to the words above or with one of them written on to it.
const surnames = [...SURNAMES];
const nameText = names.flatMap((name) => [
  pick(FRAMES)(name), pick(FRAMES)(name), pick(FRAMES)(name), pick(FRAMES)(name), pick(FRAMES)(pick(surnames) + name), pick(FRAMES)(pick(surnames) + name),
  pick(PLACED)(name), pick(PLACED)(name), pick(PLACED)(name),
]);

// Words the lists of the lattice do not hold (ai/data/unlisted-words.json: 알고리즘, 디프테리아, 포메라니안), each once,
// the way a thing or a place is spoken of. They stand in for the loan words, brands and places people write: the
// lattice reads one as shorter words it knows (디프테 리아가, 레디 메 이드를), and nowhere inside one does a word start.
const rieul = (word: string) => (word.charCodeAt(word.length - 1) - 0xac00) % 28 === 8;
const THING_FRAMES: Array<(w: string) => string> = [
  (w) => `${josa(w, "이", "가")} 뭔지 몰랐어요.`, (w) => `${josa(w, "을", "를")} 처음 봤어요.`, (w) => `그게 ${josa(w, "이라고", "라고")} 들었어요.`,
  (w) => `${w}에 대해 물어봤어요.`, (w) => `어제 ${w} 얘기를 했어요.`, (w) => `${josa(w, "은", "는")} 잘 모르겠어요.`,
  (w) => `${w}에서 연락이 왔어요.`, (w) => `${w}${hasFinal(w) && !rieul(w) ? "으로" : "로"} 바꿨어요.`, (w) => `${josa(w, "이랑", "랑")} 비슷해요.`,
  (w) => `그 ${w} 때문에 싸웠어요.`, (w) => `${w}도 있었어요.`, (w) => `${w}의 뜻을 찾아봤어요.`,
  (w) => `그건 ${w}${hasFinal(w) ? "이에요" : "예요"}.`, (w) => `${w}까지 갔다 왔어요.`, (w) => `${w}만 남았어요.`,
  (w) => `${w}보다 나아요.`, (w) => `${w}처럼 보였어요.`, (w) => `${josa(w, "이라는", "라는")} 말을 들었어요.`,
  (w) => `${w} 사진을 보냈어요.`, (w) => `친구가 ${w} 좋아해요.`, (w) => `${w}에 갔다 왔어요.`,
  (w) => `${josa(w, "과", "와")} 관련된 일이에요.`, (w) => `제가 ${josa(w, "을", "를")} 샀는데 환불이 안 돼요.`, (w) => `${w}에 가입했어요.`,
  (w) => `${w}에서 만났어요.`, (w) => `${w}에 올린 글을 봤어요.`, (w) => `${w}도 같이 보냈어요.`,
  (w) => `다들 ${josa(w, "을", "를")} 알아요.`, (w) => `전부 ${w} 때문이에요.`, (w) => `${w} 아세요?`,
];
// One the text above writes (체크카드) is left out: the lattice is told the words of that text (seenWords).
const aboveText = [...written, ...conversation, ...knowledgeText].join("\n");
const unlistedWords = (JSON.parse(readText("ai/data/unlisted-words.json")) as { words: string }).words.split(" ").filter((word) => !aboveText.includes(word));
const unlistedText = unlistedWords.map((word) => pick(THING_FRAMES)(word));

// The official texts in ai/data, cut into sentences; a heading or a list of numbers is not a sentence.
const officialFiles = readdirSync(path.join(root, "ai/data")).filter((file) => /(?:-law|-decree|^precedent-.*)\.txt$/.test(file)).sort();
const official = officialFiles.flatMap((file) =>
  splitSentences(readText(`ai/data/${file}`).replace(/<[^>]*>/g, " ").replace(/[【】［］\[\]]/g, " "), Infinity, false)
    .map((sentence) => sentence.text)
    .filter((text) => text.split(/\s+/).length >= 4 && hangulShare(text) >= 0.6),
);

export type Source = { name: string; weight: number; sentences: string[] };
export const sources: Source[] = [
  { name: "written", weight: 3, sentences: written },
  { name: "conversation", weight: 1, sentences: conversation },
  { name: "knowledge", weight: 1, sentences: knowledgeText },
  { name: "names", weight: 1, sentences: nameText },
  { name: "unlisted", weight: 1, sentences: unlistedText },
  { name: "official", weight: 0.3, sentences: official },
].map((source) => ({ ...source, sentences: [...new Set(source.sentences.map(clean).filter((text) => /[가-힣]{2}/.test(text)))] }));

// ---- examples --------------------------------------------------------------------------------------------------
export type Run = { chars: string[]; starts: Set<number> };
export type Written = { runs: Run[]; context: SpacingContext };
/** The sentence as written with `keep` the chance that a space is kept: its runs of words written together. */
export function writtenAs(sentence: string, keep: number, chance: () => number): Written {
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

export const heldOut = (sentence: string) => hashOf(sentence) % 10 === 0;
export const KEEPS = [0, 0.5, 0.8, 1];

// ---- the words of the text ---------------------------------------------------------------------------------------
/**
 * The words the lattice of the model (spacing-lattice.ts) is told with the model, read from the casual text above (not
 * the names put in sentences, not the official text) without its held-out sentences:
 *
 *   - a word no list has, written twice or more: the shortest head with what follows a noun after it (캡처|를,
 *     알바|하는, 단톡방|에서), since the dictionaries have no 알바, 캡처, 단톡방 or 회의록. A verb the lattice cannot read
 *     is taken for a word all the same (보내줬어: 주다 after another verb it reads as a word of its own). So is a noun of
 *     one syllable with its particle, where the text writes no other after it: the everyday ones (멍, 컵, 팁) are in the
 *     lattice's own list;
 *   - a noun of one syllable no list has, written five times or more before two or more different tails;
 *   - a listed noun of two syllables that is not among those written often, written three times or more (복도, 협박).
 *
 * The lattice reads the text having learned nothing, so the list does not depend on the model there was before.
 */
export function seenWords(): string[] {
  learnWords([]);
  const hangul = (chars: string[]) => chars.every((char) => char >= "가" && char <= "힣");
  /** head → what is written after it → how often. */
  const unknown = new Map<string, Map<string, number>>(), one = new Map<string, Map<string, number>>(), listed = new Map<string, number>();
  const add = (table: Map<string, Map<string, number>>, head: string, tail: string) => {
    const tails = table.get(head) ?? new Map<string, number>();
    tails.set(tail, (tails.get(tail) ?? 0) + 1);
    table.set(head, tails);
  };
  /** Is `rest` what is written after a noun: particles, the copula, or 하다 and 되다 in one of their forms? */
  const tailOf = (head: string[], rest: string[]) => {
    const read = headOf([...(hasFinal(head[head.length - 1]) ? "수업" : "사과"), ...rest]);
    return read?.kind === "n" && read.joint === 2;
  };
  const unknownWords: string[][] = [];
  for (const source of sources) {
    if (!SEEN_IN.has(source.name)) continue;
    for (const sentence of source.sentences) {
      if (heldOut(sentence)) continue;
      for (const { chars } of writtenAs(sentence, 1, () => 0).runs) {
        if (chars.length < 2 || chars.length > 9 || !hangul(chars)) continue;
        const read = headOf(chars);
        if (!read) continue;
        if (read.kind === "n" && read.joint === 2 && isListedOnly(read.head)) listed.set(read.head, (listed.get(read.head) ?? 0) + 1);
        if (read.kind !== "u") continue;
        unknownWords.push(chars);
        if (chars.length <= 5 && tailOf(chars.slice(0, 1), chars.slice(1))) add(one, chars[0], chars.slice(1).join(""));
      }
    }
  }
  const total = (tails: Map<string, number>) => [...tails.values()].reduce((a, b) => a + b, 0);
  const ones = new Set([...one].filter(([, tails]) => tails.size >= 2 && total(tails) >= SEEN_ONE).map(([head]) => head));
  for (const chars of unknownWords) {
    if (ones.has(chars[0]) && one.get(chars[0])!.has(chars.slice(1).join(""))) continue;
    let joint = chars.length;
    for (let cut = 2; cut <= Math.min(5, chars.length - 1); cut++)
      if (tailOf(chars.slice(0, cut), chars.slice(cut))) {
        joint = cut;
        break;
      }
    if (joint > 5) continue;
    add(unknown, chars.slice(0, joint).join(""), chars.slice(joint).join(""));
  }
  return [...new Set([
    ...ones,
    ...[...unknown].filter(([, tails]) => total(tails) >= SEEN_UNLISTED).map(([head]) => head),
    ...[...listed].filter(([, count]) => count >= SEEN_LISTED).map(([head]) => head),
  ])].sort();
}
const SEEN_IN = new Set(["written", "conversation", "knowledge"]);
const SEEN_UNLISTED = 2, SEEN_ONE = 5, SEEN_LISTED = 3;

/**
 * How often the training text (every source, without its held-out sentences) writes each noun and each verb or
 * adjective stem the lattice reads its words by, once the words above are told to it: scripts/train-spacing.ts has the
 * lattice forget a word the less often the more the text writes it.
 */
export function headCounts(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const source of sources)
    for (const sentence of source.sentences) {
      if (heldOut(sentence)) continue;
      for (const { chars } of writtenAs(sentence, 1, () => 0).runs) {
        const read = chars.length <= 12 ? headOf(chars) : undefined;
        if (read && (read.kind === "n" || read.kind === "v")) counts.set(read.head, (counts.get(read.head) ?? 0) + 1);
      }
    }
  return counts;
}
