/**
 * How an act is worded on a card or a diagram edge: exactly as it was written.
 *
 * Nothing is conjugated back, shortened into a noun or summarised ("송금했다"
 * stays 송금했다, not 송금). The only choice made here is how much of the
 * sentence to show: the clause of the act without what the arrow, the time and
 * the amount beside it already say (6월에 민수가 저한테 소리를 질렀어요 → 소리를
 * 질렀어요), since "보냈어요" or "달라고 했어요" alone does not say what was
 * sent or asked for.
 */
import { timesIn } from "./dates";
import { finalOf } from "./hangul";
import { isKnownNoun } from "./lexicon";
import { tokenize } from "./text";
import { THINGS } from "./things";
import { isVerbalWord } from "./vocabulary";

const TRAILING = /[\s.!?…"'”’」』]+$/;
/** One verb, with the word that denies it when there is one: 보냈어요, 안 갚았어요, 갚지 않았어요, 갚지는 않았어요. */
const BARE_VERB = /^(?:(?:안|못)\s+\S+|\S+(?<!까)지\s+(?:않|못)\S*|\S+(?<!까)(?:지[는도]|진)\s+(?:않|못(?:했|하|해|합|한|할|함))\S*|\S+)$/;

type Worded = {
  action: string;
  quote: string;
  actor?: string | null;
  target?: string | null;
  amount?: string | null;
  /** Where the act stands in the quote, and the clauses that tell it (relations.ts). */
  actionAt?: number;
  clause?: { start: number; end: number };
  /** Told of whom it was done to, 남편한테 맞았어요, 민수가 저한테 빌려 갔어요: the arrow runs against the sentence. */
  turned?: boolean;
  /** 저랑 최유나를 때렸어요: who else did it or had it done, to whom another arrow runs. */
  beside?: string[];
};

/** 그래서, 근데: how the sentence goes on from the one before, not what was done. */
const JOINS = /^(?:그리고|그리구|그래서|그런데|근데|그러다|그러다가|그러나|그렇지만|하지만|그치만|그러자|그랬더니|그러더니|그러면서|그러고|그러니까|그니까|또한|따라서|다만|단)$/;
/** 제 휴대폰을, 민수의 가방을: whose it is belongs to the thing. */
const WHOSE = /^(?:제|내|저희|우리|네|니)$|의$/;
/** More of a clause than this is no caption. */
const MOST = 36;

/** 취한, 있던, 사려는: a verb that belongs to the noun after it. */
const modifies = ({ text, josa }: { text: string; josa: string }) => !josa && isVerbalWord(text) && (/(?:던|는)$/.test(text) || /[ㄴㄹ]/.test(finalOf(text)));
/** 걔가, 그 인간이: points at the one whose name stands right before it (해솔이 걔가, 김민수 그 인간이). */
const THAT_ONE = /^(?:걔|얘|쟤|갸|사람|인간|놈|새끼|자식|양반|작자|녀석|분|애|년)(?:이|가|은|는|을|를|도|한테|에게|랑|이랑|하고)?$/;
/** 모자를 쓴, 검은 옷을 입은, 노트북을 사려는: after an object, what a dictionary may take for a noun and its particle. */
const HAS_ON = /^(?:쓴|든|낀|맨|멘|찬|탄|한|본|산|판|준|입은|신은|받은|찾은|먹은|잡은|맡은|읽은)$|려(?:는|던)$/;
/** 취한, 있던, 다른, 같은 반의: a word that belongs to the noun after it. */
const describes = (word: { text: string; josa: string }) => /^(?:다른|같은|그|이|저|새|전|옛|모든|어떤|웬)$/.test(word.text) || modifies(word);

/** 이사하겠다고, 그만두라고, 갚아 달라고: what was said is told by the clause as much as its object is. */
const SAID = /(?:[다라냐자]|달라|대|래|재|냬)(?:고|구)(?:들)?(?:는|도|만|까지)?$/;
/** 때리고, 밀치면서, 준다더니: a clause ends here, and a caption that would be too long may. */
const CLOSES = /(?:고|고는|고서|며|면서|서|는데|은데|ㄴ데|지만|더니|다가)$/;

/** The clause of an act from the first word that tells more than who, when and how much. */
function clauseLabel({ quote, actor, target, amount, actionAt, clause, turned, beside: others = [] }: Worded, action: string): string | null {
  const at = actionAt!, end = at + action.length;
  const words = tokenize(quote).filter((word) => word.start >= clause!.start && word.end <= at);
  const spans = (piece: string | null | undefined) => {
    const out: Array<{ start: number; end: number }> = [];
    if (piece) for (let from = quote.indexOf(piece, clause!.start); from >= 0 && from < at; from = quote.indexOf(piece, from + piece.length)) out.push({ start: from, end: from + piece.length });
    return out;
  };
  const within = (word: { start: number; end: number }, list: Array<{ start: number; end: number }>) => list.some((span) => span.start < word.end && word.start < span.end);
  // 이모가 언니 때림, 언니가 이서연 씨 밀쳤어요: right before the act, with nothing of theirs between.
  const whom = BARE_VERB.test(action) ? words.at(/^(?:씨|님)$/.test(words.at(-1)?.text ?? "") ? -2 : -1) : undefined;
  // 다른 사람의 물건을, 우리 반 친구 돈을: whose it is, every word of it.
  const marked = (list: Array<{ start: number; end: number }>, bare: boolean) => list.filter((span) => {
    const last = words.find((word) => word.start < span.end && span.end <= word.end);
    return !last || !(WHOSE.test(last.text) || (bare && !last.josa && last !== whom));
  });
  const did = marked([...spans(actor), ...others.flatMap(spans)], false), had = marked(spans(target), true), paid = spans(amount), when = timesIn(quote);
  const notOnly = /(?:^|[^다라자냐는] )(?:게|것이|건|것은|거) ?아[니닌닙님녔닐]/.test(action);
  // A person marked as the one who did it or had it done; 엄마 지갑을 and 제 휴대폰을 keep whose it is.
  const isPerson = (word: (typeof words)[number]): boolean => {
    // 구하린 씨랑, 김 부장 님이.
    const before = words[words.indexOf(word) - 1];
    if (/^(?:씨|님|양|군)(?:은|는|이|가|을|를|도|만|한테|에게|께|께서|랑|이랑|하고|과|와)?$/.test(word.text) && before && (!before.josa || (before.josa.endsWith("나") && before.text.length === 3))) return isPerson(before);
    // 해솔이 걔가, 김민수 그 인간이.
    const that = /^[그이저]$/.test(before?.text ?? "") ? words[words.indexOf(before) - 1] : before;
    if (THAT_ONE.test(word.text) && that && (that.text === that.stem || that.text === `${that.stem}이`) && (within(that, did) || within(that, had))) return true;
    if (/^[그이저]$/.test(word.text) && before && THAT_ONE.test(words[words.indexOf(word) + 1]?.text ?? "") && (within(before, did) || within(before, had))) return true;
    // 저만 때린 게 아니에요: without 저만 it would say that no one was hit.
    return !WHOSE.test(word.text) && !(notOnly && /만$/.test(word.text)) && (within(word, did) || within(word, had));
  };
  // 남편한테 맞았어요: beside an arrow from 남편, 맞았어요 alone would say that 남편 was hit.
  const said = (word: (typeof words)[number]) => (!turned && isPerson(word)) || within(word, paid) || within(word, when) || JOINS.test(word.text);
  let first = 0;
  while (first < words.length && said(words[first])) first++;
  // 회의실에서 팀장이 내 보고서를, 사귀는 동안 남자친구가 제 카드로, 술에 취한 손님이 제 어깨를: from after the last person it
  // names, but with what comes before them when it is what was done or said (이사하겠다고 집주인에게 알렸어요).
  const past = turned ? words.findIndex(isPerson) : words.reduce((found, word, k) => (isPerson(word) ? k + 1 : found), 0);
  if (past > first) {
    // Not 노트북을 사려는 저에게 or 모자를 쓴 남자가, where it is of the clause that says who they are.
    const ofThem = (k: number) => !turned && !!words[k + 2] && (modifies(words[k + 1]) || HAS_ON.test(words[k + 1].text)) && isPerson(words[k + 2]);
    let told = words.findIndex((word, k) => k >= first && k < past && !isPerson(word) && !within(word, paid) && ((/^[을를]$/.test(word.josa) && !ofThem(k)) || SAID.test(word.text)));
    // 3학년 선배한테, 옆집 아저씨한테: with the words that say which one.
    if (told < 0 && turned) for (told = past; told > first && !words[told - 1].josa && !isVerbalWord(words[told - 1].text) && !said(words[told - 1]); ) told--;
    first = told < 0 ? past : told;
    while (first > 0 && told >= 0 && !said(words[first - 1]) && (WHOSE.test(words[first - 1].text) || describes(words[first - 1]))) first--;
    // 이서연 씨의 가방을 제가 봤어요: with the name before its title.
    if (first > 0 && /^(?:씨|님|양|군)의$/.test(words[first]?.text ?? "") && !words[first - 1].josa) first--;
    while (first < words.length && told < 0 && said(words[first])) first++;
  }
  // Too long for a caption: fewer of the clauses it goes on with, then fewer of the words before the act.
  const beside = words.length - 1;
  const kept = beside >= 0 && at - words[beside].end <= 1 && (/^[을를]$/.test(words[beside].josa) || SAID.test(words[beside].text)) ? beside : words.length;
  const ends = [end, ...tokenize(quote).filter((word) => word.start >= at && word.end < end && CLOSES.test(word.text)).map((word) => word.end).reverse()];
  for (const until of ends)
    for (let k = first; k <= Math.max(first, kept); k++) {
      if (k > first && (WHOSE.test(words[k - 1].text) || describes(words[k - 1]))) continue;
      const label = quote.slice(words[k]?.start ?? at, until);
      if (label.length <= MOST) return label;
    }
  return null;
}

/** The wording of a relation's act: a piece of its sentence, unchanged. */
export function relationLabel(relation: Worded): string {
  const action = relation.action.replace(TRAILING, "").trim();
  if (relation.clause && relation.actionAt !== undefined && relation.quote.startsWith(action, relation.actionAt)) {
    const label = clauseLabel(relation, action);
    if (label) return label;
  }
  // The action runs to the end of its sentence, so it stands at its last occurrence: in "문자를 보냈어요 그 뒤에
  // 박지훈이 저한테 사진을 보냈어요" it is the second 보냈어요, sent with 사진을.
  const at = relation.actionAt ?? relation.quote.lastIndexOf(action);
  if (at <= 0 || !BARE_VERB.test(action)) return action;
  const words = [...relation.quote.slice(0, at).matchAll(/\S+/g)];
  const object = words.at(-1);
  if (!object) return action;
  // "가방 던짐", "돈 안 갚음": in a message that leaves its particles out, the bare thing right before the act.
  if (THINGS.has(object[0]) && ![relation.actor, relation.target].some((name) => name && object[0].includes(name)))
    return relation.quote.slice(object.index!, at + action.length);
  // Only a plain object: not the person acted on, and not the amount, which is shown on its own.
  const noun = object[0].slice(0, -1);
  const taken = [relation.actor, relation.target].some((name) => name && noun.includes(name));
  // A one-syllable object is usually a pronoun (저를, 그를); keep it only when it is a known thing (돈을).
  const plain = /^[가-힣]{2,}[을를]$/.test(object[0]) || (/^[가-힣][을를]$/.test(object[0]) && isKnownNoun(noun));
  if (!plain || taken || (relation.amount && relation.amount.replace(/\s/g, "").endsWith(noun))) return action;
  const modifier = words.at(-2);
  const from = modifier && isKnownNoun(modifier[0]) ? modifier.index! : object.index!;
  return relation.quote.slice(from, at + action.length);
}

/** How a sentence tells of an act, in the words every view uses. Not whether it is so. */
export const TOLD_AS = { reported: "원문 진술", denied: "하지 않았다는 진술", uncertain: "전해 들음·불확실", planned: "앞일을 두고 한 말" } as const;

/** What marks whoever did it where no sentence says so, but the one who wrote the record did when asked. */
export const TOLD_BY_WRITER = "작성자가 알려 줌";
/** How a conversation shows who someone in a message of it is: they sent it, it went to them, it calls them so, or, in a room of several, it seems to have gone to them by what is said around it. */
export type InTalk = "sent" | "got" | "called" | "guess";
/** Whether someone a sentence does not name is only worked out, and not shown by the conversation it is of. */
export const workedOut = (implied: boolean | undefined, inTalk: InTalk | undefined) => (inTalk ? inTalk === "guess" : !!implied);
type Between = { actor: string; target: string | null; directed: boolean; actorImplied?: boolean; actorTold?: boolean; targetImplied?: boolean; actorIs?: string; targetIs?: string; actorInTalk?: InTalk; targetInTalk?: InTalk };
/** What marks someone a message does not name: the one it went to, or, where a message goes on over several lines, the one who sent it. */
const BY_TALK: Partial<Record<InTalk, string>> = { got: " (대화 상대)", sent: " (보낸 사람)" };
/** Who did it to whom, and what of it the sentence does not say itself: 남편 → 나 (추정), 걔 (채율 추정) → 저, 최유나 (작성자가 알려 줌) → 저, 박지훈 (대화 상대) → 나. */
export function relationPeople({ actor, target, directed, actorImplied, actorTold, targetImplied, actorIs, targetIs, actorInTalk, targetInTalk }: Between): string {
  // 제가, 내 가방: 제 or 내 by itself would say whose something is.
  const named = (name: string, implied?: boolean, is?: string, told?: boolean, inTalk?: InTalk) => (name === "제" ? "저" : name === "내" ? "나" : name) + (told ? ` (${TOLD_BY_WRITER})` : is ? ` (${is} 추정)` : workedOut(implied, inTalk) ? " (추정)" : implied && inTalk && name !== "나" ? BY_TALK[inTalk] ?? "" : "");
  return named(actor, actorImplied, actorIs, actorTold, actorInTalk) + (target ? (directed ? " → " : " ↔ ") + named(target, targetImplied, targetIs, false, targetInTalk) : "");
}
/**
 * 때리지 않았다고 했어요, 저는 안 때렸어요: someone says they did not do what they may be blamed for. Not 생활비를 안
 * 줘요 or 돈을 못 받았어요, which tell what was left undone.
 */
export function isDenial({ polarity, action, actor, kind }: { polarity: string; action: string; actor: string; kind: string }): boolean {
  if (polarity !== "denied") return false;
  return /(?:않|없|아니|못\s?|안\s?)[가-힣]*(?:[다라](?:고|구|면서|며|는|던데|더니|더라|네)|대(?:요|서|$))/.test(action) || (/^(?:저|나|제|내|본인|저희|우리)$/.test(actor) && /^(?:violence|threat)$/.test(kind));
}
/** The relation that stands for each sentence: the first of its relations, which is the one that matters most. */
export function mainRelations<T extends { candidateId: string }>(relations: Iterable<T> | null | undefined): Map<string, T> {
  const main = new Map<string, T>();
  for (const relation of relations ?? []) if (!main.has(relation.candidateId)) main.set(relation.candidateId, relation);
  return main;
}
