/**
 * 육하원칙: a sentence laid out as who, when, where, what, how and why.
 *
 * Nothing is reworded. Every value is a piece of the sentence exactly as it
 * was written, particles included, so the layout can be checked against the
 * sentence at a glance; a part the sentence does not state stays empty.
 */
import { mainTime, timesIn } from "./dates";
import { finalOf } from "./hangul";
import type { InTalk } from "./labels";
import { LOCATION_SUFFIX } from "./lexicon";
import { chatLine } from "./chat";
import { isChatLine, findMentions, type Mention, type MentionContext } from "./mentions";
import { quotedVerb, tokenize, type Eojeol } from "./text";
import { THINGS } from "./things";
import { isVerbalWord } from "./vocabulary";

export type SixW = {
  /** 누가 */
  who: string | null;
  /** 누구에게: the person the act was directed at, when the sentence names one. */
  whom: string | null;
  /** 언제 */
  when: string | null;
  /** 어디서 */
  where: string | null;
  /** 무엇을: each object of the sentence, as written. */
  what: string[];
  /** 어떻게: what was done, as written. */
  how: string | null;
  /** 왜: the reason, when the sentence gives one. */
  why: string | null;
  /** Who did it, and whom it was done to, where the sentence leaves them out: worked out from what is told around it, never written in. */
  implied?: { who?: string; whom?: string; /** Who did it was not worked out, but told by the one who wrote the sentence when asked. */ told?: true };
};
/** The parts of a sentence that are laid out one by one. */
export type SixWPart = Exclude<keyof SixW, "implied">;

export const SIX_W_LABELS: Array<[SixWPart, string]> = [
  ["who", "누가"], ["whom", "누구에게"], ["when", "언제"], ["where", "어디서"], ["what", "무엇을"], ["how", "어떻게"], ["why", "왜"],
];

const DAY_PART_ALONE = /^(?:오전|오후|새벽|아침|점심|낮|저녁|밤)$/;
/** Whether a word tells the time, so it is not taken for part of a place or an object. */
export const tellsTime = (word: string) => timesIn(word).length > 0 || DAY_PART_ALONE.test(word) || /^[월화수목금토일]요일$/.test(word);

/** Endings that mark a reason. -아서/-어서 is left out: it joins steps as often as it gives a cause. */
const REASON_END =
  /(?:때문에|때문이라|때문|탓에|탓으로|바람에|덕분에|이유로|(?:으)?려고|위해서?|느라고?|(?:으)?니까|길래)$/;

const SKIP_BEFORE_OBJECT = /^(?:다시|계속|직접|먼저|바로|이미|아직|또|다|잘|안|못|더|같이|함께|매우|너무|정말|진짜|그냥|갑자기|결국|자주|가끔|몰래|일부러|억지로|강제로)$/;

type Relation = {
  actor: string; target: string | null; action: string;
  /** Where the act stands in the sentence and the clauses that tell it, and who of its people the sentence leaves out (relations.ts). */
  actionAt?: number; clause?: { start: number; end: number }; actorImplied?: boolean; actorTold?: boolean; targetImplied?: boolean;
  /** Of a message of a conversation: how it is known who of its two did it. */
  actorInTalk?: InTalk; targetInTalk?: InTalk;
};
type Span = { start: number; end: number };

const NUMBER = /^\d[\d,.]*(?:[십백천만억]+)?$/;
const inside = (span: Span | null, position: number) => !!span && position >= span.start && position < span.end;

/** Each object of the sentence with the words that belong to it: "해당 사실을", "행사 제작 계약을", "30만 원을". */
function objects(sentence: string, tokens: Eojeol[], mentions: Mention[], skip: Span | null, clause?: Span) {
  const people = new Set(mentions.map((mention) => mention.start));
  const found: string[] = [];
  tokens.forEach((token, index) => {
    if (token.role !== "object" || inside(skip, token.start) || (clause && !inside(clause, token.start))) return;
    if (people.has(token.start) || mentions.some((m) => m.start >= token.start && m.end <= token.end)) return;
    let first = index;
    while (first > 0 && index - first < 3) {
      const before = tokens[first - 1];
      const plain = !before.josa && !before.role && !isVerbalWord(before.text) && !SKIP_BEFORE_OBJECT.test(before.text) && !tellsTime(before.text);
      if (people.has(before.start) || inside(skip, before.start) || !(plain || NUMBER.test(before.text))) break;
      first--;
    }
    found.push(sentence.slice(tokens[first].start, token.end));
  });
  return found;
}

const AT = /^에서(?:는|도)?$/;

/** The place with the word in front that narrows it: "회사 회의실", "학교 복도", "집 앞". */
function place(sentence: string, tokens: Eojeol[], mentions: Mention[], location: string | null) {
  const person = (token: Eojeol) => mentions.some((m) => m.start >= token.start && m.end <= token.end);
  let named = LOCATION_SUFFIX.exec(sentence)?.[1]?.trim() || location;
  let from = named ? sentence.indexOf(named) : -1;
  // "집 앞에서": the word marked with 에서 is where it happened even when it is not a place name the engine lists.
  const marked = tokens.find((token) => AT.test(token.josa) && token.stem.length > 0 && !person(token) && !tellsTime(token.stem));
  if (marked && (from < 0 || !named || from + named.length < marked.start + marked.stem.length)) {
    const narrower = named && from >= 0 && from + named.length <= marked.start ? from : marked.start;
    // "집 앞에서" keeps "집" when the listed place stands right in front of the marked word.
    const adjacent = narrower < marked.start && !sentence.slice(narrower + (named?.length ?? 0), marked.start).trim();
    from = adjacent ? narrower : marked.start;
    named = sentence.slice(from, marked.start + marked.stem.length);
  }
  if (!named || from < 0) return null;
  const index = tokens.findIndex((token) => token.start <= from && from < token.end);
  const before = tokens[index - 1];
  const narrows = before && tokens[index].start === from && !before.josa && !before.role && !isVerbalWord(before.text) &&
    !tellsTime(before.text) && !NUMBER.test(before.text) && !person(before);
  return narrows ? sentence.slice(before.start, from + named.length) : named;
}

/** The clause that gives the reason, as a span of the sentence. */
function reason(tokens: Eojeol[], actorStart: number): Span | null {
  const end = tokens.findIndex((token) => REASON_END.test(token.text));
  if (end < 0) return null;
  // The reason starts after the actor when the actor comes first ("팀장이 늦었다는 이유로"), else with the
  // sentence ("이서연이 약속을 어겼기 때문에 김민수가"), past a leading date.
  let first = 0;
  const actor = tokens.findIndex((token) => token.start <= actorStart && actorStart < token.end);
  if (actor >= 0 && actor < end) first = actor + 1;
  else while (first < end && (tellsTime(tokens[first].text) || NUMBER.test(tokens[first].text))) first++;
  return first > end ? null : { start: tokens[first].start, end: tokens[end].end };
}

/** The time as it is written: the engine's reading of it, with the end of a range written after its start. */
function timeOf(sentence: string, given: string | null) {
  const time = mainTime(sentence);
  return given && (!time || !time.text.includes(given)) ? given : (time?.text ?? null);
}

/** 제가, 내가: the word as it is written, where 제 or 내 alone would say whose something is. */
const asWritten = (tokens: Eojeol[], who: string | null) => (who && /^[제내]$/.test(who) ? tokens.find((token) => token.text === who + "가")?.text ?? who : who);

const trimmed = (text: string) => text.replace(/[\s.!?…"'”’」』]+$/, "");

/** No more of a sentence than this tells one act. */
const LONGEST_ACT = 60;

/**
 * The 육하원칙 of one sentence. `relations` is the engine's reading of who did what, the act that matters most first;
 * `timeText` and `location` are its readings of the time and the place. Each is used only if the sentence contains it.
 */
export function sixW(
  sentence: string,
  relations?: Relation | readonly Relation[] | null,
  given: { timeText?: string | null; location?: string | null } = {},
  context: MentionContext = {},
): SixW {
  const tokens = tokenize(sentence);
  const mentions = findMentions(sentence, tokens, context);
  const has = (piece: string | null | undefined) => (piece && sentence.includes(piece) ? piece : null);
  const subjects = mentions.filter((mention) => mention.role === "subject");
  const told: readonly Relation[] = !relations ? [] : "actor" in relations ? [relations] : relations;
  const located = told.filter((one) => one.actionAt !== undefined && one.clause && sentence.startsWith(one.action, one.actionAt));
  const laid = located.length ? ofActs(sentence, tokens, mentions, located, given) : null;
  if (laid) return laid;
  const relation = located.length ? undefined : told[0];
  // [박 팀장] [오후 3:15] 너 내일 안 나오면 죽는다: who sent it, to whom by the conversation it is of, and its words.
  const line = isChatLine(sentence, context) ? chatLine(sentence) : null, message = relation?.actorInTalk || relation?.targetInTalk ? relation : undefined;
  if (message || (line && !relation)) {
    const guess = { ...(message?.actorInTalk === "guess" ? { who: message.actor } : {}), ...(message?.targetInTalk === "guess" ? { whom: message.target! } : {}) };
    return {
      who: message ? (guess.who ? null : message.actor) : subjects[0]?.text ?? line!.speaker.text, whom: message && !guess.whom ? message.target : null,
      when: timeOf(sentence, has(given.timeText?.split(" · ")[0].trim())), where: has(given.location), what: [], how: has(message?.action) ?? (line ? trimmed(line.message.text) : null), why: null,
      ...(guess.who || guess.whom ? { implied: guess } : {}),
    };
  }

  let who = has(relation?.actor) ?? subjects[0]?.text ?? null;
  let whom = has(relation?.target) ?? (relation ? null : (mentions.find((m) => m.role === "dative" && m.text !== who)?.text ?? null));
  let how = has(relation?.action);
  let why = reason(tokens, who ? sentence.indexOf(who) : -1);

  // "이서연이 약속을 어겼기 때문에 김민수가 화를 냈다": the reason has its own subject, and the one who acted comes after it.
  const first = subjects[0];
  const main = why && first && first.start < why.end ? subjects.find((mention) => mention.start >= why!.end) : undefined;
  if (main && why) {
    why = reason(tokens, -1) ?? why;
    who = main.text;
    whom = mentions.find((m) => m.start >= main.end && m.role !== "subject" && m.text !== who)?.text ?? null;
    how = null;
  }
  // The relation's action runs to the end of the sentence, so it stands at its last occurrence: in "처음에는 돈을 안
  // 줬어요 나중에 박지훈이 저한테 줬어요" it is the second 줬어요, which nothing denies.
  let at = how ? sentence.lastIndexOf(how) : -1;
  if (!how || (why && at < why.end)) {
    // From the first predicate after the participants (and after the reason) to the end of the sentence.
    const from = Math.max(why?.end ?? 0, main?.end ?? 0, ...(main ? [] : mentions.map((mention) => mention.end)));
    // Not a verb quoted before a noun (해지된다는 통보를 받았어요): it tells what the noun holds, and the act comes after.
    const verb = tokens.find((token) => token.start >= from && !token.role && !quotedVerb(token.text) && isVerbalWord(token.text));
    if (verb) [how, at] = [trimmed(sentence.slice(verb.start)), verb.start];
  }
  // "받지 못했어요", "갚지는 않았다", "안 갚았어요": the verb and the word that denies it are written apart, and
  // both are the act. The 지 of 까지 ("어제까지 못 갚았어요") is a particle, not the ending of a long negation, and
  // after 지는 the 못 of 못생겼다 is not its auxiliary.
  const index = how ? tokens.findIndex((token) => token.start === at) : -1;
  const before = index > 0 ? tokens[index - 1] : null;
  const denying =
    !!before &&
    ((/(?<!까)지$/.test(before.text) && /^(?:않|못|말|아니)/.test(how)) ||
      (/(?<!까)(?:지[는도]|진)$/.test(before.text) && /^(?:않|못(?:했|하|해|합|한|할|함))/.test(how)) ||
      /^(?:안|못)$/.test(before.text));
  if (how && before && denying) how = trimmed(sentence.slice(before.start, at + how.length));
  const what = objects(sentence, tokens, mentions, why);
  // "로하 가방 던짐", "해솔 돈 안 갚음": the bare thing right before the act (or the word that denies it) is what was
  // done to, its 을/를 left out as people write in a chat.
  const head = how ? tokens.findIndex((token) => token.start === sentence.lastIndexOf(how!)) : -1;
  const thing = head > 0 ? tokens[head - 1] : undefined;
  if (thing && !thing.josa && THINGS.has(thing.text) && !mentions.some((m) => m.start >= thing.start && m.end <= thing.end) && !what.includes(thing.text))
    what.push(thing.text);
  return {
    who: asWritten(tokens, who), whom,
    when: timeOf(sentence, has(given.timeText?.split(" · ")[0].trim())),
    where: place(sentence, tokens, mentions, has(given.location)),
    what,
    how,
    why: why ? sentence.slice(why.start, why.end) : null,
  };
}

/**
 * The layout where the engine told the acts of the sentence apart: the one that matters most, with the people of its own
 * clause. Nothing, if the only acts it told of are the reason of what the sentence goes on to tell.
 */
function ofActs(sentence: string, tokens: Eojeol[], mentions: Mention[], acts: readonly Relation[], given: { timeText?: string | null; location?: string | null }): SixW | null {
  const has = (piece: string | null | undefined) => (piece && sentence.includes(piece) ? piece : null);
  // An act told as the reason of another (약속을 어겼기 때문에) answers why; what was done is the other.
  let why = reason(tokens, -1);
  // 돈을 안 갚았기 때문이에요: a sentence that tells nothing but the reason.
  if (why && !tokens.some((token) => token.start >= why!.end && isVerbalWord(token.text))) why = null;
  const act = acts.find((one) => !why || one.actionAt! >= why.end);
  if (!act) return null;
  // After the one who did it, when the sentence names them first: 팀장이 늦었다는 이유로 소리를 질렀다.
  if (why && !act.actorImplied) {
    const own = sentence.indexOf(act.actor, act.clause!.start);
    why = reason(tokens, own >= 0 ? own : sentence.indexOf(act.actor)) ?? why;
  }
  // 돈을 못 받았어요 나중에 김민수가 줬어요, with no full stop between them: what comes after is a sentence of its own.
  const own = trimmed(sentence.slice(act.actionAt!, act.clause!.end));
  const rest = /(?:[요다죠음함임]|[가-힣]어)$/.test(own) && (!own.endsWith("어") || finalOf(own.at(-2)!) === "ㅆ") ? own : trimmed(sentence.slice(act.actionAt!));
  const what = objects(sentence, tokens, mentions, why, act.clause);
  const first = tokens.findIndex((token) => token.start === act.actionAt), thing = first > 0 ? tokens[first - 1] : undefined;
  // "로하 가방 던짐", "해솔 돈 안 갚음": the bare thing right before the act, its 을/를 left out as people write in a chat.
  if (thing && !thing.josa && THINGS.has(thing.text) && !mentions.some((m) => m.start >= thing.start && m.end <= thing.end) && !what.includes(thing.text)) what.push(thing.text);
  const implied = { ...(act.actorImplied ? { who: act.actor } : {}), ...(act.actorTold ? { told: true as const } : {}), ...(act.target && act.targetImplied ? { whom: act.target } : {}) };
  return {
    who: act.actorImplied ? null : asWritten(tokens, has(act.actor)),
    whom: act.targetImplied ? null : has(act.target),
    when: timeOf(sentence, has(given.timeText?.split(" · ")[0].trim())),
    where: place(sentence, tokens, mentions, has(given.location)),
    what,
    how: rest.length <= LONGEST_ACT ? rest : trimmed(act.action),
    why: why ? sentence.slice(why.start, why.end) : null,
    ...(implied.who || implied.whom ? { implied } : {}),
  };
}
