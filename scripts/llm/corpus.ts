/**
 * Builds the conversations the model is trained on.
 *
 * Nothing here is downloaded: every conversation is expanded from the
 * knowledge sentences and dialogue patterns written in this repository. A
 * conversation is one of:
 *   know       a question answered with the sentences of a knowledge passage
 *   more       "tell me more" after such an answer
 *   follow     a short question about another side of the situation just discussed ("그럼 증거는요?")
 *   chat       greetings, thanks, questions about the assistant, small talk
 *   feel       a feeling, with or without what it is about
 *   outside    something the assistant cannot help with, declined honestly
 *   statement  something that happened, told outside the record-keeping flow
 *   name       the user's name, told and asked back later in the conversation
 *   tool       a date or amount question, answered with a computed sentence
 *
 * Ways of asking are split before anything is generated: about one pattern in
 * eight, and one topic in seven, is kept out of training and used only to
 * measure the model on wording it has not seen.
 */
import { readFileSync } from "node:fs";
import {
  CAUSES, FEELINGS, GIVEN_NAMES, GOOD_NEWS, INTENTS, MORE_ASKS, NAME_ASK, NAME_GREET, NAME_RECALL, NAME_TELL, NAME_UNKNOWN,
  OUTSIDE, STATEMENT_REPLIES, SURNAMES, TOLLS, TOOL_ASKS,
} from "../../ai/llm/dialogue";
import { ASPECTS, CONCEPTS, GUIDES, SITUATIONS, asksOf, clausesOf, nounsOf, type Aspect } from "../../src/domain/ai/llm/knowledge";
import { expand, type Values } from "../../src/domain/ai/llm/pattern";
import { CLOSERS, EXHAUSTED, MORE_OFFER, OPENERS, type PassageKind } from "../../src/domain/ai/llm/phrases";
import type { Exchange, Prompt } from "../../src/domain/ai/llm/prompt";
import { FOLLOW, KNOW, MORE, type Router } from "../../src/domain/ai/llm/router";
import { addDays, dateLabel, parseDay, runTool } from "../../src/domain/ai/llm/tools";

// Read when a script runs, not imported: ai/data is left out of the deployed app (.vercelignore), and the app's
// type check covers every .ts file, this one included.
const supervision = JSON.parse(readFileSync(new URL("../../ai/data/chat-supervision.json", import.meta.url), "utf8")) as {
  relation: Record<string, string[]>;
  event: Record<string, string[]>;
};

/** "all" uses every pattern and topic; it is only for the short final pass after the model has been measured. */
export type Split = "train" | "valid" | "all";
export type Family = "know" | "more" | "follow" | "chat" | "feel" | "outside" | "statement" | "name" | "tool";
export type Sample = {
  family: Family;
  /** What the reply should be about: a knowledge id, an intent id, a tool kind. */
  key: string;
  prompt: Prompt;
  reply: string;
  /** The reply quotes a passage of the prompt. Such replies begin with a mark the model learns to write. */
  grounded?: boolean;
  /** What the router made of the message; the model is told this before it replies. */
  hint?: string;
  /** The reply before the message quoted a knowledge passage; the router is told this. */
  afterPassage?: boolean;
};

/** What the router should say a message is: a knowledge topic, or a kind of conversation. Null for computed answers, which need no router. */
export function labelOf(sample: Sample): string | null {
  switch (sample.family) {
    case "know": return sample.key.replace(/\.(do|evidence|help)$/, "");
    case "more": return MORE;
    case "follow": return FOLLOW;
    case "statement": return "say:statement";
    case "name": return sample.key === "tell" ? "name:tell" : "name:ask";
    case "tool": return null;
    default: return `${sample.family}:${sample.key}`;
  }
}

type Random = () => number;
const pick = <T,>(items: readonly T[], random: Random): T => items[Math.floor(random() * items.length)];

function hash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

type Parts = { train: string[]; valid: string[] };
/** Keep about one item in `one` out of training. The split depends only on the item's text. */
function partition(items: readonly string[], one = 8): Parts {
  const parts: Parts = { train: [], valid: [] };
  for (const item of items) parts[hash(item) % one === 0 ? "valid" : "train"].push(item);
  // Nothing may be left with no way of being asked in training.
  if (!parts.train.length && parts.valid.length) parts.train.push(parts.valid.pop()!);
  return parts;
}

// --- Questions about knowledge ------------------------------------------------

const FRAMES: Record<Aspect, string[]> = {
  do: [
    "$clause 어떻게 {해야 해요|해야 하나요|해야 돼요|해야 할까요|하면 좋을까요|하죠|해요}?",
    "$clause 뭐부터 {해야 해요|해야 하나요|하면 돼요|해야 할까요}?",
    "$clause {어쩌죠|어떡하죠|어떡해요|어쩌면 좋죠}?",
    "$clause 방법이 {없을까요|있을까요|있나요}?",
    "$clause {도와주세요|도와줘|어떻게 대처해요|어떻게 대응해요}",
    "$noun{은|는} 어떻게 {대처|대응|해결}{해야 해요|해야 하나요|하면 돼요|하나요}?",
    "$noun {대처|대응|해결} {방법|법} {알려 주세요|알려줘|좀 알려 주세요}",
    "$noun {문제|일}{은|는} 어떻게 {해결해요|풀어야 하나요|해야 해요}?",
    "$noun 때문에 {고민이에요|걱정이에요}. 어떻게 해야 {해요|할까요}?",
    "$clause 할 수 있는 게 {있을까요|뭐가 있어요|있나요}?",
    "$clause 이럴 땐 어떻게 {해요|하나요}?",
    "$noun 대처법이 궁금{해요|합니다}",
    "$clause 어떻게 하면 {돼요|되나요|될까요|좋아요}?",
    "$clause 저는 뭘 해야 {해요|하죠|하나요}?",
    "$clause 어떻게 {대처|대응}하면 {돼요|좋을까요}?",
    "$clause 지금 뭘 {하면 돼요|해야 하죠|할 수 있죠}?",
    "$clause 해결 방법 좀 {알려 주세요|알려줘}",
    "$clause 조언 좀 {해 주세요|부탁드려요}",
    "$clause 너무 막막해요. 어떻게 {해요|하죠}?",
    "$clause 어떻게 해결{해요|하죠|할 수 있어요}?",
    "$noun 어떻게 {해결해요|대처해요|대응하죠}?",
    "$noun 겪고 있는데 어떻게 해야 {해요|할까요}?",
    "$noun 문제로 {고민 중이에요|힘들어요}. {방법|해결책}이 있을까요?",
    "$clause 먼저 뭘 해야 {돼요|하죠}?",
    "$clause 대처 방법이 궁금해요",
    "$clause 대처 방법을 알려 {주세요|줘}",
    "$clause 뭘 어떻게 해야 할지 모르겠어요",
    "$clause 어디서부터 손대야 {해요|하죠}?",
  ],
  evidence: [
    "$noun {증거|자료|증빙}{은|는} {뭘|무엇을|어떤 걸} {모아야|챙겨야|준비해야|남겨야} {해요|하나요|돼요|할까요}?",
    "$clause {어떤|무슨} {증거|자료}{이|가} {필요해요|필요한가요|있어야 해요|도움이 돼요}?",
    "$noun {증거|자료} {수집|모으는|챙기는} {방법|법} {알려 주세요|알려줘|좀 알려 주세요}",
    "$clause {뭘|무엇을} {남겨|기록해|모아|챙겨} {둬야|두어야|놔야} {해요|하나요|할까요}?",
    "$noun{을|를} {입증|증명}하려면 {뭐가|무엇이|어떤 자료가} {필요해요|있어야 해요|필요한가요}?",
    "$clause 증거는 {어떻게|뭘} {모아요|모으나요|남겨요|준비해요}?",
    "$noun 증거가 될 만한 게 {뭐예요|뭐가 있어요|있을까요}?",
    "$clause {증거|자료}{을|를} 어떻게 {확보해요|남겨요|모아야 해요}?",
    "$noun 증거 {뭐가 필요해요|뭐 챙겨야 돼요|어떻게 모아요}?",
    "$clause 증거로 뭘 내야 {해요|하나요}?",
    "$clause 증거가 {될 만한 게|되는 게} {뭐예요|뭐가 있어요}?",
    "$clause 어떤 걸 {모아 둬야|챙겨 놔야|보관해야} {해요|하죠}?",
    "$noun 증거 {수집은|모으기는} 어떻게 {해요|하죠}?",
    "$noun 증거로 {뭘|무엇을} {내야|준비해야|갖고 있어야} {해요|하나요}?",
    "$clause 나중을 위해 뭘 남겨 놔야 {해요|할까요}?",
    "$noun 입증 자료는 {뭐가 있어요|뭘 준비해요}?",
    "$clause 필요한 {서류|자료|증거}{이|가} {뭐예요|뭔가요}?",
    "$noun 관련 {자료|증거}{은|는} 어떻게 {모아요|챙겨요}?",
    "$clause 증거 자료를 {알려 주세요|좀 알려줘}",
    "$clause 증거가 필요하다는데 뭘 챙겨요?",
    "$noun 증빙은 뭐가 필요{해요|한가요}?",
    "$clause 증명하려면 뭐가 있어야 {돼요|해요}?",
    "$clause 뭘 모아 둬야 {돼요|해요|할까요}?",
    "$noun 증거로 뭘 모아 둬야 {하나요|해요|돼요}?",
  ],
  help: [
    "$clause 어디에 {도움을 요청해요|신고해요|상담받아요|물어봐야 해요|연락해야 해요|알려야 해요}?",
    "$noun {상담|신고}{은|는} 어디서 {해요|하나요|받아요|받나요}?",
    "$noun {도움받을|상담받을|신고할} 곳이 {어디예요|있어요|있나요}?",
    "$noun {도움받을|상담받을|신고할} 곳 {알려 주세요|알려줘|좀 알려 주세요}",
    "$clause 어디로 {연락|신고|전화}해야 {해요|하나요|돼요}?",
    "$clause {누구에게|어디에} {말해야|알려야|도움을 청해야} {해요|하나요|할까요}?",
    "$noun 관련해서 {어디에 문의해요|상담받을 수 있는 곳이 있나요|전화할 곳이 있나요}?",
    "$clause {상담 전화번호|신고 번호|연락할 곳} {알려 주세요|좀 알려 줘}",
    "$noun 어디에 신고{해요|하나요|해야 해요}?",
    "$clause 도와줄 기관이 {있어요|있나요|있을까요}?",
    "$clause 어디서 도움을 받을 수 {있어요|있나요|있죠}?",
    "$clause 도움받을 {곳|데}{이|가} {있어요|있나요|있을까요}?",
    "$clause 신고는 어디에 {해요|하나요|하죠}?",
    "$clause 상담은 어디서 {받아요|받나요|받죠}?",
    "$noun 신고 {전화번호|번호}{이|가} {뭐예요|어떻게 돼요}?",
    "$noun 상담 {기관|센터|전화} {알려 주세요|좀 알려줘}",
    "$noun 어디서 {상담받아요|도움받아요|신고해요}?",
    "$clause 어느 기관에 {문의|신고|상담}해야 {해요|하나요}?",
    "$clause 전화할 {곳|데} 좀 {알려 주세요|알려줘}",
    "$clause 도움을 요청할 {곳|데}{이|가} {어디예요|어디인가요}?",
    "$noun 도와주는 {곳|기관}{이|가} {있어요|있나요}?",
    "$noun 상담해 주는 {데|곳} {있어요|있나요|알려 주세요}?",
    "$noun 신고는 {어디다|어디로|어디에} {해요|하나요}?",
    "$clause 누구한테 {도움을 청해요|말해야 돼요|물어봐요}?",
  ],
};

/** Asked right after a situation was discussed, without naming it again. */
const FOLLOW_ASKS: Record<Aspect, string[]> = {
  do: [
    "{그럼 |그러면 |}뭐부터 {해요|해야 해요|하면 돼요|해야 하죠}?",
    "{그럼 |그러면 |}어떻게 {해야 해요|대처해요|하면 돼요|해야 하죠}?",
    "이제 뭘 해야 {해요|하죠|할까요}?",
    "{그럼 |}제가 할 일은{요|} {뭐예요|}?",
    "대처는 어떻게 {해요|하죠}?",
  ],
  evidence: [
    "{그럼 |그러면 |}증거는{요|}?",
    "{그럼 |그러면 |}증거는 {뭘|어떻게} {모아요|챙겨요|준비해요}?",
    "{그럼 |}자료는 뭘 {챙겨요|모아야 해요|준비해요}?",
    "{그럼 |}뭘 모아 둬야 {해요|하죠}?",
    "필요한 {증거|자료}는{요|} {뭐예요|}?",
    "증거는 뭐가 필요해요?",
  ],
  help: [
    "{그럼 |그러면 |}어디에 {신고해요|연락해요|물어봐요|말해요}?",
    "{그럼 |}{상담|신고}은 어디서 {해요|받아요}?",
    "도움받을 곳은{요|}?",
    "{그럼 |}어디로 전화해요?",
    "상담받을 {데|곳}{이|가} {있어요|있나요}?",
    "신고는 어디에 해요?",
  ],
};

const CONCEPT_FRAMES = [
  "$term{이|가} {뭐예요|뭐야|뭔가요|뭐죠|무엇인가요}?",
  "$term{이|가} {뭔지|무엇인지} {알려 주세요|궁금해요|모르겠어요|설명해 주세요}",
  "$term{이란|란} {뭐예요|무엇인가요|뭔가요}?",
  "$term{에 대해|에 관해} {알려 주세요|알려줘|설명해 주세요|설명해 줘}",
  "$term {설명해 주세요|설명해 줘|알려 주세요|좀 알려 줘}",
  "$term {뜻이|의미가} {뭐예요|뭔가요}?",
  "$term{은|는} {어떤 거예요|어떻게 하는 거예요|뭐 하는 거예요|어떤 제도예요}?",
  "{혹시 |}$term{이|가} {뭔지|무엇인지} {알아요|아세요|알려 줄 수 있어요}?",
  "$term{이|가} 뭔지 잘 모르겠어요",
  "$term 그게 {뭐예요|뭔가요}?",
  "$term{이|가} 뭔지 {쉽게 |간단히 |}{설명해 주세요|알려 주세요}",
  "$term {뭐예요|뭔가요|뭐죠}?",
  "$term{이라는|라는} {게|것이} {뭐예요|뭔가요}?",
  "$term{이라고|라고} 들었는데 {그게 |}{뭐예요|뭔가요}?",
  "$term {하라는데|하라던데|알아보라는데} {그게 |}뭐예요?",
  "$term 개념 좀 {알려 주세요|설명해 줘}",
  "$term{은|는} {뭐 하는|어떤} {절차|제도|것}{이에요|예요}?",
  "$term{이|가} 정확히 {뭐예요|뭔가요}?",
];

type Entry = {
  id: string;
  kind: PassageKind;
  body: string[];
  /** Other passages of the same situation, in the order "tell me more" walks them. */
  next: string[];
  asks: Parts;
  values: Values;
};

function entries(): Entry[] {
  const out: Entry[] = [];
  const frames = Object.fromEntries(ASPECTS.map((aspect) => [aspect, partition(FRAMES[aspect])])) as Record<Aspect, Parts>;
  for (const s of SITUATIONS)
    for (const aspect of ASPECTS) {
      const at = ASPECTS.indexOf(aspect);
      out.push({
        id: `${s.id}.${aspect}`, kind: aspect, body: s[aspect],
        next: [1, 2].map((step) => `${s.id}.${ASPECTS[(at + step) % ASPECTS.length]}`),
        asks: frames[aspect], values: { noun: nounsOf(s), clause: clausesOf(s) },
      });
    }
  const conceptFrames = partition(CONCEPT_FRAMES);
  for (const c of CONCEPTS) {
    const own = partition(asksOf(c));
    out.push({
      id: c.id, kind: "concept", body: c.body, next: [],
      asks: { train: [...conceptFrames.train, ...own.train, ...own.train], valid: [...conceptFrames.valid, ...own.valid] },
      values: { term: c.term },
    });
  }
  for (const g of GUIDES) out.push({ id: g.id, kind: "guide", body: g.body, next: [], asks: partition(asksOf(g)), values: {} });
  return out;
}

/** A knowledge answer: the passage as written, optionally opened and closed. */
export function knowledgeReply(kind: PassageKind, body: string[], random: Random, hasMore: boolean) {
  const parts: string[] = [];
  const openers = OPENERS[kind];
  if (openers.length && random() < (kind === "concept" ? 0.15 : 0.3)) parts.push(pick(openers, random));
  parts.push(...body);
  if (random() < 0.4) parts.push(hasMore && random() < 0.4 ? MORE_OFFER : pick(CLOSERS, random));
  return parts.join(" ");
}

// --- Free conversation ------------------------------------------------------

const FILLERS = ["안녕하세요. ", "혹시 ", "저기 ", "근데 ", "그런데 ", "음 ", "아 ", "저 ", "저기요, ", "궁금한 게 있는데 ", "하나만 물어볼게요. "];

/** The ways people type: a filler in front, missing punctuation, a dropped space. */
function noise(text: string, random: Random) {
  let out = text;
  if (random() < 0.1 && out.length > 6) out = pick(FILLERS, random) + out;
  const roll = random();
  if (roll < 0.25) out = out.replace(/[.?!]+$/, "");
  else if (roll < 0.28) out = out.replace(/\?$/, "??");
  else if (roll < 0.31) out = out.replace(/[.?!]+$/, "") + pick(["ㅠㅠ", "ㅜㅜ", "…", "..", "요"], random).replace(/^요$/, "");
  if (random() < 0.08) {
    const spaces = [...out.matchAll(/ /g)].map((m) => m.index!);
    if (spaces.length) {
      const at = pick(spaces, random);
      out = out.slice(0, at) + out.slice(at + 1);
    }
  }
  return out.trim() || text;
}

const STATEMENTS = partition(
  [...Object.values(supervision.relation), ...Object.values(supervision.event)].flat(),
);

function randomName(random: Random) {
  const roll = random();
  if (roll < 0.15) {
    // Any syllables at all, so the model also copies names it could never have memorised.
    const length = random() < 0.5 ? 2 : 3;
    return Array.from({ length }, () => String.fromCharCode(0xac00 + Math.floor(random() * 11172))).join("");
  }
  const given = pick(GIVEN_NAMES, random);
  return roll < 0.35 ? given : pick([...SURNAMES], random) + given;
}

function randomAmount(random: Random) {
  const roll = random();
  const man = pick([1, 2, 3, 5, 7, 10, 12, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 100, 120, 150, 200, 250, 300, 500, 1000, 1500, 3000], random);
  if (roll < 0.5) return `${man}만 원`;
  if (roll < 0.65) return `${man}만원`;
  if (roll < 0.75) return `${(man * 10000).toLocaleString("en-US")}원`;
  if (roll < 0.85) return `${man}만 ${pick([1, 2, 3, 5, 8], random)}천 원`;
  if (roll < 0.93) return `${pick([3, 5, 8, 9], random)}천 원`;
  return `${pick([1, 2, 3], random)}억 원`;
}

// --- The generator ----------------------------------------------------------

/**
 * `router` is the router trained without the held-out patterns. With it, each
 * conversation carries what the app would give the model: the router's reading
 * of the message as a hint, and for knowledge questions the passages it
 * proposes, its mistakes included.
 */
export function createCorpus(seed: number, router?: Router) {
  const all = entries();
  const byId = new Map(all.map((entry) => [entry.id, entry]));
  const intents = [...INTENTS, ...GOOD_NEWS];
  const feelings = FEELINGS.map((feeling) => ({ ...feeling, says: partition(feeling.say, 6) }));
  const causes = partition(CAUSES, 7);
  const outside = OUTSIDE.map((family) => ({ ...family, asks: partition(family.ask, 6), topicsBy: partition(family.topics, 7) }));
  const more = partition(MORE_ASKS.flatMap((pattern) => [pattern]));
  const followAsks = Object.fromEntries(ASPECTS.map((aspect) => [aspect, partition(FOLLOW_ASKS[aspect], 5)])) as Record<Aspect, Parts>;
  const nameTell = partition(NAME_TELL);
  const nameAsk = partition(NAME_ASK);
  const toolAsks = Object.fromEntries(Object.entries(TOOL_ASKS).map(([kind, asks]) => [kind, partition(asks)])) as Record<keyof typeof TOOL_ASKS, Parts>;

  const of = (parts: Parts, split: Split) => (split === "all" ? [...parts.train, ...parts.valid] : parts[split]);
  const from = (parts: Parts, split: Split) => (of(parts, split).length ? of(parts, split) : null);
  /** One free-conversation message in nine is kept out of training as a whole, whatever pattern wrote it. */
  const heldMessage = (text: string) => hash("message:" + text) % 9 === 0;

  function know(random: Random, split: Split, only?: Entry): Sample | null {
    const entry = only ?? pick(all, random);
    const asks = from(entry.asks, split);
    if (!asks) return null;
    const user = noise(expand(pick(asks, random), random, entry.values), random);
    const passages = [entry.body];
    // A second passage the reply must not use: what the router would also propose, another side of the same situation, or any passage.
    const proposed = router?.read(user).proposals.map((proposal) => proposal.id).filter((id) => id !== entry.id) ?? [];
    const roll = random();
    const other = proposed.length && roll < 0.8 ? byId.get(proposed[0]) : roll < 0.3 ? (entry.next.length && random() < 0.5 ? byId.get(pick(entry.next, random)) : pick(all, random)) : undefined;
    if (other && other.id !== entry.id) passages.splice(random() < 0.5 ? 0 : 1, 0, other.body);
    return { family: "know", key: entry.id, grounded: true, prompt: { history: [], passages, user }, reply: knowledgeReply(entry.kind, entry.body, random, entry.next.length > 0) };
  }

  function moreOf(random: Random, split: Split): Sample | null {
    const asks = from(more, split);
    const first = know(random, split === "all" ? "all" : "train");
    if (!asks || !first) return null;
    const entry = byId.get(first.key)!;
    const history: Exchange[] = [asExchange(first)];
    const user = noise(expand(pick(asks, random), random), random);
    if (!entry.next.length || random() < 0.15) return { family: "more", key: "exhausted", prompt: { history, passages: [], user }, reply: pick(EXHAUSTED, random) };
    const next = byId.get(entry.next[0])!;
    return { family: "more", key: next.id, grounded: true, prompt: { history, passages: [next.body], user }, reply: knowledgeReply(next.kind, next.body, random, true) };
  }

  function follow(random: Random, split: Split): Sample | null {
    const situations = all.filter((entry) => entry.next.length);
    const first = know(random, split === "all" ? "all" : "train", pick(situations, random));
    if (!first) return null;
    const target = byId.get(pick(byId.get(first.key)!.next, random))!;
    const asks = from(followAsks[target.kind as Aspect], split);
    if (!asks) return null;
    const user = noise(expand(pick(asks, random), random), random);
    const passages = [target.body];
    if (random() < 0.25) passages.splice(random() < 0.5 ? 0 : 1, 0, byId.get(first.key)!.body);
    return { family: "follow", key: target.id, grounded: true, prompt: { history: [asExchange(first)], passages, user }, reply: knowledgeReply(target.kind, target.body, random, true) };
  }

  function chat(random: Random, split: Split): Sample | null {
    const intent = pick(intents, random);
    const user = expand(pick(intent.ask, random), random);
    if (split !== "all" && heldMessage(user) !== (split === "valid")) return null;
    return { family: "chat", key: intent.id, prompt: { history: [], passages: [], user: noise(user, random) }, reply: expand(pick(intent.say, random), random) };
  }

  function feel(random: Random, split: Split): Sample | null {
    const feeling = pick(feelings, random);
    const says = from(feeling.says, split);
    const cause = random() < 0.5 ? pick(from(causes, split) ?? causes.train, random) : null;
    if (!says && !(split === "valid" && cause)) return null;
    const say = pick(says ?? feeling.says.train, random);
    const adverb = pick(["너무 ", "정말 ", "요즘 ", "진짜 ", "많이 ", "", ""], random);
    let user = cause ? `${cause} 때문에 ${adverb}${say}` : `${adverb}${say}`;
    // The feeling given as a reason: "억울해서 잠이 안 와요". Held out message by message, like free conversation.
    if (feeling.because.length && random() < 0.25) {
      const reasoned = `${pick(feeling.because, random)} ${pick(TOLLS, random)}`;
      if (split === "all" || heldMessage(reasoned) === (split === "valid")) user = cause ? `${cause} 때문에 ${reasoned}` : reasoned;
    }
    const rest = expand(pick(feeling.reply, random), random);
    const reply = `${cause ? cause + " 때문에 " : ""}${expand(feeling.reflect, random)}. ${rest}`;
    return { family: "feel", key: feeling.id, prompt: { history: [], passages: [], user: noise(user, random) }, reply };
  }

  function outsideOf(random: Random, split: Split): Sample | null {
    const family = pick(outside, random);
    // Unseen wording or an unseen topic both count as held out; training uses neither.
    const heldAsk = split === "valid" && random() < 0.5 && family.asks.valid.length > 0;
    const asks = split !== "valid" || heldAsk ? of(family.asks, split) : family.asks.train;
    const topics = split === "all" ? of(family.topicsBy, split) : split === "train" || heldAsk ? family.topicsBy.train : family.topicsBy.valid;
    if (!asks.length || !topics.length) return null;
    const user = noise(expand(pick(asks, random), random, { topic: pick(topics, random) }), random);
    return { family: "outside", key: family.id, prompt: { history: [], passages: [], user }, reply: expand(pick(family.say, random), random) };
  }

  function statement(random: Random, split: Split): Sample | null {
    const sentences = from(STATEMENTS, split);
    if (!sentences) return null;
    return { family: "statement", key: "statement", prompt: { history: [], passages: [], user: pick(sentences, random) }, reply: expand(pick(STATEMENT_REPLIES, random), random) };
  }

  function free(random: Random): Sample {
    for (;;) {
      const roll = random();
      const sample = roll < 0.45 ? chat(random, "train") : roll < 0.65 ? feel(random, "train") : roll < 0.85 ? outsideOf(random, "train") : know(random, "train");
      if (sample) return sample;
    }
  }
  /** Earlier exchanges whose reply quoted a knowledge passage. */
  const quoting = new WeakSet<Exchange>();
  const asExchange = (sample: Sample): Exchange => {
    const exchange = { user: sample.prompt.user, reply: sample.reply };
    if (sample.family === "know") quoting.add(exchange);
    return exchange;
  };

  function name(random: Random, split: Split): Sample | null {
    const person = randomName(random);
    const roll = random();
    if (roll < 0.35) {
      const asks = from(nameTell, split);
      if (!asks) return null;
      return { family: "name", key: "tell", prompt: { history: [], passages: [], user: noise(expand(pick(asks, random), random, { name: person }), random) }, reply: expand(pick(NAME_GREET, random), random, { name: person }) };
    }
    const asks = from(nameAsk, split);
    if (!asks) return null;
    const user = noise(expand(pick(asks, random), random), random);
    const between = Array.from({ length: Math.floor(random() * 3) }, () => asExchange(free(random)));
    if (roll < 0.85) {
      const told: Exchange = { user: expand(pick(nameTell.train, random), random, { name: person }), reply: expand(pick(NAME_GREET, random), random, { name: person }) };
      return { family: "name", key: "recall", prompt: { history: [told, ...between].slice(0, 3), passages: [], user }, reply: expand(pick(NAME_RECALL, random), random, { name: person }) };
    }
    return { family: "name", key: "unknown", prompt: { history: between, passages: [], user }, reply: expand(pick(NAME_UNKNOWN, random), random) };
  }

  function tool(random: Random, split: Split): Sample | null {
    const kind = pick(Object.keys(TOOL_ASKS) as Array<keyof typeof TOOL_ASKS>, random);
    const asks = from(toolAsks[kind], split);
    if (!asks) return null;
    const today = addDays(parseDay("2024-01-01")!, Math.floor(random() * 2190));
    const iso = `${today.year}-${String(today.month).padStart(2, "0")}-${String(today.day).padStart(2, "0")}`;
    const offset = 1 + Math.floor(random() * 200);
    const other = addDays(today, kind === "until" ? offset : -offset);
    const written = random() < 0.7 ? `${other.month}월 ${other.day}일` : dateLabel(other);
    const unit = pick(["일", "일", "주", "개월", "달"], random);
    const values: Values = {
      date: written, unit, count: pick(["번", "달", "개월", "회", "명"], random),
      n: String(unit === "일" ? pick([3, 5, 7, 10, 14, 15, 20, 30, 45, 60, 90, 100], random) : 1 + Math.floor(random() * 11)),
    };
    // Two amounts in one question must be drawn separately.
    const pattern = pick(asks, random).replace(/\$amount/g, () => randomAmount(random));
    const user = expand(pattern, random, values);
    // A date written without its year is read in the reference year; skip the cases where that changes its meaning.
    if ((kind === "since" || kind === "until") && other.year !== today.year && !written.includes("년")) return null;
    const result = runTool(user, iso);
    if (!result || result.kind !== kind) return null;
    return { family: "tool", key: kind, grounded: true, prompt: { history: [], passages: [[result.sentence]], user: noise(user, random) }, reply: result.sentence };
  }

  const makers: Array<[Family, number, (random: Random, split: Split) => Sample | null]> = [
    ["know", 0.33, know], ["more", 0.04, moreOf], ["follow", 0.04, follow], ["chat", 0.2, chat], ["feel", 0.1, feel],
    ["outside", 0.17, outsideOf], ["statement", 0.02, statement], ["name", 0.05, name], ["tool", 0.05, tool],
  ];

  /** `count` conversations of one split. The same seed gives the same conversations. */
  function generate(count: number, split: Split, salt = 0): Sample[] {
    const random = mulberry(seed + salt + (split === "valid" ? 7919 : split === "all" ? 104729 : 0));
    const samples: Sample[] = [];
    let guard = 0;
    while (samples.length < count && guard++ < count * 50) {
      let roll = random();
      const maker = makers.find(([, share]) => (roll -= share) < 0)?.[2] ?? know;
      // A maker may decline (nothing held out for that draw); it is asked again so each kind keeps its share.
      let sample: Sample | null = null;
      for (let attempt = 0; attempt < 40 && !sample; attempt++) sample = maker(random, split);
      if (!sample) continue;
      // Earlier turns that have nothing to do with the question, as real conversations have.
      if (!sample.prompt.history.length && random() < 0.35) {
        const turns = random() < 0.7 ? 1 : 2;
        sample.prompt.history = Array.from({ length: turns }, () => asExchange(free(random)));
      }
      // What the app would know when the message arrives: whether the reply before it quoted a knowledge passage.
      const before = sample.prompt.history[sample.prompt.history.length - 1];
      sample.afterPassage = !!before && quoting.has(before);
      // The model is told what the router made of the message: usually right, sometimes not, as in the app.
      if (router) sample.hint = sample.family === "tool" ? KNOW : router.read(sample.prompt.user, { afterPassage: sample.afterPassage }).hint;
      samples.push(sample);
    }
    return samples;
  }

  /** Every reply sentence a person wrote for free conversation, by what it answers; for scoring replies. */
  function references() {
    const out = new Map<string, string[]>();
    const add = (key: string, pattern: string, values: Values = {}) => {
      const random = mulberry(hash(key + pattern));
      const list = out.get(key) ?? [];
      for (let i = 0; i < 12; i++) list.push(expand(pattern, random, values));
      out.set(key, [...new Set(list)]);
    };
    for (const intent of [...INTENTS, ...GOOD_NEWS]) for (const say of intent.say) add("chat:" + intent.id, say);
    for (const feeling of FEELINGS) for (const reply of feeling.reply) add("feel:" + feeling.id, `${feeling.reflect}. ${reply}`);
    for (const family of OUTSIDE) for (const say of family.say) add("outside:" + family.id, say);
    for (const reply of STATEMENT_REPLIES) add("statement:statement", reply);
    for (const reply of NAME_UNKNOWN) add("name:unknown", reply);
    out.set("more:exhausted", [...EXHAUSTED]);
    return out;
  }

  return { generate, entries: all, references };
}

function mulberry(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
