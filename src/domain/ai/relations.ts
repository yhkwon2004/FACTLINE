/**
 * Who did what to whom, taken from the wording of one sentence.
 *
 * The classifier only names the kind of act. Direction, denial, hearsay and
 * plans come from grammar, and every reported span is a verbatim substring of
 * the sentence so the caller can verify it against the source.
 */
import type { SourceRelation } from "../services/RelationshipGraph";
import { classifyRelation } from "./classifiers";
import type { SentenceVectors } from "./understanding";
import { decompose, finalOf } from "./hangul";
import { findMentions, type Mention, type MentionContext } from "./mentions";
import { conjugatesStem, isDictionaryWord, isVerbStem } from "./names";
import { tellsTime } from "./sixw";
import { looksVerbal, quotedVerb, tokenize, type Eojeol, type Sentence } from "./text";
import { THINGS, countedSpan, idiomApart } from "./things";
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

/**
 * A denial anywhere in the sentence: 갚지 않았다 (also 때리지는/때리지도/밀치진 않았다), 안 갚았다, 못 갚았다, 아니다,
 * 적 없다. Two more forms are read from the words themselves: 못하다 written as one word, which denies only the act's
 * own predicate (deniesOwnPredicate, which also reads 안 or 못 written together with the verb), and 적이 … 없다 with
 * words between (neverDid).
 */
const DENIED =
  /지\s*(?:않|못)|(?<!까)(?:지[는도]|진)\s*않|아니|(?:^|\s)안\s|없었다|부인(?:했|하였|한다|하는|한\s)|하지\s*않|적(?:이|은|도)?\s*없|(?:^|\s)못\s/;
/**
 * The denial of a threat itself: 협박을 안 했다, 협박하지는 않았다, 협박한 적 없다, 협박한 건 아니다, 협박했다고는 안
 * 했다. A denial written before the threat word is part of what was threatened.
 */
const THREAT_DENIED = new RegExp(
  [
    "(?:협박|위협)(?:[을를은는도만]|조차|마저)?\\s*(?:안|못)\\s",
    "(?:협박|위협)(?:하|(?:[을를은는도만]|조차|마저)\\s*하)?(?:지(?:는|도)?|진)\\s*(?:않|못)",
    "(?:협박|위협)한\\s*적.*없",
    "(?:협박|위협)\\S*(?:\\s+\\S+)?\\s+(?:건|게|것은|것이|거는)\\s*아니",
    "(?:협박|위협)\\S*(?:\\s+\\S+)?[다라]고(?:는|도)?\\s+(?:안|못)\\s",
  ].join("|"),
);
const HEARSAY = /전해\s*들|소문|전언|(?:[다라]고|(?:이야기|얘기|소식|말)(?:를|을)?)\s*들[었은으]|들은\s*바|(?:했|한)다더|(?:했|이)래요?(?:[\s.!?]|$)|[다라]던데/;
const UNCERTAIN = /같다|같았다|같아요|같습니다|듯|의혹|추정|모르|몰라|확인되지|했는지|인가요|\?/;
const PLANNED = /겠|예정|기로|달라|요청|부탁|할게|ㄹ게|을게|하려고|하자고/;
const SKIP_BEFORE_VERB = /^(?:다시|계속|직접|먼저|바로|이미|아직|또|다|잘|안|못|더|같이|함께|매우|너무|정말|진짜|그냥|갑자기|결국|자주|가끔|여러|몇|한|두|세|번|차례|세게|살짝|몰래|일부러|억지로|강제로|분명히|확실히|절대|전혀|별로)$/;

function isPredicate(token: Eojeol) {
  if (token.role && !looksVerbal(token.stem)) return false;
  // 온다는 걸, 갚는다는 약속, 간다는 톡: a verb in the present, quoted before a noun, says what the noun holds (what was
  // promised, told or written). The act is the predicate that follows, as it was while the tokenizer cut the 는 off.
  const quoted = quotedVerb(token.text);
  if (quoted && !looksVerbal(quoted)) return false;
  if (SKIP_BEFORE_VERB.test(token.text)) return false;
  if (/^[\d,.]+/.test(token.text)) return false;
  // A word with a case particle is an argument unless its stem is itself conjugated.
  if (token.josa && /^(?:에서|으로|로|부터|까지|처럼|보다|마다|도|만)/.test(token.josa) && !looksVerbal(token.stem)) return false;
  return isVerbalWord(token.text);
}

/** 안 갚았다, 못 봤다: the word that denies an act, written apart from it. */
const SHORT_NEGATION = /^(?:안|못)$/;
/** 갚지 않았다, 때리지는 않았다, 밀치진 않았다: the verb a long negation denies. The 지 of 까지 is a particle, not this ending. */
const LONG_NEGATION = /(?<!까)(?:지(?:는|도)?|진)$/;
/** 않았다, 못했다, 못한다: the auxiliary of a long negation. After 지는 or 지도, 못 must be it ("아버지는 못생겼다" denies nothing). */
const AUXILIARY = /^(?:않|못(?:했|하|해|합|한|할|함))/;
/** 못했다, 못해요, 못합니다: 못하다 written as one word. 잘못했다 and 못생겼다 are other words. */
const CANNOT = /^못(?:했|하였|합|한|해|함)/;
/**
 * 못한다고, 못한다며 (what was said), 못한 일, 못할 때, 못했던 (before a noun), 못했는지, 못하면, 못하게, 못하기, 못하도록:
 * endings that put 못하다 inside another clause, so it does not deny the act the sentence reports.
 */
const EMBEDDED = /(?:[다라냐자]고(?:는|도)?|[다라]며|[다라]면서|[한할던는을]|[는은던]지|[면게기]|도록)$/;
/** 맺었다, 했다, 험담을 하고 다녀요: a verb that says little without the noun it goes with. */
const LIGHT_VERB = /^(?:맺|체결|했|하였|한|해|합|하고(?:서)?$|하며$|하면서$|나눴|주고받|내렸|걸었)/;
/** 시켰어요, 시킴: making someone do something, which goes with what they were made to do. */
const CAUSED = /^(?:시키|시켜|시켰|시킴|시킨|시킬)/;
/** 사과도, 연락조차: the noun a light verb goes with, marked with a particle other than 을/를. */
const LIGHT_NOUN_PARTICLE = /^(?:도|만|조차|마저)$/;
/** 서면으로도, 문자로만: a means marked with 도 or 만, which says how the act was not done, not what it was. */
const MEANS_PARTICLE = /^으?로(?:도|만|조차|마저)$/;
/**
 * 한, 두세, 열두, 스무, 서너, 수십, 이백, 3: a number, which counts the word after it (한 번도, 한두 마디만), written as Korean
 * writes numbers. A native number is a ten and units (열두, 스물한) or neighbouring units for an approximate count (한두,
 * 두세, 네다섯), with the fused 두어, 서너, 너덧, 대여섯, 예닐곱 and 일여덟; a Sino-Korean one puts a digit, 수 or 몇 before
 * 십, 백, 천 or 만 (이십, 수백, 몇천); 몇 and 여러 count without saying how many.
 */
const NUMERAL = new RegExp(
  "^(?:\\d[\\d,.]*|몇|여러|두어|서너|너덧|대여섯|예닐곱|일여덟" +
    "|(?:열|스무|스물|서른|마흔|쉰|예순|일흔|여든|아흔)(?:[한두세석네넉]|다섯|여섯|일곱|여덟|아홉)*" +
    "|(?:[한두세석네넉]|다섯|여섯|일곱|여덟|아홉)+" +
    "|(?:[수몇일이삼사오육칠팔구]?[십백천만])+[일이삼사오육칠팔구]?)$",
);
/** The longest wording kept for an act. */
const ACTION_LIMIT = 60;
const EDGES = /^[\s.!?]+|[\s.!?…"'”’」』]+$/g;
/** The wording from `at` to the end of the sentence, without the spaces and marks around it. */
const wordingFrom = (sentence: string, at: number) => sentence.slice(at).replace(EDGES, "");

/**
 * Words that begin like a short negation written together with its verb but are words of their own: 못생기다, 못나다,
 * 못되다, 못살게, 못쓰게, 못박다, 못마땅하다, 못지않다; 안되다 and 안됐다 (a pity), 안타깝다, 안쓰럽다; and a noun
 * 안X (안내, 안심, 안정, 안부, …) with 하다, 되다 or a particle, where 안내요 and 안부르고 still deny 내다 and 부르다.
 */
const NEGATION_LOOKALIKE = new RegExp(
  "^(?:못(?:[생나났난낫되됐된돼될살쓰썼쓸써박질]|마땅|지않|자리)|안(?:[되돼됐된될]|타깝|쓰럽|스럽)" +
    "|안(?:내|심|정|전|녕|부|달|도|락|마|면|목|방|배|색|식|착|치|장|경|개|과|구|건|팎|쪽|일|이|온|무|약|짝|채|대|위)" +
    "(?:[하했해함합한할히되된됐돼될]|시키|시켰|드리|드렸|받|스럽|(?:을|를|이|가|은|는|도|만|에|의|과|와|으로|로|까지|처럼|에서|이나|이랑|하고)?$))",
);
/** 았어요, 고, 기다, 다: a syllable that also opens an ending of 안다 (to hug, to know), so the verb after 안 must be longer. */
const ENDING_HEAD = /^[아았어었였여고기겨겼긴길김은을는게지자으다대]/;
/** 가요, 와, 해요, 함: the forms of an open one-syllable verb that conjugatesStem leaves to nouns. */
const OPEN_SHORT = /^(?:[가와봐줘해돼써내자]요?|[함됨감옴봄줌냄씀])$/;
/** 안갚은, 못받은 돈, 안한, 안빌려준, 못갈: an adnominal form, which describes a noun instead of denying the act (not 안갚았지만). */
const adnominal = (rest: string) => /[ㄴㄹ]/.test(finalOf(rest)) && !/(?:만|걸)$/.test(rest);
/** 사과했어요, 신고해요: a noun with 하다, which 안 or 못 may stand before (안사과했어요) though it is mostly written 사과 안 했어요. */
const NOUN_WITH_HADA = /^([가-힣]{2,4}?)(?:하|했|해|함|합|하였)/;
/**
 * 안갚았어요, 못냈어요, 안했어요, 안함: a short negation written together with the verb it denies, which the spacing
 * left as one word. Not a word that only begins like one (NEGATION_LOOKALIKE, 안았어요, 안다), not 못하다 (read on its
 * own by deniesOwnPredicate), and not a denial inside another clause (안갚으면, 못받은 돈, 안했다고).
 */
function attachedDenial(word: Eojeol) {
  const match = /^[안못](.+)$/.exec(word.text);
  if (!match || CANNOT.test(word.text) || NEGATION_LOOKALIKE.test(word.text) || EMBEDDED.test(word.text)) return false;
  const rest = match[1];
  if (adnominal(rest)) return false;
  const noun = NOUN_WITH_HADA.exec(rest)?.[1];
  if (noun && isDictionaryWord(noun)) return true;
  return OPEN_SHORT.test(rest) || conjugatesStem(rest, ENDING_HEAD.test(rest) ? 2 : 1);
}

/** "안 갚았어요", "갚지 않았어요": whether `word` denies the `verb` written after it. */
const denies = (word: Eojeol, verb: Eojeol) =>
  SHORT_NEGATION.test(word.text) ||
  (LONG_NEGATION.test(word.text) && (word.text.endsWith("지") ? /^(?:않|못)/ : AUXILIARY).test(verb.text));

/**
 * 질러서, 무서워서, 하며: a verb whose connective ending closes its clause, even when the verb itself is unknown. -아서/-어서
 * leaves an open syllable in ㅏ, ㅓ, ㅕ, ㅐ, ㅘ or ㅝ before 서, which the 서 of 계약서, 보고서 or 문서 does not.
 */
function linksClauses(word: Eojeol) {
  if (word.josa || word.text.length < 2) return false;
  if (word.text.endsWith("며")) return true;
  if (!word.text.endsWith("서")) return false;
  const syllable = decompose(word.text.charAt(word.text.length - 2));
  return !!syllable && !syllable.final && "ㅏㅓㅕㅐㅘㅝ".includes(syllable.vowel);
}

/** A word that closes a clause: a predicate, or a verb with a connective ending. */
const endsClause = (word: Eojeol) => isPredicate(word) || linksClauses(word);

/** 바람에, 통에, 동안, 탓에, 뒤에: a noun of time or cause that makes the clause of the verb before it an adverbial. */
const CLAUSE_NOUNS = new Set("바람 통 동안 순간 사이 중 김 탓 덕분 덕 후 뒤 다음 때 때문 이후 대신 와중 참 길".split(" "));
/** 수, 줄, 리, 일, 필요: the noun a verb in its -ㄹ form describes before 없다 ("셀 수도 없어요": too many to count). */
const DEPENDENT_NOUNS = new Set("수 줄 리 일 것 거 바 만큼 정도 필요".split(" "));

/**
 * 때리는, 따라다니는, 먹은, 때린, 갈: a verb in the form that describes the noun after it. Before a noun of time or cause
 * the 는 or 은 the tokenizer takes for a particle is this ending, since a noun with 는 or 은 does not describe one.
 */
const verbBeforeNoun = (word: Eojeol) => (word.josa ? word.josa === "는" || word.josa === "은" : /[ㄴㄹ]/.test(finalOf(word.text)));

/** 난, 전, 걘, 그건, 동네엔: a pronoun or a noun with 는 or 에는 fused into its last syllable. */
const FUSED_TOPIC = /^(?:[난넌전걘얜쟨]|[그이저]건)$|엔$/;

/**
 * 때린, 준, 협박했던, 갚은: a verb in its -ㄴ/-은/-던 form, which the 적 of having done something follows. A noun with
 * 은 or 는 is a topic: in "준 돈은 적은 금액이지만" 적은 means little, and in "그 동네엔 적이 없다" 적 is an enemy.
 */
const pastAdnominal = (word: Eojeol) =>
  word.josa ? word.josa === "은" && isVerbStem(word.stem) : finalOf(word.text) === "ㄴ" && !FUSED_TOPIC.test(word.text);

/**
 * 많다, 많은데, 번인데, 많지만, 금액이지만, 여러 번이라, 많으니까, 때리더니, 많거든요, 근데: a word whose ending closes a
 * clause, read from the ending alone, so that it holds for stems the engine does not know. 때리다가 is a verb with -다가,
 * which the tokenizer reads as 때리다 and the particle 가 (바다가 is a noun).
 */
function endsByShape(word: Eojeol) {
  const { text, stem, josa } = word;
  if (josa === "요" || josa === "이라" || josa === "라") return true;
  if (josa === "만" && stem.length > 1 && stem.endsWith("지"))
    return looksVerbal(stem) || isVerbStem(stem.slice(0, -1)) || (stem.endsWith("이지") && stem.length > 2 && finalOf(stem.slice(0, -2)) !== "");
  if (josa === "가" && stem.length > 1 && stem.endsWith("다")) {
    const verb = stem.slice(0, -1);
    return isVerbStem(verb) && (verb.length > 1 || !isDictionaryWord(stem));
  }
  if (josa || text.length < 2) return false;
  if (/(?:니까|더니|다가|느라|길래|거든|면서|려고|도록|다)$/.test(text)) return true;
  return text.endsWith("데") && finalOf(text.slice(0, -1)) === "ㄴ";
}

/**
 * 바빠서, 일하느라, 바쁘다고, 바쁘니까, 출장 중이라, 웃으면서, 바쁜 바람에, 일하는 동안: a clause that gives the reason, the manner
 * or the time of the clause after it, unlike 인사했는데, 때리고 or 때리더니, which tell an event of their own.
 */
const givesCircumstance = (word: Eojeol, next: Eojeol | undefined) =>
  linksClauses(word) ||
  /(?:느라고?|[다라]고|니까|길래|면서|라서)$/.test(word.text) ||
  // 출장 중이라: the copula with -라, a reason.
  word.josa === "이라" ||
  (!!next && CLAUSE_NOUNS.has(next.stem) && verbBeforeNoun(word));

/** 것, 걸, 게, 건, 거라고는, 거란, 줄, 적: a noun that puts the clause of the verb before it inside another clause. */
const NOUN_CLAUSE = /^(?:[것거걸게건줄수리바적척듯뻔]|거(?:라|이라|란|이란|야|예|였|이었|지|잖)[가-힣]*)$/;
/**
 * 빌린 돈을, 갚을 돈이: a verb that describes the noun after it, which ends no clause of its own. Before a dependent noun
 * (때릴 줄은, 때린 걸, 때릴 거라고는, 때린 적이) the clause is the act itself, put inside another one.
 */
const describesNoun = (word: Eojeol, next: Eojeol | undefined) =>
  !!next &&
  verbBeforeNoun(word) &&
  !isPredicate(next) &&
  !DEPENDENT_NOUNS.has(next.stem) &&
  !NOUN_CLAUSE.test(next.stem) &&
  !JOINS_CLAUSE.test(word.text) &&
  !endsByShape(word);

/**
 * Whether a clause ends at `word`, for reading a denial: a predicate the engine knows, an ending that closes a clause,
 * or a verb before a noun of time or cause ("때리는 바람에", "밀치는 순간"), but not one before any other noun ("빌린 돈을
 * 안갚았어요").
 */
const closesClause = (word: Eojeol, next: Eojeol | undefined) =>
  (!!next && CLAUSE_NOUNS.has(next.stem) && verbBeforeNoun(word)) ||
  (!describesNoun(word, next) && (endsClause(word) || endsByShape(word)));

/**
 * 밤에, 회의에서, 서면으로, 문자로, 말로, 지금까지: a word already marked as a time, place or means. 로 follows an open
 * syllable or ㄹ and 으로 any other final consonant, so in 근로 and 경로 the 로 is a syllable of the noun.
 */
function markedAdverbial(stem: string) {
  const marked = /^(.+?)(으로|에서|에|로|까지|부터|처럼|보다|마다)$/.exec(stem);
  if (!marked) return false;
  const final = finalOf(marked[1]);
  if (marked[2] === "로") return final === "" || final === "ㄹ";
  if (marked[2] === "으로") return final !== "" && final !== "ㄹ";
  return true;
}

/**
 * "사과도 안 했다": whether a word marked with 도/만 names the act of the light verb after it. A counted word (한 번도,
 * 한두 마디도), an adverb or a counter the engine never takes for a predicate (아직도, 번도), a time (어제도), a word already
 * marked as an adverbial (밤에도) and a word after the object of its own clause (연락을 오늘도) only say how often, when
 * or how.
 */
function namesAct(words: Eojeol[], at: number) {
  const word = words[at];
  if (word.role || !LIGHT_NOUN_PARTICLE.test(word.josa) || /^\d/.test(word.stem)) return false;
  if (SKIP_BEFORE_VERB.test(word.stem) || markedAdverbial(word.stem) || tellsTime(word.stem)) return false;
  if (at > 0 && NUMERAL.test(words[at - 1].text)) return false;
  for (let k = at - 1; k >= 0 && !endsClause(words[k]); k--) if (words[k].role === "object") return false;
  return true;
}

/** 못해서, 못해도, 못했고, 못했는데, 못했지만, 못했더니, 못했으니까: 못하다 with an ending that joins it to a clause after it. */
const JOINS_CLAUSE = /(?:서|도|고|데|지만|더니|니까|면서|며|다가|느라)$/;

/**
 * "사과를 못했어요", "받지도 못했어요", "때리지도 못하고", "돈을 안갚았어요": 못하다, and 안 or 못 written together with
 * the verb they deny (attachedDenial, also when the spacing split them: 안 + 갚았어요), deny the act when they are the
 * predicate of the act's own clause; 못하다 is written as one word or as the auxiliary of a long negation. The clause is
 * read from the first token at or after `from`: after the participants, or from the act's predicate when they come last.
 *
 * - A clause that ends before 못하다 is the act's own when it has an object, or when the participant just before it is
 *   one: "때려서 말도 못했어요" and "소리를 지르는 바람에 말도 못했어요" report the act, and the speaker could not speak.
 *   So is a clause that tells an event of its own ("인사했는데 대답을 못했어요"). A clause without an object that gives
 *   a reason, a manner or a time comes before the act's own: "바빠서 연락을 못했어요", "사정이 생겨서 돈을 갚지도
 *   못했어요", "일하는 동안 연락을 못했어요".
 * - A denial joined to a later clause belongs to an earlier one, and the later clause says what happened: "반항을
 *   못해서 폭행을 당했어요", "사과를 안하고 도망갔어요".
 * - It does not deny when its ending puts it inside another clause ("이사를 못한다고 했어요", "할아버지도 못한 일") or
 *   after 잘, with which it means doing badly ("잘 못했어요").
 */
function deniesOwnPredicate(tokens: Eojeol[], from: number) {
  const first = tokens.findIndex((token) => token.start >= from);
  if (first < 0) return false;
  const later = (index: number) => tokens.slice(index + 1).some((token, at) => closesClause(token, tokens[index + 2 + at]));
  let argued = first > 0 && tokens[first - 1].role === "object";
  for (let index = first; index < tokens.length; index++) {
    const word = tokens[index];
    const next = tokens[index + 1];
    if (next && LONG_NEGATION.test(word.text) && AUXILIARY.test(next.text)) {
      // "받지도 못했어요", "밀치진 못하고": the verb of a long negation and its auxiliary are one predicate, whatever
      // ending the auxiliary takes.
      if (!EMBEDDED.test(next.text)) return /^못/.test(next.text);
      index++;
      continue;
    }
    if (CANNOT.test(word.text)) {
      // "못한 말을 끝내 못했어요": the clause it sits in goes on to the act's own predicate.
      if (EMBEDDED.test(word.text)) continue;
      if (JOINS_CLAUSE.test(word.text) && later(index)) {
        argued = false;
        continue;
      }
      return tokens[index - 1]?.text !== "잘";
    }
    // 안 written apart is read with the whole sentence (DENIED); written together with its verb, it is read here.
    const joined = SHORT_NEGATION.test(word.text) && next && next.start === word.end ? { ...next, text: word.text + next.text } : null;
    if (attachedDenial(joined ?? word)) {
      if (joined) index++;
      if (JOINS_CLAUSE.test((joined ?? word).text) && later(index)) {
        argued = false;
        continue;
      }
      return true;
    }
    if (word.role === "object") argued = true;
    // A reason, a manner or a time without an object of its own: the act's own clause is still to come.
    if (closesClause(word, next) && (argued || !givesCircumstance(word, next))) return false;
  }
  return false;
}

/**
 * "때린 적이 한 번도 없어요", "연락한 적이 아직은 없어요": 적 after the -ㄴ form of a verb, then 없다 in the same clause.
 * Only adverbials stand between them, whatever particle they take (한 번도, 지금까지는, 그 후로는). The act stands when a
 * clause ends first ("때린 적이 있는데도 사과 한마디 없어요", "밀친 적이 수십 번인데 사과 한마디 없어요"), when a new
 * subject or object comes ("준 적은 돈이 없어졌어요": 적은 is little) and when 없다 describes another noun ("때린 적이
 * 셀 수도 없어요": too many to count). A person named before 적 is a topic, not a verb ("박지훈은 적이 하나도 없어요":
 * he has no enemies).
 */
function neverDid(tokens: Eojeol[], people: Mention[]) {
  const named = new Set<number>();
  for (const person of people) for (let at = person.start; at < person.end; at++) named.add(at);
  const verbBefore = (index: number) => {
    const word = tokens[index - 1];
    if (!word || !pastAdnominal(word)) return false;
    for (let at = word.start; at < word.end; at++) if (named.has(at)) return false;
    return true;
  };
  let open = false;
  for (let index = 0; index < tokens.length; index++) {
    const word = tokens[index];
    const next = tokens[index + 1];
    if (/^적(?:이|은|도)?$/.test(word.text) && verbBefore(index)) open = true;
    else if (open && /^없/.test(word.text)) return true;
    // The clause of 적 ended without 없다: the act happened, and a later 적 … 없다 tells another ("가져간 적이 두 번인데
    // 돌려준 적은 없어요").
    else if (open && closesClause(word, next)) return false;
    else if (
      open &&
      (word.role === "object" ||
        (word.role === "subject" && /^(?:이|가|께서)$/.test(word.josa)) ||
        (!word.josa && finalOf(word.text) === "ㄹ" && !!next && DEPENDENT_NOUNS.has(next.stem)))
    )
      open = false;
  }
  return false;
}

/**
 * Whether the wording of a threat denies the threat itself. The last threat word decides: in "협박한 게 아니라고 우기는데
 * 분명히 협박했어요" the threat is affirmed. Besides the forms above, its own predicate may be denied: "협박을 한 번도 안
 * 했어요", "안 협박했어요", "협박을 못했어요", "협박했던 적은 한 번도 없어요"; in "가만두지 않겠다고 협박했어요" the denied
 * predicate comes before the threat word and is part of what was threatened.
 */
function deniesThreat(action: string) {
  const words = tokenize(action);
  let last = -1;
  for (let index = 0; index < words.length; index++) if (/협박|위협/.test(words[index].text)) last = index;
  if (last < 0) return false;
  if (THREAT_DENIED.test(action.slice(words[last].start))) return true;
  let index = last;
  while (index < words.length && !isPredicate(words[index])) index++;
  if (index < words.length && index > 0 && denies(words[index - 1], words[index])) return true;
  if (index < words.length && attachedDenial(words[index])) return true;
  if (index + 1 < words.length && denies(words[index], words[index + 1])) return true;
  return deniesOwnPredicate(words, words[last].start) || neverDid(words.slice(last), []);
}

/**
 * 계약을 맺었다, 협정을 체결했다, 약속을 맺지는 않았다, 계약 체결을 안 했다: an agreement, which two people make with each
 * other. The act's verb decides, whatever noun or adverbial comes before it.
 */
function agreed(action: string) {
  const words = tokenize(action);
  let index = words.findIndex(isPredicate);
  if (index < 0) return false;
  // "맺지는 않았어요": the act is the verb the auxiliary denies.
  if (index > 0 && LONG_NEGATION.test(words[index - 1].text) && AUXILIARY.test(words[index].text)) index--;
  if (/맺|체결/.test(words[index].text)) return true;
  // "체결을 안 했어요": a light verb with the noun of the act.
  let noun = index - 1;
  if (noun >= 0 && SHORT_NEGATION.test(words[noun].text)) noun--;
  return noun >= 0 && LIGHT_VERB.test(words[index].text) && /체결$/.test(words[noun].stem);
}

/** Start of the action: the first predicate after the participants, or the last word. */
/**
 * "잠수 탐", "사고 또 침", "고집을 계속 부렸어": where the noun of an idiom stands before the verb whose wording starts at
 * `first`, past the adverbs between them; -1 if it does not.
 */
function idiomNoun(words: Eojeol[], first: number, verb: Eojeol) {
  for (let k = first - 1; k >= 0 && first - k <= 3; k--) {
    if (idiomApart(words[k].text, verb.text)) return k;
    if (words[k].josa || !SKIP_BEFORE_VERB.test(words[k].text)) break;
  }
  return -1;
}

/** 옴, 함, 탐, 침, 됨: a chat message's ending on a verb of one syllable, which closes the act though no dictionary knows it. */
const CHAT_CLOSE = /^(?:옴|함|탐|침|됨|줌|씀|둠)$/;
/** 옴, 함, 됨, 줌: the light verbs whose bare noun just before is the act itself (전화 옴, 신고 함, 정리 됨). */
const CHAT_LIGHT = /^(?:옴|함|됨|줌)$/;

/** 받기 싫음, 진짜 어이없음, 무서워요, ㅠㅠ: how the speaker feels about the act, said after it. */
const FEELING_AFTER =
  /(?:싫|짜증|답답|어이없|어이가 없|황당|무서|무섭|화나|화남|화났|화가 나|열받|빡치|빡침|빡쳐|억울|슬프|슬퍼|우울|불안|미치겠|미칠 것|힘들|속상|서운|당황|놀랐|놀람|민망|창피|소름|기분 나쁘|기분이 나쁘|[ㅠㅜ]{2})/;
/** 던짐, 옴, 때렸어요, 했다, 봤습니다: an ending that closes the sentence, not one that joins the next clause (때려서, 했는데). */
const closesSentence = (word: Eojeol) =>
  !word.josa || word.josa === "요" ? CHAT_CLOSE.test(word.text) || finalOf(word.text) === "ㅁ" || /(?:요|다|니다)$/.test(word.text) || word.josa === "요" : false;
/**
 * Where the wording of the act ends: where the sentence that tells it closes, when all that follows is how the speaker
 * feels about it (다온 또 전화 옴 받기 싫음, 민수 가방 던짐 진짜 어이없음); otherwise with the sentence, which may go on
 * to tell more of what was done.
 */
function actionEnd(sentence: string, tokens: Eojeol[], start: number) {
  const at = tokens.findIndex((word) => word.start >= start && ((!word.josa && CHAT_CLOSE.test(word.text)) || isPredicate(word)));
  if (at < 0 || at === tokens.length - 1 || !closesSentence(tokens[at])) return undefined;
  return FEELING_AFTER.test(sentence.slice(tokens[at].end)) ? tokens[at].end : undefined;
}

function actionStart(tokens: Eojeol[], boundary: number) {
  const after = tokens.filter((t) => t.start >= boundary);
  // 민수 전화 와서 받았어, 민수 전화 열 번 옴: the message that came, with its coming.
  if (after.length > 1 && !after[0].josa && MESSAGE.has(after[0].text) && CAME.test(after[1 + countedSpan(after, 1)]?.text ?? "")) return after[0].start;
  const predicate = after.findIndex(isPredicate);
  // "다온 또 전화 옴 받기 싫음", "민수 숙제 안 함 짜증남": a chat ending closes the act before the words the speaker goes on
  // with about it.
  const closer = after.findIndex((word, k) => (predicate < 0 || k < predicate) && !word.josa && CHAT_CLOSE.test(word.text));
  if (closer >= 0) {
    const first = closer > 0 && SHORT_NEGATION.test(after[closer - 1].text) ? closer - 1 : closer;
    const idiom = idiomNoun(after, first, after[closer]);
    if (idiom >= 0) return after[idiom].start;
    // 전화 옴, 카톡 계속 옴, 답장 아직 안 옴: the act's own noun, bare, past the adverbs and the denial. Not a thing it was
    // done to (숙제 안 함), which the label keeps.
    // 월급 두 달째 안 줌: past a count of how long or how often as well.
    let noun = first - 1;
    while (noun > 0 && first - noun < 5) {
      if (SKIP_BEFORE_VERB.test(after[noun].text)) noun--;
      else if (noun > 1 && !after[noun].josa && NUMERAL.test(after[noun - 1].text)) noun -= 2;
      else break;
    }
    const word = after[noun];
    if (word && !word.josa && !word.role && CHAT_LIGHT.test(after[closer].text) && !THINGS.has(word.text) && !SKIP_BEFORE_VERB.test(word.text) && !tellsTime(word.text) &&
      !(noun > 0 && NUMERAL.test(after[noun - 1].text)))
      return word.start;
    return after[first].start;
  }
  if (!after.length) {
    // "저를 밀쳤어요 박지훈이", "안 갚았어요 김민수가": the people come last, after the predicate they did.
    let index = tokens.length - 1;
    while (index >= 0 && !(tokens[index].end <= boundary && isPredicate(tokens[index]))) index--;
    if (index < 0) return tokens.length ? tokens[0].start : boundary;
    return index > 0 && denies(tokens[index - 1], tokens[index]) ? tokens[index - 1].start : tokens[index].start;
  }
  const index = predicate;
  if (index < 0) {
    // "숙제 안 함", "잠수 탐", "사고 또 침": a chat ending the dictionary does not know still closes the act, and the
    // word that denies it and the bare noun of an idiom are part of it.
    const last = after.length - 1;
    const first = last > 0 && SHORT_NEGATION.test(after[last - 1].text) ? last - 1 : last;
    const idiom = idiomNoun(after, first, after[last]);
    return after[idiom >= 0 ? idiom : first].start;
  }
  const verb = after[index];
  // "안 갚았어요", "못 봤다고 했어요", "지키지 못했어요": the word that denies the act, or the verb it denies, is
  // part of how the act was told.
  const split = index > 0 && denies(after[index - 1], verb);
  const first = split ? index - 1 : index;
  // "사과를 안했어요": a negation written together with the verb it denies.
  const attached = attachedDenial(verb);
  const denied = split || attached;
  // The noun of the act is kept only if the wording, cut to its length, still reaches the verb (and the auxiliary that
  // denies it: "갚지 않았어요").
  const end = (after[index + 1] && denies(verb, after[index + 1]) ? after[index + 1] : verb).end;
  const fits = (word: Eojeol) => end - word.start <= ACTION_LIMIT;
  // "잠수 탐", "사고 또 침", "바람 안 피움": the bare noun of an idiom is part of the act, not a thing it was done to.
  const idiom = idiomNoun(after, first, verb);
  if (idiom >= 0 && fits(after[idiom])) return after[idiom].start;
  // "야근 시킴", "청소를 또 시켰어요": what someone was made to do goes with 시키다.
  if (first > 0 && !denied && CAUSED.test(verb.text)) {
    let noun = first - 1;
    while (noun > 0 && first - noun < 3 && SKIP_BEFORE_VERB.test(after[noun].text)) noun--;
    const word = after[noun];
    if ((word.role === "object" || (!word.josa && !word.role && !THINGS.has(word.text) && !tellsTime(word.text))) && !SKIP_BEFORE_VERB.test(word.text) && fits(word))
      return word.start;
  }
  // 나 빼고 단톡 만듦, 저 두고 가 버림: the speaker, bare, as whom it was done to.
  if (first > 0 && !after[first - 1].josa && /^(?:나|저|날|절)$/.test(after[first - 1].text)) return after[first - 1].start;
  if (first > 0 && LIGHT_VERB.test(attached ? verb.text.slice(1) : verb.text)) {
    // "계약을 맺었다", "약속을 했다", "사과도 안 했다": keep the noun of a light verb with it.
    const noun = first - 1;
    if (after[noun].role === "object" || namesAct(after, noun)) return fits(after[noun]) ? after[noun].start : after[first].start;
    // "연락을 한 번도 안 했어요": the denial covers the counted or adverbial phrase, and the act's noun stands before it
    // in the same clause ("소리를 질러서 말도 못 했어요" tells two acts).
    if (denied && !after[noun].role && (LIGHT_NOUN_PARTICLE.test(after[noun].josa) || MEANS_PARTICLE.test(after[noun].josa)))
      for (let k = noun - 1; k >= 0 && fits(after[k]) && !endsClause(after[k]); k--) {
        if (after[k].role === "object" || namesAct(after, k)) return after[k].start;
        if (after[k].role) break;
      }
  }
  return after[first].start;
}

/** 문자, 전화, 카톡, 답장: a message, which comes from whoever sends it. */
const MESSAGE = new Set("문자 전화 연락 카톡 톡 디엠 메시지 메세지 답장 메일 편지 음성메시지".split(" "));
/** 옴, 왔어, 와서, 오는: coming. */
const CAME = /^(?:옴|왔|와서|와요|와$|오고|오는|온$|올$|오더|오네)/;
/** 민수 문자 옴, 민수 카톡 계속 옴, 민수 답장 아직 안 옴: the bare name of who sent a message that came. */
function sentBy(tokens: Eojeol[], mention: Mention) {
  const at = tokens.findIndex((token) => token.start >= mention.end);
  if (at < 0 || tokens[at].josa || !MESSAGE.has(tokens[at].text)) return false;
  // 민수 전화 열 통 옴: past an adverb or a count.
  for (let k = at + 1; k < tokens.length && k <= at + 4; k++) {
    if (CAME.test(tokens[k].text)) return true;
    const count = countedSpan(tokens, k);
    if (count) k += count - 1;
    else if (!SKIP_BEFORE_VERB.test(tokens[k].text)) return false;
  }
  return false;
}

function pick(mentions: Mention[], ...roles: Mention["role"][]) {
  for (const role of roles) {
    const found = mentions.find((m) => m.role === role);
    if (found) return found;
  }
  return undefined;
}

export function extractRelations(text: string, sentences: Sentence[], context: MentionContext = {}, vectors?: SentenceVectors | null): SourceRelation[] {
  const results: SourceRelation[] = [];
  sentences.slice(0, 90).forEach((source, index) => {
    const sentence = source.text;
    const tokens = tokenize(sentence);
    const names = findMentions(sentence, tokens, context);
    if (!names.length) return;
    const ranked = classifyRelation(sentence, vectors?.get(sentence));
    const kind = ranked[0].label;
    const subjects = names.filter((m) => m.role === "subject");
    let actor: Mention | undefined = subjects[0];
    const others = names.filter((m) => m.role !== "subject" && (!actor || m.text !== actor.text));
    let target = pick(others, "dative", "source") ?? pick(others, "object", "comitative");
    if (kind === "family" || kind === "work") target ??= pick(others, "genitive", "locative");
    const unique = [...new Map(names.map((m) => [m.text, m])).values()];
    if (kind === "family" && !target && unique.length === 2) {
      actor = names[0];
      target = names.find((m) => m.text !== actor!.text);
    }
    // 민수 문자 옴, 민수 전화 와서 받았어: whose message came is who sent it.
    actor ??= names.find((m) => m.role === "genitive" && sentBy(tokens, m));
    if (!actor) return;

    const boundary = Math.max(actor.end, target?.end ?? actor.end);
    const start = actionStart(tokens, boundary);
    const end = actionEnd(sentence, tokens, start);
    const action = wordingFrom(end ? sentence.slice(0, end) : sentence, start).slice(0, ACTION_LIMIT) || RELATION_LABELS[kind] + " 언급";
    // "이서연과 계약도 맺었어요", "이서연과 약속을 맺지는 않았어요": an agreement is made with each other, whatever words
    // the wording keeps before its verb.
    const mutualContract = !!target && target.role === "comitative" && agreed(action);

    // 못하다 is read from the participants on, so that the clause before it ("소리를 질러서 말도 못했어요") and the 잘 of
    // 잘 못했어요 are seen even when the wording leaves them out.
    let denied = DENIED.test(sentence) || neverDid(tokens, names) || deniesOwnPredicate(tokens, Math.min(start, boundary));
    if (kind === "threat" && /협박|위협/.test(action) && !deniesThreat(action)) denied = false;
    const hearsay = HEARSAY.test(sentence);
    const uncertain = UNCERTAIN.test(sentence);
    const planned = PLANNED.test(action) && !denied;
    const polarity: SourceRelation["polarity"] =
      hearsay || subjects.length > 1 ? "uncertain" : denied ? "denied" : planned ? "planned" : uncertain ? "uncertain" : "reported";

    // Passive wording and "received from" name the affected party first. 맞고소 and 맞고발 (a counter-complaint) are
    // acts of their own, not the passive 맞고.
    if (target && /맞았|맞고(?![소발])|얻어맞|폭행당|협박당|괴롭힘당|당했/.test(action)) [actor, target] = [target, actor];
    else if (target && kind === "payment" && /받았다|받았다고|받았어|받았습니다|수령했|돌려받|빌렸/.test(action) && target.role !== "object")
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
      mentions: unique.map((m) => ({ text: m.text, kind: m.kind, ambiguous: m.ambiguous, ...(m.tentative ? { tentative: true } : {}) })),
      model: RELATION_MODEL,
    });
  });
  // `text` anchors the spans; a relation whose quote drifted from it is dropped.
  return results.filter((r) => text.slice(r.sourceSpan.start, r.sourceSpan.end) === r.quote);
}
