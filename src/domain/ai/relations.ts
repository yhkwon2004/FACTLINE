/**
 * Who did what to whom, taken from the wording of one sentence.
 *
 * The classifier only names the kind of act. Direction, denial, hearsay and
 * plans come from grammar, and every reported span is a verbatim substring of
 * the sentence so the caller can verify it against the source.
 */
import { atOnce, type Steps } from "./steps";
import { STAND_INS, judgingTalk, readingTalk, shownOfTalk, talkIn, worthReading, type Talk } from "./talk";
import type { SourceRelation } from "../services/RelationshipGraph";
import { INSULT } from "./promises";
import { classifyRelation } from "./classifiers";
import type { SentenceVectors } from "./understanding";
import type { WholeText } from "./whole-text";
import { decompose, finalOf } from "./hangul";
import { findMentions, isChatLine, namingText, tellsWhichPlace, type Mention, type MentionContext } from "./mentions";
import { conjugatesStem, isDictionaryWord, isVerbStem } from "./names";
import { amountEnd, areTogether, CONJUNCTION, COUNTLESS, formOf, kindOfPredicate, namesDoing, nounWith, sortOf, standsApart, type Participant } from "./acts";
import { toldWithForm } from "./form-lines";
import { aboutAtLast, feltAbout, readingActs, toldOf, type Act, type Party, type Told } from "./parties";
import { didTogether, relatedIn, type Related } from "./related";
import { putBack, sayingsIn } from "./sayings";
import { keepsFrom, tellsBy } from "./telling";
import { tellsTime } from "./sixw";
import { splitSentences, looksVerbal, quotedVerb, tokenize, type Eojeol, type Sentence } from "./text";
import { THINGS, countedSpan, idiomApart } from "./things";
import { isVerbalWord } from "./vocabulary";

export const RELATION_LABELS: Record<string, string> = {
  payment: "금전",
  violence: "신체·물건 피해",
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
  /지\s*(?:않|못)|(?<!까)(?:지[는도]|진)\s*않|아(?:니|닌|님|닙|닐|냐|녜|녔)|(?:^|\s)안\s|없었다|부인(?:했|하였|한다|하는|한\s)|하지\s*않|적(?:이|은|도)?\s*없|(?:^|\s)못\s/;
/**
 * The denial of a threat itself: 협박을 안 했다, 협박하지는 않았다, 협박한 적 없다, 협박한 건 아니다, 협박했다고는 안
 * 했다. A denial written before the threat word is part of what was threatened.
 */
const THREAT_DENIED = new RegExp(
  [
    "(?:협박|위협)(?:[을를은는도만]|조차|마저)?\\s*(?:안|못)\\s",
    "(?:협박|위협)(?:하|(?:[을를은는도만]|조차|마저)\\s*하)?(?:지(?:는|도)?|진)\\s*(?:않|못)",
    "(?:협박|위협)한\\s*적.*없",
    "(?:협박|위협)\\S*(?:\\s+\\S+)?\\s+(?:건|게|것은|것이|거는|거)\\s*아(?:니|닌|님|닙|닐|냐|녜|녔)",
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
 * "때린 적이 한 번도 없어요", "연락한 적이 아직은 없어요", "때린 사실이 없다고": 적, 일 or 사실 after the -ㄴ form of a verb, then 없다 in the same clause.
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
    if (/^(?:적|일|사실|바)(?:이|은|도|가|는)?$/.test(word.text) && verbBefore(index)) open = true;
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
  // "사과를 안했어요", "연락을 못했어요", "사과를 안하고 갔어요": a negation written together with the verb it denies.
  const attached = attachedDenial(verb) || (!split && /^[안못](?:하|해|했|함|한|할|합)/.test(verb.text));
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

/** What the particles of a sentence say of it as a whole: the first subject, whom the particles give it, and the wording from the first predicate on. */
type Whole = {
  actor: Mention; target: Mention | undefined;
  start: number; action: string; kind: string; score: number;
  polarity: SourceRelation["polarity"]; mutual: boolean;
};
function readWhole(sentence: string, tokens: Eojeol[], names: Mention[], vector?: ArrayLike<number> | null): Whole | null {
  const ranked = classifyRelation(sentence, vector);
  const kind = ranked[0].label;
  const subjects = names.filter((m) => m.role === "subject");
  let actor: Mention | undefined = subjects[0];
  const others = names.filter((m) => m.role !== "subject" && (!actor || m.text !== actor.text));
  let target = pick(others, "dative", "source") ?? pick(others, "object", "comitative");
  if (kind === "family" || kind === "work") target ??= pick(others, "genitive", "locative");
  if (kind === "family" && !target && new Set(names.map((m) => m.text)).size === 2) {
    actor = names[0];
    target = names.find((m) => m.text !== actor!.text);
  }
  // 민수 문자 옴, 민수 전화 와서 받았어: whose message came is who sent it.
  actor ??= names.find((m) => m.role === "genitive" && sentBy(tokens, m));
  if (!actor) return null;

  const boundary = Math.max(actor.end, target?.end ?? actor.end);
  const start = actionStart(tokens, boundary);
  const end = actionEnd(sentence, tokens, start);
  const action = wordingFrom(end ? sentence.slice(0, end) : sentence, start).slice(0, ACTION_LIMIT) || RELATION_LABELS[kind] + " 언급";
  // "이서연과 계약도 맺었어요", "이서연과 약속을 맺지는 않았어요": an agreement is made with each other, whatever words
  // the wording keeps before its verb.
  const mutual = !!target && target.role === "comitative" && agreed(action);

  // 못하다 is read from the participants on, so that the clause before it ("소리를 질러서 말도 못했어요") and the 잘 of
  // 잘 못했어요 are seen even when the wording leaves them out.
  let denied = DENIED.test(sentence) || neverDid(tokens, names) || deniesOwnPredicate(tokens, Math.min(start, boundary));
  if (kind === "threat" && /협박|위협/.test(action) && !deniesThreat(action)) denied = false;
  const hearsay = HEARSAY.test(sentence);
  const planned = PLANNED.test(action) && !denied;
  const polarity: SourceRelation["polarity"] =
    hearsay || subjects.length > 1 ? "uncertain" : denied ? "denied" : planned ? "planned" : UNCERTAIN.test(sentence) ? "uncertain" : "reported";

  // Passive wording and "received from" name the affected party first. 맞고소 and 맞고발 (a counter-complaint) are
  // acts of their own, not the passive 맞고.
  if (target && /맞았|맞고(?![소발])|얻어맞|폭행당|협박당|괴롭힘당|당했/.test(action)) [actor, target] = [target, actor];
  else if (target && kind === "payment" && /받았다|받았다고|받았어|받았습니다|수령했|돌려받|빌렸/.test(action) && target.role !== "object")
    [actor, target] = [target, actor];
  // Embedded testimony and unclear subjects keep the quote without inventing a direction.
  if (hearsay || subjects.length > 1) target = undefined;
  return { actor, target, start, action, kind, score: ranked[0].score, polarity, mutual };
}

/** 아니냐고, 아니었냐고, 아니니: what is asked, not denied. */
const ASKS_IF_NOT = /아니(?:었|였)?(?:느냐|냐|니)\S*/g;
/**
 * 안 갚겠다고 했어요, 못 준다고 해요, 돌려주지 않는대요, 줄 수 없다고 했어요: whether what one said is of now or of what is to
 * come. One who refuses so denies nothing that was done, as 안 때렸다고 했어요 and 그런 적 없다고 했어요 do.
 */
const saysOfNow = (said: string) =>
  // 안 그럴 거라고: nor of what is to come.
  /[겠는][다대]|수(?:가|는|도)? ?없[다대]/.test(said) || finalOf(/([가-힣]) ?(?:거|것)이?라(?:고|며|면서)/.exec(said)?.[1] ?? "") === "ㄹ" || [...said.matchAll(/([가-힣])[다대]/g)].some(([, before]) => finalOf(before) === "ㄴ");
/** 했어요, 말했어요, 주장해요, 우겨요, 잡아뗐어요: that something was said, and nothing else done by it. */
const ONLY_SAYS =
  /(?:^| )(?:하|했|한|할|함|합|해|말|얘기|이야기|주장|그러|그랬|그런|그럽|그래|우기|우겼|우겨|우긴|잡아[떼뗐뗀]|발뺌|부인|진술|증언|답|대답|답변|설명|해명|변명|보고|통보|통지|전하|전했|전해|전달|들|듣|믿|생각|알|적|썼|쓰|써|되|돼|됐|판단|확인|확신|인정|시인|고백|자백|털어놓|둘러[대댔]|시치미)[가-힣]*[^가-힣]*$/;
/** 욕을 했어요, 신고했어요, 소리를 질렀어요, 화를 냈어요: what is done by saying it. */
const DOES_BY_IT = /(?:^| )(?:욕|욕설|폭언|막말|협박|위협|신고|고소|고발|항의|잔소리|비난|비아냥|조롱|모욕|반말|삿대질|행패|시비|해코지|보복|폭행)(?:을|를|도|까지|만)? ?(?:하|했|한|할|함|합|해|퍼부|퍼붓|쏟아)/;
/** 협박하지 않았다고, 안 때렸대요: what one said is of what was done, so that a denial in it denies that. */
const saysOfThen = (said: string) => { const at = said.search(/[다대](?:고|며|면서|요)?[^가-힣]*$/); return at > 0 && finalOf(said[at - 1]) === "ㅆ" && said[at - 1] !== "겠"; };
/**
 * 저만 때린 게 아니에요, 욕만 한 게 아니라, 한 번만 그런 게 아니에요: that and more. Not 위협만 했다는 건 아니에요, which takes back
 * what is said. `first` is where the predicate starts.
 */
const saysNotOnly = (words: Eojeol[], first: number) =>
  /(?:^|[^다라자냐] )(?:게|것이|건|것은|거) ?아[니닌닙님녔닐]/.test(words.slice(first).map((t) => t.text.replace(/([다라자냐])는$/, "$1")).join(" ")) && words.slice(0, first + 1).some((t) => (t.josa === "만" && t.stem.length > 0) || (/(?:[을를이가]|기|로|에|에서|한테|에게)만$/.test(t.text) && !/지만$/.test(t.text)));
/**
 * Whether a clause denies the act it tells: 갚지 않았어요, 때린 적이 없어요, 연락을 한 번도 못했어요, 못 봤다고 했어요. The
 * words of its predicate are asked first, so that what else the clause holds denies nothing (안 쓰는 유모차를 팔았어요,
 * 아니 걔가 때렸어요), then the endings the whole clause has to show, and at last the reader trained on statements
 * (사과도 없었고요, 답이 없습니다).
 */
const quoteless = ({ predicate: { quote } }: Act["frame"]) => quote === undefined;
function deniesAct(sentence: string, tokens: Eojeol[], act: Act, people: Mention[]) {
  const { frame } = act, { first, last } = frame.predicate;
  // 언니한테 안 때렸다고 말했어요: what is told denies nothing of the telling.
  const from = frame.tells ? first : frame.from, words = tokens.slice(from, last + 1);
  if (saysNotOnly(words, first - from) || keepsFrom(frame.words)) return false;
  // "나 아니야"라고 했어요: said so, whatever it was that was not.
  if (frame.predicate.form.stem === "아니" && frame.predicate.quote !== undefined && frame.predicate.quote === first) return DENIED.test(sentence.slice(tokens[Math.min(first + 1, last)].start, tokens[last].end).replace(ASKS_IF_NOT, ""));
  // 제 팔을 잡고 놓지 않았어요: held on all the while.
  if (/^(?:놓|놔|놔주|놓아주|풀어주)$/.test(frame.predicate.form.stem) && quoteless(frame)) return false;
  // 목소리 높이는 일 없이, 다투는 일도 없이: it never came to that.
  if (/(?:는|[가-힣]) (?:일|적)(?:이|도)? 없이/.test(frame.words.join(" ")) && words.some((t, k) => /^(?:일|적)(?:이|도)?$/.test(t.text) && words[k + 1]?.text.startsWith("없이"))) return true;
  // "너 하나 자르는 건 일도 아니다"라며 협박: 아니다 is of what was said, between marks.
  if ((frame.predicate.quote === undefined || frame.predicate.quote === last) && tokens[last].closesQuote && (tokens[last].told || /["'”’」』](?:이?라며|이?라면서|이?라고|며|면서|고)$/.test(tokens[last].text))) return false;
  // 적이 한 명도 없어요, 증거가 없어요: what there is none of, where nothing anyone would have done is told. Not 때린 적이 없어요.
  if (frame.predicate.form.stem === "없" && tellsHowOneIs(act)) return neverDid(words, people);
  // 가만두지 않겠다고 협박했어요, 못 준다고 했어요: what is threatened or refused is no denial, only the saying itself may be denied.
  const quote = frame.predicate.quote ?? (/대(?:요|서|)$|[다라자냐](?:며|면서)$/.test(tokens[last].text) ? last : undefined);
  // "양육비 못 줘"라고 했어요: as it would be told (못 준다고), and not by the ending it had in speech.
  const quoted = quote === undefined ? "" : tokens.slice(first, quote + 1).some((t) => t.told) ? tokens.slice(first, quote + 1).map((t) => t.text).join(" ") : sentence.slice(tokens[first].start, tokens[quote].end);
  // 협박한 적이 없다고 했어요, 협박하지 않았다고 했어요 deny it. 돈을 안 갚았다고 협박했어요, 숙제를 안 했다고 때렸어요: only what for.
  const says = quote !== undefined && quote < last ? sentence.slice(tokens[quote + 1].start, tokens[last].end) : "";
  if (says && frame.passesOn) return DENIED.test(says);
  const why = !!says && (!ONLY_SAYS.test(says) || DOES_BY_IT.test(says));
  // 못 배웠다고 하셨어요: what someone is run down for, and no denial.
  const upheld = quote !== undefined && (why || INSULT.test(quoted) || (!saysOfThen(quoted) && !neverDid(tokens.slice(frame.from, quote + 1), people) && ((kindOf([act]).kind === "threat" && sortOf(frame.predicate.form.stem, [...(frame.noun ? [frame.noun] : []), ...frame.objects]) !== "threat") || saysOfNow(quoted))));
  if (upheld && quote === last) return false;
  const said = sentence.slice(tokens[upheld ? quote + 1 : first].start, tokens[last].end).replace(ASKS_IF_NOT, "").replace(COUNTLESS, "");
  if (upheld) return DENIED.test(said);
  const after = Math.max(-1, ...frame.people.filter((p) => p.at < first).map((p) => p.at)) + 1;
  // 때렸을 리가 없어요: it cannot be so. 안 때렸을 리가 없어요: and so it is.
  const noWay = /([가-힣])\s?리(?:가|는|도)?\s*(?:없|만무)/.exec(said);
  if (noWay && finalOf(noWay[1]) === "ㄹ") return !/(?:^|\s)(?:안|못)\s|지\s*(?:않|못)/.test(sentence.slice(tokens[from].start, tokens[last].end).split(/\s?리(?:가|는|도)?\s*(?:없|만무)/)[0]);
  // 때리기는커녕 안아 줬어요: far from it.
  if (/기(?:는|은)?커녕$/.test(tokens[first].text)) return true;
  return DENIED.test(said) || neverDid(words, people) || deniesOwnPredicate(words, tokens[Math.max(after, from)].start) || (act.denied.is && act.denied.sure >= 0.7);
}

/**
 * How likely the two of an act must be for it to be shown. At this share about six in seven of the pairs read in
 * statements of writers the model never saw are right; where the particles of the sentence give the same two, less will do.
 */
const PAIR_SURE = 0.65, AGREED_SURE = 0.3;
/** Less will do too right before or after an act that is sure between the same two: 민수 전화 와서 받았어. */
const BESIDE_SURE = 0.5;
/**
 * Where neither is the one who writes and the clause leaves out whom it was done to, two in three are right at that share: this many
 * it takes, for the act can be told of who did it alone. So it does of an act that only tells which one is meant (빌려간 돈).
 */
const OTHERS_SURE = 0.8;
/** The same of two who are only listed. */
const LISTED_SURE = 0.95;
const enough = ({ edge, frame, subject }: Act) => {
  const { from, to } = edge!;
  // 김민수, 박지훈 때림: a list, with a comma and no particle on either, tells of no one doing it to the other.
  if (from.here && to.here && !from.particle && !to.particle && from.span && to.span && to.span.start - from.span.end === 2) return LISTED_SURE;
  if (from.here && to.here) return PAIR_SURE;
  // 제 동생까지 때렸어요: it writes only whom it was done to, who alone would be shown as the one who did it.
  return frame.aside !== "whose" && (from.speaker || to.speaker || (to.here && subject?.key !== to.key)) ? PAIR_SURE : OTHERS_SURE;
};
/** Whether both can be shown: not someone read only from the look of a word (채율이가 …) in another sentence. */
const canStand = (party: Party) => party.here || !!party.near || !party.mention?.tentative;
/** One thing told of two people: the acts that follow one another between them, told in one way. */
type Pair = { from: Party; to: Party | null; both: boolean; sure: number; polarity: SourceRelation["polarity"]; acts: Act[]; related?: Related };
const same = (a: Party, b: Party) => a.key === b.key;
/** 바빠서, 아파서, 힘들다; 짜증나다, 억울하다: how one is or feels, which is not done to anyone. */
const HOW_ONE_IS = new Set(
  ("어리 바쁘 아프 힘들 급하 피곤하 심심하 배고프 졸리 늦 어렵 멀 비싸 춥 덥 무섭 두렵 겁나 부끄럽 창피하 민망하 쑥스럽 귀찮 당황하 놀라 " +
    "짜증나 화나 열받 빡치 답답하 억울하 속상하 서운하 섭섭하 황당하 어이없 기막히 슬프 서글프 우울하 불안하 괴롭 서럽 외롭 지치 지겹 싫 좋").split(" "),
);
/** 바빠서, 무서워요, but not 목이 졸렸어요; 적이 한 명도 없어요, 아무도 없었어요: there is no act in it. 연락이 없어요 and 답이 없어요 say what one does not do. */
const tellsHowOneIs = ({ predicate, frame }: Act) => !feltAbout(frame) && ((HOW_ONE_IS.has(predicate.form.stem) && !(frame.noun && kindOfPredicate(predicate.form.stem, frame.noun)?.includes("h"))) || (/^(?:없|있|많|적)$/.test(predicate.form.stem) && !(frame.noun && namesDoing(frame.noun))));
/** What one says one will do, or asks for (보내겠다고 말했다, 갚아 달라고 했어요), is told as what is still to come. */
const isToCome = (act: Act) => act.predicate.quote !== undefined && act.kind.label !== "threat" && PLANNED.test(act.frame.words.join(" "));
/** 돌려줬다고 들었어요: what others said, whoever the one who heard it is. Not 욕을 들었어요. */
const isHeard = ({ predicate: { quote, last }, frame }: Act) => quote !== undefined && quote < last && /^(?:들[었은어으을음리]|듣)/.test(frame.words.at(-1)!);
/** 저는 이서연이 돈을 돌려줬다고 들었어요: whoever heard of an act is not whom it was done to, unless the words that tell it say so (저를 욕했다고). */
const onlyHears = (act: Act, { speaker }: Party) =>
  speaker && isHeard(act) && !act.frame.people.some((p) => p.speaker && !/^(?:topic|subject)$/.test(p.part)) && !act.subject?.speaker;
/** 때릴 뻔했어요, 맞을 뻔했는데: it came close to it, and was not done. */
/** 박지훈이 저한테 맞았다고 신고했어요: harm of mine, as someone else has it. Not 제가 때렸다고 인정했어요. */
const saidOfMe = ({ edge, kind, predicate: { quote, last }, frame }: Act) => !!edge?.from.speaker && !edge.both && /^(?:violence|threat)$/.test(kind.label) && quote !== undefined && quote < last && !frame.people.some((p) => p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part));
const NEARLY = /(?:^| )[가-힣]*[^가-힣]?뻔(?:했|한|하|함)/;
const polarityOf = (act: Act, denied: boolean): SourceRelation["polarity"] =>
  // 때리지 않았다고 했어요, 때린 적 없대요: harm that someone says was never done is denied, whoever says so.
  act.frame.setRight || (/^(?:violence|threat|payment)$/.test(act.kind.label) && NEARLY.test(act.frame.words.join(" "))) || (denied && isHarm([act]) && (act.predicate.quote !== undefined || (!act.frame.aside && !act.frame.teller && act.frame.held === undefined))) ? "denied" : act.telling.label === "heard" || act.telling.label === "maybe" || saidOfMe(act) || act.frame.unclear || isHeard(act) ? "uncertain" : act.frame.asked && act.telling.label !== "plan" && !isToCome(act) ? "uncertain" : denied ? "denied" : act.telling.label === "plan" || isToCome(act) ? "planned" : "reported";
/** 아는 사람이 없어요, 아무도 없었어요, 돕는 분이 있어요: that there is someone or no one, which no one does. */
const ANYONE = /(?:^|\s)(?:사람|사람들|분|분들|이|애|애들|놈|아무도|아무|누구|누가)$/;
const tellsThereIs = ({ frame, predicate, subject }: Act) => !!frame.empty || !!frame.ofYou || (predicate.form.stem === "있" && !!frame.newcomer) || (/^(?:없|있|많|적)$/.test(predicate.form.stem) && !!subject && ANYONE.test(subject.text));
/** 최도윤이 온다는 걸 안 알려줬어요, 갚는다는 걸 안 지켰어요: the sentence tells of the telling or the keeping, not of what was to be told. */
const PASSES_ON = /^(?:알려주|알리|말|얘기|이야기|전하|전달|밝히|털어놓|설명|숨기|속이|지키|어기|까먹|잊)/;
const onlyPassedOn = (acts: Act[], act: Act) => !!act.frame.aside && /[다라]는$/.test(act.frame.words.at(-1)!) && PASSES_ON.test(acts.slice(acts.indexOf(act) + 1).find((next) => !next.frame.aside)?.predicate.form.stem ?? "");
/** 민수 엄마 옴: of someone written right before the verb with no particle, where the model is not sure who it is told of. */
const besideVerb = ({ edge, frame }: Act): Party | undefined =>
  edge?.from.here && frame.people.some((p) => p.at === frame.predicate.first - 1 && p.part === "loose" && p.start === edge.from.span?.start) ? edge.from : undefined;
/** Someone the clause writes, as the one an act is told of. */
const standing = (p: Participant): Party => ({
  text: p.text, name: (p.same ?? p).text, speaker: p.speaker, office: p.office, here: true, key: "beside:" + (p.same ?? p).text, span: { start: p.start, end: p.end }, particle: p.particle, ...(p.mention ? { mention: p.mention } : {}),
});
/**
 * 큰오빠는 종일 누워만 있어요, 민수 숙제 안 함: where the model is sure of no one, whom the particles make the subject, if no
 * other verb stands between them and the act. Not 로하가 올 줄은 몰랐어요 or 형이 깬 유리창은 그대로예요, which tell of others, nor
 * 제 동생까지 때렸어요 or 제가 훔쳤다고 신고했어요, where it was done to them or is only said of them.
 */
function namedAlone(tokens: Eojeol[], acts: Act[], actor: Mention | undefined): { act: Act; doer: Party } | undefined {
  if (!actor) return undefined;
  for (const act of acts) {
    const { frame, predicate, subject, sure } = act, p = frame.people.find((one) => one.start <= actor.start && actor.end <= one.end && one.at < predicate.last);
    if (!p || act.telling.label === "if" || onlyTheTime(act) || tellsThereIs(act) || (sure.subject >= NOT_THEM && !(subject && subject.span?.start === p.start))) continue;
    if (frame.nested.has(p) || (act.other?.span?.start === p.start && sure.other >= DOER_SURE)) continue;
    if (tokens.slice(p.at + 1, predicate.first).some((token) => isPredicate(token))) continue;
    return { act, doer: standing(p) };
  }
  return undefined;
}
/** So sure of someone else, the model is right against the particles. */
const NOT_THEM = 0.8;
/** 경찰이 왔을 때는, 제가 나갔을 때는: with no one across from them, only the time of what the sentence tells. Not 남편이 때릴 때마다. 알고 보니 tells of nothing done. */
const onlyTheTime = ({ frame, predicate }: Act) =>
  (frame.aside === "when" && !kindOfPredicate(predicate.form.stem, frame.noun)?.includes("h")) || /^(?:알고|듣고) ?보니/.test(frame.words.join(" "));
/** Who an act that tells of no two people is shown to be of: one the sentence names, more likely than not. */
const DOER_SURE = 0.5;
/** How sure it must be of whoever only the text before names, for harm that it tells to no one: 결국 컵을 던졌어요. */
const SURELY_THE_SAME = 0.9;
/** The same beside two others the sentence tells of, unless what they did is harm. */
const ELSE_SURE = 0.8;
/** 저만 때렸어요, 저까지 욕했어요: as likely whom it was done to as who did it. */
const THEM_ALONE = /^(?:만|까지|마저|조차)$/;
function doerOf(act: Act): Party | undefined {
  if (act.sure.subject < DOER_SURE) return besideVerb(act);
  const { subject, frame, predicate } = act;
  // Asked who did it, the one who wrote the text said.
  if (subject?.answered) return subject;
  const does = kindOfPredicate(predicate.form.stem, frame.noun);
  // 손님이 고함을 쳤어요. 사장님은 주방에 계셨어요. 결국 컵을 바닥에 던졌어요: 손님 all the same, told of the text before, where there can be no doubt.
  const goesOn = !!subject && !subject.speaker && !subject.office && act.sure.subject >= SURELY_THE_SAME && /^(?:violence|threat)$/.test(act.kind.label) && act.kind.sure >= 0.5 && act.telling.label === "fact" && !frame.aside && !!does?.includes("h") && does.includes("onlyA") && !predicate.form.undergone;
  if (!subject || !(subject.here || subject.near || goesOn)) return undefined;
  // 제 졸업식에 와서 난장판을 만들겠다고: nor is the one who writes who did it for being named as the one something is of or was done to.
  // 제 자전거를 넘어뜨렸어요: least of all by the clause itself.
  const saidToAct = (part?: string) => /^(?:subject|topic|loose|front)$/.test(part ?? "");
  if (subject.speaker && /^(?:violence|threat)$/.test(act.kind.label) && !(subject.here ? frame.people.some((p) => p.speaker && saidToAct(p.part)) : saidToAct(subject.near?.part))) return undefined;
  // 저를 술에 취해서 밀쳤어요: nor of the being drunk, before which stands only whom it was done to.
  if (subject.speaker && !subject.here && !saidToAct(subject.near?.part)) return undefined;
  if (!subject.speaker || !does?.includes("h")) return subject;
  // 제가 헤어지자고 하면 때려요, 내 우산을 뺏어서 꺾어 버렸어요: that they did harm is told of the one who writes only where its own clause says so.
  // 제가 화가 나서 컵을 던졌어요: or where it says that they were angry enough to.
  if (!subject.here && !frame.roused && does.includes("hasA") && !predicate.form.undergone) return undefined;
  // 제가 협박했다고 고소했어요: only said, by whoever sued, to have done it.
  const said = !subject.here && frame.people.some((p) => p.speaker && frame.nested.has(p));
  return said || (does.includes("onlyA") && !frame.objects.length && THEM_ALONE.test(subject.particle ?? "")) ? undefined : subject;
}
/** The act to show of a sentence that tells of no two people: the gravest whose doer the sentence names, or the first of them. */
function aloneOf(acts: Act[]): { act: Act; doer: Party } | undefined {
  const rank = (act: Act) => (tellsHowOneIs(act) ? 9 : act.kind.sure >= 0.5 ? GRAVITY.indexOf(act.kind.label) : 6) + (standsApart(act.frame) ? 0.5 : 0);
  return acts.reduce<{ act: Act; doer: Party } | undefined>((first, act) => {
    const doer = act.telling.label !== "if" && !onlyTheTime(act) && !tellsThereIs(act) && !onlyPassedOn(acts, act) ? doerOf(act) : undefined;
    // 때렸는지 모르겠어요: what the writer does not know is no act of theirs.
    if (doer?.speaker && act.predicate.form.stem === "모르") return first;
    return doer && !(first && rank(first.act) <= rank(act)) ? { act, doer } : first;
  }, undefined);
}
/**
 * 큰애가 아빠한테 전화해 봤지만, 박지훈은 최유나를 밀치지 않았다고 말했다: whom the clause itself marks as the one it was
 * done to, or as the one that what is told is about. Found for an act whose two the model is not sure of.
 */
function markedBeside(act: Act): Party | undefined {
  const { people, predicate, nested } = act.frame, own = act.subject?.span;
  const other = people.find((p) => p.at < predicate.last && !(own && p.start < own.end && own.start < p.end) && (p.speaker || !!p.mention) &&
    (/^(?:한테|에게|께)/.test(p.particle) ? !nested.has(p) : predicate.quote !== undefined && !!p.mention && (!p.mention.ambiguous || isHeard(act)) && /^[을를]$/.test(p.particle)));
  if (!other) return undefined;
  return standing(other);
}
/** The same act told twice, 위협 in 위협한 게 아니라고 하는데 분명히 위협했어요. */
const actName = (act: Act) => (act.frame.noun ?? act.predicate.form.stem).replace(/(?<=.)하$/, "");
/**
 * 때렸다고들 하는데 때린 건 아니에요, 위협한 게 아니라고 하는데 분명히 위협했어요: whether an act tells the one before it again, denied where
 * that was told or told where it was denied, with no one named the second time. Not 때려서 때렸어요.
 */
const toldAgain = (before: Act | undefined, act: Act, denies: (act: Act) => boolean) =>
  // 월급을 줬다고 하는데 안 줬어요: and so where it does not say again what.
  !!before && before.predicate.link === "but" && (actName(before) === actName(act) || (before.predicate.quote !== undefined && before.predicate.form.stem === act.predicate.form.stem && !act.frame.noun && !act.frame.objects.length)) && act.frame.people.every((p) => act.frame.nested.has(p)) && denies(before) !== denies(act);
/** 욕하고 and 욕했어요 of 김민수도 욕하고 박지훈도 욕했어요: the act a clause tells of someone else as well. */
const inTurnWith = (acts: Act[], act: Act) => acts.filter((other, k) => {
  const at = acts.indexOf(act);
  return Math.abs(k - at) === 1 && !!acts[Math.max(k, at)].frame.too && actName(other) === actName(act);
});
/** `agreed` tells whether the particles of the whole sentence give the same two. */
/** 제가 때렸어요, 제가 화가 나서 컵을 던졌어요: that the one who writes did harm is shown only where the sentence says that it was them. Not 접시를 깨뜨렸어요, of no one it names. */
const blamesWriter = ({ edge, kind, frame, predicate }: Act) =>
  !!edge?.from.speaker && !edge.both && /^(?:violence|threat)$/.test(kind.label) && !frame.roused && !predicate.form.undergone && (!edge.from.here || /^(?:와|과|랑|이랑|하고)$/.test(edge.from.particle ?? "")) && !/^(?:subject|topic|loose|front)$/.test(edge.from.near?.part ?? "");
function pairsOf(acts: Act[], agreed: (edge: NonNullable<Act["edge"]>) => boolean, denies: (act: Act) => boolean, onAnotherDay: (act: Act) => boolean): Pair[] {
  const pairs: Pair[] = [];
  let open = false;
  const between = (a: Act["edge"], b: Act["edge"]) => !!a && !!b && a.both === b.both && same(a.from, b.from) && same(a.to, b.to);
  acts.forEach((act, k) => { if (acts[k - 1]?.edge && toldAgain(acts[k - 1], act, denies)) act.edge = { ...acts[k - 1].edge! }; });
  // 한수빈은 이서연이 돈을 돌려줬다는 말을 들었다: whoever heard of it is not whom it was done to; both have to stand in what was heard.
  const told = acts.filter((act) => act.edge && !act.frame.empty && !act.frame.ofYou && canStand(act.edge.from) && canStand(act.edge.to) && !onlyHears(act, act.edge.from) && !onlyHears(act, act.edge.to) && act.telling.label !== "if" && (act.predicate.quote !== undefined || !tellsHowOneIs(act)) && (act.frame.aside !== "heard" || (act.edge.from.here && (act.edge.to.here || (!!act.frame.teller && (!!act.frame.again || act.edge.to.key === acts[acts.indexOf(act) + 1]?.subject?.key))))));
  const known = told.filter((act) => act.edge!.sure >= enough(act) && !blamesWriter(act));
  // Not 산 of 어제 산 우산을 저한테 던졌어요, which only tells which one.
  const beside = (act: Act) => (act.frame.aside !== "whose" || act.frame.people.some((p) => p.named)) && act.edge!.sure >= BESIDE_SURE && [-1, 1].some((step) => known.some((other) => other === acts[acts.indexOf(act) + step] && between(other.edge, act.edge)));
  // 김민수도 욕하고 박지훈도 욕했어요: said of each alike, so what is sure of the one holds for the other.
  const alike = (act: Act) => act.edge!.sure >= AGREED_SURE && inTurnWith(acts, act).some((other) => known.includes(other) && other.edge!.both === act.edge!.both && (same(other.edge!.to, act.edge!.to) || same(other.edge!.from, act.edge!.from)));
  const sure = told.filter((act) => known.includes(act) || beside(act) || alike(act));
  const shown = new Set(told.filter((act) => sure.includes(act) || (!blamesWriter(act) && act.edge!.sure >= AGREED_SURE && agreed(act.edge!) && !sure.some((other) => between(other.edge, act.edge)))));
  for (const act of acts) {
    const { edge } = act, last = pairs.at(-1);
    if (!edge || !shown.has(act)) {
      // 때리고 나가서 문을 잠그고 또 때렸어요: what the same one did in between parts no act.
      if (open && !(act.subject && last?.acts.at(-1)!.subject && same(act.subject, last.acts.at(-1)!.subject!))) open = false;
      continue;
    }
    const polarity = polarityOf(act, denies(act));
    if (open && last && last.polarity === polarity && last.both === edge.both && same(last.from, edge.from) && same(last.to, edge.to)) {
      // 민수가 전화해서 받았어요: the one who writes took what is told already. Not 찾아와서 맞았어요, which tells more.
      const before = last.acts.at(-1)!;
      if (!edge.both && act.dir === "<" && before.dir !== "<" && GRAVITY.indexOf(act.kind.label) >= GRAVITY.indexOf(before.kind.label)) continue;
      last.acts.push(act);
      last.sure = Math.max(last.sure, edge.sure);
      if (edge.from.here && !last.from.here) last.from = edge.from;
      if (edge.to.here && !last.to.here) last.to = edge.to;
      continue;
    }
    pairs.push({ from: edge.from, to: edge.to, both: edge.both, sure: edge.sure, polarity, acts: [act] });
    open = true;
  }
  // 박지훈이 저를 때렸는데 자기는 안 때렸대요: what the one who writes tells of stands, whatever others say of it; and so it does beside 오늘은 안 때렸어요.
  const flatly = (pair: Pair) => pair.polarity === "reported" && pair.acts.every((act) => act.predicate.quote === undefined && act.telling.label === "fact" && !isHeard(act));
  const saidByThem = (pair: Pair) => pair.polarity === "denied" && pair.acts.some((act) => act.predicate.quote !== undefined || act.telling.label === "heard" || isHeard(act) || onAnotherDay(act));
  // 위협한 게 아니라고 하는데 분명히 위협했어요, 협박을 했다고들 하는데 협박한 건 아니에요: of the same act denied and told, the last word counts.
  return pairs.filter((pair, k) => !pairs.slice(k + 1).some((later) =>
    !(flatly(pair) && saidByThem(later)) && (later.polarity === "denied") !== (pair.polarity === "denied") && later.both === pair.both && same(later.from, pair.from) && same(later.to, pair.to) &&
    // 월급을 줬다고 하는데 안 줬어요: though what it was is written once.
    later.acts.some((a) => pair.acts.some((b) => actName(a) === actName(b) || (b.predicate.quote !== undefined && a.predicate.form.stem === b.predicate.form.stem && (!a.frame.noun || !b.frame.noun))))));
}
/**
 * Where the wording of an act starts: at its predicate, with the word that denies it and the noun a light verb goes with
 * (연락을 한 번도 안 했어요), in the act's own clause, after whoever stands in it.
 */
function wordingStart(tokens: Eojeol[], frame: Act["frame"]): number {
  const { predicate, from, people, nested, nounAt, each, passesOn, tells } = frame, { first, verb, last, form } = predicate;
  // 경찰에 돈을 뺏겼다고 신고했어요, 언니한테 남편이 저를 때렸다고 말했어요: with what is told, and whoever it is of.
  if (tells) return Math.min(wordingStart(tokens, { ...frame, predicate: tells, tells: undefined, passesOn: undefined }), ...people.filter((p) => nested.has(p) && p.at < tells.first).map((p) => tokens[p.from].start));
  // 죽이겠다는 말을 들었어요: with the words themselves.
  if (frame.carries) return wordingStart(tokens, frame.carries.of);
  // 담임은 김민수가 저를 때렸대요: what 담임 says is of 김민수.
  const of = passesOn ? people.find((p) => nested.has(p) && /^(?:subject|topic)$/.test(p.part) && p.at < first && first - p.from <= 6) : undefined;
  if (of) return tokens[of.from].start;
  let own = from;
  for (const p of people) if (p.at < first) own = Math.max(own, p.at + 1);
  while (own < first && CONJUNCTION.test(tokens[own].text)) own++;
  // 빌려준 돈을 안 갚았어요: from after a verb that only tells of a noun of the clause.
  for (let k = first - 1; k >= own; k--) if (isPredicate(tokens[k])) own = k + 1;
  // 사과 한마디 없어요, 연락이 없습니다, 연락 한 통 안 했어요: what there is none of tells the act.
  // Not 숙제를 어제까지 못했어요, where the noun is what it was done to.
  if (nounAt !== undefined && nounAt >= own && (/^(?:없|있)$/.test(form.stem) || (form.stem === "하" && (form.denied || nounAt < first - 1) && !THINGS.has(tokens[nounAt].stem)))) return tokens[nounAt].start;
  // 또 전화했어요, 다 때렸어요: how often and how much is not part of the act.
  let begins = first;
  while (begins < verb && /^(?:잘|더|다|막|또)$/.test(tokens[begins].text)) begins++;
  const words = tokens.slice(Math.min(own, begins), last + 1);
  const start = Math.min(actionStart(words, words[0].start), tokens[begins].start), at = tokens.findIndex((t) => t.start === start);
  // 서로 때렸어요, 서로에게 욕을 했어요: what tells that neither did it alone.
  if (each) for (let k = own; k < at; k++) if (/^(?:서로|상호)/.test(tokens[k].text) && start - tokens[k].start <= 20) return tokens[k].start;
  // 그만 나오라고 했어요, 그만 소리 지르라고 했어요: without it the act would be the other way round.
  return at > own && tokens[at - 1].text === "그만" ? tokens[at - 1].start : start;
}
/** '바보'라고 했어요, "너 죽는다"고 했어요: with all that is in the quotation marks, or as many of its last words as a caption holds. */
function fromTheOpeningMark(sentence: string, tokens: Eojeol[], { predicate: { quote, last } }: Act["frame"], start: number): number {
  if (quote === undefined || !tokens[quote].closesQuote) return start;
  let open = quote;
  while (open > 0 && !tokens[open].opensQuote) open--;
  // Of several sentences in the marks, the ones before it as well: the mark stands before them all.
  const before = sentence.slice(0, tokens[open].start), mark = /["'“‘「『]$/.test(before) || !tokens[open].opensQuote ? tokens[open].start - 1 : before.search(/["“‘「『](?=[^"”’」』]*$)|(?:^|\s)'(?=[^']*$)/) + (/\s'[^']*$/.test(before) && !/["“‘「『][^"”’」』]*$/.test(before) ? 1 : 0);
  if (!tokens[open].opensQuote || mark < 0 || mark >= start || !/["'“‘「『]/.test(sentence[mark])) return start;
  if (tokens[last].end - mark <= QUOTED_LIMIT) return mark;
  const from = tokens.findIndex((token, k) => k > open && tokens[last].end - token.start <= QUOTED_LIMIT);
  return from > open && from <= quote ? Math.min(start, tokens[from].start) : start;
}
/** As long as what is quoted may be and still be shown whole: as much as a caption holds. */
const QUOTED_LIMIT = 36;
/**
 * The words that tell the acts of a pair, and what the one who acts goes on to do in the clauses after them (때리고 문을
 * 잠그고 나갔어요). `rest` are the acts of the sentence after the last of the pair, up to the next pair, and `around` the
 * one whose clause an act is told inside (때린 걸 엄마가 봤어요), whose words belong to its wording.
 */
function wordingOf(sentence: string, tokens: Eojeol[], acts: Act[], rest: Act[], around?: Act): { start: number; end: number } {
  const start = fromTheOpeningMark(sentence, tokens, acts[0].frame, wordingStart(tokens, acts[0].frame));
  const endOf = (act: Act) => tokens[act.predicate.last].end;
  let end = endOf(acts[0]);
  const doer = acts.at(-1)!.subject;
  const goesOn: Act[] = [];
  let before = acts.at(-1)!;
  for (const act of rest) {
    if (!doer || !act.subject || !same(act.subject, doer) || act.sure.subject < SAME_SUBJECT || act.telling.label === "if" || !ONE_DOES_BOTH.test(tokens[before.predicate.last].text)) break;
    goesOn.push(act);
    before = act;
  }
  for (const act of [...acts.slice(1), ...goesOn]) if (endOf(act) - start <= ACTION_LIMIT) end = endOf(act); else break;
  if (around && endOf(around) - start <= ACTION_LIMIT) end = Math.max(end, endOf(around));
  // 전화 옴 받기 싫음: not how the one who writes feels about it.
  const closed = actionEnd(sentence, tokens, start);
  if (closed && closed >= endOf(acts[0])) end = Math.min(end, closed);
  return { start, end: start + sentence.slice(start, end).replace(/[\s.!?…"'”’」』]+$/, "").length };
}
/** 저를 괴롭히던 팀장이, 어제 보낸 문자를: up to the noun an act tells of, where that is not named after it (때린 건 김민수예요). */
function wordingToHead(tokens: Eojeol[], acts: Act[]): { start: number; end: number } {
  const { predicate: { last }, people } = acts.at(-1)!.frame, start = wordingStart(tokens, acts[0].frame), next = tokens[amountEnd(tokens, last + 1)];
  const someone = people.find((p) => p.head)?.end, copula = next && formOf(next.text)?.copula ? formOf(next.text)!.noun : undefined;
  // 때리는 상황이에요, 빌려준 돈인데: the noun, without its copula.
  return { start, end: someone ?? (next && !/^(?:거|것|건|게|걸|일)$/.test(copula ?? next.stem) ? next.start + (copula ?? next.stem).length : tokens[last].end) };
}
/** 저를 때린 뒤로, 욕할 때마다, 해고한 다음 날, 돈을 빌려준 지 1년이 넘었어요: up to what it sets the time or the cause by. */
function wordingToScene(tokens: Eojeol[], acts: Act[], around?: Act): { start: number; end: number } {
  const { last } = acts.at(-1)!.frame.predicate, start = wordingStart(tokens, acts[0].frame), head = tokens[last + 1], then = tokens[last + 2];
  const long = around && /^지/.test(head.text) ? tokens[around.predicate.last].end : head.text === "다음" && then && /^(?:날|달|주|해|번|학기|월요|화요|수요|목요|금요|토요|일요)/.test(then.text) ? then.end : head.end;
  return { start, end: long - (/[.,!?…~]+$/.exec(tokens.find((t) => t.end === long)!.text)?.[0].length ?? 0) };
}
/** How sure it must be that the clause after an act is about the same one for the wording to go on over it. */
const SAME_SUBJECT = 0.45;
/** 때리고, 때려서, 때리면서, 때리다가: what one goes on from to what one does next. After 때리니까, 때리자 or 때렸는데 it is as often someone else. */
const ONE_DOES_BOTH = /(?:고|고서|구|며|면서|다가|[아어여해려와져워춰줘봐내대]서|느라|느라고)$/;
/** Which sort of act a wording of several is told as: the gravest of those the model is fairly sure of. */
const GRAVITY = ["violence", "threat", "payment", "work", "family", "communication", "other"];
function kindOf(acts: Act[]): { kind: string; score: number } {
  // 담임은 김민수가 저를 협박했대요: 담임 only says so.
  const sure = acts.filter((a) => a.kind.sure >= 0.5), done = acts.filter((a) => !a.frame.passesOn);
  // 협박했어요, 위협을 했어요: names its kind itself.
  // Not 협박하지 말라고 했어요, 협박하지 않겠다고 했어요.
  const named = done.find((a) => /협박|위협/.test(a.frame.words.join(" ") + " " + (a.frame.noun ?? "")) && !/(?:협박|위협)(?:은|을|를|도)? ?(?:하)?지(?:는|도|를)? ?(?:말|마[라고]|않)/.test(a.frame.words.join(" ")));
  if (named) return { kind: "threat", score: Math.max(0.5, named.kind.label === "threat" ? named.kind.sure : 0) };
  // 폭행을 당했어요, 추행했어요: so does this.
  const struck = done.find((a) => /폭행|폭력|추행|구타|강간|강제추행|몸싸움/.test(a.frame.noun ?? "") || /^(?:성?폭행|성?추행|구타|강간)/.test(a.predicate.form.stem));
  if (struck) return { kind: "violence", score: Math.max(0.5, struck.kind.label === "violence" ? struck.kind.sure : 0) };
  // 때리는 시늉을 했어요, 죽이는 척했어요: a threat, not what it plays at.
  const plays = done.find((a) => /(?:^| )(?:시늉|흉내|척|체)/.test(a.frame.words.join(" ")) && a.kind.label === "violence");
  if (plays) return { kind: "threat", score: plays.kind.sure };
  const act = [...(sure.length ? sure : acts)].sort((a, b) => GRAVITY.indexOf(a.kind.label) - GRAVITY.indexOf(b.kind.label) || b.kind.sure - a.kind.sure)[0];
  return { kind: act.kind.label, score: act.kind.sure };
}
/**
 * How sure it must be who did it, to whom, and that it was harm, all together, for someone to be shown as having done harm. In
 * texts of five kinds that the rules and the model had not been fitted to, eight in ten of the harms shown at any share were of the
 * right people; at this share nine in ten are, with less than half of the wrong ones left and seven in eight of the right ones kept.
 * Below it the sentence is kept as it is written, and no one is named for it. Less will do where the clause itself writes both.
 */
const HARM_SURE = 0.75, WRITTEN_SURE = 0.6;
/** How likely it must be harm for a sentence to be listed as one that does not say clearly whose it was. */
const HARM_TOLD = 0.6;
/** How likely it is that harm of either sort is told of. */
const sureOfHarm = (acts: Act[]) => Math.max(kindOf(acts).score, ...acts.filter((act) => /^(?:violence|threat)$/.test(act.kind.label)).map((act) => act.kind.harm ?? act.kind.sure));
const isHarm = (acts: Act[]) => /^(?:violence|threat)$/.test(kindOf(acts).kind);
/** 삼촌이 문을 걷어찼어요: whether the clause says of them with 이 or 가 what is harm by its verb alone. */
const saysWho = ({ acts, from }: Pick<Pair, "acts" | "from">) =>
  acts.some(({ frame, predicate: { form } }) => frame.people.some((p) => p.start === from.span?.start && p.part === "subject" && /^(?:이|가|께서)$/.test(p.particle) && !p.mayOwn && !frame.nested.has(p)) && ["h", "onlyA"].every((k) => kindOfPredicate(form.stem, frame.noun)?.includes(k)));
/** 서문결이 '한 번만 더 이르면 흙 넣는다'고 했대요: whether the clause writes who says the words that do the harm. */
const saysItself = ({ acts, from }: Pick<Pair, "acts" | "from">) =>
  from.here && !from.speaker && acts.some(({ frame, predicate: { quote } }) => (quote !== undefined || frame.predicate.link === "quote") && !frame.passesOn && frame.people.some((p) => p.start === from.span?.start && /^(?:subject|topic)$/.test(p.part) && !frame.nested.has(p)));
/** 이모부가 소리를 질렀어요, 의자를 걷어찼어요: whoever the clause writes did it, though it is not sure whom it was at; told of them alone. */
function onlyWhoDidIt<P extends Omit<Pair, "sure"> & { sure?: number }>(pair: P): P {
  const { acts, from, to, both, related, sure } = pair, [act] = acts, { quote, first } = act.predicate;
  // 정우진이 이서연을 해고하겠다고 협박했어요: a threat by its own word, whomever it was said to.
  const aloud = quote !== undefined && /^(?:.* )?(?:협박|위협|공갈|욕|욕설|고함|호통|소리|윽박)/.test(act.frame.words.slice(quote - first + 1).join(" "));
  // 구 팀장님이 '이거 초등학생이 썼어?' 하시더라고요: said by them, whomever it was meant for.
  const itself = quote !== undefined && !aloud && saysItself(pair);
  if (!to || related || both || !from.here || from.speaker || to.here || (to.near && !saysWho(pair)) || act.dir !== ">" || act.predicate.form.undergone || act.frame.again || act.frame.otherSide || (quote !== undefined && !aloud && !itself) || !isHarm(acts) || (sure ?? 0) * sureOfHarm(acts) >= (aloud || itself ? HARM_SURE : 0.88)) return pair;
  return Math.max(...acts.map((one) => one.sure.subject)) * sureOfHarm(acts) >= (saysWho(pair) || aloud || itself ? HARM_SURE : 0.95) ? { ...pair, to: null, sure: 0 } : pair;
}
function leftOpen({ acts, from, to, related, sure, polarity }: Omit<Pair, "sure"> & { sure?: number }): boolean {
  // 때리지 않았다고 말했다: and no one is told to have done it. Nor where the one who wrote it has said who it was.
  if (related || polarity === "denied" || from.answered || to?.answered) return false;
  // 최유나, 정하윤, 오세준 셋이서; 최유나 아니면 정하윤이: what is sure of them all is not all sure of each.
  if (acts.some(({ frame: { people } }) => people.some((p) => (p.start === from.span?.start || p.start === from.near?.start) && (!!p.either || !!p.beside || !!p.counted || people.some((o) => o.beside === p))))) return false;
  const [act] = acts, score = sureOfHarm(acts);
  if (!isHarm(acts)) return false;
  // 저 어제 맞았어요: told of whoever it was done to, and of no one who did it.
  if (tellsNoDoer({ acts, to })) return false;
  return (sure || Math.max(...acts.map((one) => one.sure.subject))) * score < ((from.here && !to && saysWho({ acts, from })) || ((from.here || from.near) && to?.here) ? WRITTEN_SURE : HARM_SURE);
}
/** 언니가 말렸는데도 저를 때리려고 했어요: tried, though not done. Not 때리겠대요, which is still to come. */
const wasTried = ({ telling, frame }: Act) => telling.label === "plan" && /려(?:고)? ?(?:했|하였|하다가|하던|하는데|하길래|해서|하자)|려다/.test(frame.words.join(" "));
const unwritten = (relation: SourceRelation) => Number(!!relation.actorImplied) + Number(!!relation.targetImplied);
const grave = (relation: SourceRelation) => (/^(?:violence|threat|payment)$/.test(relation.kind) ? 0 : relation.kind === "other" ? 2 : 1);

/** Whether someone is quoted for what was done to someone: "박지훈이 저를 밀쳤어요", "나도 밀었어". Not "너 이름 뭐야? 밤길 조심해라", which is told as one. */
const tellsOfHarm = ({ frames }: Told) => frames.some((f) => (f.teller || (f.hearsay && f.people.some((p) => p.saysSo))) && !!kindOfPredicate(f.predicate.form.stem, f.noun ?? nounWith(f.predicate.form.stem, f.objects))?.includes("h"));
/**
 * What the one who wrote a text said when asked who did the harm a sentence of it tells of, by the number of the sentence. It is taken
 * where the sentence itself does not say who it was, and never against what it says.
 */
export type Answers = ReadonlyMap<number, readonly string[]>;
/** Those who did it, were `phrase` to say who: 최유나랑 반 친구. */
function doersIn(phrase: string, context: MentionContext): Participant[] {
  const words = `${phrase}${(phrase.charCodeAt(phrase.length - 1) - 0xac00) % 28 ? "이" : "가"} 밀었어요.`, tokens = tokenize(words), people = toldOf(tokens, findMentions(words, tokens, context)).frames.flatMap((frame) => frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p)));
  return people.filter((p) => /^(?:subject|topic|comitative)$/.test(p.part) || people.some((one) => areTogether(one, p)));
}
/** Whom a short answer names (최유나랑 반 친구 → 최유나, 반 친구), or no one. */
export const peopleNamed = (phrase: string, context: MentionContext = {}): string[] => [...new Set(doersIn(phrase, context).map((p) => (p.speaker ? "나" : p.text)))];
/** Someone as they are given in an answer (최유나, 반 친구, 저), to stand where a clause names no one. */
function givenAs(name: string, context: MentionContext): Participant | undefined {
  // 하나: a word of every day, which no clause would be read to name anyone by.
  const [one = doersIn("최유나", {}).map((p) => ({ ...p, mention: p.mention && { ...p.mention, text: name } }))[0]] = doersIn(name, context);
  return one && { ...one, text: one.speaker ? one.text : name, start: -1, end: -1, from: -1, at: -1, particle: "" };
}
/** 저 어제 맞았어요: told of whoever it was done to, and of no one who did it. */
const tellsNoDoer = ({ acts: [act], to }: Pick<Pair, "acts" | "to">) => !to && (act.dir === "<" || !!act.predicate.form.undergone || !kindOfPredicate(act.predicate.form.stem, act.frame.noun)?.includes("hasA"));
export type ReadingOptions = {
  vectors?: SentenceVectors | null;
  /** The same text as the encoder of whole texts has read it. */
  whole?: WholeText | null;
  /** Whether the one who writes tells of themselves (parties.ts, readActs). */
  own?: boolean;
  answers?: Answers;
  /** Whoever the user says they are in a saved conversation, as it calls them (talk.ts). */
  self?: string | null;
  /** Sentences, by their number, that are read elsewhere: the messages of a conversation. */
  apart?: ReadonlySet<number>;
  /** Told of the conversation the text is, where it is one. */
  onTalk?: (talk: Talk) => void;
  /** Gathers the sentences, by their number, that tell of harm which is put down to no one, as it is not clear who did it to whom. */
  open?: Set<string>;
  /** Gathers those that tell of harm and not of who did it: "unsaid" where that is worth asking, "unknown" where they say that no one knows. */
  doers?: Map<string, DoerState>;
};
export type DoerState = "unsaid" | "unknown";
/** The relations of a text. */
export const extractRelations = (text: string, sentences: Sentence[], context: MentionContext = {}, options: ReadingOptions = {}): SourceRelation[] => atOnce(extracting(text, sentences, context, options));
/** How many sentences of a text are read: twenty minutes of talk, or some ten pages. */
export const MOST_SENTENCES = 300;
/** The same, a little at a time. */
export function* extracting(text: string, sentences: Sentence[], context: MentionContext = {}, options: ReadingOptions = {}): Steps<SourceRelation[]> {
  // [박 팀장] [오후 3:15] 너 내일 안 나오면 죽는다: each message as said by whoever sent it to whoever it went to, and what the keeper wrote around them as any text.
  const talk = talkIn(text, sentences.slice(0, MOST_SENTENCES), context, options.self);
  if (!talk) return yield* writtenRelations(text, sentences, context, options);
  const read = wordsReader(context);
  const said = new Set([...talk.messages.map(({ nth }) => nth), ...talk.notices]), around = yield* writtenRelations(text, sentences, context, { ...options, own: options.own || !!talk.me, apart: said });
  options.onTalk?.(talk);
  return [...around, ...(yield* readingTalk(talk, sentences, context, read, yield* judgingTalk(talk)))].sort((a, b) => Number(a.candidateId) - Number(b.candidateId));
}
/** The reader of ordinary texts, for a message with whoever it is from and to put by name. */
const wordsReader = (context: MentionContext) => { const known = { ...context, knownNames: new Set([...(context.knownNames ?? []), ...STAND_INS]) }; return (words: string, own: boolean) => atOnce(relationsOf(words, splitSentences(words), known, { own }, () => undefined)); };
/** How many messages of a long conversation are read one by one, and how many of its sentences are shown: of one with no more than that, all. */
const MOST_READ = 800;
export const MOST_SHOWN = 90;
export type LongTalk = { talk: Talk; relations: SourceRelation[]; /** Its sentences that are shown, by their number. */ shown: number[]; /** How many more something was read of. */ more: number; context: MentionContext };
/**
 * A conversation of more sentences than are shown of one. All of its messages are looked through by what they seem to do, and the ones that seem
 * to matter are read: the end of a conversation of years, which is mostly what it was saved for, as much as its beginning.
 */
export function* readingLongTalk(text: string, sentences: Sentence[], context: MentionContext, options: Pick<ReadingOptions, "self" | "own">): Steps<LongTalk | null> {
  const talk = talkIn(text, sentences, context, options.self);
  if (!talk || talk.messages.length < sentences.length / 2) return null;
  yield;
  const judged = yield* judgingTalk(talk), worth = worthReading(judged, MOST_READ), known = { ...context, knownNames: yield* namingText(worth.map(({ words }) => words), context) }, said = new Set([...talk.messages.map(({ nth }) => nth), ...talk.notices]);
  const around = said.size < sentences.length ? yield* writtenRelations(text, sentences, known, { ...options, own: options.own || !!talk.me, apart: said }) : [];
  const relations = [...around, ...(yield* readingTalk(talk, sentences, known, wordsReader(known), judged, new Set(worth)))], { shown, more } = shownOfTalk(talk, relations, worth, MOST_SHOWN), in_ = new Set(shown);
  return { talk, relations: relations.filter((relation) => in_.has(+relation.candidateId)).sort((a, b) => +a.candidateId - +b.candidateId), shown, more, context: known };
}
function* writtenRelations(text: string, sentences: Sentence[], context: MentionContext, options: ReadingOptions): Steps<SourceRelation[]> {
  const { answers, open, doers } = options;
  const gather = (nth: number, _clause: string, unsaid: Unsaid) => { if (unsaid.open) open?.add(String(nth)); if (unsaid.doer && doers?.get(String(nth)) !== "unsaid") doers?.set(String(nth), unsaid.doer); };
  if (!answers?.size) return yield* relationsOf(text, sentences, context, options, gather);
  // First without the answers, for which clauses of those sentences it is that say no one; then with whoever it was.
  const unsaid = new Map<string, number>(), given = new Map([...answers].map(([nth, names]) => [nth, givenAs(names[0], context)]));
  yield* relationsOf(text, sentences, context, options, (nth, clause, { fills }) => { if (fills && given.get(nth)) unsaid.set(clause, nth); });
  const relations = yield* relationsOf(text, sentences, context, options, gather, (clause) => given.get(unsaid.get(clause)!));
  // 최유나랑 박지훈이요: each of them.
  return relations.flatMap((relation) => {
    const names = relation.actorTold ? answers.get(+relation.candidateId)!.slice(1) : [];
    return [{ ...relation, ...(names.length ? { beside: [...(relation.beside ?? []), ...names] } : {}) }, ...names.map((name, k) => ({ ...relation, id: `${relation.id}~${k + 1}`, actor: name, beside: [relation.actor, ...names.filter((other) => other !== name)] }))];
  });
}
/** Of a clause with harm in it: whether it is put down to no one, whether who did it is left for an answer to fill in, and what it says of that where no one is named. */
type Unsaid = { open: boolean; fills: boolean; doer?: DoerState };
/** 맞았어요, 욕을 들었어요: told of whoever it was done to. */
const suffersIt = ({ frame, predicate: { form } }: Act) => { const does = kindOfPredicate(form.stem, frame.noun ?? nounWith(form.stem, frame.objects)); return !!form.undergone || (!!does?.includes("hasB") && !does.includes("onlyA")); };
const NO_ONE_KNOWN = /^(?:누|누가|누군가|누구|어떤 ?(?:사람|놈|애)|모르는 ?(?:사람|번호)|아무)/;
/** 최유나가 밀었어요, 최유나한테 맞았어요: whether the clause itself writes who did the harm. Not 누가 밀었어요. */
const writesDoer = (act: Act) => act.frame.people.some((p) => !act.frame.nested.has(p) && !act.frame.out.has(p) && (suffersIt(act) ? /^(?:dative|source|comitative)$/ : /^(?:subject|topic)$/).test(p.part) && !NO_ONE_KNOWN.test(p.text));
/** 동생이 던진 공에 이마를 맞았어요, 이모가 컵을 던져 깨뜨림: whether the sentence tells of anyone else doing something, who may be the one. Not 아들이 떠밀렸어요, or 네가 뭔데. */
const tellsOfAnother = (acts: Act[]) => acts.some((act) => act.frame.people.some((p) => !p.speaker && /^(?:subject|topic)$/.test(p.part) && !NO_ONE_KNOWN.test(p.text) && !/^(?:너|네|니|너희|당신|자네|자기|자신|본인)$/.test(p.text) && !(suffersIt(act) && !act.frame.nested.has(p))));
/** 욕할까 봐, 때리거나 욕한 사람은 없었어요, 욕하는 일이 있어서는 안 된다고, 욕하지 마라, 엎고 싶었지만: what was feared, wished or forbidden, or there was none of. */
const NEVER_WAS = /^(?:\S+ ){0,3}?\S*(?:까 ?봐|(?:적|일|사람|사람들|건|것|아이|애|분)(?:이|은|는|도)? (?:없|하나도 없|한 번도 없|있어서는 안|있으면 안)|지 ?(?:마|말)|고 ?싶(?!다고)|(?:면|서는) 안)/;
/** How sure it has to be of harm that the verb by itself does not tell of, before the one who wrote it is asked who did it. */
const SURE_TO_ASK = 0.85;
function* relationsOf(
  text: string, sentences: Sentence[], context: MentionContext, { vectors, own = true, whole, apart }: ReadingOptions,
  /** Told of each clause with harm in it that does not say who did it, with the number of its sentence. */
  onUnsaid: (sentence: number, clause: string, unsaid: Unsaid) => void,
  answeredBy?: (clause: string) => Participant | undefined,
): Steps<SourceRelation[]> {
  const wordsOf = (source: Sentence, nth: number) => {
    if (apart?.has(nth)) return [];
    // 이서연이 "박지훈이 저를 밀쳤어요. 너무 아파요"라고 했어요: each of the sentences it quotes by itself.
    const quoted = isChatLine(source.text, context) ? null : sayingsIn(source.text), sayings = quoted && (quoted.length === 1 || quoted.some(({ text: words }) => { const tokens = tokenize(words); return tellsOfHarm(toldOf(tokens, findMentions(words, tokens, context))); })) ? quoted : null;
    return (sayings ?? [undefined]).map((saying) => {
      const words = saying?.text ?? source.text, tokens = tokenize(words);
      return { source, nth, saying, tokens, names: findMentions(words, tokens, context) };
    });
  }, read: ReturnType<typeof wordsOf> = [];
  for (const [nth, source] of sentences.slice(0, MOST_SENTENCES).entries()) { read.push(...wordsOf(source, nth)); yield; }
  // The acts of each sentence, with whoever a clause leaves out. A line of a saved conversation is left to its own words:
  // each has its own 저, and what someone wrote to someone is no account of what was done.
  let lately: "me" | "other" | null = null;
  const tellOf = ({ source, saying, tokens, names }: (typeof read)[number]): Told => {
    const one = saying ? toldOf(tokens, names, lately) : toldWithForm(source.text, tokens, names, context, lately);
    if (!one.form && isChatLine(source.text, context)) return { tokens, frames: [] };
    if (saying) putBack(one, tokens, names, saying.at);
    lately = aboutAtLast(one) ?? lately;
    Object.assign(one, { start: source.start, names });
    return one;
  }, told: Told[] = [];
  for (const one of read) { told.push(tellOf(one)); yield; }
  const clausesOf = told.map(({ frames }) => frames);
  if (answeredBy) clausesOf.forEach((frames, index) => frames.forEach((frame, k) => { const one = answeredBy(`${index}.${k}`); if (one) frame.answered = one; }));
  const acts = yield* readingActs(told, undefined, own, whole), asToldIn = told.map(({ tokens }) => tokens), ofForm = told.map(({ form }) => !!form);
  const results: SourceRelation[] = [];
  // Of a text with no one else in it but one, it can hardly be anyone else.
  const crowded = new Set(acts.flat().flatMap((act) => act.frame.people.filter((p) => !p.speaker && !p.office && p.points === undefined && !/^(?:(?:한|두|세|네|몇|몇몇|여러|\d+) ?)?(?:명|분|사람|사람들|아무|아무도|누구|누구도|누군가|다들|모두)$/.test(p.text)).map((p) => p.text.split(" ").at(-1)!.replace(/님$/, "")))).size > 1;
  const relate = ({ source, nth, saying, tokens, names }: (typeof read)[number], index: number) => {
    const sentence = source.text, only = !!saying && !saying.last;
    const whole = names.length && !only && !ofForm[index] ? readWhole(sentence, tokens, names, vectors?.get(sentence)) : null;
    const isMention = (party: Party, mention: Mention | undefined) => !!mention && (party.speaker ? mention.firstPerson : party.text === mention.text || party.name === mention.text);
    const agrees = (edge: { from: Party; to: Party; both: boolean }) =>
      !!whole?.target && ((isMention(edge.from, whole.actor) && isMention(edge.to, whole.target)) || (edge.both && isMention(edge.to, whole.actor) && isMention(edge.from, whole.target)));
    // 때리거나 욕한 적 없어요: neither was done.
    const denied = (act: Act): boolean => { const next = act.frame.or && acts[index].find((other) => other.frame === act.frame.or); return deniesAct(sentence, asToldIn[index], act, names) || (!!next && next !== act && denied(next)); };
    const pairs = pairsOf(acts[index], agrees, denied, (act) => asToldIn[index].slice(act.frame.from, act.predicate.first).some((t) => /^(?:오늘|요즘|요새|이제|지금|최근|이번|이번에|그날|그 ?뒤로|그다음|다음)(?:은|는|엔|에는)?$/.test(t.text)));
    // 저와 김민수는 부부예요, 김민수는 제 전 남편이에요: who they are to each other. 박지훈이랑 저랑 같이 가게를 운영했어요: what the two did together.
    acts[index].forEach((act, k) => {
      const related = relatedIn(tokens, act.frame), two = related ? [related.from, related.to] : kindOf([act]).kind !== "violence" && kindOf([act]).kind !== "threat" && act.telling.label !== "if" ? didTogether(tokens, acts[index].map((a) => a.frame), act.frame) : null;
      if (!two) return;
      const [from, to] = two.map(standing), heard = related && /^(?:said|seems|may)$/.test(tellsBy(tokens, act.predicate)), pair: Pair = { from, to, both: true, sure: 1, polarity: heard ? "uncertain" : polarityOf(act, denied(act)), acts: [act], ...(related ? { related } : {}) };
      const at = pairs.findIndex((p) => p.acts.includes(act)), next = pairs.findIndex((p) => acts[index].indexOf(p.acts[0]) > k);
      if (at >= 0) pairs.splice(at, 1, pair); else pairs.splice(next < 0 ? pairs.length : next, 0, pair);
    });
    const mentions = [...new Map(names.map((m) => [m.text, m])).values()].map((m) => ({ text: m.text, kind: m.kind as string, ambiguous: m.ambiguous, ...(m.tentative ? { tentative: true } : {}) }));
    const shared = { candidateId: String(nth), quote: sentence, sourceSpan: { start: source.start, end: source.end }, model: RELATION_MODEL };
    const amountOf = (from: number, to: number) => AMOUNT.exec(sentence.slice(from, to))?.[0].trim() ?? null;
    const byWhole = (target: Mention | undefined): SourceRelation => ({
      ...shared, id: "r" + nth,
      actor: whole!.actor.text, target: target?.text ?? null,
      actorKind: whole!.actor.kind, targetKind: target?.kind ?? null,
      actorAmbiguous: whole!.actor.ambiguous, targetAmbiguous: target?.ambiguous ?? false,
      action: whole!.action, kind: whole!.kind, typeLabel: RELATION_LABELS[whole!.kind] ?? whole!.kind, score: whole!.score,
      // 애들한테 욕했다는 거: only what is said.
      polarity: whole!.polarity === "reported" && /다는 ?(?:거|것|얘기|이야기|말|소문|소식)(?:야|지|요|임|더라)?[.?!\s]*$/.test(sentence) ? "uncertain" : whole!.polarity, directed: whole!.kind !== "family" && !whole!.mutual && !!target,
      amount: amountOf(0, sentence.length), mentions,
    });
    const { act: first, doer } = (!pairs.length && (aloneOf(acts[index]) ?? namedAlone(tokens, acts[index], whole?.actor))) || {}, again = first && acts[index][acts[index].indexOf(first) + 1];
    // 제가 훔쳤다고 하는데 훔친 적이 없어요: the last word on it.
    const alone = again && toldAgain(first, again, denied) ? again : first;
    if (!pairs.length && !alone && !acts[index].length) {
      // A line of a conversation, or a sentence no clause of which could be read: by the particles of the whole of it.
      // Not 그게 형이 아니면 누구겠어요?, which asks who.
      // Nor 언니 나 상담 좀, which asks for something and tells of nothing.
      if (whole && !/^(?:누구|누군)/.test(tokens.at(-1)!.text) && !/^(?:좀|제발|그냥|진짜|정말|응|네|예|요)$/.test(whole.action)) results.push(byWhole(whole.target));
      return;
    }
    const kindOfParty = (party: Party): "person" | "organization" => party.mention?.kind ?? (party.office ? "organization" : "person");
    // 한수빈은 이서연이 돈을 돌려줬다는 이야기를 들었다: told as what 한수빈 heard, who can be asked about it.
    // Not 경찰은 제가 때린 걸로 알고 있어요, which 경찰 did not do, whatever they take it for.
    const hearer = alone?.frame.aside === "heard" && !alone.frame.teller && !/^(?:걸로|것으로)$/.test(tokens[alone.predicate.last + 1]?.text ?? "") ? acts[index].slice(acts[index].indexOf(alone)).find((act) => !act.frame.aside)?.subject : undefined;
    const beside = alone && !hearer ? markedBeside(alone) : undefined, back = beside && alone!.dir === "<";
    // 형이 가방을 가져갔다고 엄마가 알려 줬어요: what was done to no one named is told all the same, before the telling of it.
    const heard = pairs.length ? acts[index].find((act) => (act.frame.teller || (act.frame.held === "heard" && acts[index].some((of) => !of.frame.aside && of.predicate.form.copula && of.predicate.quote !== undefined))) && !tellsHowOneIs(act) && !pairs.some((pair) => pair.acts.includes(act))) : undefined, by = heard && doerOf(heard);
    if (heard && by) pairs.unshift({ from: by, to: null, both: false, sure: 0, polarity: polarityOf(heard, denied(heard)), acts: [heard] });
    // 친구가 준 책을 동생이 찢었어요, …라고 했는데 담임은 장난이라고 합니다: who else did or said something, to no one the clause names,
    // where the sentence tells of two others.
    const tells = (act: Act) => !act.frame.aside && !pairs.some((pair) => pair.acts.includes(act)) &&
      (/^(?:violence|threat)$/.test(act.kind.label) ? act.kind.sure >= 0.5 : /^(?:communication|payment|work)$/.test(act.kind.label) && act.sure.subject >= ELSE_SURE);
    const other = pairs.length ? aloneOf(acts[index].filter(tells)) : undefined;
    if (other?.doer.here && !other.doer.speaker && !pairs.some((pair) => same(pair.from, other.doer) || (pair.to && same(pair.to, other.doer))))
      pairs.push({ from: other.doer, to: null, both: false, sure: 0, polarity: polarityOf(other.act, denied(other.act)), acts: [other.act] });
    // 형도 울고 누나도 울었어요: each of them.
    const asWell = alone ? inTurnWith(acts[index], alone).flatMap((act) => { const one = doerOf(act); return one && !same(one, doer!) ? [{ from: one, to: null, both: false, polarity: polarityOf(act, denied(act)), acts: [act] }] : []; }) : [];
    const all: Array<Omit<Pair, "sure"> & { sure?: number }> = alone
      ? [{ from: hearer?.here && !hearer.speaker ? hearer : back ? beside! : doer!, to: back ? doer! : beside ?? null, both: !!beside && alone.dir === "=", polarity: polarityOf(alone, denied(alone)), acts: [alone] }, ...asWell]
      : pairs;
    const told = crowded ? all.map(onlyWhoDidIt).filter((pair) => !leftOpen(pair)) : all;
    // 조카가 따지자 까분다며 욕을 했답니다: harm that no one is named for, though something else of the sentence is told.
    // Which clauses tell of harm that is put down to no one, and of which of those it is worth asking who it was: of what was done, where the
    // sentence tells of no one else and the verb, or else the model, is sure that it is harm.
    const another = tellsOfAnother(acts[index]);
    const unsaid = (acts_: Act[], open: boolean, noOne: boolean) => {
      for (const act of acts_) {
        const { frame, predicate, kind, telling } = act, fills = !writesDoer(act);
        if (open && NEVER_WAS.test(tokens.slice(predicate.first).map((t) => t.text).join(" "))) continue;
        const asks = !another && /^(?:fact|heard)$/.test(telling.label) && (!!kindOfPredicate(predicate.form.stem, frame.noun)?.includes("h") || (kind.harm ?? kind.sure) >= SURE_TO_ASK);
        onUnsaid(nth, `${index}.${clausesOf[index].indexOf(frame)}`, { open, fills, ...(noOne && fills ? (frame.unknownDoer ? { doer: "unknown" } : asks ? { doer: "unsaid" } : {}) : {}) });
      }
    };
    if (told.length < all.length) unsaid(all.filter((pair) => leftOpen(onlyWhoDidIt(pair))).flatMap((pair) => pair.acts), true, true);
    unsaid(acts[index].filter((act) => /^(?:violence|threat)$/.test(act.kind.label) && (act.kind.harm ?? act.kind.sure) >= HARM_TOLD && (/^(?:fact|heard|maybe)$/.test(act.telling.label) || wasTried(act)) && !act.frame.passesOn && !act.frame.ofYou && !denied(act) && !told.some((pair) => pair.acts.includes(act))), true, true);
    // 저 어제 맞았어요: by whom? 그러고는 저를 때렸어요: who did it is worked out, and stands until it is said otherwise.
    for (const pair of told) if (!pair.related && !pair.from.answered && isHarm(pair.acts) && !/^(?:denied|planned)$/.test(pair.polarity)) unsaid(pair.acts, false, tellsNoDoer(pair));
    // 김민수나 박지훈이 훔쳤어요: one of the two, and it does not say which.
    const oneOfThem = (party: Party | null) => !!party?.span && acts[index].some((act) => act.frame.people.some((p) => p.either && p.start === party.span!.start));
    for (const pair of told) if (pair.polarity === "reported" && (oneOfThem(pair.from) || oneOfThem(pair.to))) pair.polarity = "uncertain";
    // Written in the clause, or elsewhere in the sentence; otherwise by the name the text gives them.
    // 걔가 날 때렸어요, 전 신고했어요: 나 and 저 with a particle run into them.
    const written = (party: Party) => {
      const word = [party.here ? party.text : undefined, party.near?.text].find((word) => word && sentence.includes(word));
      return word && party.speaker && !names.some((m) => m.firstPerson && m.text === word) ? ({ 날: "나", 난: "나", 내: "나", 절: "저", 전: "저", 제: "저" } as Record<string, string>)[word] ?? word : word;
    };
    const named = (party: Party) => {
      const word = written(party);
      return {
        name: word ?? (party.speaker ? "나" : party.name), implied: !word, kind: kindOfParty(party), ambiguous: party.speaker || (party.mention?.ambiguous ?? !(party.office && tellsWhichPlace(word ?? party.name))),
        // 걔가, 오빠한테: the word of the sentence is kept, and beside it whom the text told of before.
        is: word && !party.speaker && party.name !== word ? party.name : undefined,
      };
    };
    const found = told.map((pair, k): SourceRelation => {
      const after = acts[index].indexOf(pair.acts.at(-1)!) + 1, next = told[k + 1] ? acts[index].indexOf(told[k + 1].acts[0]) : acts[index].length;
      const { aside, not, people: inside } = pair.acts.at(-1)!.frame;
      const { related } = pair, { kind, score } = related ? { kind: related.kind, score: 1 } : kindOf(pair.acts);
      const { start, end } = related ? { start: tokens[related.at].start, end: wordingOf(sentence, tokens, pair.acts, []).end } : aside === "when" ? wordingToScene(tokens, pair.acts, acts[index][after]) : aside === "whose" && !not && !inside.some((p) => p.named) ? wordingToHead(tokens, pair.acts) : wordingOf(sentence, tokens, pair.acts, acts[index].slice(after, next), aside ? acts[index][after] : undefined);
      const clause = { start: tokens[pair.acts[0].frame.from].start, end: Math.max(end, tokens[pair.acts.at(-1)!.frame.to].end) };
      const from = named(pair.from), to = pair.to && named(pair.to);
      const people = [...mentions];
      for (const party of [from, to]) if (party && !party.implied && !people.some((m) => m.text === party.name)) people.push({ text: party.name, kind: party.kind, ambiguous: party.ambiguous });
      return {
        ...shared, id: "",
        actor: from.name, target: to?.name ?? null, actorKind: from.kind, targetKind: to?.kind ?? null, actorAmbiguous: from.ambiguous, targetAmbiguous: to?.ambiguous ?? false,
        ...(from.implied ? { actorImplied: true } : {}), ...(to?.implied ? { targetImplied: true } : {}), ...(pair.from.answered ? { actorTold: true as const } : {}), ...(from.is ? { actorIs: from.is } : {}), ...(to?.is ? { targetIs: to.is } : {}),
        action: sentence.slice(start, end), actionAt: start, clause,
        ...(pair.to && !pair.both && pair.acts[0].subject && !pair.acts[0].frame.carries && (back || same(pair.acts[0].subject, pair.to)) ? { turned: true } : {}),
        kind, typeLabel: RELATION_LABELS[kind] ?? kind, score, polarity: pair.polarity, directed: !!to && kind !== "family" && !pair.both,
        amount: amountOf(clause.start, clause.end) ?? (kind === "payment" ? amountOf(0, clause.end) ?? amountOf(0, sentence.length) : null), mentions: people,
      };
    });
    const which = new Set(found.filter((_, k) => told[k].acts.every((act) => standsApart(act.frame))));
    // 저와 누나에게 욕을 했어요: done to both. 김민수랑 박지훈이 저를 때렸어요: by both. 고모랑 삼촌이 저랑 다퉜어요: with both.
    told.forEach((pair, k) => {
      const people = [...new Set(pair.acts.flatMap((act) => act.frame.people))], everyone = [...new Set(acts[index].flatMap((act) => act.frame.people))];
      // 둘 is written once and stands for two: the one of them that is meant.
      const written = (party: Party | null) => party?.span && (people.find((p) => p.start === party.span!.start && p.same?.text === party.name) ?? people.find((p) => p.start === party.span!.start));
      // 언니랑 오빠가 술을 마시고 저를 때렸어요, 언니랑 오빠가 찾아왔어요. 저를 때렸어요: both, though the clause names neither. Not 둘이 싸우다가 저를 때렸어요.
      const before = (party: Party | null) => {
        // 점장님이 저와 유빛나 씨를 창고로 부르더니 협박했어요: both who were called. Not 저랑 언니가 갔는데 때렸어요.
        if (!party || party.here || (party.speaker && !(party === pair.to && pair.acts.some(({ frame: { again } }) => again?.speaker || (!!again && everyone.some((p) => p.speaker && areTogether(p, again)))))) || pair.both) return [];
        const near = party.near && everyone.find((p) => p.start === party.near!.start), last = near ? undefined : acts[index - 1]?.filter((act) => !act.frame.aside).at(-1);
        if (near) return acts[index].some((act) => act.dir === "=" && act.frame.people.includes(near)) ? [] : everyone.filter((p) => p !== near && areTogether(p, near));
        // 이모와 고모가 놀러 왔어요. 다음 날 제 컵을 깼어요: what the two came for with each other. Not 이모와 고모가 다퉜어요.
        const along = last?.dir === "=" && last.kind.label === "other" && !/^(?:싸우|다투|말다툼하|언쟁하|맞서|대립하|겨루|경쟁하|부딪|헤어지|이혼하|갈라서|틀어지|사귀)/.test(last.predicate.form.stem);
        const who = last && [last.dir !== "=" || along ? last.subject : null, along ? last.other : null].find((p) => p?.key === party.key), does = last && (last.dir !== "=" || along) ? last.frame.people.find((p) => p.start === last.subject?.span?.start) : undefined;
        // Either of the two may be the one that is told of next: 고모 as well as 삼촌 of 고모랑 삼촌이 찾아왔어요.
        const one = who ? last!.frame.people.find((p) => p.start === who.span?.start) : does && last!.frame.people.find((p) => p !== does && areTogether(p, does) && (p.text === party.name || p.text === party.text));
        return one ? last!.frame.people.filter((p) => p !== one && areTogether(p, one)) : [];
      };
      const beside = (party: Party | null) => { const one = written(party); return (one ? people.filter((p) => p !== one && areTogether(p, one)) : before(party)).filter((p) => !p.speaker || party !== pair.from).map((p) => named(standing(p))); };
      const among = areTogether(written(pair.from), written(pair.to));
      if (among && !pair.both) return;
      // 저랑 김민수랑 박지훈이 싸웠어요: each with each of the others.
      const left = (list: ReturnType<typeof beside>) => (among ? list.filter((p) => p.name !== found[k].actor && p.name !== found[k].target) : list);
      const [doers, others] = [left(beside(pair.from)), left(beside(pair.to))], all = [...new Set([found[k].actorIs ?? found[k].actor, found[k].targetIs ?? found[k].target, ...doers.map((p) => p.is ?? p.name), ...others.map((p) => p.is ?? p.name)])];
      const besides = ({ actor, target, actorIs, targetIs }: SourceRelation) => all.filter((name): name is string => !!name && name !== (actorIs ?? actor) && name !== (targetIs ?? target));
      // 둘이 같이 저를 놀렸어요: both are written 둘, and each is someone else.
      const isOne = (r: SourceRelation, one: SourceRelation, turned = false) => (r.actorIs ?? r.actor) === (turned ? one.targetIs ?? one.target : one.actorIs ?? one.actor) && (r.targetIs ?? r.target) === (turned ? one.actorIs ?? one.actor : one.targetIs ?? one.target);
      if (doers.length || others.length) found[k].beside = besides(found[k]);
      for (const actor of [null, ...doers]) for (const target of [null, ...others]) {
        if (!actor && !target) continue;
        const { actorImplied, actorIs, targetImplied, targetIs, ...relation } = found[k];
        const both: SourceRelation = {
          ...relation, ...(actor ? { actor: actor.name, actorKind: actor.kind, actorAmbiguous: actor.ambiguous, ...(actor.implied ? { actorImplied: true } : {}), ...(actor.is ? { actorIs: actor.is } : {}) } : { ...(actorImplied ? { actorImplied } : {}), ...(actorIs ? { actorIs } : {}) }),
          ...(target ? { target: target.name, targetKind: target.kind, targetAmbiguous: target.ambiguous, ...(target.implied ? { targetImplied: true } : {}), ...(target.is ? { targetIs: target.is } : {}) } : { ...(targetImplied ? { targetImplied } : {}), ...(targetIs ? { targetIs } : {}) }),
        };
        if ((both.actorIs ?? both.actor) === (both.targetIs ?? both.target) || found.some((r) => (isOne(r, both) && grave(r) <= grave(both)) || (pair.both && isOne(r, both, true)))) continue;
        both.beside = besides(both);
        for (const one of [actor, target]) if (one && !both.mentions?.some((m) => m.text === one.name)) both.mentions = [...(both.mentions ?? []), { text: one.name, kind: one.kind, ambiguous: one.ambiguous }];
        found.push(both);
        if (which.has(found[k])) which.add(both);
      }
    });
    // The one that matters most stands first, and of two alike the one that names its people: what every view that shows
    // a single act of the sentence shows. 이서연이 빌려간 돈을 안 갚았어요: what only tells which one is meant goes after the act itself.
    // 밀쳤다고 엄마가 알려 줬어요: what was done goes before the telling of it.
    const telling = new Set(found.filter((_, k) => told[k]?.acts.every((act) => acts[index][acts[index].indexOf(act) - 1]?.frame.teller)));
    found.sort((a, b) => Number(telling.has(a)) - Number(telling.has(b)) || grave(a) - grave(b) || Number(which.has(a)) - Number(which.has(b)) || unwritten(a) - unwritten(b) || a.actionAt! - b.actionAt!);
    // Of what is said before the last of it, the harm alone is told: 그래서 전화했어요, 제가 봤어요 are of what they say.
    const kept = only ? found.filter((relation) => /^(?:violence|threat)$/.test(relation.kind)) : found, before = results.filter((r) => r.candidateId === String(nth)).length;
    kept.forEach((relation, k) => results.push({ ...relation, id: "r" + nth + (before + k ? "." + (before + k) : "") }));
  };
  for (const [index, one] of read.entries()) { relate(one, index); yield; }
  // `text` anchors the spans; a relation whose quote drifted from it is dropped.
  return results.filter((r) => text.slice(r.sourceSpan.start, r.sourceSpan.end) === r.quote);
}
