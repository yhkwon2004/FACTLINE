/**
 * Participant detection without a morphological analyser.
 *
 * Korean marks who did what to whom with particles, so a participant is a
 * word that (1) carries a case particle and (2) looks like something that can
 * act: a masked alias, a personal name, a role noun, a pronoun or an
 * organisation. Common nouns are rejected with a stop list plus the frequent
 * vocabulary of the bundled legal corpus, where real names never occur.
 */
import { chatLine, type ChatLine } from "./chat";
import { hasFinal, isHangul } from "./hangul";
import {
  COMPOUND_SURNAMES, FIRST_PERSON, HONORIFICS, NAME_SYLLABLES, ORGANIZATION_SUFFIX, PRONOUNS, ROLE_NOUNS, SURNAMES,
} from "./lexicon";
import {
  AUXILIARY, belongingIs, calledNames, clauseAround, givenNameAfterSurname, givenNameBefore, givenNameOwning, introducedGivenName, isBelonging, isDictionaryWord,
  isFullNameWord, isPredicateStem, isRelationWord, linkedGivenName, NAME_THRESHOLDS, nameShape, readGivenName, wordClass, type GivenName,
} from "./names";
import { looksVerbal, splitJosa, splitSentences, tokenize, type Eojeol, type Role } from "./text";
import { GIVEN_NAMES, WORD_LIKE_GIVEN_NAMES, isCommonWord, isVerbalWord } from "./vocabulary";

export type Mention = {
  /** Verbatim substring of the sentence. */
  text: string;
  start: number;
  end: number;
  particle: string;
  role: Role;
  kind: "person" | "organization";
  ambiguous: boolean;
  firstPerson: boolean;
  /** A name no list has, read from how it looks and not from the words around it. Not carried over to other sentences. */
  tentative?: boolean;
};

export type MentionContext = {
  /**
   * Names this case or this text already gave (namesInText); they need no further evidence, unless the name is
   * also an everyday word, which still needs someone to do or receive something (names.ts).
   */
  knownNames?: ReadonlySet<string>;
  /** Names to read as if no list had them; how unlisted names are measured (scripts/check-names.ts). */
  unlistedNames?: ReadonlySet<string>;
};

const MASKED = /^인물Q*[A-Z]\d*$/;
const LATIN = /^[A-Za-z][A-Za-z0-9·._-]{0,24}$/;
// Capitals of two letters or more are an abbreviation (SNS, CCTV, LG, PD), as are a few lower-case ones. Two capitals
// may also be someone's initials (JH가 저를 밀쳤어요); those are read with the sentence, in names.ts.
const ABBREVIATION = /^(?:[A-Z]{2,}|app|cctv|sns|pdf|url|usb|sms|atm|gps|pc|tv|dm|id|ost)$/;
const DEMONSTRATIVE = new Set(["그", "이", "저", "그런", "어떤", "한"]);
const GENERIC_PERSON = new Set(
  "사람 남자 여자 애 분 친구 놈 년 학생 직원 아이 선배 후배 선생님 선생 아저씨 아주머니 아줌마 할머니 할아버지 손님 동료 형 누나 언니 오빠".split(" "),
);
const NOT_HONORIFIC = new Set(
  "아저씨 아가씨 날씨 솜씨 말씨 글씨 마음씨 맵시 불씨 하나님 하느님 임금님 달님 해님 스님 주인님 도련님 마님".split(" "),
);
const KIN_HONORIFIC = new Set("형님 누님 따님 아드님 사모님 고객님 회원님 어르신 사부님 부모님 손님".split(" "));
const GENERIC_ORGANIZATION = /^(?:회사|학교|센터|팀|기관|은행|병원|학원|가게|매장|본사|업체|카페|식당|편의점|마트|사무실|사무소|부동산)$/;

type Found = { surface: string; kind: Mention["kind"]; ambiguous: boolean; firstPerson?: boolean; tentative?: boolean };

/**
 * Last syllables of words for places, papers, posts and kinds of people (경비실, 명세서, 부원장, 선임병, 고용주,
 * 피해자, 직원, 임대인). A given name that ends this way (은서, 현주, 영자, 지원, 다인) has to be a listed one.
 */
const NOT_A_NAME_ENDING = new Set(Array.from("실소증표점청부과장료법죄병사생관서주자원인위전금"));

/** Bodies whose short name starts with a surname syllable and ends like a name: 국정원 is not 국 + 정원. */
const INSTITUTION = new Set(
  "국정원 감사원 금감원 선관위 공정위 방통위 방심위 인권위 권익위 금융위 인수위 국방위 법사위 정무위 교육위 안보리 전교조 민노총 한노총 노동부 고용부 교육부 법무부 복지부 여가부 국토부 국세청 경찰청 검찰청 교육청 노동청 구청".split(" "),
);
/** What follows 에 after a person: 민수에 대해, 민수에 의해, 민수에 따르면, 민수에 비해, 민수에 이어. */
const ABOUT = /^(?:대해|대한|대하여|대해서|의해|의한|의하면|의해서|관해|관한|관하여|관해서|따르면|따라|비해|비하면|비해서|이어|이은|이어서)/;
/** What is left of a particle or an ending inside a word: 하루만(에), 연인임(을), 친구들. */
const PARTICLE_LIKE = new Set(Array.from("만도들임함됨뿐씩쯤째"));
/** Endings that make a new noun of a noun: 민주화, 진정성, 예산안. */
const DERIVING = new Set(Array.from("화성적상식형용별권률감력론급측층안원"));
const isWord = (word: string) => isCommonWord(word) || isDictionaryWord(word);
/** What ends a word made of a two-syllable word and one more: 연구진, 설명회, 조종실, 방청석, 관리비, 소득세. */
const COMPOUND_END = new Set(Array.from("진회실석비세제대국부위단팀장님들길기음직자서권법"));
/** What follows the stem of a verb: 배우다(가), 지나기(가), 이기지(는). */
const AFTER_STEM = new Set(Array.from("다지기게고자니며면서던든러려네냐죠"));

/**
 * Does a bare Hangul word read as a personal name?
 *
 * A given name on its own has to be a listed one: two syllables that merely
 * could be a name (심장, 일정, 영화, 운동) are everyday words far more often.
 * A full name is a surname and one or two more syllables. Four syllables are a
 * name only with a two-syllable surname (남궁민수): "성윤서라" is 성윤서 with the
 * start of "라고" or "라는" still attached, not a person called 윤서라.
 */
export function looksLikeName(word: string) {
  if (!isHangul(word) || word.length < 2 || word.length > 4) return false;
  if (GIVEN_NAMES.has(word)) return true;
  // 소리치(는), 가르치(는): the stem of a verb is not 소 + 리치.
  if (word.length === 2 || isWord(word) || isPredicateStem(word) || INSTITUTION.has(word) || ROLE_NOUNS.has(word) || PRONOUNS.has(word) || looksVerbal(word)) return false;
  const chars = Array.from(word);
  const surname = word.length === 4 ? 2 : 1;
  if (surname === 2 ? !COMPOUND_SURNAMES.has(word.slice(0, 2)) : !SURNAMES.has(chars[0])) return false;
  const given = word.slice(surname);
  // 배우다, 지나기, 이기지: a verb with its ending, not 배 + 우다.
  if (word.length === 3 && isPredicateStem(word.slice(0, 2)) && AFTER_STEM.has(chars[2]) && !GIVEN_NAMES.has(given)) return false;
  if (word.length === 3 && isWord(word.slice(0, 2))) {
    // A word with something attached, unless what follows the surname is a known given name (고민성, 유지원).
    if (PARTICLE_LIKE.has(chars[2])) return false;
    if (DERIVING.has(chars[2]) && !GIVEN_NAMES.has(given) && !WORD_LIKE_GIVEN_NAMES.has(given)) return false;
  }
  // After a surname a given name may also be an ordinary word: 김지원, 이수정, 박하나.
  if (GIVEN_NAMES.has(given) || WORD_LIKE_GIVEN_NAMES.has(given)) return true;
  // 김태이, 박한울, 이수안: a given name people are listed with, whatever its syllables. 주연이가 is 주연 with the
  // linking 이, not 주 + 연이; 연구진 and 설명회 are 연구 and 설명 with an ending, where the name is also an entry
  // of the dictionary (구진, 명회).
  if (surname === 1 && !(given[1] === "이" && hasFinal(given[0]))) {
    const listed = givenNameAfterSurname(given);
    if (listed && !(listed.shared && isWord(word.slice(0, 2)) && COMPOUND_END.has(chars[2]))) return true;
  }
  if (!Array.from(given).every((c) => NAME_SYLLABLES.has(c))) return false;
  return given.length === 1 || (!isCommonWord(given) && !NOT_A_NAME_ENDING.has(given[given.length - 1]));
}

/** What is left on a name when it is introduced or quoted: 성윤서라고, 성윤서라는, 성윤서란, 성윤서라며, 성윤서래. */
const QUOTED_TAIL = /(?:이?라(?:고|는|며|면서|서|도|던|니|길래)?|이?란|이?래)$/;

/** The name inside a word that still carries a quoting tail, or null. "성윤서라" → 성윤서. */
function quotedName(stem: string, context: MentionContext) {
  const tail = QUOTED_TAIL.exec(stem)?.[0];
  if (!tail || stem.length - tail.length < 2) return null;
  const base = stem.slice(0, -tail.length);
  // 이라 follows a closed syllable (박서준이라고) and 라 an open one (성윤서라고).
  if (tail.startsWith("이") !== hasFinal(base)) return null;
  return isKnownName(base, context) || (base.length === 3 && looksLikeName(base)) ? base : null;
}

/**
 * A name the case or the text already gave. A word for a thing is never one, whatever an earlier analysis said;
 * a name that is also an everyday word (하늘, 지원) or the stem of a verb (지나, 준하) is read with the sentence,
 * in names.ts.
 */
const isKnownName = (word: string, context: MentionContext) =>
  !!context.knownNames?.has(word) && !isCommonWord(word) && !isPredicateStem(word) && !(word.length === 2 && wordClass(word) === "wordlike");
/** 이나 씨, 준하씨: before 씨 even a word of the dictionary is a name when it looks like one. 수박 씨 is a seed. */
const namedBeforeTitle = (word: string, title: string, context: MentionContext) => title === "씨" && word.length === 2 && !!introducedGivenName(word, context);

/**
 * A participant's name as it should be shown, or null when the word names no
 * one. Records analysed earlier may carry "성윤서라" or a thing such as 성적표
 * as a participant; they are repaired or dropped where they are read.
 */
export function participantName(text: string, kind: "person" | "organization" = "person", vouched?: ReadonlySet<string>): string | null {
  const name = text.normalize("NFC").trim();
  if (!name) return null;
  if (kind !== "person" || !isHangul(name)) return name;
  // 지원, 이나: a given name that is also a word stays; the sentence it stands in still has to show a person (names.ts).
  // 하루, 여름: so does an everyday word the case gives as someone's name (김하루), where the engine read a person.
  const nameToo = GIVEN_NAMES.has(name) || WORD_LIKE_GIVEN_NAMES.has(name) || !!introducedGivenName(name) || !!vouched?.has(name);
  if (isCommonWord(name) && !ROLE_NOUNS.has(name) && !PRONOUNS.has(name) && !nameToo) return null;
  if (name.length >= 4 && !looksLikeName(name)) return quotedName(name, {}) ?? name;
  return name;
}

function stripHonorific(stem: string) {
  if (NOT_HONORIFIC.has(stem)) return null;
  for (const title of HONORIFICS) {
    if (stem.length > title.length && stem.endsWith(title))
      return { base: stem.slice(0, -title.length), title };
  }
  return null;
}

function classify(stem: string, context: MentionContext): Found | null {
  if (!stem) return null;
  if (MASKED.test(stem)) return { surface: stem, kind: "person", ambiguous: false };
  if (isKnownName(stem, context)) return { surface: stem, kind: "person", ambiguous: false };
  // SNS, CCTV, PDF: capitals of three letters or more are an abbreviation, as are a few shorter ones.
  if (LATIN.test(stem)) return ABBREVIATION.test(stem) ? null : { surface: stem, kind: "person", ambiguous: stem.length === 1 };
  if (!/^[가-힣A-Za-z0-9·]+$/.test(stem)) return null;
  if (PRONOUNS.has(stem))
    return { surface: stem, kind: "person", ambiguous: true, firstPerson: FIRST_PERSON.has(stem) };
  if (ROLE_NOUNS.has(stem) || KIN_HONORIFIC.has(stem))
    return { surface: stem, kind: "person", ambiguous: true };
  if (ORGANIZATION_SUFFIX.test(stem))
    return { surface: stem, kind: "organization", ambiguous: GENERIC_ORGANIZATION.test(stem) };

  if (isHangul(stem)) {
    // 우리나라, 고양이: a word of the word lists is no one's name, however it could be cut.
    if (isWord(stem) && !GIVEN_NAMES.has(stem)) return null;
    // 서연이가, 지훈이는: the linking 이 after a closed given name.
    if (stem.length === 3 && stem.endsWith("이")) {
      const base = stem.slice(0, 2);
      if (isKnownName(base, context)) return { surface: base, kind: "person", ambiguous: false };
      // 정강이, 손잡이: a listed given name takes the linking 이. Other names are read with the sentence, in names.ts.
      if (hasFinal(base) && GIVEN_NAMES.has(base)) return { surface: base, kind: "person", ambiguous: false };
    }
    // 박서준이가, 김채율이는: a full name with the linking 이.
    if (stem.length === 4 && stem.endsWith("이")) {
      const base = stem.slice(0, 3);
      if (hasFinal(base) && (isKnownName(base, context) || looksLikeName(base))) return { surface: base, kind: "person", ambiguous: false };
    }
    if (looksLikeName(stem)) return { surface: stem, kind: "person", ambiguous: false };
    const quoted = quotedName(stem, context);
    if (quoted) return { surface: quoted, kind: "person", ambiguous: false };
  }

  const titled = stripHonorific(stem);
  if (titled) {
    const { base, title } = titled;
    // "A씨", "김씨", "김모씨": a label rather than an identity.
    if (/^[A-Z]$/.test(base) || (base.length === 1 && SURNAMES.has(base)) || /^[가-힣]{1,2}모$/.test(base))
      return { surface: stem, kind: "person", ambiguous: true };
    if (MASKED.test(base) || LATIN.test(base) || isKnownName(base, context))
      return { surface: base, kind: "person", ambiguous: false };
    if (ROLE_NOUNS.has(base)) return { surface: stem, kind: "person", ambiguous: true };
    if (isHangul(base) && base.length >= 2 && base.length <= 4 && (!isCommonWord(base) || WORD_LIKE_GIVEN_NAMES.has(base) || namedBeforeTitle(base, title, context)) && !looksVerbal(base)) {
      // An honorific is strong evidence: "하람 씨", "솔 님" need no further test.
      if (title === "씨" || title === "님" || title === "쌤" || looksLikeName(base) || SURNAMES.has(base[0]))
        return { surface: base, kind: "person", ambiguous: false };
    }
  }
  return null;
}

const PARTICLE_BASE: Array<[RegExp, string]> = [
  [/^(?:에게서|한테서|으로부터|로부터)/, "에게서"],
  [/^에게/, "에게"],
  [/^한테/, "한테"],
  [/^께서/, "께서"],
  [/^께/, "께"],
  [/^더러/, "에게"],
  [/^이랑|^랑|^하고/, "와"],
];
const baseParticle = (josa: string) => PARTICLE_BASE.find(([pattern]) => pattern.test(josa))?.[1] ?? josa;

/**
 * 지은, 유나, 하은: a bare name that ends like a particle is split as 지 + 은. Before a title or a post it is put
 * back together, if the lists have it as a name; before 씨 also a word of the dictionary that looks like one (이나 씨).
 */
function splitName(token: Eojeol, context: MentionContext, title = "") {
  if (!token.josa || token.stem.length !== 1 || token.text.length !== 2 || PRONOUNS.has(token.stem) || FIRST_PERSON.has(token.stem)) return null;
  const kind = wordClass(token.text, context.unlistedNames);
  if (kind === "listed" || kind === "known" || kind === "widely" || kind === "wordlike") return token.text;
  // 태이 씨가: a word no list has, before its title, as "<word> 씨" reads it.
  if (kind === "unknown" && title && titledApart(token.text, title, context)) return token.text;
  return kind === "dictionary" && namedBeforeTitle(token.text, title, context) ? token.text : null;
}

function isNameToken(token: Eojeol, context: MentionContext) {
  if (splitName(token, context)) return true;
  const word = token.josa === "이" || token.josa === "의" ? token.stem : token.josa ? "" : token.text;
  if (!word) return false;
  return (
    MASKED.test(word) ||
    isKnownName(word, context) ||
    looksLikeName(word) ||
    // 배수진 대리가: a full name that is also a word of the dictionary, before the post its bearer holds.
    isFullNameWord(word) ||
    (word.length === 3 && word.endsWith("이") && looksLikeName(word.slice(0, 2)))
  );
}

const SPACED_TITLE = new Set(["씨", "님"]);
/** Can this word be the name in "<word> 씨"? A name, or a word of name syllables that is not an everyday word. */
function titledApart(word: string, title: string, context: MentionContext) {
  if (!isHangul(word) || word.length < 2 || word.length > 4 || ROLE_NOUNS.has(word) || PRONOUNS.has(word) || looksVerbal(word)) return false;
  if (isKnownName(word, context) || looksLikeName(word) || isFullNameWord(word) || WORD_LIKE_GIVEN_NAMES.has(word) || namedBeforeTitle(word, title, context)) return true;
  // 김연주 씨, 김하루 씨: a surname and two syllables of a name, though the two are also a word. 지난주 and 한동안 are words themselves.
  if (word.length === 3 && SURNAMES.has(word[0]) && !isWord(word) && Array.from(word.slice(1)).every((c) => NAME_SYLLABLES.has(c))) return true;
  return !isCommonWord(word) && Array.from(word).every((c) => NAME_SYLLABLES.has(c));
}

const INTRODUCES = /^(?:이?라는|이?란)$/;
const CALLED = /^(?:하는|한|불리는|부르는)$/;

/**
 * "성윤서라는 학생이", "성윤서란 애가", "성윤서라고 하는 분이": a person introduced by name. The name is the
 * participant; the noun after it only says what they are.
 */
function introducedName(tokens: Eojeol[], at: number, context: MentionContext) {
  // 루아라는 2학년 애가, 태오라는 같은 반 남자애가: what describes the person may stand between, a word or two with no
  // particle of their own.
  for (let skip = 1; skip <= 2 && at - skip - 1 >= 0; skip++) {
    if (tokens[at - skip].josa) break;
    const named = tokens[at - skip - 1];
    if (INTRODUCES.test(named.josa) || (!named.josa && /(?:이?라는|이?란)$/.test(named.text))) return introducedName([named, tokens[at]], 1, context);
  }
  const previous = tokens[at - 1];
  if (!previous) return null;
  const named = (token: Eojeol, stem: string) =>
    MASKED.test(stem) || isKnownName(stem, context) || looksLikeName(stem) || introducedGivenName(stem, context) ? { token, name: stem } : null;
  // 채이라는: 이라는 follows a closed syllable, so the 이 belongs to the name.
  const whole = (token: Eojeol) => (token.josa.startsWith("이") && !hasFinal(token.stem) ? token.stem + "이" : token.stem);
  if (INTRODUCES.test(previous.josa)) return named(previous, whole(previous));
  const tail = /(?:이?라는|이?란)$/.exec(previous.text)?.[0];
  if (!previous.josa && tail) return named(previous, previous.text.slice(0, -tail.length));
  const before = tokens[at - 2];
  if (before && CALLED.test(previous.text) && /^이?라고$/.test(before.josa)) return named(before, whole(before));
  // 채율인가 하는 애가: someone whose name the speaker is not sure of, introduced all the same.
  const unsure = before && previous.text === "하는" ? /^([가-힣]{2,3}?)(?:인가|이던가|이라던가|라던가)$/.exec(before.text) : null;
  if (unsure) return named(before, unsure[1]);
  return null;
}

/** 사람이었어요, 애예요, 친구고: a word for a person and the copula, where a sentence says who someone was. */
const PERSON_IS = /^(사람|애|분|친구|남자|여자|남자애|여자애|학생|아이|놈|녀석|선배|후배|동생|언니|오빠|누나|형)(?:이?(?:에요|예요|었|였|야|다|죠|래|고|더라|던데)|입니|인데)/;

/**
 * 리안 때문에, 태린 빼고, 단우 앞에서, 도아 거예요: a bare word before what says whose doing, side, place or thing it is.
 * Only a word no list has that looks like a name, or one the lists give as a name, and only as a guess: a brand or a
 * place stands there too (사드 때문에, 정문 앞에서).
 */
function bareGivenName(token: Eojeol, context: MentionContext): GivenName | null {
  const name = token.stem;
  if (token.josa || name.length !== 2 || !isHangul(name) || isPredicateStem(name) || looksVerbal(name)) return null;
  // 보드, 사드: written as a foreign word is.
  if (Array.from(name).some((syllable) => /[으스드트크프브즈츠르]/.test(syllable))) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "known" || kind === "widely") return { name, strong: false, by: "owner" };
  return kind === "unknown" && nameShape(name) >= NAME_THRESHOLDS.act ? { name, strong: false, by: "owner" } : null;
}

/** 채율이 때문에, 채율이 덕분에, 채율이 탓이에요: a noun that says whose doing it is, not who acts. */
const OWNED = /^(?:때문|덕분|탓)/;
/** 채율이 말로는, 채율이 부탁으로, 채율이 말에 따르면: what someone said or asked, as the way or the source of it. */
const SAID = /^(?:말|얘기|이야기|생각|의견|주장|증언|진술|부탁|소개|권유|지시|명령|요청|제안|허락|심부름|연락)(?:으?로(?:는|도)?|에(?:는)?|대로)$/;
/** 채율이 말고 루아가, 채율이 빼고 다 왔어요, 채율이 아니라: someone left out of what is said. */
const LEFT_OUT = /^(?:말고|말구|빼고|빼면|빼놓고|제외하고|아니라|아니고|아닌)$/;
/** 저는 채율이 편이에요, 채율이 잘못이에요, 그건 채율이 거예요: whose side, fault, turn or thing it is. */
const WHOSE = /^(?:잘못|책임|편|차례|몫|짓|소행|거|것)(?:이에요|예요|이야|야|이었어요|였어요|입니다|이죠|죠|이지|지|인데요?|이래요|래요|이다|다)$/;
/** 유안이 생각만 하면, 로하 생각에: thinking of someone. */
const THOUGHT = /^생각(?:만|도|을|이|나|에|하면|할수록|하니까|날\s?때마다)?$/;
const owning = (next: Eojeol | undefined) =>
  !!next && (OWNED.test(next.text) || SAID.test(next.text) || LEFT_OUT.test(next.text) || WHOSE.test(next.text) || THOUGHT.test(next.text) || next.text === "같은");
/** 민수 대신, 채율이 옆에서, 루아 휴대폰을: a place or a thing that is someone's, said right after their name. */
const POSSESSED =
  /^(?:대신|옆|앞|뒤|곁|편|쪽|자리|집|방|반|교실|책상|사물함|가방|물건|휴대폰|핸드폰|폰|지갑|돈|옷|신발|책|공책|필통|노트북|자전거|차)(?:에|에서|에게|으로|로|을|를|은|는|도|만|까지|에는|에서는|으로는|에도|에서도)?$/;
const possessing = (next: Eojeol | undefined) => !!next && POSSESSED.test(next.text);
/** …or what a person has: 채율이 얼굴을, 로하 카톡을. */
const owned = (next: Eojeol | undefined) => possessing(next) || isBelonging(next);
/** 방문한 뒤, 금지한 뒤, 조사한 자리에서: a verb that says what comes after, not 방 + 문한. */
const ADNOMINAL = /^(.{2,})[한된던할]$/;
/** 노동후 집에서, 수업중 옆에서: a word and 후 or 중 written without a space. */
const ATTACHED = /^(.{2,})[후전중]$/;

/**
 * 민수 때문에, 김채율 대신: with no particle a name is read only when a list, the case or a title vouches for it,
 * never from how the word looks alone (구서재 앞에서, 노동후 집에서). A name that is also an everyday word
 * (사랑 때문에, 하늘 대신) has to be one the case knows.
 */
function firmOwner(token: Eojeol, entity: Found, start: number, context: MentionContext) {
  if (entity.kind !== "person" || entity.ambiguous) return false;
  // 지훈이 엄마 때문에, 전지현 씨 뒤를: the title or the post says it.
  if (start !== token.start) return true;
  const name = entity.surface;
  if (MASKED.test(name) || isKnownName(name, context)) return true;
  // Ted 때문에; a handle in small letters (ijwsd) is as often no one's name.
  if (LATIN.test(name)) return /^[A-Z][a-z]/.test(name);
  // 민수님 덕분에, 김민수씨 대신: an honorific written on.
  if (name !== token.stem) return true;
  const kind = wordClass(givenPart(name) ?? name, context.unlistedNames);
  return kind === "listed" || kind === "known" || kind === "widely" || (name.length > 2 && (kind === "shared" || kind === "wordlike"));
}

/** A polite 요 may follow a particle as people speak: 채율이가요, 루아도요, 민수한테요, 제가요. */
const SPOKEN = /^(?:이|가|은|는|을|를|도|만|까지|부터|한테|에게|께|께서|랑|이랑|하고|한테서|에게서|한테는|에게는|이랑은|하고는)$/;
function spokenParticles(tokens: Eojeol[], context: MentionContext): Eojeol[] {
  return tokens.map((token) => {
    if (token.josa !== "요" || token.stem.length < 2) return token;
    const inner = splitJosa(token.stem);
    if (!inner.agrees || !SPOKEN.test(inner.josa)) return token;
    // 제가요, 저는요; but 나가요 is going out, not 나 + 가.
    if (inner.stem.length < 2 && !(inner.stem === "제" || inner.stem === "저")) return token;
    if (looksVerbal(inner.stem) || isPredicateStem(inner.stem)) return token;
    // 올라가요, 다가가요: 가 after a word is as often a verb. Only a name read as one, or 채율이가요, keeps it.
    if (inner.josa === "가" && inner.stem.length >= 2) {
      const linked = inner.stem.length === 3 && inner.stem.endsWith("이") && hasFinal(inner.stem[1]);
      const person = classify(inner.stem, context);
      if (!linked && !(person?.kind === "person" && !person.ambiguous) && !PRONOUNS.has(inner.stem)) return token;
    }
    return { ...token, stem: inner.stem, josa: inner.josa, role: inner.role };
  });
}

/**
 * 강아지 루이랑, 제 고양이 다온이가: a word for an animal right before a name says that the name is a pet's. A pet
 * is no person of the record, however much it does.
 */
const ANIMAL = new Set(
  "강아지 강쥐 댕댕이 멍멍이 고양이 냥이 야옹이 반려견 반려묘 반려동물 애완견 애완묘 애완동물 햄스터 토끼 앵무새 거북이 고슴도치 기니피그 페럿 도마뱀 금붕어 물고기 병아리".split(" "),
);
const petName = (tokens: Eojeol[], at: number) => {
  const previous = tokens[at - 1], token = tokens[at];
  // The whole word: 고양이 is cut as 고양 + 이 too.
  return !!previous && ANIMAL.has(previous.text) && !ROLE_NOUNS.has(token.stem) && !PRONOUNS.has(token.stem) && !GENERIC_PERSON.has(token.stem);
};

/** 채율 걔가, 민수 얘가: the words that point at someone just named. */
const POINTING = new Set(["걔", "얘", "쟤"]);

/** What may open a chat message before the one it is about: 어제 민수 나한테 욕함, 근데 채율 왜 저래. */
const OPENERS = new Set(
  "어제 오늘 그제 그저께 아까 방금 지금 이따 요즘 그때 그날 아침 점심 저녁 밤 새벽 근데 그런데 그리고 그래서 아니 야 아 헐 진짜 솔직히 혹시 또 계속 맨날 자꾸 갑자기".split(" "),
);
/**
 * 민수 오늘 학교 안 옴, 채율 나한테 욕함: in a chat the particle after the one a message is about is often left out.
 * Only a word that opens the message, after nothing but a time or a word that opens talk, and not before a word
 * it would describe (민수 엄마, 민수 생일).
 */
function opensMessage(tokens: Eojeol[], at: number): boolean {
  if (at > 2 || !tokens[at + 1]) return false;
  for (let index = 0; index < at; index++) if (tokens[index].josa || !OPENERS.has(tokens[index].text)) return false;
  // 하엘 ㄹㅇ 선 넘었음: a run of jamo (ㅋㅋ, ㄹㅇ) stands between.
  let next = at + 1;
  while (tokens[next + 1] && JAMO_RUN.test(tokens[next].text)) next++;
  return next > at + 1 || standsApart(tokens[next]);
}
const JAMO_RUN = /^[ㄱ-ㅎㅏ-ㅣ]+$/;
/**
 * 아린이나 해린이한테, 로하나 해솔이가: one name or the other, each as written bare. Not 하나하나, 안 나오나 or 세 시간이나:
 * the word is of two syllables and the one after it takes a case of its own.
 */
function eitherName(tokens: Eojeol[], at: number): boolean {
  const token = tokens[at], next = tokens[at + 1];
  return /^(?:이나|나)$/.test(token.josa) && token.stem.length === 2 && isHangul(token.stem) && !!next?.role && next.josa !== "의";
}
/** 저도 루아처럼 당할까 봐, 제가 로하보다: someone the speaker, right beside, is likened to. Not 일본 성우보다 우리나라 성우들. */
function likenedToSpeaker(tokens: Eojeol[], at: number): boolean {
  if (!/^(?:처럼|만큼|보다)(?:은|는|도)?$/.test(tokens[at].josa)) return false;
  for (let index = Math.max(0, at - 2); index < Math.min(tokens.length, at + 3); index++)
    if (index !== at && FIRST_PERSON.has(tokens[index].stem) && /^(?:도|는|은|가|이|만)$/.test(tokens[index].josa)) return true;
  return false;
}
const DOING = /^(?:하(?!고|구)|해|했|할|함|한(?!테))/;
/** Words that stand on their own after a name opening a message, rather than make one word with it. */
const STAND_ALONE = new Set("오늘 어제 아까 방금 지금 진짜 너무 완전 계속 맨날 자꾸 또 왜 갑자기 먼저 다시 이제 벌써 아직 원래 그냥 막 좀 안 못 걔 얘 쟤 나 저 내 제".split(" "));
/**
 * After a bare word that opens a message, a word that cannot make one noun with it: a time or an adverb (민수 오늘),
 * a verb (민수 왔어), someone with a particle (민수 나한테, 민수 걔가) or a place or a thing it goes to or takes (민수
 * 학교에, 민수 돈을). Not 바인 영상에는, 재선 군의원인, 박근혜 정부의: there the two words are one noun.
 */
function standsApart(next: Eojeol): boolean {
  // 로아 하느라, 롤 하다가: before 하다 a bare word is what someone does (a game, a sport), not who does it. 민수
  // 하고 is "with 민수", and 민수 한테 a particle written apart.
  if (!next.josa && DOING.test(next.text)) return false;
  // 하엘 무서워요: 요 is cut as a particle of its own.
  if (!next.josa || next.josa === "요") return STAND_ALONE.has(next.text) || (isHangul(next.text) && (isVerbalWord(next.text) || looksVerbal(next.text)));
  // 시율 오늘도 지각함, 민수 어제는: a time with a particle that hides the case.
  if (STAND_ALONE.has(next.stem) && /^(?:도|은|는|만|부터|까지)$/.test(next.josa)) return true;
  if (PRONOUNS.has(next.stem) || POINTING.has(next.stem)) return true;
  return /^(?:에|에서|을|를|한테|에게|랑|이랑|하고|로|으로)$/.test(next.josa) && !ROLE_NOUNS.has(next.stem) && !GENERIC_PERSON.has(next.stem);
}
/**
 * A name that may open a message bare: a given name of the hand list, a name the case knows, or a full name whose
 * given name is one people are listed with. Not 모바일, 소소한, 최우수: a surname-like syllable before name
 * syllables is far more often a word.
 */
function firmBare(stem: string, context: MentionContext): boolean {
  if (MASKED.test(stem) || isKnownName(stem, context)) return true;
  if (!isHangul(stem)) return false;
  if (stem.length === 2) return GIVEN_NAMES.has(stem);
  // 사소한, 소소해: a word and the ending of an adjective, not a surname and a given name.
  if (stem.length === 3 && isWord(stem.slice(0, 2)) && "한해하히".includes(stem[2])) return false;
  return stem.length === 3 && SURNAMES.has(stem[0]) && !isWord(stem) && looksLikeName(stem);
}
/** 채율 → 채율, 가온이 (가온 + 이) → 가온, 재이 (cut as 재 + 이) → 재이: the name before 걔. */
const pointedText = (token: Eojeol) =>
  !token.josa ? token.text
  : token.josa !== "이" ? null
  : token.stem.length === 2 && hasFinal(token.stem) ? token.stem
  : token.stem.length === 1 && !hasFinal(token.stem) ? token.text
  : null;
const pointedName = (word: string, context: MentionContext) =>
  MASKED.test(word) || isKnownName(word, context) || looksLikeName(word) || (word.length === 2 && !!introducedGivenName(word, context));

/**
 * 민수, 지훈, 루아가 같이 왔어요: names listed with commas take what the last of them takes. The index of the word
 * that ends the list, or -1.
 */
function listEnd(sentence: string, tokens: Eojeol[], at: number): number {
  for (let index = at; index < tokens.length - 1; index++) {
    if (!/^\s*[,、]\s*$/.test(sentence.slice(tokens[index].end, tokens[index + 1].start))) return -1;
    const next = tokens[index + 1];
    // 이달 중순, 이유비씨의 핸드폰을: before 의 or 에 a comma ends a phrase, not a list of people.
    if (next.josa) return (next.role && next.role !== "genitive" && next.role !== "locative") || AUXILIARY.test(next.josa) ? index + 1 : -1;
  }
  return -1;
}
/** 둘이, 셋이서, 넷이서도, 둘 다: how many people the words before it are. 두 명이, 3명이서 too. */
const COUNTS: Record<string, number> = { 둘: 2, 셋: 3, 넷: 4, 다섯: 5, 여섯: 6, 두: 2, 세: 3, 네: 4 };
function peopleCounted(tokens: Eojeol[], at: number): { count: number; first: number } | null {
  const token = tokens[at], previous = tokens[at - 1], next = tokens[at + 1];
  const bare = /^(둘|셋|넷|다섯|여섯)이(?:서)?(?:는|도|만)?$/.exec(token.text);
  if (bare) return { count: COUNTS[bare[1]], first: at };
  // 로하 채율 둘 다: both.
  if (/^(둘|셋|넷)$/.test(token.text) && next?.text === "다") return { count: COUNTS[token.text], first: at };
  const digits = /^(\d)명(?:이|이서|이서는|이서도|이가|은|이는|이나)?$/.exec(token.text);
  if (digits) return { count: Number(digits[1]), first: at };
  if (previous && /^명(?:이|이서|이서는|이서도|이가|은|이는|이나)?$/.test(token.text)) {
    const number = /^(두|세|네|다섯|여섯|\d)$/.exec(previous.text)?.[1];
    if (number) return { count: COUNTS[number] ?? Number(number), first: at - 1 };
  }
  return null;
}
/** 이렇게 넷이, 모두 셋이서: words that may stand between the names and their count. */
const BEFORE_COUNT = /^(?:이렇게|요렇게|그렇게|저렇게|모두|전부|다|다들)$/;
/** The two to four syllables a word in a list of people stands for: 태린이 → 태린, 재이 (cut as 재 + 이) → 재이. */
function listedItem(token: Eojeol): { name: string; spoken: boolean } | null {
  const { stem, josa } = token;
  if (!isHangul(stem)) return null;
  if (!josa) return stem.length >= 2 && stem.length <= 4 ? { name: stem, spoken: false } : null;
  if (josa === "이") {
    if (stem.length === 1 && !hasFinal(stem)) return { name: stem + josa, spoken: false };
    return stem.length >= 2 && hasFinal(stem) ? { name: stem, spoken: true } : null;
  }
  return /^(?:랑|이랑|하고|와|과)$/.test(josa) && stem.length >= 2 ? { name: stem, spoken: false } : null;
}
/**
 * 윤재, 이레, 태린이 셋이서 · 서후 태오 둘이 · 아린, 예솔이, 유안, 재이 이렇게 넷이: words written one after another,
 * apart or with commas, as many as the count after them says, are people. Each has to look like a name: a word of
 * every day (사과 배 둘이) or a verb is not one.
 */
function countedNames(sentence: string, tokens: Eojeol[], context: MentionContext): Map<number, { name: string; spoken: boolean }> {
  const out = new Map<number, { name: string; spoken: boolean }>();
  tokens.forEach((_, at) => {
    const counted = peopleCounted(tokens, at);
    if (!counted || counted.count < 2) return;
    let index = counted.first - 1;
    while (index >= 0 && BEFORE_COUNT.test(tokens[index].text)) index--;
    const items: Array<[number, { name: string; spoken: boolean }]> = [];
    while (index >= 0 && items.length < counted.count) {
      const token = tokens[index], after = tokens[index + 1];
      if (items.length && !/^\s*[,、]?\s*$/.test(sentence.slice(token.end, after.start))) break;
      const item = listedItem(token);
      if (!item) break;
      items.unshift([index, item]);
      index--;
    }
    if (items.length !== counted.count) return;
    // 서후 태오 둘이: each word has to be a person or look like a name; one that does not ends the count.
    const people = items.every(([at, { name }]) => {
      if (PRONOUNS.has(name) || ROLE_NOUNS.has(name) || classify(name, context)?.kind === "person") return true;
      if (name.length !== 2 || looksVerbal(name) || isPredicateStem(name)) return false;
      // 중년 신사 두 명이, 학생 두 명이: words for people are counted too, so a word of the dictionary has to look much
      // like a name (이레), and one no list has somewhat (서후).
      const kind = wordClass(name, context.unlistedNames);
      const shape = nameShape(name);
      return kind === "dictionary" ? shape >= NAME_THRESHOLDS.dictionaryEvidence : kind === "unknown" ? shape >= NAME_THRESHOLDS.evidence : kind !== "everyday" && !!tokens[at];
    });
    if (!people) return;
    for (const [at, item] of items) if (!PRONOUNS.has(item.name) && !ROLE_NOUNS.has(item.name)) out.set(at, item);
  });
  return out;
}

/**
 * 남자애(태오)가, 담임(김지수)이: a word for a person and a name in brackets right after it. Not 친구(가명), 학생(남) or
 * 동생(중2): what the brackets hold has to be a name, or a word no list has that looks like one.
 */
function bracketedName(token: Eojeol, context: MentionContext): { name: string; tentative: boolean } | null {
  const match = /^([가-힣]+)\(([가-힣]{2,4})\)$/.exec(token.stem);
  if (!match || !token.role) return null;
  const [, word, name] = match;
  if (!GENERIC_PERSON.has(word) && !ROLE_NOUNS.has(word) && !/(?:애|자|생)$/.test(word)) return null;
  const entity = classify(name, context);
  if (entity?.kind === "person" && !entity.ambiguous) return { name: entity.surface, tentative: false };
  if (entity || name.length !== 2) return null;
  const kind = wordClass(name, context.unlistedNames);
  const shape = nameShape(name);
  if (kind === "known" || kind === "widely" || kind === "shared") return { name, tentative: false };
  return (kind === "unknown" && shape >= NAME_THRESHOLDS.evidence) || (kind === "dictionary" && shape >= NAME_THRESHOLDS.dictionaryEvidence)
    ? { name, tentative: true }
    : null;
}

/** Someone a sentence makes act without naming them: 애들이, 사람들이, 친구가. */
const someoneActs = (token: Eojeol | undefined) =>
  !!token && /^(?:이|가|께서)$/.test(token.josa) && (GENERIC_PERSON.has(token.stem.replace(/들$/, "")) || ROLE_NOUNS.has(token.stem));

/** `settled`: the role is the one read, whatever else the clause has (민수, 지훈이가: 민수 is with 지훈). */
type Read = Mention & { at: number; settled?: boolean };

function readMentions(sentence: string, tokens: Eojeol[], context: MentionContext, isPerson: (index: number) => boolean): Read[] {
  const found: Read[] = [];
  const counted = countedNames(sentence, tokens, context);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const countedItem = counted.get(i);
    if (countedItem) {
      // 윤재, 이레, 태린이 셋이서: the count says they are people, and they act together.
      const entity = classify(countedItem.name, context);
      const surface = entity?.kind === "person" && !entity.ambiguous ? entity.surface : countedItem.name;
      const begin = token.start + Math.max(0, token.text.indexOf(surface));
      found.push({
        at: i, text: surface, start: begin, end: begin + surface.length,
        particle: countedItem.spoken || token.josa === "이" ? "" : baseParticle(token.josa),
        role: "subject", kind: "person", ambiguous: false, firstPerson: false, settled: true,
      });
      continue;
    }
    const bracketed = bracketedName(token, context);
    if (bracketed) {
      // 같은 반 남자애(태오)가, 담임(김지수)이: the name of the one a word for a person means, in brackets after it.
      const begin = token.start + token.text.indexOf(`(${bracketed.name})`) + 1;
      found.push({
        at: i, text: bracketed.name, start: begin, end: begin + bracketed.name.length, particle: baseParticle(token.josa),
        role: token.role ?? "subject", kind: "person", ambiguous: false, firstPerson: false, settled: true,
        ...(bracketed.tentative ? { tentative: true } : {}),
      });
      continue;
    }
    // 채율이도, 루아만: a particle that stands where 이/가 or 을/를 would. Only a named person is read from it.
    // 아린이나 해린이한테: one name or the other, in the case of the other. 저도 루아처럼: likened to the speaker, as
    // someone the clause speaks of without making them act.
    const either = !token.role && eitherName(tokens, i), likened = !token.role && likenedToSpeaker(tokens, i);
    const auxiliary = !token.role && (AUXILIARY.test(token.josa) || either || likened);
    // 루아 때문에: a name with no particle before a noun that says whose it is. Only a name already known is read.
    const owner = !token.josa && (owning(tokens[i + 1]) || possessing(tokens[i + 1]));
    // 로하 가방에, 민수 머리를: a bare word before what a person has, read only as a given name whose it is.
    const belongsTo = !token.josa && !owner && isBelonging(tokens[i + 1]);
    // 민수 오늘 학교 안 옴: a bare word that opens a chat message, read as if 이/가 followed it.
    const opening = !token.josa && !owner && !belongsTo && opensMessage(tokens, i);
    const ownsWhatIs = opening && belongingIs(tokens[i + 1]?.text);
    // 민수, 지훈, 루아가: a name in a list, with no particle of its own or only the 이 a spoken name takes (채율이,).
    const last = (!token.josa || token.josa === "이") && !owner ? listEnd(sentence, tokens, i) : -1;
    const listed = last >= 0;
    // 계좌 주인이 태린이라는 사람이었어요: the person noun ends the sentence, with the copula and no role of its own.
    const personIs = !token.role && PERSON_IS.test(token.text);
    if (!token.role && !auxiliary && !owner && !listed && !belongsTo && !opening && !personIs) continue;
    if (petName(tokens, i)) continue;
    const previous = tokens[i - 1];
    // 표현하는, 사라지는: a verb before its ending, not a name before 는.
    if (/^는/.test(token.josa) && /[하되지]$/.test(token.stem) && token.stem.length >= 3 && isWord(token.stem.slice(0, -1))) continue;
    if (owner && isWord(ADNOMINAL.exec(token.stem)?.[1] ?? "")) continue;
    if (owner && isWord(ATTACHED.exec(token.stem)?.[1] ?? "")) {
      // 노지후 때문에: unless what follows the surname is a given name of the short list.
      const given = givenPart(token.stem);
      if (!given || wordClass(given, context.unlistedNames) !== "listed") continue;
    }
    let entity = (belongsTo && !listed) || (opening && !firmBare(token.stem, context)) ? null : classify(token.stem, context);
    let before: GivenName | null = null;
    // 유원지에 마련된, 임진각에 모인: a person does not take the 에 of a place (민수에게, 민수한테), but for 민수에 대해,
    // 민수에 이어 and their like, and the 에 written for 의 before what a person has (김민수에 가방을). A word read as a
    // name by its shape alone is then a place or a thing.
    // A name of the hand list too: 수지에 있는 집, 이안에 뭐 들었냐고 (이 안에) are a place and a space.
    if (
      entity?.kind === "person" && token.josa === "에" && entity.surface === token.stem && !isKnownName(token.stem, context) &&
      !ABOUT.test(tokens[i + 1]?.text ?? "") && !isBelonging(tokens[i + 1])
    )
      entity = null;
    let start = token.start;

    const introduced = ROLE_NOUNS.has(token.stem) || GENERIC_PERSON.has(token.stem) || personIs ? introducedName(tokens, i, context) : null;
    if (personIs && !introduced) continue;
    if (introduced) {
      start = introduced.token.start;
      entity = { surface: introduced.name, kind: "person", ambiguous: false };
    } else if (previous && (ROLE_NOUNS.has(token.stem) || (token.stem.length > 1 && token.stem.endsWith("님") && ROLE_NOUNS.has(token.stem.slice(0, -1))))) {
      const lead = previous.text;
      if (!previous.josa && DEMONSTRATIVE.has(lead) && GENERIC_PERSON.has(token.stem)) {
        // "그 친구가": a demonstrative plus a generic person noun.
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
      } else if (!previous.josa && lead.length === 1 && SURNAMES.has(lead)) {
        // "김 팀장이": a surname with a title.
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
      } else if (isNameToken(previous, context) || (before = givenNameBefore(previous, token, context))) {
        // "박서준 대리가", "지훈이 엄마가", "민수의 누나가": the role belongs to the named person. 라온 팀장님 stays a guess.
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: false, tentative: before ? !before.strong : undefined };
        const last = found.at(-1);
        if (last && last.start >= previous.start && last.end <= previous.end) found.pop();
      }
    } else if (
      previous && SPACED_TITLE.has(token.stem) && !NOT_HONORIFIC.has(previous.text + token.stem) &&
      // 하나 씨, 김하나 씨: a name that ends like a particle (하 + 나) is put back together before its title.
      (previous.josa
        ? !!splitName(previous, context, token.stem) || (previous.text.length === 3 && looksLikeName(previous.text))
        : titledApart(previous.text, token.stem, context))
    ) {
      // "지원 씨가", "하람 님이": a name and its title written apart. The title is the evidence, so the name
      // need not be a listed one.
      start = previous.start;
      entity = { surface: previous.text, kind: "person", ambiguous: false };
    } else if (previous && !previous.josa && DEMONSTRATIVE.has(previous.text) && GENERIC_PERSON.has(token.stem)) {
      // "그 사람이", "이 분이".
      start = previous.start;
      entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
    } else if (previous && POINTING.has(token.stem) && pointedText(previous) && pointedName(pointedText(previous)!, context)) {
      // "채율 걔가", "민수 얘가", "가온이 걔는": a name and the word that points at its bearer.
      start = previous.start;
      entity = { surface: pointedText(previous)!, kind: "person", ambiguous: false };
      const last = found.at(-1);
      if (last && last.start >= previous.start && last.end <= previous.end) found.pop();
    }
    if (!entity && !owner && !belongsTo && !(listed && !token.josa)) {
      // A given name no list has: read with the sentence around it.
      const given = readGivenName(tokens, i, isPerson, { ...context, sentence });
      if (given) entity = { surface: given.name, kind: "person", ambiguous: false, tentative: !given.strong };
    }
    if (!entity && opening && !listed && isHangul(token.stem) && token.stem.length === 2) {
      // As if 이/가 followed: the same evidence a subject needs, and a shape like a name for any guess.
      const subject: Eojeol = { ...token, josa: hasFinal(token.stem) ? "이" : "가", role: "subject" };
      const read = readGivenName([...tokens.slice(0, i), subject, ...tokens.slice(i + 1)], i, isPerson, { ...context, sentence });
      if (read && (read.strong || nameShape(read.name) >= NAME_THRESHOLDS.act))
        entity = { surface: read.name, kind: "person", ambiguous: false, tentative: !read.strong };
    }
    // 채율이 휴대폰을, 로하 가방에, 채율이 때문에: whose thing, doing or word it is says that the word is someone.
    let vouched = false, bareOwner = false;
    // A guess from the act gives way to whose thing it is: 민수가 채율이 얼굴을 때렸어요.
    if ((!entity || entity.tentative) && !listed) {
      const next = tokens[i + 1];
      const said = !!next && (OWNED.test(next.text) || SAID.test(next.text) || THOUGHT.test(next.text));
      const whose =
        givenNameOwning(token, next, context) ?? (said || possessing(next) ? linkedGivenName(token, context, !said) : null) ??
        (owner ? bareGivenName(token, context) : null);
      if (whose && (!entity || whose.strong)) {
        entity = { surface: whose.name, kind: "person", ambiguous: false, tentative: !whose.strong };
        vouched = true;
        // 태이 카톡을: the 이 the word was cut at is the name's own, so the name stands bare before the thing.
        bareOwner = whose.name === token.text;
      }
    }
    // 채율이, 루아, 하엘이가: a name of the name lists that is no hand list's, or a word no list has that looks much like
    // a name, in a list with someone already read as a person. Not a word of the dictionary that only looks like one
    // (의한, 중순). 태이, is the name 태이, not 태 with the spoken 이.
    const item = token.josa && !(token.josa === "이" && token.stem.length < 2) ? token.stem : token.text;
    const itemClass = wordClass(item, context.unlistedNames);
    if (!entity && listed && isPerson(last) && (/^(?:known|widely|shared)$/.test(itemClass) || (itemClass === "unknown" && nameShape(item) >= NAME_THRESHOLDS.act)))
      entity = { surface: item, kind: "person", ambiguous: false };
    if (!entity) continue;
    if ((auxiliary || owner || listed || opening) && (entity.kind !== "person" || entity.ambiguous)) continue;
    if ((owner || (listed && !isPerson(last))) && !vouched && !firmOwner(token, entity, start, context)) continue;
    // 태이, in a list: the 이 the stem was cut from is the name's own.
    const whole = start === token.start && !token.stem.includes(entity.surface) && token.text === entity.surface;
    const offset = start === token.start ? (whole ? 0 : token.stem.indexOf(entity.surface)) : 0;
    if (offset < 0) continue;
    const begin = start + offset;
    found.push({
      at: i,
      text: entity.surface,
      start: begin,
      end: begin + entity.surface.length,
      particle: whole ? "" : baseParticle(token.josa),
      // 도, 만, 까지 hide the case; who acts is settled once the whole sentence is read (settleRoles).
      // 민수, 지훈이가 is 민수와 지훈이가: each name before the last is with the last one.
      // 민수 생일날이었어요: a bare name before what is theirs and the copula is whose it is.
      role:
        owner || ((belongsTo || bareOwner) && !listed) || likened || ownsWhatIs ? "genitive"
        : listed ? "comitative"
        : either ? tokens[i + 1].role ?? "subject"
        : token.role ?? "subject",
      kind: entity.kind,
      ambiguous: entity.ambiguous,
      firstPerson: entity.firstPerson ?? false,
      ...(entity.tentative ? { tentative: true } : {}),
      ...(listed || belongsTo || bareOwner || likened || either || ownsWhatIs ? { settled: true } : {}),
    });
  }
  return settleRoles(tokens, found);
}

/**
 * Roles the particle alone does not give.
 *
 * 도, 만, 까지 hide the case. A person marked with one is the one who acts (민수도 지훈이도 저를 때렸어요), unless the
 * clause already has someone who does: 지훈이도 민수가 불렀어요, 민수가 지훈이도 때렸어요. A word with 이/가 that names
 * no one the engine reads counts as that someone only where something is done to a person (지훈이도 뽀삐가 때렸어요),
 * not in 루아도 화가 났어요.
 *
 * 지훈이 친구 민수가: before a word for who someone is to another and that person's name, the first person is
 * whose friend it is, not a second one who acts.
 */
/** 민수가 채율이 얼굴을 때렸어요, 제가 채율이 가방을 찾았어요: someone already acts earlier in the clause. */
function subjectBefore(tokens: Eojeol[], at: number, byToken: Map<number, Read>): boolean {
  const { start } = clauseAround(tokens, at);
  for (let index = start; index < at; index++) {
    const token = tokens[index];
    if (token.role !== "subject" || !/^(?:이|가|께서|은|는)$/.test(token.josa)) continue;
    const read = byToken.get(index);
    if ((read && read.kind === "person") || FIRST_PERSON.has(token.stem) || someoneActs(token)) return true;
  }
  return false;
}

function settleRoles(tokens: Eojeol[], found: Read[]) {
  const byToken = new Map(found.map((mention) => [mention.at, mention]));
  for (const mention of found) {
    if (mention.settled) continue;
    const token = tokens[mention.at];
    if (mention.kind === "person" && !mention.ambiguous) {
      const next = tokens[mention.at + 1];
      // 채율이 때문에 다쳤어요, 채율이 말로는 루아가 때렸대요, 민수 대신 제가 혼났어요: whose doing, word or place
      // it is, not who acts.
      if ((!token.josa && (owning(next) || possessing(next))) || (token.josa === "이" && owning(next))) {
        mention.role = "genitive";
        continue;
      }
      // 채율이 대신 제가 혼났어요, 채율이 휴대폰을 제가 가져갔어요: when someone else is the one who acts right after
      // it, the place or the thing is 채율's. Alone (채율이 대신 갔어요) 채율 may well be the one who went.
      const actor = byToken.get(mention.at + 2);
      if (
        token.josa === "이" && mention.role === "subject" && owned(next) &&
        ((actor && actor.kind === "person" && /^(?:이|가|께서|은|는)$/.test(tokens[actor.at].josa)) || someoneActs(tokens[mention.at + 2]) ||
          subjectBefore(tokens, mention.at, byToken))
      ) {
        mention.role = "genitive";
        continue;
      }
    }
    if (!token.role) {
      const { start, end, onPerson } = clauseAround(tokens, mention.at);
      for (let index = start; index <= end; index++) {
        if (index === mention.at || tokens[index].role !== "subject") continue;
        if (byToken.has(index) || (onPerson && /^(?:이|가|께서)/.test(tokens[index].josa))) { mention.role = "object"; break; }
      }
    } else if (token.josa === "이" && mention.role === "subject" && mention.kind === "person" && !mention.ambiguous) {
      const between = tokens[mention.at + 1], named = byToken.get(mention.at + 2);
      if (
        between && !between.josa && isRelationWord(between.text) &&
        named && named.kind === "person" && !named.ambiguous && tokens[named.at].role === "subject" && named.start === tokens[named.at].start
      )
        mention.role = "genitive";
    }
  }
  return found;
}

/**
 * The one who wrote a line of a saved conversation (chat.ts), as the sentence's person and where that person's name
 * stands in the line. A messenger names whoever wrote, so any label is someone; a conversation typed out by hand
 * only when the word before the colon is a person (채율:, 엄마:, 나:), not 참고: or 장소:.
 */
function speakerOf(line: ChatLine, context: MentionContext): (Found & { start: number; named: boolean }) | null {
  // 채율♥, ★민수★: the name in a nickname, where there is one.
  const label = /[가-힣A-Za-z](?:[가-힣A-Za-z0-9 ]*[가-힣A-Za-z0-9])?/.exec(line.speaker.text)?.[0] ?? line.speaker.text;
  const found = classify(label, context);
  const named: Found | null =
    found?.kind === "person" ? found
    : (isHangul(label) && (looksLikeName(label) || (label.length === 2 && !!introducedGivenName(label, context)))) || /^[A-Z][a-z]/.test(label)
      ? { surface: label, kind: "person", ambiguous: false }
      : null;
  if (line.typed && !(named && (label.length >= 2 || FIRST_PERSON.has(label)))) return null;
  const read: Found = named ?? (found?.kind === "organization" ? found : { surface: line.speaker.text, kind: "person", ambiguous: false });
  const at = line.speaker.text.indexOf(read.surface);
  return at < 0 ? null : { ...read, start: line.speaker.start + at, named: !!named };
}

export function findMentions(
  sentence: string,
  tokens: Eojeol[] = tokenize(sentence),
  context: MentionContext = {},
): Mention[] {
  const line = chatLine(sentence);
  const speaker = line && speakerOf(line, context);
  if (!line || !speaker) return mentionsIn(sentence, tokens, context);
  // [채율] [오후 3:15] 내가 너 죽일 거야: what is said is read on its own, and its I is the one who wrote it.
  const said = mentionsIn(sentence, tokens.filter((token) => token.start >= line.message.start), context);
  const others = said.filter((mention) => !mention.firstPerson);
  const self = said.find((mention) => mention.firstPerson);
  // 민수가 너 때렸다며?: when someone else acts in the message, the one who wrote it only tells of it.
  const role = self?.role ?? (others.some((mention) => mention.role === "subject") ? null : "subject");
  if (!role) return others;
  const writer: Mention = {
    text: speaker.surface,
    start: speaker.start,
    end: speaker.start + speaker.surface.length,
    particle: "",
    role,
    kind: speaker.kind,
    // ★★: someone wrote it, but no name says who.
    ambiguous: speaker.ambiguous || !speaker.named,
    firstPerson: speaker.firstPerson ?? false,
  };
  return [writer, ...others];
}

function mentionsIn(sentence: string, tokens: Eojeol[], context: MentionContext): Mention[] {
  // A person read once vouches for a neighbour the next time round: 채율이랑 한울이가, 저랑 채율은.
  let people = new Set<number>();
  let found: Read[] = [];
  const spoken = spokenParticles(tokens, context);
  for (let round = 0; round < 4; round++) {
    found = readMentions(sentence, spoken, context, (index) => people.has(index));
    const sure = new Set(found.filter((mention) => mention.kind === "person" && !mention.tentative).map((mention) => mention.at));
    if (sure.size === people.size) break;
    people = sure;
  }
  return found.map(({ at: _at, settled: _settled, ...mention }) => mention);
}

export type FoundName = { text: string; start: number; end: number; tentative?: boolean };

/**
 * Every personal name in a sentence: the participants, and the names a sentence gives without making them do
 * anything (한울아, 이리 와 봐 · 범인은 서하였습니다 · 하율이네 집). For masking and for carrying a name over to the
 * rest of a text.
 */
export function findNames(sentence: string, tokens: Eojeol[] = tokenize(sentence), context: MentionContext = {}): FoundName[] {
  const names: FoundName[] = [];
  const mentions = findMentions(sentence, tokens, context);
  // The one who wrote a saved message, even when someone else acts in it; a name only when it reads as one, not a
  // nickname such as 채율♥.
  const line = chatLine(sentence);
  const speaker = line && speakerOf(line, context);
  if (speaker?.named && !mentions.some((mention) => mention.start === speaker.start))
    mentions.unshift({ text: speaker.surface, start: speaker.start, end: speaker.start + speaker.surface.length, particle: "", role: "subject", kind: speaker.kind, ambiguous: speaker.ambiguous, firstPerson: false });
  for (const mention of mentions) {
    if (mention.kind !== "person" || mention.ambiguous || MASKED.test(mention.text)) continue;
    for (const { text, at } of namesOfMention(mention.text))
      names.push({ text, start: mention.start + at, end: mention.start + at + text.length, ...(mention.tentative ? { tentative: true } : {}) });
  }
  // Names the sentence only gives, where no participant stands already. Both lists run from left to right.
  const given: FoundName[] = [];
  let next = 0;
  for (const called of calledNames(sentence, tokens, context)) {
    while (next < names.length && names[next].end <= called.start) next++;
    if (next < names.length && names[next].start < called.end) continue;
    given.push({ text: called.name, start: called.start, end: called.end, ...(called.strong ? {} : { tentative: true }) });
  }
  return [...names, ...given].sort((a, b) => a.start - b.start);
}

/** 지훈이 (엄마) → 지훈, 민수의 (누나) → 민수, 채율이네 (엄마) → 채율, 민수네 (엄마) → 민수. 태이 and 채이 end in 이 themselves. */
function bareName(part: string, followed: boolean) {
  if (part.length < 3) return part;
  if (followed) {
    // A household is called after one of its people: 이네 after a closed syllable, 네 after an open one.
    const household = /^(.{2,}?)(이?)네$/.exec(part);
    if (household && (household[2] === "이") === hasFinal(household[1])) return household[1];
  }
  return looksLikeName(part) ? part : part.replace(/[이의]$/, "");
}

/**
 * The names in the wording of a person, and where each begins: 박서준 대리 → 박서준, 지훈이 엄마 → 지훈, 채율이네 엄마 → 채율.
 * Posts and family words are left out, as are the linking 이, 의 and 네.
 */
export function namesOfMention(text: string): Array<{ text: string; at: number }> {
  const out: Array<{ text: string; at: number }> = [];
  const parts = text.split(/(\s+)/);
  let at = 0;
  parts.forEach((part, index) => {
    // 선배님, 언니님: a title or a word for family with 님 is no name either.
    const role = ROLE_NOUNS.has(part) || HONORIFICS.includes(part) || (part.length > 1 && part.endsWith("님") && ROLE_NOUNS.has(part.slice(0, -1)));
    if (part.trim() && !role && part.length >= 2) out.push({ text: bareName(part, index < parts.length - 1), at });
    at += part.length;
  });
  return out;
}

/**
 * Given names a full name vouches for: 김하루 among the people of a case makes 하루 a person where the engine read
 * one, though it is an everyday word (participantName).
 */
export function vouchedGivenNames(people: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const person of people)
    for (const { text } of namesOfMention(person)) {
      const given = givenPart(text);
      if (given) out.add(given);
    }
  return out;
}

/**
 * One name for one person across a case: 김도하 대리 and 김도하 씨 are 김도하, and 도하 is 김도하 when no other full
 * name of the case has that given name. A word for family or friends after a name is someone else (채율이 엄마,
 * 루아 친구) and stays as it is.
 */
export function personIdentity(labels: Iterable<string>): (label: string) => string {
  const owners = new Map<string, Set<string>>();
  for (const label of labels) {
    const name = withoutTitle(label);
    const given = givenPart(name);
    if (given && fullName(name)) owners.set(given, (owners.get(given) ?? new Set()).add(name));
  }
  return (label) => {
    const name = withoutTitle(label);
    const full = owners.get(name);
    return full?.size === 1 ? [...full][0] : name;
  };
}

/** 김도하 대리, 유나 씨, 도하 대리님: a post or a title after a name is the same person. */
function withoutTitle(label: string) {
  const name = label.normalize("NFC").trim().replace(/\s+/g, " ");
  const space = name.lastIndexOf(" ");
  if (space < 0) return name;
  const head = name.slice(0, space), title = name.slice(space + 1);
  if (/\s/.test(head) || !HONORIFICS.includes(title)) return name;
  const full = !!givenPart(head) && fullName(head);
  // 채율 선생님 is read as the teacher of 채율 (names.ts); 김도하 선생님 is the teacher 김도하.
  if (title === "선생님" && !full) return name;
  return full || /^[가-힣]{2}$/.test(head) || /^[A-Za-z][A-Za-z0-9]{1,24}$/.test(head) ? head : name;
}

/**
 * A label the engine read as one person, written as a surname and a given name: 김도하, and also 김하루 or 김여름,
 * whose given name is an everyday word that a sentence alone would not read as a name. 선생님, 어머니: a word is no name.
 */
const fullName = (label: string) =>
  looksLikeName(label) || isFullNameWord(label) || !(isWord(label) || ROLE_NOUNS.has(label) || PRONOUNS.has(label));

/** The given name inside a full name: 김도하 → 도하, 남궁민수 → 민수. */
export const givenNameOf = (name: string) => givenPart(name);
function givenPart(name: string) {
  if (!isHangul(name)) return null;
  if (name.length === 3 && SURNAMES.has(name[0])) return name.slice(1);
  if (name.length === 4 && COMPOUND_SURNAMES.has(name.slice(0, 2))) return name.slice(2);
  return null;
}

/**
 * The names to read through a whole text: those the case already has, and those the text itself gives with good
 * reason somewhere (김도하가, 도하 씨가, 도하한테), so that a bare 도하는 elsewhere is that person. A full name also
 * vouches for its given name alone. A name read only from how the word looks is not carried over.
 */
export function namesInText(sentences: string[], context: MentionContext = {}): Set<string> {
  const names = new Set<string>(context.knownNames ?? []);
  for (const sentence of sentences)
    for (const name of findNames(sentence, undefined, context)) if (!name.tentative) names.add(name.text);
  for (const name of [...names]) {
    const given = givenPart(name);
    if (given) names.add(given);
  }
  return names;
}

/** Names worth offering for masking before text leaves the device. */
export function suggestNames(text: string, limit = 40, context: MentionContext = {}) {
  // A sentence at a time, as the analysis reads: what a later sentence says is no reason to read a name in this one.
  const lines = splitSentences(text).map((sentence) => sentence.text);
  const whole = { ...context, knownNames: namesInText(lines, context) };
  const names = new Set<string>();
  for (const line of lines) {
    for (const name of findNames(line, undefined, whole)) names.add(name.text);
    if (names.size >= limit) break;
  }
  return [...names].slice(0, limit);
}
