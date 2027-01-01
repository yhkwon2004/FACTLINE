/**
 * Who did what to whom, taken from the wording of one sentence.
 *
 * The classifier only names the kind of act. Direction, denial, hearsay and
 * plans come from grammar, and every reported span is a verbatim substring of
 * the sentence so the caller can verify it against the source.
 */
import type { SourceRelation } from "../services/RelationshipGraph";
import { classifyRelation } from "./classifiers";
import { conceptCounts, type Concept } from "./lexicon";
import { findMentions, isOwnerWord, isPersonWord, type Mention, type MentionContext } from "./mentions";
import { looksVerbal, tokenize, type Eojeol, type Sentence } from "./text";
import { isVerbalWord } from "./vocabulary";

export const RELATION_LABELS: Record<string, string> = {
  payment: "금전",
  violence: "신체접촉",
  threat: "위협",
  communication: "연락·대화",
  family: "가족",
  work: "소속·업무",
  other: "기타",
};

export const RELATION_MODEL = "이음 엔진 v2 · 자체 관계 분류기 + 조사 기반 역할 분석";

const UNIT = "(?:억|천만|백만|십만|만|천|백)";
/**
 * 5만원, 7만 원, 50,000원, 5만 5천원, 삼십만 원. A bare numeral before 원 (사원, 구원) is
 * not an amount. A number may follow a comma that separates fields ("이서연,300000원")
 * but not one that groups digits ("1,300,000원" is not read from its middle). Each alternative can match a run of digits or units in exactly one
 * way, so a long run without 원 fails in linear time instead of backtracking.
 */
export const AMOUNT_SOURCE =
  `(?<![\\d.])(?<!\\d,)\\d[\\d,.]*(?!\\d)(?:\\s*${UNIT})?(?:\\s*\\d[\\d,.]*(?!\\d)\\s*${UNIT})*\\s*원` +
  `|(?<![가-힣])(?:[일이삼사오육칠팔구]?[십백천만억]\\s*)+원`;
const AMOUNT = new RegExp(AMOUNT_SOURCE);

const DENIED = /지\s*않|지\s*못|아니|(?:^|\s)안\s|없었다|부인(?:했|하였|한다|하는|한\s)|하지\s*않|적(?:이|은|도)?\s*없|(?:^|\s)못\s/;
const HEARSAY = /전해\s*들|소문|전언|(?:[다라]고|(?:이야기|얘기|소식|말)(?:를|을)?)\s*들[었은으]|들은\s*바|(?:했|한)다더|(?:했|이)래요?(?:[\s.!?]|$)|[다라]던데/;
const UNCERTAIN = /같다|같았다|같아요|같습니다|듯|의혹|추정|모르|몰라|확인되지|했는지|인가요|\?/;
const PLANNED = /겠|예정|기로|달라|요청|부탁|할게|ㄹ게|을게|하려고|하자고/;
const SKIP_BEFORE_VERB = /^(?:다시|계속|직접|먼저|바로|이미|아직|또|다|잘|안|못|더|같이|함께|매우|너무|정말|진짜|그냥|갑자기|결국|자주|가끔|여러|몇|한|두|세|번|차례|세게|살짝|몰래|일부러|억지로|강제로|분명히|확실히|절대|전혀|별로)$/;

function isPredicate(token: Eojeol) {
  if (token.role && !looksVerbal(token.stem)) return false;
  if (SKIP_BEFORE_VERB.test(token.text)) return false;
  if (/^[\d,.]+/.test(token.text)) return false;
  // A word with a case particle is an argument unless its stem is itself conjugated.
  if (token.josa && /^(?:에서|으로|로|부터|까지|처럼|보다|마다|도|만)/.test(token.josa) && !looksVerbal(token.stem)) return false;
  return isVerbalWord(token.text);
}

/** Start of the action: the first predicate after the participants, or the last word. */
function actionStart(tokens: Eojeol[], boundary: number) {
  const after = tokens.filter((t) => t.start >= boundary);
  if (!after.length) return boundary;
  const index = after.findIndex(isPredicate);
  if (index < 0) return after[after.length - 1].start;
  // "계약을 맺었다", "약속을 했다": keep the object of a light verb with it.
  const verb = after[index];
  const before = after[index - 1];
  if (before && /^(?:맺|체결|했|하였|한|해|합|나눴|주고받|내렸|걸었)/.test(verb.text) && before.role === "object")
    return before.start;
  return verb.start;
}

function pick(mentions: Mention[], ...roles: Mention["role"][]) {
  for (const role of roles) {
    const found = mentions.find((m) => m.role === role);
    if (found) return found;
  }
  return undefined;
}

/** An apostrophe inside a word rather than a quote mark: It's, McDonald's. */
function apostrophe(text: string, i: number) {
  return /[A-Za-z0-9]/.test(text[i - 1] ?? "") && /[A-Za-z]/.test(text[i + 1] ?? "");
}

type QuoteState = { double: boolean; single: boolean; paired: number };
const isOpen = (state: QuoteState) => state.double || state.single || state.paired > 0;

/** Quote marks from `from` up to `to`, starting from `state`; `stopWhenClosed` ends at the first close. */
function scanQuotes(text: string, from: number, to: number, state: QuoteState, stopWhenClosed = false) {
  const next = { ...state };
  for (let i = from; i < to; i++) {
    const c = text[i];
    if ((c === "'" || c === "’" || c === "‘") && apostrophe(text, i)) continue;
    if (c === '"') next.double = !next.double;
    else if (c === "'") next.single = !next.single;
    else if ("“‘「『".includes(c)) next.paired++;
    else if ("”’」』".includes(c) && next.paired > 0) next.paired--;
    else continue;
    if (stopWhenClosed && !isOpen(next)) return next;
  }
  return next;
}

/**
 * Is the offset `at` of `text` inside a direct quote, where 제 and 내 are the quoted speaker's?
 * A quote may open in an earlier sentence of the same paragraph. Only a mark that is closed
 * later in the paragraph opens one: a stray mark (27", '24년, a forgotten close) with nothing
 * to close it is not a quote.
 */
function quoted(text: string, at: number) {
  const paragraph = Math.max(text.lastIndexOf("\n", at - 1), text.lastIndexOf("\r", at - 1)) + 1;
  const state = scanQuotes(text, paragraph, at, { double: false, single: false, paired: 0 });
  if (!isOpen(state)) return false;
  const ends = [text.indexOf("\n", at), text.indexOf("\r", at)].filter((i) => i >= 0);
  const end = ends.length ? Math.min(...ends) : text.length;
  return !isOpen(scanQuotes(text, at, end, state, true));
}

/** Places beside an owner. What stands there is not the owner's: 제 옆 사람, 제 앞 차, 제 집 앞 가게. */
const POSITION = /^(?:옆|앞|뒤|위|아래|밑|안|밖|근처|주변|쪽|건너편|맞은편)$/;
/** Where money goes to: 제 계좌로, 박지훈의 통장에. A card (제 카드로) is what paid, not where it went. */
const ACCOUNT = /^(?:계좌|통장|은행계좌)$/;
/**
 * Acts named as nouns. Such an act is its owner's doing, not something done to them: in
 * "김민수의 폭행을 신고했어요" or "김민수의 협박을 무시했어요" the speaker did nothing to 김민수.
 */
const ACT_NOUN =
  /^(?:폭행|구타|폭력|손찌검|발길질|몸싸움|행패|협박|위협|보복|공갈|폭언|욕|욕설|쌍욕|모욕|비하|조롱|막말|험담|뒷담화|뒷담|비난|비방|인신공격|성희롱|성추행|추행|희롱|괴롭힘|따돌림|왕따|갑질|횡포|갈취|절도|강탈|강요|스토킹|공격|학대|놀림)$/;
/** Talk whose owner is who it is about, whoever hears it: 박지훈의 험담, 제 뒷담화. */
const GOSSIP = /^(?:험담|뒷담화|뒷담)$/;
/** Saying or spreading it: 제 욕을 했어요, 하고 다녔어요, 박지훈의 험담을 퍼뜨렸어요. */
const SAID = /^(?:했|해요|합니|하고|하며|하면서|하는|하던|한다|해서|하다가|하더|퍼뜨|퍼트|늘어놓)/;
/**
 * Verbs of suffering an act, in forms that tell it as a fact: 김민수의 폭행을 당했어요, 협박을
 * 받았어요, 받지 않았어요, 폭언을 듣고, 괴롭힘에 시달렸어요. Not 받을 or 당할, which may not happen.
 */
const SUFFER = /^(?:당[했하한해]|받[았아고은는지]|들었|들은|들어야|듣[고지]|겪[었어고은지]|시달)/;
/**
 * Suffering a thing that is not an act noun: 사기를 당했어요, 주먹을 맞았어요, 매를 얻어맞고. Whole
 * forms, so 맞은편, 당해 연도 and 생일을 맞아 are not among them.
 */
const SUFFERED_THING = /^(?:당(?:했|하[고지며면는던다]|하였|한$|해(?:서|요|도|야)$|할$)|(?:얻어)?맞(?:았|고(?:서|는|도)?$|은$|을$))/;
/** Borrowed or collected from someone: 빌렸어요, 꿨어요, 수령했어요. */
const TAKEN_FROM = /^(?:빌렸|빌린|빌려서|빌릴|꿨|꾸었|꾼|수령)/;
/**
 * Words that carry on the verb before them rather than start another act: 받고 있어요, 당하고
 * 말았어요, 당해 왔어요, 받지 않았어요, 받아야 했어요, 받은 적이 있어요, 받는 중이에요. Whole
 * words for the short ones, so 해고, 수술 and 적금 are not among them.
 */
const AUXILIARY =
  /^(?:있|계시|계셨|왔|버렸|말았|봤|보았|두었|뒀|놓았|놨|싶|됐|했|없|않|못)|^(?:와|오고|말아|돼|해)(?:요|서|도|야|$)|^(?:수|것|거|적|듯|중|뿐)(?:[이가은는을를도만]|이[에었]|입니다|예요|야|$)/;

/** Handing over: 보냈어요, 넘겨 줬어요. A word with 받 after the verb is receiving (넘겨받았어요). */
const SENT_VERB = /^(?:보내|보냈|보낸|보낼|부치|부쳤|부친|건네|건넸|건넨|넘기|넘겼|넘긴|넘겨|빌려주|빌려줬|빌려준|빌려줄|돌려주|돌려줬|돌려준|돌려줄|돌려줘|갚)(?!받)/;
const SENT_NOUN = /^(?:송금|이체|입금)$/;
const DO_VERB = /^(?:했|해|하[고기니며면여였자지]|한(?:다|대|$)|할|함|됐|돼|되[고어었]|된|될)/;
/** 주다 as a whole word: 줬어요, 줘요, 준다; not 줘팼어요. */
const GIVE = /^(?:줬|주었|주겠|주려|주고|주면|준다|준대|줄게|줄래|줄|줍니|줘(?:요|서|도|야|라|$))/;
const RECEIVE = /^(?:송금|이체|입금|넘겨|건네|돌려|빌려|떼어)?받/;

/**
 * Does the verb at `index` hand something over ("out": 보냈어요, 송금했어요, 안 줬어요) or take it
 * in ("in": 넘겨받았어요, 송금 받았어요)? 주다 after another verb is an auxiliary ("부숴 주겠다").
 */
function transfer(tokens: Eojeol[], index: number): "out" | "in" | null {
  const token = tokens[index];
  if (!token) return null;
  const before = tokens[index - 1];
  const next = tokens[index + 1];
  if (RECEIVE.test(token.text)) return "in";
  if (next && /^받/.test(next.text) && (SENT_VERB.test(token.text) || SENT_NOUN.test(token.text))) return "in";
  if (SENT_VERB.test(token.text)) return "out";
  // 빌려 줬어요 written apart is lending, like 빌려줬어요.
  if (token.text === "빌려" && next && GIVE.test(next.text)) return "out";
  if (/^(?:송금|이체|입금)(?:했|해|하|한|할|함|됐|돼|되|된)/.test(token.text)) return "out";
  if (before && !before.josa && SENT_NOUN.test(before.text) && DO_VERB.test(token.text)) return "out";
  if (GIVE.test(token.text)) {
    if (!before || before.josa || SKIP_BEFORE_VERB.test(before.text) || SENT_VERB.test(before.text) || /^(?:빌려|돌려)$/.test(before.text))
      return "out";
  }
  return null;
}

/** The first predicate at or after `from`: the verb that governs the noun before it. */
function governingVerb(tokens: Eojeol[], from: number) {
  for (let i = from; i < tokens.length; i++) {
    if (transfer(tokens, i) || SUFFER.test(tokens[i].text) || SUFFERED_THING.test(tokens[i].text) || isPredicate(tokens[i])) return i;
  }
  return -1;
}

/**
 * Does the subject go on to do something else after the verb at `verb` (협박을 받고 돈을
 * 보냈어요, 폭행을 당하고 병원에 갔어요)? Auxiliaries chained to a verb (받고 있어요, 받은 적이
 * 있어요), the 받 of "송금 받았어요" and getting or suffering more (받았고 나머지는 못 받았어요)
 * do not count.
 */
function laterAct(tokens: Eojeol[], verb: number) {
  let chained = true;
  for (let i = verb + 1; i < tokens.length; i++) {
    const token = tokens[i];
    if (chained && (AUXILIARY.test(token.text) || (i === verb + 1 && /^받/.test(token.text)))) continue;
    const direction = transfer(tokens, i);
    chained = direction === "in" || SUFFER.test(token.text) || TAKEN_FROM.test(token.text);
    if (!chained && (direction || isPredicate(token))) return true;
  }
  return false;
}

/** Concepts of the verbs that carry each kind of act. */
const ACT_CONCEPTS: Record<string, Concept[]> = {
  violence: ["physical", "injury"],
  threat: ["threat", "insult", "rumor"],
  payment: ["money", "repay", "borrow", "take", "coerce"],
  communication: ["contact", "speech", "cyber"],
  work: ["work", "contract"],
};

type Owner = { mention: Mention; giver: boolean; verb: number };

/**
 * The owner of what the act was done to: 제 in "제 팔을 잡았어요", 박지훈 in "박지훈의 새
 * 휴대폰을 던졌어요", the owner of the account money went to ("제 계좌로 돈을 보냈어요"). Only
 * a person counts, and only through an object or that account (제 생각에, 회사의 돈을 do not).
 * A thing written with 에게 or 한테 is left out: with a passive verb it is who did it ("김민수의
 * 개에게 물렸어요"), and the verb's form does not tell. The owned noun is not itself a
 * participant: "제 동생을" is the target as it stands, and a person noun after the owner ("제
 * 손자를", "제 옆 사람에게") is not a thing. `giver` marks one from whom the subject got it: who
 * did an act named as a noun to the subject (김민수의 폭행을 당했어요), whose doing the subject
 * suffered (김민수의 주먹을 맞았어요) or whose thing the subject received (김민수의 전화를
 * 받았어요); `verb` is then the token of that verb.
 */
function owner(
  tokens: Eojeol[], names: Mention[], actor: Mention | undefined, context: MentionContext, kind: string,
  inQuote: (at: number) => boolean,
): Owner | undefined {
  // The index of the noun a possessor at `at` modifies, over at most two bare words (제 왼쪽
  // 팔을, 박지훈의 새 휴대폰을), or -1. Not the owner's: what a person in between owns ("제 친구
  // 가방을"), what only stands beside the owner ("제 옆 사람에게", "제 집 앞 가게를"), and a
  // record of what the owner did ("김민수의 협박 문자를", "폭행 장면을").
  const owned = (at: number) => {
    for (let i = at + 1; i < tokens.length && i <= at + 3; i++) {
      const token = tokens[i];
      if (names.some((m) => m.end > token.start && m.start < token.end)) return -1;
      if (token.josa) {
        if (isPersonWord(token.stem, context)) return -1;
        const destination = ACCOUNT.test(token.stem) && /^(?:으로|로|에)$/.test(token.josa);
        // An act one suffers in: "김민수의 괴롭힘에 시달렸어요".
        const sufferedIn = token.role === "locative" && ACT_NOUN.test(token.stem);
        return token.role === "object" || destination || sufferedIn ? i : -1;
      }
      if (POSITION.test(token.text) || ACT_NOUN.test(token.text) || isVerbalWord(token.text) || isPersonWord(token.text, context)) return -1;
    }
    return -1;
  };
  type Candidate = { mention: Mention; thing: number; verb: number; giver: boolean; destination: boolean; out: boolean };
  const candidates: Candidate[] = [];
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at];
    let found: Mention | undefined;
    if (token.role === "genitive") {
      // The mention may begin a word earlier: "이하은 씨의", "저희 아이의".
      found = names.find(
        (m) => m.role === "genitive" && m.kind === "person" && m.start >= (tokens[at - 1]?.start ?? token.start) && m.start < token.end,
      );
    } else if (isOwnerWord(tokens, at)) {
      found = { text: token.text, start: token.start, end: token.end, particle: "", role: "genitive", kind: "person", ambiguous: true, firstPerson: true };
    }
    if (!found || inQuote(found.start)) continue;
    const thing = owned(at);
    if (thing < 0) continue;
    if (actor && (found.text === actor.text || (found.firstPerson && actor.firstPerson))) continue;
    const noun = tokens[thing];
    const verb = governingVerb(tokens, thing + 1);
    const verbText = verb >= 0 ? tokens[verb].text : "";
    const direction = verb >= 0 ? transfer(tokens, verb) : null;
    const out = direction === "out";
    // Got from the owner, with nothing else done after it: 받았어요, not 받고 돈을 보냈어요.
    const final = verb >= 0 && !laterAct(tokens, verb);
    const base = { mention: found, thing, verb, giver: false, destination: false, out };
    if (ACT_NOUN.test(noun.stem)) {
      // Two readings make a relation. Talk said about its owner: "제 욕을 했어요", "박지훈의
      // 험담을 퍼뜨렸어요". And an act suffered from its owner as the last thing told: "김민수의
      // 폭행을 당했어요", "협박을 받았어요", "욕을 먹었어요" (not "협박을 받고 돈을 보냈어요", whose
      // act is the subject's). Anything else (신고했어요, 무시했어요, 피했어요) names no one the
      // subject acted on.
      const next = tokens.slice(thing + 1).find((t) => !SKIP_BEFORE_VERB.test(t.text));
      const talk = noun.stem === "욕" || GOSSIP.test(noun.stem);
      if (talk && noun.role === "object" && next && SAID.test(next.text)) candidates.push(base);
      else if (actor && final && !GOSSIP.test(noun.stem) && (SUFFER.test(verbText) || (noun.stem === "욕" && /^먹[었은고]/.test(verbText))))
        candidates.push({ ...base, giver: true });
      continue;
    }
    if (noun.role !== "object") {
      // An account counts only as where something was sent.
      if (out) candidates.push({ ...base, destination: true });
      continue;
    }
    // Suffered, whatever the noun: "김민수의 사기를 당했어요", "주먹을 맞았어요". It was the owner's
    // doing, never the subject's act on the owner, so it names the owner only as the last thing
    // told and as a fact (not 당할 뻔했어요, not 맞고 쓰러졌어요).
    if (SUFFERED_THING.test(verbText)) {
      if (actor && final && !/^(?:당할|맞을|얻어맞을)/.test(verbText)) candidates.push({ ...base, giver: true });
      continue;
    }
    // Received or borrowed from its owner: "김민수의 전화를 받았어요", "김민수가 제 돈을 넘겨받았어요",
    // "김민수가 제 돈을 빌렸어요".
    const got = direction === "in" || (verb >= 0 && TAKEN_FROM.test(tokens[verb].text));
    candidates.push(got && final ? { ...base, giver: true } : base);
  }
  // Handed over to someone else, the thing's owner is not who received it ("다른 사람에게 제 돈을 줬어요").
  const left = candidates.filter((c) => c.destination || !(c.out && tokens.some((t, j) => t.role === "dative" && j !== c.thing)));
  // Of several owners, those whose verb is the act come first ("제 가방을 던지고 김도현의 말을
  // 따랐어요" → 제). Among them, or else among all, the account money went to names who received it
  // ("박지훈의 계좌로 제 돈을 보냈어요" → 박지훈); otherwise the last one wins.
  const concepts = ACT_CONCEPTS[kind] ?? [];
  const acted = left.filter((c) => {
    if (c.verb < 0) return false;
    const counts = conceptCounts([tokens[c.verb].text], [tokens[c.verb].stem]);
    return concepts.some((concept) => counts.has(concept));
  });
  const pool = acted.length ? acted : left;
  const chosen = pool.filter((c) => c.destination).at(-1) ?? pool.at(-1);
  return chosen && { mention: chosen.mention, giver: chosen.giver, verb: chosen.verb };
}

export function extractRelations(text: string, sentences: Sentence[], context: MentionContext = {}): SourceRelation[] {
  const results: SourceRelation[] = [];
  sentences.slice(0, 90).forEach((source, index) => {
    const sentence = source.text;
    const tokens = tokenize(sentence);
    const names = findMentions(sentence, tokens, context);
    if (!names.length) return;
    const ranked = classifyRelation(sentence);
    const kind = ranked[0].label;
    const subjects = names.filter((m) => m.role === "subject");
    let actor: Mention | undefined = subjects[0];
    const others = names.filter((m) => m.role !== "subject" && (!actor || m.text !== actor.text));
    let target = pick(others, "dative", "source") ?? pick(others, "object", "comitative");
    // A target written as a possessor is new with `owner`; every other target keeps the rules below.
    const possessor = target ? undefined : owner(tokens, names, actor, context, kind, (at) => quoted(text, source.start + at));
    target ??= possessor?.mention;
    if (kind === "family" || kind === "work") target ??= pick(others, "genitive", "locative");
    const unique = [...new Map(names.map((m) => [m.text, m])).values()];
    if (kind === "family" && !target && unique.length === 2) {
      actor = names[0];
      target = names.find((m) => m.text !== actor!.text);
    }
    if (!actor) return;

    const boundary = Math.max(actor.through ?? actor.end, target?.through ?? target?.end ?? 0);
    let start = actionStart(tokens, boundary);
    // What was suffered or received starts at its verb, which may not read as one: 받고 있어요, 당해 왔어요.
    const got = possessor?.giver ? tokens[possessor.verb] : undefined;
    if (got && got.start >= boundary) start = Math.min(start, got.start);
    const action = sentence.slice(start).replace(/^[\s.!?]+|[\s.!?…"'”’」』]+$/g, "").slice(0, 60) || RELATION_LABELS[kind] + " 언급";
    // A contract made with someone has no direction, whether written with 와 or as theirs (제 집 전세 계약).
    const mutualContract =
      !!target && (target.role === "comitative" || !!possessor) && /^(?:계약(?:을)?\s*)?(?:맺|체결)/.test(action);

    let denied = DENIED.test(sentence);
    if (
      kind === "threat" &&
      /협박|위협/.test(action) &&
      !/(?:협박|위협)(?:하|을\s*하|를\s*하)?지\s*않|협박한\s*적.*없|위협한\s*적.*없/.test(action)
    )
      denied = false;
    const hearsay = HEARSAY.test(sentence);
    const uncertain = UNCERTAIN.test(sentence);
    const planned = PLANNED.test(action) && !denied;
    const polarity: SourceRelation["polarity"] =
      hearsay || subjects.length > 1 ? "uncertain" : denied ? "denied" : planned ? "planned" : uncertain ? "uncertain" : "reported";

    // Passive wording names the affected party first: 김민수에게 맞았어요. For a possessor the
    // wording of the rest of the sentence does not tell (제 가방을 던져서 황당했어요), so only what
    // the subject suffered or got from the owner turns it around (김민수의 폭행을 당했어요, 김민수의
    // 전화를 받았어요). Hearsay keeps the one who tells it.
    const turned = possessor ? possessor.giver && !hearsay : /맞았|맞고|얻어맞|폭행당|협박당|괴롭힘당|당했/.test(action);
    if (target && turned) [actor, target] = [target, actor];
    else if (
      target && !possessor && kind === "payment" && /받았다|받았다고|받았어|받았습니다|수령했|돌려받|빌렸/.test(action) &&
      target.role !== "object"
    )
      [actor, target] = [target, actor];
    // Embedded testimony and unclear subjects keep the quote without inventing a direction.
    if (hearsay || subjects.length > 1) target = undefined;

    const amount = AMOUNT.exec(sentence)?.[0].trim() ?? null;
    results.push({
      id: "r" + index,
      candidateId: String(index),
      actor: actor.text,
      target: target?.text ?? null,
      actorKind: actor.kind,
      targetKind: target?.kind ?? null,
      actorAmbiguous: actor.ambiguous,
      targetAmbiguous: target?.ambiguous ?? false,
      action,
      kind,
      typeLabel: RELATION_LABELS[kind] ?? kind,
      score: ranked[0].score,
      polarity,
      directed: kind !== "family" && !mutualContract && !!target,
      amount,
      quote: sentence,
      sourceSpan: { start: source.start, end: source.end },
      mentions: unique.map((m) => ({ text: m.text, kind: m.kind, ambiguous: m.ambiguous })),
      model: RELATION_MODEL,
    });
  });
  // `text` anchors the spans; a relation whose quote drifted from it is dropped.
  return results.filter((r) => text.slice(r.sourceSpan.start, r.sourceSpan.end) === r.quote);
}
