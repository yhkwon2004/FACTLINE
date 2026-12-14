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

/** An apostrophe rather than a quote mark: It's, McDonald's, '24년, ’90s. */
function apostrophe(text: string, i: number) {
  return (/[A-Za-z0-9]/.test(text[i - 1] ?? "") && /[A-Za-z]/.test(text[i + 1] ?? "")) || /^\d{2}(?:년|학번|학년도|s)/.test(text.slice(i + 1, i + 6));
}

/**
 * Is the offset `at` of `text` inside a direct quote, where 제 and 내 are the quoted
 * speaker's? A quote may open in an earlier sentence of the same paragraph.
 */
function quoted(text: string, at: number) {
  let double = false;
  let single = false;
  let paired = 0;
  for (let i = Math.max(text.lastIndexOf("\n", at - 1), text.lastIndexOf("\r", at - 1)) + 1; i < at; i++) {
    const c = text[i];
    if ((c === "'" || c === "’") && apostrophe(text, i)) continue;
    if (c === '"') double = !double;
    else if (c === "'") single = !single;
    else if ("“‘「『".includes(c)) paired++;
    else if ("”’」』".includes(c) && paired > 0) paired--;
  }
  return double || single || paired > 0;
}

/** Nouns after which 내 or 제 is the place next to its owner, not the owner: 제 옆 사람, 제 앞 차. */
const POSITION = /^(?:옆|앞|뒤|위|아래|밑|안|밖|근처|주변|쪽|건너편|맞은편)$/;
/** Where money goes to: 제 계좌로, 박지훈의 통장에. */
const ACCOUNT = /^(?:계좌|통장|은행계좌|카드|체크카드|페이)$/;
/**
 * Acts named as nouns. In "김민수의 폭행을 신고했어요" 김민수 did the act; he does not own a
 * thing it was done to.
 */
const ACT_NOUN =
  /^(?:폭행|구타|폭력|손찌검|발길질|몸싸움|행패|협박|위협|보복|공갈|폭언|욕|욕설|쌍욕|모욕|비하|조롱|막말|험담|비난|비방|인신공격|성희롱|성추행|추행|희롱|괴롭힘|따돌림|왕따|갑질|횡포|갈취|절도|강탈|강요|스토킹|공격|학대|놀림)$/;
/** Verbs of suffering an act: 김민수의 폭행을 당했어요, 협박을 받았어요, 폭언을 들었어요, 참았어요. */
const SUFFER = /^(?:당[했하한해할]|받[았아고은는을]|들었|들은|듣고|겪[었어고은]|참[았아고은]|견[뎠디딘]|시달)/;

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
    if (transfer(tokens, i) || isPredicate(tokens[i])) return i;
  }
  return -1;
}

/** Concepts of the verbs that carry each kind of act. */
const ACT_CONCEPTS: Record<string, Concept[]> = {
  violence: ["physical", "injury"],
  threat: ["threat", "insult", "rumor"],
  payment: ["money", "repay", "borrow", "take", "coerce"],
  communication: ["contact", "speech", "cyber"],
  work: ["work", "contract"],
};

type Owner = { mention: Mention; agent: boolean };

/**
 * The owner of what the act was done to: 제 in "제 팔을 잡았어요", 박지훈 in "박지훈의 새
 * 휴대폰을 던졌어요", the owner of the account money went to ("제 계좌로 돈을 보냈어요"). Only
 * a person counts, and only through an object, a dative or that account (제 생각에, 회사의
 * 돈을 do not). The owned noun is not itself a participant: "제 동생을" is the target as it
 * stands, and a person noun after the owner ("제 손자를", "제 옆 사람에게") is not a thing.
 * `agent` marks the one who did an act named as a noun to the subject (김민수의 폭행을 당했어요).
 */
function owner(
  tokens: Eojeol[], names: Mention[], actor: Mention | undefined, context: MentionContext, kind: string,
  inQuote: (at: number) => boolean,
): Owner | undefined {
  // The index of the noun a possessor at `at` modifies, over at most two bare words (제
  // 왼쪽 팔을), or -1. A person in between owns it instead ("제 친구 가방을").
  const owned = (at: number) => {
    for (let i = at + 1; i < tokens.length && i <= at + 3; i++) {
      const token = tokens[i];
      if (names.some((m) => m.end > token.start && m.start < token.end)) return -1;
      if (token.josa) {
        if (isPersonWord(token.stem, context)) return -1;
        const destination = ACCOUNT.test(token.stem) && /^(?:으로|로|에)$/.test(token.josa);
        return token.role === "object" || token.role === "dative" || destination ? i : -1;
      }
      if (isVerbalWord(token.text) || isPersonWord(token.text, context) || POSITION.test(token.text)) return -1;
    }
    return -1;
  };
  type Candidate = { mention: Mention; thing: number; verb: number; agent: boolean; destination: boolean; out: boolean };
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
    const out = verb >= 0 && transfer(tokens, verb) === "out";
    const base = { mention: found, thing, verb, agent: false, destination: false, out };
    if (noun.role !== "object" && noun.role !== "dative") {
      // An account counts only as where something was sent.
      if (out) candidates.push({ ...base, destination: true });
      continue;
    }
    if (ACT_NOUN.test(noun.stem)) {
      // 김민수의 폭행을 당했어요: 김민수 acted on the subject. 신고했어요, 목격했어요: no target here.
      if (actor && verb >= 0 && SUFFER.test(tokens[verb].text)) candidates.push({ ...base, agent: true });
      continue;
    }
    candidates.push(base);
  }
  // The account it went to names who received it ("박지훈의 계좌로 제 돈을 보냈어요" → 박지훈).
  const destinations = candidates.filter((c) => c.destination);
  if (destinations.length) return { mention: destinations[destinations.length - 1].mention, agent: false };
  // Handed over to someone else, the thing's owner is not who received it ("다른 사람에게 제 돈을 줬어요").
  const left = candidates.filter((c) => !(c.out && tokens.some((t, j) => t.role === "dative" && j !== c.thing)));
  // Of several owners, the one whose verb is the act wins ("제 가방을 던지고 김도현의 말을 따랐어요"
  // → 제); otherwise the last one.
  const concepts = ACT_CONCEPTS[kind] ?? [];
  const acted = left.filter((c) => {
    if (c.verb < 0) return false;
    const counts = conceptCounts([tokens[c.verb].text], [tokens[c.verb].stem]);
    return concepts.some((concept) => counts.has(concept));
  });
  const chosen = (acted.length ? acted : left).at(-1);
  return chosen && { mention: chosen.mention, agent: chosen.agent };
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
    let agent = false;
    if (!target) {
      const found = owner(tokens, names, actor, context, kind, (at) => quoted(text, source.start + at));
      target = found?.mention;
      agent = found?.agent ?? false;
    }
    if (kind === "family" || kind === "work") target ??= pick(others, "genitive", "locative");
    const unique = [...new Map(names.map((m) => [m.text, m])).values()];
    if (kind === "family" && !target && unique.length === 2) {
      actor = names[0];
      target = names.find((m) => m.text !== actor!.text);
    }
    if (!actor) return;

    const boundary = Math.max(actor.through ?? actor.end, target?.through ?? target?.end ?? 0);
    const start = actionStart(tokens, boundary);
    const action = sentence.slice(start).replace(/^[\s.!?]+|[\s.!?…"'”’」』]+$/g, "").slice(0, 60) || RELATION_LABELS[kind] + " 언급";
    // A contract made with someone has no direction, whether written with 와 or as theirs (제 집 전세 계약).
    const mutualContract =
      !!target && (target.role === "comitative" || target.role === "genitive") && /^(?:계약(?:을)?\s*)?(?:맺|체결)/.test(action);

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

    // Passive wording, "received from" and an act suffered from someone (김민수의 협박을 받았어요)
    // name the affected party first.
    if (target && (agent || /맞았|맞고|얻어맞|폭행당|협박당|괴롭힘당|당했/.test(action))) [actor, target] = [target, actor];
    else if (target && kind === "payment" && /받았다|받았다고|받았어|받았습니다|수령했|돌려받|빌렸/.test(action) && target.role !== "object")
      [actor, target] = [target, actor];
    // "김민수에게서 협박을 받았어요": what came from someone was theirs to give, whatever its kind.
    else if (target && target.role === "source" && !hearsay && /받았|받고|받은|들었|듣고|들은|겪었/.test(action))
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
