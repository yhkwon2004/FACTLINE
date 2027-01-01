/**
 * Participant detection without a morphological analyser.
 *
 * Korean marks who did what to whom with particles, so a participant is a
 * word that (1) carries a case particle and (2) looks like something that can
 * act: a masked alias, a personal name, a role noun, a pronoun or an
 * organisation. Common nouns are rejected with a stop list plus the frequent
 * vocabulary of the bundled legal corpus, where real names never occur.
 */
import { namesGiven } from "./form-labels";
import { KINDS, beforeItsNoun } from "./act-frames";
import { chatLine, type ChatLine } from "./chat";
import { compose, decompose, hasFinal, isHangul } from "./hangul";
import { callsParties, hidesName, hidesPlace, jamoLetter, letterFor, onlyMarks, PARTY_LETTERS, someoneOrOther } from "./hidden-names";
import {
  ANY_SURNAME, COMPOUND_SURNAMES, FIRST_PERSON, HONORIFICS, NAME_SYLLABLES, ORGANIZATION_SUFFIX, PRONOUNS, RARE_SURNAMES, ROLE_NOUNS, SURNAMES,
} from "./lexicon";
import {
  AUXILIARY, FAMILY_GROUP, FREQUENT_SURNAMES, GROUP_AFTER_NAME, LIKE_IN_KIND, NAMED_ELDER, asBelonging, childsParent, PAIR_AFTER_NAME, POINTER, INNER_TRAIT, MEASURED_TRAIT, groupThenCopula, RANKS, actWrittenApart, belongingIs, calledNames, clauseAround, conjugatedWithNi, foreignLooking, givenNameAfterSurname, givenNameBefore, givenNameOwning, introducedGivenName,
  ANIMAL, TAUGHT, actNoun, conjugatesStem, decideGivenName, doneByPerson, doneWithSomeone, givenNameEvidence, householdOf, isAdverbName, isDeed, isAdverbWord, isBelonging, isDictionaryWord, isFullNameWord, isPredicateStem, isRelationWord, isVerbStem, linkedGivenName, NAME_THRESHOLDS, nameShape,
  CARRYING, RAN_OFF, TREATED_AS, actsAsSubject, becameSo, clauseHeadName, nameLike, ongoingAt, onShift, readGivenName, speaksAfter, suffered, wordClass,
  type GivenName,
} from "./names";
import { DEPARTMENT, firmAt, namesFirm, personKind } from "./people";
import { isGivenName, isListedNoun } from "./spacing-lattice";
import { atOnce, inTurns, type Steps } from "./steps";
import { isOneSyllableVerb, looksVerbal, quotedVerb, splitJosa, splitSentences, tokenize, type Eojeol, type Role } from "./text";
import { THINGS, countedSpan, idiomApart, idiomJoined } from "./things";
import { GIVEN_NAMES, WORD_LIKE_GIVEN_NAMES, isCommonWord, isVerbalWord } from "./vocabulary";
import { wholeName } from "./whole-names";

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
  /** 저를 때린 건 김민수예요: named by the copula as the one an act before it tells of. */
  copula?: true;
};

export type MentionContext = {
  /** Where an encoder that has read the whole text saw names (names-seen.ts), by the sentence: whoever stands there is someone, though nothing else says so. */
  seen?: ReadonlyMap<string, ReadonlyArray<{ start: number; end: number }>>;
  /**
   * Names this case or this text already gave (namesInText); they need no further evidence, unless the name is
   * also an everyday word, which still needs someone to do or receive something (names.ts).
   */
  knownNames?: ReadonlySet<string>;
  /** Names to read as if no list had them; how unlisted names are measured (scripts/check-names.ts). */
  unlistedNames?: ReadonlySet<string>;
  /** Where a name begins whose title, bare after it, was taken out of the words (untitled). */
  titled?: ReadonlySet<number>;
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
/** 경비아저씨, 옆집아줌마, 시어머님: a word for someone, written as one, that ends the way a name and its title do. */
const TOLD_AS_ONE = /^(?:[가-힣]{2,}(?:아저씨|아주머니|아줌마|아가씨|할머니|할아버지)|(?:시|친정|외|큰|작은|새)(?:어머님|아버님|할머님|할아버님))$/;
const KIN_HONORIFIC = new Set("형님 누님 따님 아드님 사모님 고객님 회원님 어르신 사부님 부모님 손님".split(" "));
/** 회사, 학교: which one is not said. 경찰서, 인사팀, 한빛초등학교 tell enough. */
const GENERIC_ORGANIZATION = /^(?:회사|학교|센터|팀|기관|은행|병원|학원|가게|매장|본사|업체|카페|식당|편의점|마트|사무실|사무소|부동산)$/;
export const tellsWhichPlace = (word: string) => (ORGANIZATION_SUFFIX.test(word) && !GENERIC_ORGANIZATION.test(word)) || namesFirm(word);

type Found = { surface: string; kind: Mention["kind"]; ambiguous: boolean; firstPerson?: boolean; tentative?: boolean };

/**
 * Last syllables of words for places, papers, posts and kinds of people (경비실, 명세서, 부원장, 선임병, 고용주,
 * 피해자, 직원, 임대인), and the 다 that ends a verb (마신다는, 오신다는: 마시 + ㄴ다, not 마 + 신다). A given name that
 * ends this way (은서, 현주, 영자, 지원, 다인) has to be a listed one.
 */
const NOT_A_NAME_ENDING = new Set(Array.from("실소증표점청부과장료법죄병사생관서주자원인위전금다"));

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
/** What ends a word made of a two-syllable word and one more: 연구진, 설명회, 조종실, 방청석, 관리비, 소득세, 반환일, 최종본. */
const COMPOUND_END = new Set(Array.from("진회실석비세제대국부위단팀장님들길기음직자서권법일본"));
/** What follows the stem of a verb: 배우다(가), 지나기(가), 이기지(는). */
const AFTER_STEM = new Set(Array.from("다지기게고자니며면서던든러려네냐죠"));

/** 밀친, 깨진, 무서운, 도와준: a verb or an adjective before the noun it tells of. */
function tellsOfNoun(word: string): boolean {
  const last = decompose(word[2]);
  if (!last || word.length !== 3) return false;
  if (/^[ㄴㄹㅁ]$/.test(last.final) && isPredicateStem(word.slice(0, 2) + compose(last.initial, last.vowel))) return true;
  const middle = decompose(word[1])!;
  if (word[2] === "운" && !middle.final && isPredicateStem(word[0] + compose(middle.initial, middle.vowel, "ㅂ"))) return true;
  return /[아어]$/.test(word.slice(0, 2)) && /[준줌줄줘본봄볼]$/.test(word) && isVerbStem(word[0]);
}
/** 모바일, 서리태, 옥상문: everyday words that begin as a surname does and go on as a given name may; 이 지경, 제 담임: two words written as one; 어두운, 안아준: an adjective, a verb. */
const NO_FULL_NAME = new Set("소유라 소유물 모바일 마니아 서리태 옥상문 탁자보 이지경 이모양 제담임 어두운 소리친 안아준 안아줌 안아줄 안아줘 부서진 심해진 강해진 약해진 편해진 진해진 연해진 주어진 채워진 지워진".split(" "));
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
  if (word.length === 2 || NO_FULL_NAME.has(word) || isWord(word) || isPredicateStem(word) || INSTITUTION.has(word) || ROLE_NOUNS.has(word) || PRONOUNS.has(word) || looksVerbal(word)) return false;
  const chars = Array.from(word);
  // 제갈민, 독고진: a two-syllable surname and one syllable after it. Not 사공이, 선우야.
  if (word.length === 3 && COMPOUND_SURNAMES.has(word.slice(0, 2)) && NAME_SYLLABLES.has(chars[2]) && !PARTICLE_LIKE.has(chars[2])) return true;
  const surname = word.length === 4 ? 2 : 1, given = word.slice(surname);
  if (surname === 2 && !COMPOUND_SURNAMES.has(word.slice(0, 2))) return false;
  // 상담원, 진정인, 주선자: a word for who someone is, and no surname with a name.
  const calledSo = word.length === 3 && personKind(word) !== null;
  if (surname === 1 && !SURNAMES.has(chars[0])) return !calledSo && RARE_SURNAMES.has(chars[0]) && namedAfterRareSurname(given, chars[0] === "나");
  // 선우빛나: whatever the name after such a surname is made of, where it looks like one.
  if (surname === 2 && !isCommonWord(given) && nameShape(given) >= 0.4) return true;
  // 배우다, 지나기, 이기지: a verb with its ending, not 배 + 우다.
  if (word.length === 3 && isPredicateStem(word.slice(0, 2)) && AFTER_STEM.has(chars[2]) && !GIVEN_NAMES.has(given)) return false;
  if (word.length === 3 && isWord(word.slice(0, 2))) {
    // 수업중, 오전중, 회의중: in the middle of it.
    if (chars[2] === "중") return false;
    // A word with something attached, unless what follows the surname is a known given name (고민성, 유지원).
    if (PARTICLE_LIKE.has(chars[2])) return false;
    // 목진서: 목진 is a word few use, and 진서 looks much like a name. Not 신청서, 진술서.
    if (DERIVING.has(chars[2]) && !GIVEN_NAMES.has(given) && !WORD_LIKE_GIVEN_NAMES.has(given) && !(nameShape(given) >= 0.9 && !isCommonWord(word.slice(0, 2)) && !calledSo)) return false;
    // 방문해, 주문한, 이동해: an everyday word that takes 하다, and 하다 itself. Not 오정해, 이문한: a rarer word before
    // 해 or 한 is as often a surname and a given name.
    if ("해했한할함합".includes(chars[2]) && isCommonWord(word.slice(0, 2)) && !GIVEN_NAMES.has(given) && !WORD_LIKE_GIVEN_NAMES.has(given)) return false;
  }
  // After a surname a given name may also be an ordinary word: 김지원, 이수정, 박하나.
  if (GIVEN_NAMES.has(given) || WORD_LIKE_GIVEN_NAMES.has(given)) return true;
  // 김태이, 박한울, 이수안: a given name people are listed with, whatever its syllables. 주연이가 is 주연 with the
  // linking 이, not 주 + 연이; 연구진 and 설명회 are 연구 and 설명 with an ending, where the name is also an entry
  // of the dictionary (구진, 명회).
  if (surname === 1 && !(given[1] === "이" && hasFinal(given[0]))) {
    const listed = givenNameAfterSurname(given);
    const compound = word.length === 3 && isWord(word.slice(0, 2)) && COMPOUND_END.has(chars[2]);
    // 임원진, 지원단: the same when the word before the ending is one people use every day (임원, 지원), though the name
    // is one only the long lists have.
    if (listed && !((listed.shared || isCommonWord(word.slice(0, 2))) && compound)) return true;
    // 반환일, 제조일, 최종일: an everyday word and the 일 of a day, unless the given name is one people are listed with
    // and no word. Not 남도일, 이장일, where the word before 일 is one people seldom use.
    if (compound && chars[2] === "일" && isCommonWord(word.slice(0, 2))) return false;
  }
  // 노을찬: a given name in no list, that looks much like one. Not 부르시(는), a verb said of someone one looks up to.
  if (surname === 1 && !calledSo && !isCommonWord(given) && wordClass(given) === "dictionary" && nameShape(given) >= 0.95 && !isWord(word.slice(0, 2)) && !isListedNoun(word)) return true;
  if (surname === 1 && !calledSo && !(chars[2] === "시" && (isPredicateStem(word.slice(0, 2)) || isVerbStem(word.slice(0, 2)))) && wordClass(given) === "unknown" && nameShape(given) >= 0.93 && !(given[1] === "이" && hasFinal(given[0]))) return true;
  if (!Array.from(given).every((c) => NAME_SYLLABLES.has(c))) return false;
  return given.length === 1 || (!isCommonWord(given) && (!NOT_A_NAME_ENDING.has(given[given.length - 1]) || (nameShape(given) >= 0.95 && !calledSo)));
}

/** 준호 of 빈준호, 현택 of 나현택: a given name sure enough that the syllable before it is the surname few bear. */
function namedAfterRareSurname(given: string, mine: boolean): boolean {
  const kind = wordClass(given);
  return kind === "listed" || (nameShape(given) >= 0.9 && (kind === "known" || (mine && (kind === "shared" || kind === "widely"))));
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

/** 수원날씨가, 손글씨를, 말솜씨가: a word that ends in one that ends in 씨 of its own. */
const ENDS_IN_SSI_WORD = /(?:날씨|솜씨|말씨|글씨|마음씨|불씨|맵시)$/;
function stripHonorific(stem: string) {
  if (NOT_HONORIFIC.has(stem) || ENDS_IN_SSI_WORD.test(stem)) return null;
  for (const title of HONORIFICS) {
    if (stem.length > title.length && stem.endsWith(title))
      return { base: stem.slice(0, -title.length), title };
  }
  // 해솔샘이, 로하샘한테: 샘, as chat writes 쌤. classify reads it only after what is shaped like a name.
  if (stem.length > 2 && stem.endsWith("샘")) return { base: stem.slice(0, -1), title: "샘" };
  return null;
}

/** 단골손님, 진상고객, 신규회원: a word of the lists, then a word for who someone is (손님, 고객, 회원). */
const roleCompound = (word: string) => {
  for (let cut = 1; cut + 2 <= word.length; cut++)
    if (ROLE_NOUNS.has(word.slice(cut)) && word.length - cut >= 2 && isWord(word.slice(0, cut)) && word.slice(0, cut).length >= 2) return true;
  return false;
};
/** 지휘자, 세무사, 미용사, 상담원: a word and one syllable that makes it what someone does, not a surname and a name. */
const OCCUPATION_END = new Set(Array.from("사자원관인장가주수생의공"));
const occupationWord = (word: string) => {
  if (word.length !== 3 || !OCCUPATION_END.has(word[2]) || !isWord(word.slice(0, 2)) || looksLikeName(word)) return false;
  // 박상원, 이지원: after a surname, two syllables people are named with make a full name.
  const given = word.slice(1), kind = wordClass(given);
  return !(SURNAMES.has(word[0]) && (/^(?:listed|known|widely|wordlike)$/.test(kind) || (/^(?:shared|unknown)$/.test(kind) && nameShape(given) >= NAME_THRESHOLDS.dictionaryEvidence)));
};
/** 김○○, 박OO씨, ○○이, A학생, ㄱ씨, 최모씨: someone whose name the text hides, by the marks or with the title a letter has. */
function hiddenPerson(stem: string): string | null {
  if (hidesName(stem) || onlyMarks(stem)) return stem;
  if (stem.endsWith("이") && (hidesName(stem.slice(0, -1)) || onlyMarks(stem.slice(0, -1)))) return stem.slice(0, -1);
  const title = stem.endsWith("학생") ? "학생" : HONORIFICS.find((one) => stem.length > one.length && stem.endsWith(one));
  if (!title) return null;
  const base = stem.slice(0, -title.length);
  if (hidesName(base) || onlyMarks(base)) return base;
  return letterFor(base) || (someoneOrOther(base) && !ROLE_NOUNS.has(stem)) ? stem : null;
}
function classify(stem: string, context: MentionContext): Found | null {
  if (!stem) return null;
  if (MASKED.test(stem)) return { surface: stem, kind: "person", ambiguous: false };
  // 갑은 을에게: the parties of a contract, where the text calls them so.
  if (stem.length === 1 && (PARTY_LETTERS as readonly string[]).includes(stem)) return context.knownNames?.has("갑") ? { surface: stem, kind: "person", ambiguous: true } : null;
  if (isKnownName(stem, context)) return { surface: stem, kind: "person", ambiguous: false };
  // ㄱ이, 친구2한테: by a letter, or by a number after what they are called.
  if (jamoLetter(stem) || (/\d$/.test(stem) && ROLE_NOUNS.has(stem.replace(/\d{1,2}$/, "")))) return { surface: stem, kind: "person", ambiguous: true };
  const hidden = hiddenPerson(stem);
  if (hidden) return { surface: hidden, kind: "person", ambiguous: true };
  if (hidesPlace(stem)) return { surface: stem, kind: "organization", ambiguous: true };
  // SNS, CCTV, PDF: capitals of three letters or more are an abbreviation, as are a few shorter ones.
  if (LATIN.test(stem)) return ABBREVIATION.test(stem) ? null : { surface: stem, kind: "person", ambiguous: stem.length === 1 };
  if (!/^[가-힣A-Za-z0-9·]+$/.test(stem)) return null;
  if (PRONOUNS.has(stem))
    return { surface: stem, kind: "person", ambiguous: true, firstPerson: FIRST_PERSON.has(stem) };
  if (ROLE_NOUNS.has(stem) || KIN_HONORIFIC.has(stem) || TOLD_AS_ONE.test(stem))
    return { surface: stem, kind: "person", ambiguous: true };
  // 관리사무소에, 한빛전자가, 쿠팡이: an office or a firm. 공사 alone is what is being built.
  if ((ORGANIZATION_SUFFIX.test(stem) && stem !== "공사") || (stem.length > 1 && namesFirm(stem)))
    return { surface: stem, kind: "organization", ambiguous: !tellsWhichPlace(stem) };

  // 박씨가, 이씨한테: by the surname, though 박씨 is a gourd's seed too.
  if (/^[가-힣]씨$/.test(stem) && SURNAMES.has(stem[0])) return { surface: stem, kind: "person", ambiguous: true };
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
    // 원무과장님이, 시설팀장님께: what they do where they work.
    if (DEPARTMENT.test(base) && title.length > 1) return { surface: stem, kind: "person", ambiguous: true };
    // pt쌤이, PT샘한테: what is taught.
    if (/^(?:pt|gx|it|ai|ta)$/i.test(base) && /^(?:쌤|샘)$/.test(title)) return { surface: stem, kind: "person", ambiguous: true };
    if (MASKED.test(base) || LATIN.test(base) || isKnownName(base, context))
      return { surface: base, kind: "person", ambiguous: false };
    if (ROLE_NOUNS.has(base)) return { surface: stem, kind: "person", ambiguous: true };
    // 화학쌤이, 사감쌤한테, 행정샘이: before 쌤 a word of the dictionary is what someone teaches or looks after, not their
    // name.
    if ((title === "쌤" || title === "샘") && isDictionaryWord(base) && !GIVEN_NAMES.has(base) && !WORD_LIKE_GIVEN_NAMES.has(base)) {
      // 온유쌤께, 바다쌤이: a word shaped much like a name that is nothing taught or looked after is a guess at the name.
      if (base.length === 2 && !TAUGHT.has(base) && !isCommonWord(base) && nameShape(base) >= NAME_THRESHOLDS.dictionaryEvidence && !looksVerbal(base))
        return { surface: base, kind: "person", ambiguous: false, tentative: true };
      // 눈물샘이, 질투샘: after any other word 샘 is a gland or envy; only what is taught makes it a teacher (보건샘).
      return title === "쌤" || TAUGHT.has(base) ? { surface: stem, kind: "person", ambiguous: true } : null;
    }
    // 해솔샘이, 김로하샘께: 샘 is a spring and a gland as well (옹달샘, 눈물샘), so before it a word no list has is a name
    // only when it is shaped like one, and stays a guess; a surname and such a name is a full name.
    if (title === "샘") {
      if (base.length === 2 && wordClass(base, context.unlistedNames) === "unknown" && nameShape(base) >= NAME_THRESHOLDS.beforeKin && !looksVerbal(base))
        return { surface: base, kind: "person", ambiguous: false, tentative: true };
      return base.length === 3 && surnameLed(base) && looksLikeName(base) ? { surface: base, kind: "person", ambiguous: false } : null;
    }
    // 배우님, 작가님: before 님 a word of the dictionary is as often what someone is as their name, and is the name
    // only when it looks much like one (은하님).
    if (title === "님" && base.length === 2 && (personKind(base) === "person" || (wordClass(base, context.unlistedNames) === "dictionary" && nameShape(base) < NAME_THRESHOLDS.dictionaryEvidence)))
      return { surface: stem, kind: "person", ambiguous: true };
    // 단골손님이, 진상고객님, 지휘자님, 세무사님: 님 on a word for who someone is, after what kind of one they are, or on a
    // word for what someone does (a word and 자, 사, 원 …), not on a name.
    if (title === "님" && (roleCompound(stem) || roleCompound(base) || occupationWord(base)))
      return { surface: stem, kind: "person", ambiguous: true };
    // 강화군에서, 양평군을: 군 written onto a place is a county. Written on, 군 and 양 follow only what could stand before
    // them apart (민준군이, 김태현군, 로하양), or a surname and two syllables that make no word (조현재군, 한그루양).
    if (YOUNG_TITLE.has(title) && !youngTitled(base, context) && !(base.length === 3 && surnameLed(base))) return null;
    if (isHangul(base) && base.length >= 2 && base.length <= 4 && (!isCommonWord(base) || WORD_LIKE_GIVEN_NAMES.has(base) || namedBeforeTitle(base, title, context)) && !looksVerbal(base)) {
      // An honorific is strong evidence: "하람 씨", "솔 님" need no further test.
      if (title === "씨" || title === "님" || title === "쌤" || looksLikeName(base) || surnameLed(base))
        return { surface: base, kind: "person", ambiguous: false };
    }
  }
  return null;
}

/**
 * 김결 팀장님, 박지 과장: a surname and a syllable or two before a title written on, though they look like no name. Not
 * 국방위원장 or 고등법원장, cut as 국방위 + 원장: a body, or a word and one syllable more. Nor 이집트군: a word whose last two
 * syllables are like no given name (한그루양 is a name).
 */
const surnameLed = (base: string) =>
  SURNAMES.has(base[0]) && !INSTITUTION.has(base) &&
  !(base.length === 2 ? isDictionaryWord(base) : isWord(base.slice(0, 2)) || (isWord(base) && nameShape(base.slice(1)) < NAME_THRESHOLDS.evidence));

const PARTICLE_BASE: Array<[RegExp, string]> = [
  [/^(?:에게서|한테서|에게선|한테선|으로부터|로부터)/, "에게서"],
  [/^(?:에게|에겐)/, "에게"],
  [/^(?:한테|한텐)/, "한테"],
  [/^(?:께서|께선)/, "께서"],
  [/^께/, "께"],
  [/^더러/, "에게"],
  [/^이랑의|^랑의|^와의|^과의/, "와의"],
  [/^이랑|^랑|^하고|^하곤/, "와"],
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

/**
 * 정해진 금액을, 전해진 가족 사진이에요: a word that reads as a verb of becoming (정하다 and 지다) and as a surname and a
 * given name, written bare right before a noun that is no title, no word for who someone is and no verb.
 */
function becameSoBefore(sentence: string, tokens: Eojeol[], i: number, context: MentionContext) {
  const token = tokens[i];
  const next = tokens[i + 1];
  if (!token || token.josa || !becameSo(token.text) || !next || isKnownName(token.text, context)) return false;
  if (!/^\s+$/.test(sentence.slice(token.end, next.start))) return false;
  // 정해진 씨예요, 정해진 선배가: a title or a word for who someone is, whatever is written after it.
  const who = (words: Iterable<string>) => [...words].some((word) => next.text.startsWith(word));
  if (who(HONORIFICS) || who(ROLE_NOUNS) || who(GENERIC_PERSON)) return false;
  return !isVerbalWord(next.text) || /[가-힣](?:이에요|예요|이야|입니다|이다|임|이었어요|였어요|이었다|였다|이었음|였음)$/.test(next.text);
}

/** 저를, 일부러, 먼저 사진을 찍고: something before a word in its clause that a verb there would take. When alone does not tell (어제). */
function ledToVerb(tokens: Eojeol[], at: number, subject: boolean): boolean {
  for (let k = at - 1; k >= Math.max(0, at - 4); k--) {
    const { text, josa } = tokens[k];
    if (/^(?:을|를|에|에서|로|으로|한테|에게|께|까지|부터|랑|이랑|와|과|하고)$/.test(josa) || (subject && /^(?:이|가|께서)$/.test(josa))) return true;
    if (isAdverbWord(text) && !TIME_ALONE.test(text)) return true;
    if (isVerbalWord(text)) return k === at - 1 && /(?:고|며|면서|[아어여해와워려져]|서)$/.test(text);
  }
  return false;
}
const TIME_ALONE = /^(?:오늘|어제|그제|내일|모레|아까|방금|요즘|최근|그날|그때|매일|맨날|지금|이제|이번|다음|또|결국|갑자기|근데|그런데|그래서|그리고)$/;
/**
 * 저를 키운 이모가, 제 폰을 부순 언니, 사라진 삼촌, 먼저 전화한 친구: a verb before the noun it tells of, though it goes as a name does. A name of
 * the lists (유지한 선배가, 요한 오빠가) stays one where nothing before it is what the verb would take, and so does a word no list has that looks
 * enough like a name (해온 언니가).
 */
function tellsOfNext(tokens: Eojeol[], at: number, context: MentionContext): boolean {
  // 알고 보니 후배가, 가서 보니 언니가: found out, and then who.
  if (tokens[at].text === "보니") return true;
  const { text, josa } = tokens[at], short = text.length === 2;
  // 문을 열자 삼촌이, 그만하라고 하자 고모가: what came first, not 영자 or 말자 이모.
  if (!josa && short && text.endsWith("자") && !/^[말숙희]/.test(text) && KINDS.has(text[0])) return ledToVerb(tokens, at, true);
  if (josa || !(short || text.length === 3) || !beforeItsNoun(text)) return false;
  if (context.knownNames?.has(text)) return ledToVerb(tokens, at, false);
  if (!short) return !(FREQUENT_SURNAMES.has(text[0]) && /^(?:listed|known|widely|shared|wordlike)$/.test(wordClass(text.slice(1), context.unlistedNames))) || ledToVerb(tokens, at, false);
  const kind = wordClass(text, context.unlistedNames), before = tokens[at - 1];
  // 방을 세준 사장님이, not 저를 요한 오빠가 때렸어요.
  if (/^(?:listed|known|widely)$/.test(kind)) return !!before && /^(?:을|를)$/.test(before.josa) && !FIRST_PERSON.has(before.stem);
  if (/^(?:shared|wordlike)$/.test(kind)) return ledToVerb(tokens, at, true);
  return ledToVerb(tokens, at, true) || nameShape(text) < NAME_THRESHOLDS.dictionaryEvidence;
}
/** 오는데, 하길래, 하더니, 가려고, 하셔서: how a verb goes on, and how no name ends. */
const GOES_ON = /^[가-힣]{1,3}(?:는데|은데|던데|길래|더니|다가|거나|든지|려고|려다|도록|느라|는지|기에|셔서|시고|시며|시면)(?:요|도|는)?$/;
/** Is a word how a verb goes on? 나왔고, 주었고, by its tense; 마시고, 나오면, 부르며, by its stem of the lists. */
/** 박현지, 고은서, 전순자: a whole name, though 박히다 and 고다 go on so as well. */
const nameAllTheSame = (word: string) => word.length === 3 && /[지서자]$/.test(word) && SURNAMES.has(word[0]) && (/^(?:listed|known|widely)$/.test(wordClass(word.slice(1))) || isGivenName(word.slice(1)) || GIVEN_NAMES.has(word.slice(1)) || WORD_LIKE_GIVEN_NAMES.has(word.slice(1)) || /^(?:현지|현서|은지|은서|연지|연서|예지|수지|지서|민지|민서|윤지|윤서|혜지|미지|순자|명자|영자|경자|춘자|정자)$/.test(word.slice(1)) || (!/(?:[아어여해와워져려겨]서|면서|보지|하지|가지|오지|하자|보자|가자)$/.test(word) && nameShape(word.slice(1)) >= 0.6));
const verbGoesOn = (word: string) => GOES_ON.test(word) || Array.from(word).some((c) => decompose(c)?.final === "ㅆ") || (/[고며면서자지]$/.test(word) && conjugatesStem(word, 2) && !nameAllTheSame(word));
/** 하다가 of 눈싸움을 하다가 언니가, 오는데 of 비가 오는데 매니저님이, 하니 of 고맙다고 하니 사장님이: what was being done, and no 하다 whose sister she is. */
const doingThen = (token: Eojeol, before?: Eojeol) =>
  (/^[가-힣]다가(?:는|도)?$/.test(token.text) && isVerbStem(token.text[0])) || verbGoesOn(token.text) || (token.text === "하니" && /(?:다|라|자|냐|까|달라)고$/.test(before?.text ?? ""));
const NO_NAME_BEFORE = /^(?:신고|아니|아뇨|어떻게|글쎄|심지어|그리고|근데|그래서|하필|설마)$/;
/** 고모 통장을 찢었어요, 할아버지 훈장을 부쉈어요: a thing, though a 통장 is someone of the neighbourhood as well. */
export const isPassbook = (tokens: Eojeol[], at: number) => /^(?:통장|훈장|상장)$/.test(tokens[at].stem) && /^(?:을|를|은|이|도|만)?$/.test(tokens[at].josa) && !/^(?:때[리려렸]|밀[치쳤었]|만[나났]|부르|불[러렀]|찾아[가갔왔오]|욕|협박|놀[리려렸]|꼬집|따[지졌]|말[했하]|전화|연락)/.test(tokens[at + 1]?.text ?? "") && (/^[을를]$/.test(tokens[at].josa) || /^(?:제|내|우리|남편|아내)$/.test(tokens[at - 1]?.text ?? ""));
/** 돈은 남편이 가져갔어요, 병을 아빠가 던졌어요, 제 공은 선배가 찼어요: a thing of one syllable with 은 or 을, and no 상은 or 공은. */
const isSmallThing = (tokens: Eojeol[], at: number) => {
  const { stem, josa } = tokens[at], before = tokens[at - 1]?.text ?? "";
  if (josa === "을") return /^[돈방병상공종창길국담봉문책칼벽약옷집술밥빵떡총북통판배컵폰짐]$/.test(stem);
  if (josa !== "은") return false;
  return /^[돈방병약술밥옷집벽칼책문짐]$/.test(stem) || (/^[상공종창길국담봉]$/.test(stem) && (/^(?:제|내|우리|저희|그|이|저|남의)$/.test(before) || !tokens.slice(at + 2).some((t) => /^(?:을|를|한테|에게)$/.test(t.josa))));
};
function isNameToken(tokens: Eojeol[], at: number, context: MentionContext) {
  const token = tokens[at];
  if (tellsOfNext(tokens, at, context)) return false;
  // 신발을 신고 아빠가, 아니 누나가, 어떻게 부장님까지: no one's name, before who does it.
  if (NO_NAME_BEFORE.test(token.text) || isSmallThing(tokens, at)) return false;
  if (splitName(token, context)) return true;
  const word = token.josa === "이" || token.josa === "의" ? token.stem : token.josa ? "" : token.text;
  // 이병의 가족, 상병의 부모님: a rank or a word for who someone is, which 이 or a surname may begin, is no name.
  if (!word || RANKS.has(word) || ROLE_NOUNS.has(word)) return false;
  return (
    MASKED.test(word) ||
    isKnownName(word, context) ||
    looksLikeName(word) ||
    // 배수진 대리가: a full name that is also a word of the dictionary, before the post its bearer holds.
    isFullNameWord(word) ||
    (word.length === 3 && word.endsWith("이") && looksLikeName(word.slice(0, 2)))
  );
}

/** The given name a word is before a word for who someone is, unless it is a verb that tells of them. */
const nameBefore = (tokens: Eojeol[], at: number, next: Eojeol, context: MentionContext) => (tellsOfNext(tokens, at, context) ? null : givenNameBefore(tokens[at], next, context));
/** Those nobody has of their own, as they have a friend or a teacher (예린이 경찰에: 예린 and the police). */
const NOBODYS = new Set("경찰 경찰관 형사 순경 검사 판사 기자 소방관 구급대원".split(" "));
/** 때려서, 때렸다고, 때린, 때리니까: the clause says why, what or which, and another follows it. */
const holdsClause = (word: string) => /(?:서|니까|길래|[다라자냐]고|자마자|면|[는은]데)$/.test(word) || describing(word);
/**
 * 강예린이 친구를, 박도현이 팀장님께: after a full name 이 says who acts. Whose friend someone is, is told with the bare full
 * name (강예린 친구를) or with a given name and 이 (예린이 친구를). So these are two people. Only where the second one is all
 * there is to act they stay one (강예린이 친구가 저를 때렸어요), not where the second acts within what the first does
 * (강예린이 남편이 때려서 집을 나왔어요) or tells of (강예린이 남편이 저를 밀었다고 했어요).
 */
function actsHerself(tokens: Eojeol[], at: number, context: MentionContext): boolean {
  const name = tokens[at - 1], second = tokens[at];
  if (name.josa !== "이") return false;
  if (!surnamed(name.stem) || !(looksLikeName(name.stem) || isKnownName(name.stem, context))) return name.stem.length === 2 && NOBODYS.has(second.stem);
  if (!/^(?:이|가|께서)$/.test(second.josa)) return true;
  const verbs = tokens.map((_, k) => k).filter((k) => k > at && isVerbalWord(tokens[k].text));
  if (verbs.length > 1 && verbs.some((k) => k !== verbs.at(-1) && /[다라자냐]고$/.test(tokens[k].text))) return true;
  return verbs.length > 1 && holdsClause(tokens[verbs[0]].text) && !tokens.slice(at + 1, verbs[0]).some((word) => FIRST_PERSON.has(word.stem));
}

/** 이 양이 많아요, 전 군에 알렸어요: before an amount or an army, a word that is a surname as well. */
const NOT_BEFORE_YOUNG = new Set(Array.from("이한전두천만백반각어양군"));
/**
 * 최 모 씨, 박모 부장, A 씨, ㄱ 군, 김○○ 씨, B 학생, 김 씨, 박 군, A의 친구: someone hidden behind a letter, marks or no more than
 * a surname, with the title or the word for who they are written apart. Where from, and what they are called by.
 */
function hiddenBefore(sentence: string, tokens: Eojeol[], at: number): { start: number; surface: string } | null {
  const token = tokens[at], before = withoutNote(tokens[at - 1]);
  const title = SPACED_TITLE.has(token.stem) || YOUNG_TITLE.has(token.stem);
  if (!title && !ROLE_NOUNS.has(token.stem) && !HONORIFICS.includes(token.stem) && token.stem !== "학생") return null;
  if (before.josa && !(before.josa === "의" && !title)) return null;
  const word = before.josa ? before.stem : before.text, noted = before !== tokens[at - 1];
  if (!noted && sentence[tokens[at - 1].end] === ")") return null;
  // 김모(45) 씨, A(33) 씨: with a note between, what stands before the note.
  const whole = (start: number) => ({ start, surface: noted ? sentence.slice(start, before.start + word.length) : sentence.slice(start, token.start + token.stem.length) });
  if (hidesName(word) || onlyMarks(word)) return title ? { start: before.start, surface: word } : whole(before.start);
  if (letterFor(word)) return whole(before.start);
  if (before.josa) return null;
  const first = tokens[at - 2];
  if (word === "모" && first && !first.josa && (SURNAMES.has(first.text) || first.text === "나" || letterFor(first.text)) && /^\s+$/.test(sentence.slice(first.end, before.start))) return whole(first.start);
  // 이모 아들, 고모 사장님: the aunt's. 이모 씨 is a Lee.
  if (someoneOrOther(word) && (title || !ROLE_NOUNS.has(word))) return whole(before.start);
  return title && word.length === 1 && SURNAMES.has(word) && (token.stem === "씨" || (YOUNG_TITLE.has(token.stem) && !NOT_BEFORE_YOUNG.has(word))) ? whole(before.start) : null;
}
/** 45, 남, 여·23세, 당시 17세, 010-1234-5678: what is told in brackets of whoever stands right before them, named or not. */
const NOTE_ON_SOMEONE = /^(?:(?:당시|만|남|여|남성|여성|남자|여자|남학생|여학생|\d{1,2}(?:세|살)?|01\d-?[\d*X]{3,4}-?[\d*X]{4})(?:\s?[,·/]\s?|\s)?){1,4}$/;
/** 김모(45), 김민수(남, 45세): the word before a note in brackets, as if the note were not there. */
function withoutNote(token: Eojeol): Eojeol {
  const noted = /^([^()\s]+)\(([^()]+)\)?$/.exec(token.text);
  return noted && NOTE_ON_SOMEONE.test(noted[2]) ? { ...token, text: noted[1], stem: noted[1], josa: "", role: null } : token;
}
/**
 * A(33)가, 김○○(남, 45세)은, 김모(45)씨가, 김민수(45)씨와, 친구(여)한테, 박지훈(010-1234-5678)에게: someone with a note in brackets, and
 * the title after them. Who is known to be a person without the note; annotatedName reads the rest.
 */
function notedPerson(sentence: string, tokens: Eojeol[], at: number, context: MentionContext): (Found & { start: number }) | null {
  const token = tokens[at];
  const noted = /^([^()\s]{1,6})\(([^()]+)(?:\)(씨|님|군|양|쌤)?)?$/.exec(token.stem);
  if (!noted) return null;
  // 박모(가해자)가, A(팀장)한테: who the one is that goes unnamed.
  const who = ROLE_NOUNS.has(noted[2]) && (hidesName(noted[1]) || onlyMarks(noted[1]) || letterFor(noted[1]) || someoneOrOther(noted[1]));
  if (who && !noted[3]) return { surface: noted[1], start: token.start, kind: "person", ambiguous: true };
  if (!NOTE_ON_SOMEONE.test(noted[2])) return null;
  const [, word, , title = ""] = noted;
  const next = tokens[at + 1];
  // 김모(45) 씨가: read at the title.
  if (!token.josa && !title && next && (SPACED_TITLE.has(next.stem) || YOUNG_TITLE.has(next.stem))) return null;
  const surname = tokens[at - 1];
  if (word === "모" && title && surname && !surname.josa && SURNAMES.has(surname.text)) return { surface: sentence.slice(surname.start, token.start + 1), start: surname.start, kind: "person", ambiguous: true };
  const entity = classify(word + title, context);
  if (entity?.kind !== "person" || (entity.surface !== word && !word.startsWith(entity.surface) && !entity.ambiguous)) return null;
  // 이모(45)씨: with the note and the title, no aunt.
  return { ...entity, surface: word.startsWith(entity.surface) ? entity.surface : ROLE_NOUNS.has(word) ? token.stem : word, start: token.start };
}
/** 친구 1이, 가해자 2한테, 직원 3은: one of several, told apart by a number written after what they are called. Not 친구 2 명이 or 경비 40만 원. */
function numberedPerson(sentence: string, tokens: Eojeol[], at: number): (Found & { start: number }) | null {
  const token = tokens[at], who = tokens[at - 1];
  if (!/^\d{1,2}$/.test(token.stem) || !who || who.josa || !(ROLE_NOUNS.has(who.text) || GENERIC_PERSON.has(who.text)) || sentence.slice(who.end, token.start) !== " ") return null;
  if (token.josa && !/^(?:이|가|은|는|을|를|의|도|와|과|랑|이랑|하고|이나|나|께|께서|한테|한테서|에게|에게서|처럼|보다|이에요|예요|이다|입니다)$/.test(token.josa)) return null;
  if (!token.josa && /^(?:명|인|분|사람|놈|번|회|차|개|살|세|년|월|일|시|층|호|반|조|팀|학년|만|천|억|원|주|달|박|대|대[0-9]|:)/.test(tokens[at + 1]?.text ?? "")) return null;
  return { surface: sentence.slice(who.start, token.start + token.stem.length), start: who.start, kind: "person", ambiguous: true };
}
/** 비타민 C, 플랜 B, 등급이 A: what a letter tells apart, other than people. */
const LETTERED =
  /^(?:비타민|플랜|등급|그룹|학점|성적|유형|문항|옵션|구역|코스|타입|케이스|시나리오|항목|섹션|파트|방안|안건|건물|블록|구간|상품|제품|모델|동|열|형|급|선택지|보기|정답|간염|독감|혈액형|영역|단계|레벨|출구|게이트|노선|좌석|창구|주차장|계획|안)$/;

/** 같은, 옆, 우리, 3: before 반, 조 or 팀, which of them. */
const AMONG_US = /^(?:같은|다른|옆|앞|뒷|우리|저희|제|내|그|이|저|\d+)$/;

const SPACED_TITLE = new Set(["씨", "님"]);
/** 양, 군: what a young person is called by after their name (해솔 양, 로하 군), and an amount or an army as well. */
const YOUNG_TITLE = new Set(["양", "군"]);
/** 어머님, 부모님, 보호자: the family a school writes to about a student (로하 학생 어머님께). */
const FAMILY_OF_STUDENT = new Set("엄마 아빠 어머니 아버지 어머님 아버님 부모님 부모 보호자 학부모 할머니 할아버지 언니 오빠 형 누나 동생".split(" "));
/** Can this word be the name in "<word> 양"? A name of the lists, one shaped as a name that no dictionary has, or a full name. */
function youngTitled(word: string, context: MentionContext) {
  if (!isHangul(word) || word.length < 2 || word.length > 3 || ROLE_NOUNS.has(word) || PRONOUNS.has(word) || looksVerbal(word)) return false;
  if (isKnownName(word, context)) return true;
  if (word.length === 3) return (SURNAMES.has(word[0]) && looksLikeName(word)) || /^(?:list|shape|word)$/.test(wholeName(word, context.unlistedNames)?.by ?? "");
  const kind = wordClass(word, context.unlistedNames);
  return kind === "listed" || kind === "known" || kind === "widely" || kind === "shared" || (kind === "unknown" && nameShape(word) >= NAME_THRESHOLDS.act);
}
/** Can this word be the name in "<word> 씨"? A name, or a word of name syllables that is not an everyday word. */
function titledApart(word: string, title: string, context: MentionContext) {
  // 제갈린 씨가, 채여울 님은: nothing else stands before a title written apart.
  if (word.length > 2 && wholeName(word, context.unlistedNames)) return true;
  if (!isHangul(word) || word.length < 2 || word.length > 4 || ROLE_NOUNS.has(word) || PRONOUNS.has(word) || looksVerbal(word)) return false;
  if (isKnownName(word, context) || looksLikeName(word) || isFullNameWord(word) || WORD_LIKE_GIVEN_NAMES.has(word) || namedBeforeTitle(word, title, context)) return true;
  // 김연주 씨, 김하루 씨: a surname and two syllables of a name, though the two are also a word. 지난주 and 한동안 are words themselves.
  if (word.length === 3 && SURNAMES.has(word[0]) && !isWord(word) && Array.from(word.slice(1)).every((c) => NAME_SYLLABLES.has(c))) return true;
  // 연두리 씨에게, 매건우 씨가: 씨 goes with nothing but a name, whatever a word no list has is made of.
  if (title === "씨" && word.length === 3 && ANY_SURNAME.has(word[0]) && wordClass(word, context.unlistedNames) === "unknown" && personKind(word) === null) return true;
  // 로하 님이, 태이 씨가: a word no list or dictionary has, shaped like a name, before its title.
  if (word.length === 2 && wordClass(word, context.unlistedNames) === "unknown" && nameShape(word) >= NAME_THRESHOLDS.beforeKin) return true;
  // 이레 씨에게, 진달래 씨가; 감자 님이: 씨 after a word that is not used every day and has no seeds, and 님 after what someone goes by online.
  if (title === "씨" && !isCommonWord(word) && personKind(word) === null && !HAS_SEEDS.test(word)) return true;
  if (title === "님" && personKind(word) === null && !LOOKED_UP_TO.test(word)) return true;
  return !isCommonWord(word) && Array.from(word).every((c) => NAME_SYLLABLES.has(c));
}
/** 수박 씨, 호박 씨: what is sown. */
const HAS_SEEDS = /^(?:수박|참외|포도|사과|고추|호박|해바라기|토마토|오이|딸기|복숭아|자두|살구|앵두|매실|옥수수|들깨|참깨|목화|유채|양귀비|봉숭아|채송화|나팔꽃|장미|국화|배추|상추|시금치|당근|양파|부추|마늘|겨자|대마|대추|은행|도토리|민들레|코스모스|석류|체리|망고|키위|멜론|감귤|열무|쑥갓|아욱|잔디|해당화|꽃|풀|나물|채소|과일|곡식)$/;
/** 하나 님, 해 님, 부처 님: looked up to, and no one of the record. */
const LOOKED_UP_TO = /^(?:하나|하느|해|달|별|부처|예수|임금|성모|천주|용왕|산신령)$/;

const INTRODUCES = /^(?:이?라는|이?란)$/;
/** 아니라는, 그러라는: what was said before 라는, not a name it introduces. */
const SAID_NOT = new Set(["아니", "그러", "이러", "저러"]);
const CALLED = /^(?:하는|한|불리는|부르는)$/;

/**
 * "성윤서라는 학생이", "성윤서란 애가", "성윤서라고 하는 분이": a person introduced by name. The name is the
 * participant; the noun after it only says what they are.
 */
/** 사람, 애, 여자: whom a name is told to belong to (정미란 여자). A post or a word of kinship goes after the whole name (정미란 사장). */
const TOLD_BY_NAME = /^(?:사람|인간|놈|년|분|애|애들|아이|여자|남자|여자애|남자애|여성|남성|아저씨|아줌마|아주머니|할머니|할아버지|친구|녀석|자|이)$/;
/** 김영란 과장, 정미란 사장: 란 ends the name itself, where a surname and a given name that people have make the word. 란 for 이란 goes after a vowel. */
function endsInRan(token: Eojeol, next: Eojeol): boolean {
  const word = /^([가-힣]{3})$/.exec(token.text)?.[1];
  if (!word || !word.endsWith("란") || !SURNAMES.has(word[0]) || !["listed", "widely", "known", "shared"].includes(wordClass(word.slice(1)))) return false;
  return hasFinal(word[1]) || !TOLD_BY_NAME.test(next.stem);
}
/** 애, 친구, 동생, 남자애: a person introduced by name, not by what they do (의사라는 사람, 장관이라는 분). */
const PLAIN_PERSON = /^(?:애|애들|아이|남자애|여자애|친구|동생|남동생|여동생|후배|선배|언니|오빠|형|누나|동기|동창|학생|같은 반 애)$/;
function introducedName(tokens: Eojeol[], at: number, context: MentionContext) {
  // 루아라는 2학년 애가, 태오라는 같은 반 남자애가: what describes the person may stand between, a word or two with no
  // particle of their own.
  for (let skip = 1; skip <= 2 && at - skip - 1 >= 0; skip++) {
    if (tokens[at - skip].josa) break;
    const named = tokens[at - skip - 1];
    if (INTRODUCES.test(named.josa) || (!named.josa && /(?:이?라는|이?란)$/.test(named.text))) return introducedName([named, tokens[at]], 1, context);
  }
  const previous = tokens[at - 1];
  if (!previous || endsInRan(previous, tokens[at])) return null;
  const plain = PLAIN_PERSON.test(tokens[at].stem) || PLAIN_PERSON.test(personIsWord(tokens[at].text) ?? "");
  // 범인이 아니라는 친구 증언이: 아니라는 is what was said, not a name. A name the case knows stays one.
  // 민재 베프라는 애가: who the person is to someone, not what they are called.
  const named = (token: Eojeol, stem: string) =>
    (SAID_NOT.has(stem) || isRelationWord(stem)) && !isKnownName(stem, context) ? null
    : MASKED.test(stem) || isKnownName(stem, context) || looksLikeName(stem) || introducedGivenName(stem, context, plain) ? { token, name: stem } : null;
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

/** 있는데, 있잖아, 알아?: someone there by the name just given (라온이라고 있는데), or whom the listener may know (태이라고 알아?). */
const THERE_OR_KNOWN =
  /^(?:있(?:는데|는데요|잖아|잖아요|어|어요|었는데|었는데요|었어|었어요|었음|음|지|죠|거든|거든요|었거든|었거든요|다|습니다|었습니다)|알(?:아|아요|지|죠|잖아|잖아요)|아세요|아시죠|아시나요|아시잖아요)$/;
/** 다니는, 하던, 큰, 착한: a verb that describes the word for a person after it, ending in 는, 던 or the ㄴ of the past. */
const describing = (text: string) => /(?:는|던)$/.test(text) || decompose(text.at(-1) ?? "")?.final === "ㄴ";
/** 쓰는, 적던, 말하는, 답한: a verb of writing or saying that takes what comes before 이라고 as its words. */
const WRITES_OR_SAYS = /^(?:쓰|적|말하|보내|치|답하|대답하|외치|읽|발음하|우기|부르짖|소리치|따라하)(?:는|던)$|^(?:쓴|적은|말한|보낸|친|답한|대답한|외친|읽은|발음한|우긴)$/;
/** 걔가, 그 사람이, 그 애는: a word that points back at someone the sentence named. */
const POINTED_BACK = /^(?:걔|얘|쟤|그애|그분|그놈|그년|그사람)$/;
/**
 * 우리 반에 라온이라고 있는데, 혹시 태이라고 알아?, 고모네 딸이 솔하라고 우리 애보다 두 살 많은데, 이레라고 학원 같이 다니는
 * 앤데, 애가 하나 있었는데 해솔이라고: a name given with 이라고 beside what says it is someone's: there, known, a word for
 * a person just before it, one described right after it, or one the sentence already has when the name ends it. The
 * name, or null.
 */
function nameGivenAside(sentence: string, tokens: Eojeol[], at: number, context: MentionContext): string | null {
  const token = tokens[at];
  const name = token.josa.startsWith("이") && !hasFinal(token.stem) ? token.stem + "이" : token.stem;
  if (ROLE_NOUNS.has(name) || GENERIC_PERSON.has(name) || PRONOUNS.has(name) || SAID_NOT.has(name)) return null;
  // 게임기를 부수라고 재촉하는 아빠, 오라고 하는 애: a verb told to be done, not a name.
  if (isVerbStem(name) || isPredicateStem(name) || looksVerbal(name)) return null;
  const entity = classify(name, context);
  const full = entity?.kind === "person" && !entity.ambiguous ? entity.surface : null;
  // Beside a word for a person, a word of the dictionary has only to look a little like a name; there or known, much.
  const named = (plain: boolean) => full ?? introducedGivenName(name, context, plain)?.name ?? null;
  const next = tokens[at + 1], previous = tokens[at - 1];
  if (next && THERE_OR_KNOWN.test(next.text)) {
    // 바다라고 알아?: a word of the dictionary may be a place or a thing, unless the sentence then points back at a person.
    const kind = full ? null : wordClass(name, context.unlistedNames);
    const word = kind === "dictionary" || kind === "wordlike" || kind === "everyday";
    const pointed = tokens.slice(at + 2).some((after, k) => POINTED_BACK.test(after.stem) || (after.stem === "그" && !after.josa && GENERIC_PERSON.has(tokens[at + 3 + k]?.stem ?? "")));
    return word && !pointed ? null : named(false);
  }
  const personWord = (word: Eojeol | undefined) =>
    !!word && (ROLE_NOUNS.has(word.stem) || GENERIC_PERSON.has(word.stem) || PLAIN_PERSON.test(word.stem) || !!personIsWord(word.text));
  // 성윤서라고 하는 학생이: named so by the verb, read where the word for the person is.
  if (next && /^(?:하는|하던|한|불리는|불리던|부르는)$/.test(next.text)) return null;
  // '웅웅'이라고 쓰는 사람, 넹이라고 답하는 애: what the one described writes or says, not what they are called.
  if (next && WRITES_OR_SAYS.test(next.text)) return null;
  // 고모네 딸이 솔하라고: the word for whose name it is, right before.
  if (previous && /^[이가은는]$/.test(previous.josa) && personWord(previous) && /^\s+$/.test(sentence.slice(previous.end, token.start))) return named(true);
  // 이레라고 학원 같이 다니는 앤데: a word for a person a few words on, described by the verb right before it.
  for (let k = at + 2; k < Math.min(tokens.length, at + 7); k++) {
    if (personWord(tokens[k]) && describing(tokens[k - 1].text) && tokens.slice(at + 1, k).every((word) => !/^[이가]$/.test(word.josa))) return named(true);
    // 김민수라고 제 동기가 있는데, 박정우라고 회사 사람인데: a full name, and who that is a few words on.
    if (full && personWord(tokens[k]) && tokens.slice(at + 1, k).every((word) => !word.josa)) {
      if (/^[이가]$/.test(tokens[k].josa) && THERE_OR_KNOWN.test(tokens[k + 1]?.text ?? "")) return full;
      if (personIsWord(tokens[k].text) && k > at + 1) return full;
    }
  }
  // 애가 하나 있었는데, 해솔이라고.: the name, last, of someone the sentence has.
  const last = !tokens.slice(at + 1).some((word) => /[가-힣]/.test(word.text));
  if (last && tokens.slice(0, at).some((word) => /^[이가]$/.test(word.josa) && personWord(word))) return named(true);
  return null;
}

/** 사람이었어요, 애예요, 친구고: a word for a person and the copula, where a sentence says who someone was. */
const PERSON_IS = /^(사람|애|분|친구|남자|여자|남자애|여자애|학생|아이|놈|녀석|선배|후배|동생|언니|오빠|누나|형)(?:이?(?:에요|예요|었|였|야|다|죠|래|고|더라|던데)|입니|인데)/;
const PERSON_WORD = /^(?:사람|애|분|친구|남자|여자|남자애|여자애|학생|아이|놈|녀석|선배|후배|동생|언니|오빠|누나|형)$/;
/**
 * The word for a person a token says someone is: 사람이었어요, 애예요, and 앤데, 언닌데, 친군데, where the 인데 of the
 * copula runs into the last syllable of the word, as people say it.
 */
function personIsWord(text: string): string | null {
  const plain = PERSON_IS.exec(text);
  if (plain) return plain[1];
  const run = /^([가-힣]+)데(?:요)?$/.exec(text);
  const last = run ? decompose(run[1].at(-1)!) : null;
  if (!run || !last || last.final !== "ㄴ") return null;
  const word = run[1].slice(0, -1) + compose(last.initial, last.vowel);
  return PERSON_WORD.test(word) && !hasFinal(word) ? word : null;
}

/**
 * 리안 때문에, 태린 빼고, 단우 앞에서, 도아 거예요: a bare word before what says whose doing, side, place or thing it is.
 * Only a word no list has that looks like a name, or one the lists give as a name, and only as a guess: a brand or a
 * place stands there too (사드 때문에, 정문 앞에서).
 */
function bareGivenName(token: Eojeol, context: MentionContext, said = false): GivenName | null {
  const name = token.stem;
  // 화투 치다 돈 때문에, 가다 말고: the plain form of a verb (치다가), which the lists of names spell too.
  if (token.josa || name.length !== 2 || !isHangul(name) || isPredicateStem(name) || looksVerbal(name) || !nameLike(name)) return null;
  // 알고 보니 계정: a verb before the ending -니. 많기 때문에: a verb made a noun by -기.
  if ((conjugatedWithNi(name) || (name[1] === "기" && isVerbStem(name[0]))) && wordClass(name, context.unlistedNames) === "unknown") return null;
  // 보드, 사드: written as a foreign word is.
  if (Array.from(name).some((syllable) => /[으스드트크프브즈츠르]/.test(syllable))) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "known" || kind === "widely") return { name, strong: false, by: "owner" };
  // 초아 말에 따르면: what someone said is a person's, so a word no list has that looks a little like a name will do;
  // so does a name of the lists that is also a rare entry (서하 때문에, 로아 몰래).
  return (kind === "unknown" || kind === "shared") && nameShape(name) >= (said ? NAME_THRESHOLDS.evidence : NAME_THRESHOLDS.act) ? { name, strong: false, by: "owner" } : null;
}

/** 페리 편으로, 항공 편으로: the way something is sent or goes, which a bare word names as often as a person's side. */
const BY_MEANS = /^편(?:으로|으론|으로는)$/;
/** 채율이 때문에, 채율이 덕분에, 채율이 탓이에요, 채율이 땜에: a noun that says whose doing it is, not who acts. */
const OWNED = /^(?:때문|덕분|탓|땜에|땜시)/;
/** 채율이 말로는, 채율이 부탁으로, 채율이 말에 따르면: what someone said or asked, as the way or the source of it. */
const SAID = /^(?:말|얘기|이야기|생각|의견|주장|증언|진술|부탁|소개|권유|지시|명령|요청|제안|허락|심부름|연락)(?:으?로(?:는|도)?|에(?:는)?|대로)$/;
/** 채율이 말고 루아가, 채율이 빼고 다 왔어요, 채율이 아니라, 로하 포함 세 명이: someone left out of what is said, or counted in. */
const LEFT_OUT = /^(?:말고|말구|빼고|빼면|빼놓고|제외하고|아니라|아니고|아닌|포함|포함해서|포함하여|포함한|말고는|말곤|말고도|빼고는|빼곤|빼고도|빼놓고는|제외하면)$/;
/** 하는 소리, 하는 말, 하는 짓: what someone says or does, after 하는. */
const SAID_OR_DONE = /^(?:소리|말|짓|꼴|행동|얘기|이야기)/;
/** 저는 채율이 편이에요, 채율이 잘못이에요, 그건 채율이 거예요: whose side, fault, turn or thing it is. */
const WHOSE = /^(?!거래$)(?:잘못|책임|편|차례|몫|짓|소행|작품|꼼수|주도|실수|장난|만행|수작|거짓말|거|것)(?:이에요|예요|이야|야|이었어요|였어요|입니다|이죠|죠|이지|지|인데요?|이래요|래요|이다|다|임|이었음|였음|이었다|였다|이었지|였지|이었는데|였는데|이었대|였대|이었다던데|였다던데|이었다며|였다며|이래|래)$/;
/** 로하 짓인 줄 알았는데, 해솔 잘못인지 모르겠어요, 라온 탓이라고: whose deed it is held or asked to be. Not 거 or 것 (거인). */
const DEED_HELD = /^(?:잘못|책임|탓|차례|몫|짓|소행|작품|꼼수|주도|실수|장난|만행|수작|짓거리)(?:인|일|인지|인가|인가요|일걸|일까|일지|일 거|이?라|이?라고|이?라는|이?라던데|이?란|이?라서|이니까|니까|이면|면|이?라면|이?래|이?래요)$/;
/** 짓, 소행, 실수: what someone did, which a word right after it judges (확실해, 맞아, 아니에요). */
const DEED = new Set("짓 소행 작품 꼼수 잘못 실수 탓 책임 장난 만행 수작 짓거리".split(" "));
const JUDGED = /^(?:확실|맞|같|분명|틀림없|아니|아님|아냐|아닌|아닐|일걸|일 듯|인 듯|인듯|일듯|이라고|라고|이라던데|이래|래)/;
/** 로하 짓 확실해, 해솔 잘못 아니에요: a bare deed of someone's, judged by the word after it. */
const deedJudged = (tokens: Eojeol[], at: number) => {
  const deed = tokens[at], judge = tokens[at + 1];
  return !!deed && !deed.josa && DEED.has(deed.text) && !!judge && JUDGED.test(judge.text);
};
/** 선율이 거예요, 그건 채율이 것이었어요: whose thing it is. */
const THING_OF = /^(?:거|것)(?:이에요|예요|이야|야|이었어요|였어요|이었대요|였대요|입니다|이죠|죠|이지|지|인데요?|이래요|래요|이다|다|였음|임)$/;
/** 구슬이 쪽에서, 채율이 쪽으로: whose side something comes from or goes to. */
const SIDE_OF = /^쪽(?:에서|에서도|으로|으로도|에|이|은|도|만)$/;
/** 유안이 생각만 하면, 로하 생각에: thinking of someone. */
const THOUGHT = /^생각(?:만|도|을|이|나|에|하면|할수록|하니까|날\s?때마다)?$/;
/**
 * 알고 보니 해솔 엄마였어요, 그 사람 로하 남친이래, 담임은 채율 선생님이에요, 그분은 해솔 아버님이세요, 수진 베프라는 애가:
 * whose family, partner, friend or teacher someone is, said with the copula.
 */
const KIN_IS =
  /^(?:엄마|아빠|어머니|아버지|어머님|아버님|형|누나|언니|오빠|동생|남동생|여동생|남친|여친|남자친구|여자친구|아들|딸|남편|아내|와이프|부인|할머니|할아버지|삼촌|이모|고모|사촌|조카|친구|절친|베프|찐친|단짝|짝꿍|선배|후배|선생님|쌤|담임)(?:였|이었|예요|이에요|이야|야|래|이래|임|인데|이라|라|이세|세|이셨|셨)/;
/** 이서연이 같은 반 애한테, 박지훈이 같은 회사 사람을: of the same class or firm, and nothing likened to them. Not 이서연이 같은 애. */
const SAME_PLACE = /^(?:반|회사|학교|학원|팀|부서|동네|층|동|건물|아파트|빌라|과|조|학년|방|직장|병실|병원|교회|동아리|부대|라인|줄|버스|차|집|날|시간|시각|곳|자리|이유|말|방법|방식|일|수법|식|길|엘리베이터|사무실|교실|테이블|가게|현장|업체|단지|기숙사)/;
const owning = (next: Eojeol | undefined, after?: Eojeol) =>
  !!next && !(next.text === "같은" && !!after && SAME_PLACE.test(after.stem)) &&
  (OWNED.test(next.text) || SAID.test(next.text) || LEFT_OUT.test(next.text) || WHOSE.test(next.text) || DEED_HELD.test(next.text) || THOUGHT.test(next.text) || next.text === "같은" || KIN_IS.test(next.text));
/**
 * 하은 몰래, 예나 왈, 윤우 보고 하라고: behind someone's back, as said by them, and as told to them. 보고 after a word
 * that is no name is the verb (영화 보고 왔어요).
 */
const BESIDES_NAME = /^(?:몰래|왈|보고)$/;
/**
 * 하래, 바보래, 청소하라고, 오라고 했어, 시켰어: what someone was told to do or called, which makes 보고 before it the 보고
 * of whom it was said to (채율이 보고 하래 is 채율이한테 하래), not the verb 보다.
 */
const TOLD = /(?:라고|라며|라면서|라는|라더라|라던데|라네|래|래요|래서|랬[어음다대요]*|시켜|시켰[어음다대요]*|시킴|시킨|시키(?:더라|던데|네|고|면서|니까))$/;
function toldAfter(tokens: Eojeol[], at: number): boolean {
  // 노을이 보고 싶어서 그래, 사건이 보고 됐어요: 보고 싶다 is longing to see, and 보고되다 a report.
  if (/^(?:싶|되|됐|된|돼)/.test(tokens[at]?.text ?? "")) return false;
  for (let index = at; index < Math.min(tokens.length, at + 3); index++) {
    const text = drawnOut(tokens[index].text);
    // 노래: an everyday word that only ends like it. 하래 and 오래 are entries of the dictionary as well.
    if (TOLD.test(text) && !isCommonWord(text)) return true;
    if (tokens[index].role === "subject") return false;
  }
  return false;
}
/**
 * The role of a name before such a word: who speaks (왈), who is told (보고), or whose back it is done behind (몰래).
 * Before 싶다, 보고 is seeing: 로하 보고 싶다 longs to see 로하.
 */
const besideRole = (next: Eojeol | undefined, after?: Eojeol): Role | null =>
  next?.text === "왈" ? "subject"
  : next?.text === "보고" ? (/^싶/.test(after?.text ?? "") ? "object" : "dative")
  : next?.text === "몰래" ? "genitive"
  : null;
/** 노을 왈, 누리 왈: 왈 follows only whoever speaks, so even a word of the dictionary is their name there, as a guess. */
function speakerBefore(token: Eojeol, context: MentionContext): GivenName | null {
  const name = token.stem;
  // Even a verb's stem (누리) is a name here: 왈 follows no verb.
  if (token.josa || name.length !== 2 || !isHangul(name) || looksVerbal(name) || PRONOUNS.has(name) || ROLE_NOUNS.has(name)) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "everyday") return null;
  return { name, strong: kind === "listed" || kind === "known" || kind === "widely", by: "speaker" };
}
/**
 * 민수 대신, 채율이 옆에서, 루아 휴대폰을, 채율 옆자리인데: a place or a thing that is someone's, said right after their
 * name, with a particle or the copula. 로하 라인 애들이: the clique someone leads.
 */
const POSSESSED =
  /^(?:대신|옆|앞|뒤|곁|편|쪽|라인|자리|옆자리|앞자리|뒷자리|짝꿍|집|방|반|교실|책상|사물함|가방|물건|휴대폰|핸드폰|폰|지갑|돈|옷|신발|책|공책|필통|노트북|자전거|차)(?:에|에서|에게|으로|로|을|를|은|는|도|만|까지|에는|에서는|으로는|에도|에서도|이에요|예요|이야|이었어요|였어요|이었는데|였는데|인데|이었어|였어)?$/;
const possessing = (next: Eojeol | undefined) => !!next && POSSESSED.test(next.text);
/** 꺼예요, 꺼임, 꺼잖아: 거 ("thing") as people type it, then the copula. Not 꺼야 돼 or 꺼래: 꺼 is 끄다 as well. */
const KKEO_IS = /^꺼(?:예요|에요|임|였어요|였어|였음|였는데|잖아|잖아요|인데|인데요)$/;
/**
 * 로하 꺼예요, 이거 해솔 꺼야, 해솔 거 맞아요, 로하 거 아니에요: whose thing it is, with 꺼 for 거, or with 거 bare before
 * whether it is so. 꺼야 only last: 불 꺼야 돼 is turning a light off.
 */
function ownedThingAt(tokens: Eojeol[], at: number): boolean {
  const thing = tokens[at], owner = tokens[at - 1];
  if (!thing) return false;
  // Not 이런 경우인 거 맞아요, 실수인 거 아니에요: a word and the copula's 인, which says what it is, not whose.
  if (owner && owner.text.length >= 3 && /[인은는던]$/.test(owner.text) && isWord(owner.text.slice(0, -1))) return false;
  if (KKEO_IS.test(thing.text) || (thing.text === "꺼야" && at === tokens.length - 1)) return true;
  // Not 거 같아요 or 것 같습니다: what seems so (이런 경우인 것 같습니다).
  return !thing.josa && /^(?:거|꺼|것)$/.test(thing.text) && !!tokens[at + 1] && /^(?:맞|아니|아냐|아님|아닌)/.test(tokens[at + 1].text);
}
/** 해솔 측 변호사가, 로하 측에서: someone's side in a dispute. A firm has one too (한진 측), so not for a word that is also a name. */
const SIDE = /^측(?:에서|에서는|은|이|의|도|에|으로|에선)?$/;
/** 로하 말 듣고, 해솔 말만 믿고: what someone said, heeded or believed. */
const heeded = (tokens: Eojeol[], at: number) =>
  /^(?:말|소식)(?:만|도)?$/.test(tokens[at]?.text ?? "") && /^(?:듣|들어|들었|들은|들음|믿|안\s?들|잘\s?들)/.test(tokens[at + 1]?.text ?? "");
/** …or what a person has: 채율이 얼굴을, 로하 카톡을. */
const owned = (next: Eojeol | undefined) => possessing(next) || isBelonging(next);
/** 태풍 하이옌, 회사 이름: kinds of things that bear names of their own, bare before the name. */
const NAMED_KIND = new Set(
  "태풍 허리케인 사이클론 바이러스 변이 선박 여객선 화물선 어선 함정 군함 회사 기업 업체 법인 브랜드 상표 제품 앱 어플 게임 영화 드라마 노래 앨범 소설 작품 작전 사건 단체 조직 정당 학교 학원 식당 가게 매장 카페 병원 호텔 아파트 건물 펜션 별명 닉네임 아이디 계정 상호 법안".split(" "),
);
/** 김민수로 인해, 로하로 말미암아: what a harm or a change came from. */
const BECAUSE_OF = /^(?:인해|인하여|인한|인했|말미암아|말미암은)/;
/** 로하로 밝혀졌어요, 김민수로 추정되는, 해솔로 보이는: who someone turned out, or is taken, to be. */
const TAKEN_FOR =
  /^(?:밝혀|드러났|드러나|드러난|확인됐|확인되|확인된|확인돼|확인됨|파악됐|파악되|파악된|파악됨|판단됐|판단되|판단된|판단됨|인정됐|인정되|인정된|인정됨|지목됨|특정됨|의심됨|짐작됨|드러남|추정되|추정된|추정돼|추정됨|보이는|보였|보이던|의심되|의심된|의심돼|지목된|지목됐|지목되|지목돼|특정됐|특정된|특정되|특정돼|알려진|알려졌|짐작되|짐작된)/;
/** 명의가 김민수로 돼 있어요, 예금주를 로하로 바꿨어요: what makes a title, an account or a contract someone's. */
const REGISTERED = /^(?:돼|되어|됐|되었|된|되|바뀌|바뀐|바뀜|바꿨|바꿔|바꾼|바꾸|바꿈|변경|등록|기재|올라|올려|적혀|해놨|해놓|해뒀|해두|찍혀|찍혔|찍힌|찍힘|나와|나왔|나온|나옴|표시|표기)/;
/** 명의, 예금주, 계약자: a title, an account or a contract, and who stands in it. */
const IN_THE_NAME_OF = new Set(
  ("명의 명의자 명의인 등기 예금주 수취인 수령인 임차인 임대인 세입자 계약자 소유자 소유주 가입자 신청인 신청자 신고인 신고자 담당자 대표자 세대주 채무자 " +
    "채권자 보증인 연대보증인 집주인 이름 성함 작성자 발신자 발신인 송금인 입금자 입금자명 대출자 차주 수신인 수신자 상속인 피보험자 수익자").split(" "),
);
/**
 * 로하로 인해 피해를 입었어요, 명의가 김민수로 돼 있어요, 범인은 해솔로 밝혀졌어요: the few places where a name takes
 * 로 or 으로, and the role it then has. The one a harm came from is where it came from (as with 로부터); the one a
 * title is in, or someone turned out to be, is whose it is.
 */
function throughWhom(tokens: Eojeol[], at: number): Role | null {
  const token = tokens[at], next = tokens[at + 1]?.text ?? "";
  if (token.role || !/^(?:로|으로)$/.test(token.josa) || !isHangul(token.stem)) return null;
  if (BECAUSE_OF.test(next)) return "source";
  if (TAKEN_FOR.test(next)) return "genitive";
  if (!REGISTERED.test(next)) return null;
  // 임차인이 전처 미란으로 돼 있어서: past who they are to someone, back to the word for the title.
  for (let k = at - 1; k >= 0 && k >= at - 4; k--) {
    const word = tokens[k];
    // 받는분이 태이로 나와요, 받는 분이 해솔로 찍혀: the label a bank record gives who was paid.
    const label = IN_THE_NAME_OF.has(word.stem) || PAYEE_LABEL.has(word.stem) || (word.stem === "분" && /^(?:받는|보낸|보내는)$/.test(tokens[k - 1]?.text ?? ""));
    if (label && (word.role === "subject" || word.role === "object" || /^(?:은|는|도|만)$/.test(word.josa))) return "genitive";
    // 입금자명이 세입자가 아니라 '해솔'로 찍혀: past who it is not.
    if (/^(?:아니라|아니고|말고)$/.test(word.text) && k > 0) {
      k--;
      continue;
    }
    if (word.josa || isVerbalWord(word.text)) return null;
  }
  return null;
}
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
  // 명찬결 때문에, 육단아 노트북에서: a whole name whose given name only looks like one.
  return kind === "listed" || kind === "known" || kind === "widely" || (name.length > 2 && (kind === "shared" || kind === "wordlike" || /^(?:list|shape|word)$/.test(wholeName(name, context.unlistedNames)?.by ?? "")));
}

/**
 * 로하 한테, 해솔 이, 채율 를: a particle typed apart from the word it belongs to. Those that are no word alone (을, 를,
 * 한테, 에게, 께서, 랑) go back on any word; those that are words too (가 is "go", 이 "this", 와 "come") only on a word
 * no list of words has, with more of the sentence after them (학교 가, 이 사람 stay as written).
 */
const SPACED = /^(?:이|가|은|는|을|를|의|도|와|과|랑|이랑|한테|한테서|에게|에게서|께|께서|이가|이는|이를|이도|이랑|이한테|이한테서|하고)$/;
const SURELY_SPACED = /^(?:을|를|한테|한테서|에게|에게서|께서|랑|이랑|이한테|이한테서)$/;
function spacedParticles(sentence: string, tokens: Eojeol[], context: MentionContext): Eojeol[] {
  const out: Eojeol[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index], particle = tokens[index + 1];
    if (
      particle && !token.josa && !token.closesQuote && !particle.opensQuote && isHangul(token.text) && token.text.length >= 2 && token.text.length <= 3 &&
      SPACED.test(particle.text) && /^ +$/.test(sentence.slice(token.end, particle.start)) && !PRONOUNS.has(token.text) && !POINTING.has(token.text) &&
      // 집 앞에 로하 와 있었어요: 와 is of 오다.
      !(particle.text === "와" && /^(?:있|계[시셨]|줬|달라|버렸)/.test(tokens[index + 2]?.text ?? ""))
    ) {
      const sure = SURELY_SPACED.test(particle.text);
      const split = splitJosa(token.text + particle.text);
      // 이를 부인했다, 구사한 이 대원은: 이 is "this" as often, and 가 "go"; those go back only on a word of two
      // syllables no list of words has (홍대 가 볼까: a place before 가 is where someone goes).
      const kind = wordClass(token.text, context.unlistedNames);
      const place = particle.text === "가" && (PLACES_TOO.has(token.text) || /[대역동구시군로길]$/.test(token.text));
      const wordy = kind === "everyday" || kind === "dictionary" || isPredicateStem(token.text) || looksVerbal(token.text) || place;
      const risky = token.text.length === 2 && !wordy && index + 2 < tokens.length;
      if (split.agrees && split.josa && (sure ? !looksVerbal(token.text) && !ADNOMINAL.test(token.text) : risky)) {
        const [joined] = tokenize(token.text + particle.text);
        if (joined?.josa && joined.stem.startsWith(token.text)) {
          out.push({ ...token, text: joined.text, stem: joined.stem, josa: joined.josa, role: joined.role, end: particle.end });
          index++;
          continue;
        }
      }
    }
    out.push(token);
  }
  return out;
}
/**
 * 로하보고 사과하라고 했어, 해솔이보고 청소하래: 보고 written onto a name, before what the one it names was told to do.
 * The word is cut in two as if 보고 stood apart (윤우 보고 하라고). Not 영화보고 왔어요: only before what was told.
 */
function joinedTold(tokens: Eojeol[], context: MentionContext): Eojeol[] {
  return tokens.flatMap((token, index) => {
    const head = !token.josa ? /^([가-힣]{2,4}|씨|님)보고$/.exec(token.text)?.[1] : undefined;
    if (!head || !toldAfter(tokens, index + 1)) return [token];
    // 이서연보고, 박씨보고, 이서연 씨보고: a whole name, a surname with 씨, or the title written apart.
    if (surnameAlone(head) || (head.length === 3 && isWholeName(head, context)) || (/^[가-힣]{2,3}[씨님]$/.test(head) && titledApart(head.slice(0, -1), head.slice(-1), context)) || (head.length === 1 && !!tokens[index - 1] && !tokens[index - 1].josa && titledApart(tokens[index - 1].text, head, context))) {
      const cut = token.start + head.length;
      return [{ ...token, text: head, stem: head, josa: "", role: null, end: cut, closesQuote: undefined }, { ...token, text: "보고", stem: "보고", josa: "", role: null, start: cut, opensQuote: undefined }];
    }
    const [first] = tokenize(head);
    const name = first?.josa === "이" && first.stem.length === 2 && hasFinal(first.stem) ? first.stem : head;
    if (!first || name.length !== 2 || (name === head && first.josa) || PRONOUNS.has(name) || ROLE_NOUNS.has(name) || GENERIC_PERSON.has(name)) return [token];
    if (isPredicateStem(name) || looksVerbal(name) || wordClass(name, context.unlistedNames) === "everyday") return [token];
    const split = token.start + head.length;
    const before: Eojeol = { ...first, start: token.start, end: split, ...(token.opensQuote ? { opensQuote: true as const } : {}) };
    const told: Eojeol = { text: "보고", stem: "보고", josa: "", role: null, start: split, end: token.end, ...(token.closesQuote ? { closesQuote: true as const } : {}) };
    return [before, told];
  });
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
    // 엄마가요, 대리가요: the word for who someone is, which no verb is written as.
    if (ROLE_NOUNS.has(inner.stem)) return { ...token, stem: inner.stem, josa: inner.josa, role: inner.role };
    if (looksVerbal(inner.stem) || isPredicateStem(inner.stem)) return token;
    // 올라가요, 다가가요: 가 after a word is as often a verb. Only a name read as one, or 채율이가요, keeps it.
    if (inner.josa === "가" && inner.stem.length >= 2) {
      const linked = inner.stem.length === 3 && inner.stem.endsWith("이") && hasFinal(inner.stem[1]);
      const person = classify(inner.stem, context);
      // 로하가요: a word no dictionary has, shaped as a name and not as a verb going on (들어가요, 쫓아가요).
      const kind = inner.stem.length === 2 ? wordClass(inner.stem, context.unlistedNames) : "dictionary";
      const unlisted = (kind === "unknown" || kind === "known" || kind === "widely" || kind === "shared") && nameShape(inner.stem) >= NAME_THRESHOLDS.act;
      if (!linked && !unlisted && !(person?.kind === "person" && !person.ambiguous) && !PRONOUNS.has(inner.stem)) return token;
    }
    return { ...token, stem: inner.stem, josa: inner.josa, role: inner.role };
  });
}

/**
 * 로하 얘기를 했어요, 해솔 험담을 했대요, 로하 얘기 했어요: what is said of someone, its 하다 written apart. The bare word
 * before it is whom it is about, not who says it (as in 로하 뒷담 함).
 */
const ABOUT_WHOM = new Set("얘기 이야기 소문 험담 뒷담 뒷담화 칭찬 걱정 흉".split(" "));
const aboutWhom = (noun: Eojeol | undefined) =>
  !!noun && ABOUT_WHOM.has(noun.stem) && (/^(?:을|를)$/.test(noun.josa) || (!noun.josa && (noun.stem === "얘기" || noun.stem === "이야기")));
/** 지은 집, 더 나은 방법: ㅅ-irregular verbs before a noun, whose open syllable and 은 are no name cut apart. */
const VERB_BEFORE_NOUN = new Set("지은 나은 그은 부은 이은 저은".split(" "));
/** 너나 나나, 저나: a pronoun and 나 ("or"). */
const PRONOUN_SYLLABLE = new Set(Array.from("나너저제내네니뭐"));
/** 유나 덕분에, 해나 대신, 하은 몰래, 예나 왈, 하은 씨: what follows a name so surely that the word before it is whole. */
const surelyAfterName = (next: Eojeol | undefined) =>
  !!next && (owning(next) || possessing(next) || isBelonging(next) || BESIDES_NAME.test(next.text) || SPACED_TITLE.has(next.stem) || isRelationWord(next.stem));
/**
 * 하은, 소은, 유나, 예나 written bare: the tokenizer cuts a name of two syllables whose second one is also a particle
 * (하 + 은, 유 + 나). 은 or 을 after an open syllable is never its particle, so the word is whole, but for 지은 and
 * 나은 before a noun (ㅅ-irregular verbs), which stay apart unless what follows says a name. 나 ("or") after one
 * syllable is the end of a name of the lists, or of a word no list has before what surely follows a name (해나 대신).
 */
function wholeNames(sentence: string, tokens: Eojeol[], context: MentionContext): Eojeol[] {
  return tokens.map((token, at) => {
    const { stem, josa, text } = token;
    // 채원이며 은우며: the second name, which the tokenizer leaves whole because 며 also ends a verb (하며).
    if (!josa && /^[가-힣]{2}며$/.test(text) && !hasFinal(text[1]) && /^(?:이며|며)$/.test(tokens[at - 1]?.josa ?? ""))
      return { ...token, stem: text.slice(0, 2), josa: "며", role: null };
    // 이지은 등이, 김하은 씨: a surname and a given name of the hand list that ends like a particle, cut by the tokenizer.
    // 윤정은 그 방에 없었어요, 수정은 착해요: when the two syllables are a given name of the hand list too, the particle is
    // theirs, unless a title, 등 or a list follows (윤정은 씨, 이수정은 선생님, 윤정은 등이).
    if (
      stem.length === 2 && /^[은을나]$/.test(josa) && text === stem + josa && SURNAMES.has(stem[0]) && GIVEN_NAMES.has(stem[1] + josa) &&
      !isWord(stem) && !isPredicateStem(stem) && !looksVerbal(stem)
    ) {
      const next = tokens[at + 1];
      const titled = !!next && /^\s+$/.test(sentence.slice(token.end, next.start)) &&
        (SPACED_TITLE.has(next.stem) || YOUNG_TITLE.has(next.stem) || ROLE_NOUNS.has(next.stem) || HONORIFICS.includes(next.stem) || /^등/.test(next.text));
      if (!GIVEN_NAMES.has(stem) || titled || /^\s*[,、]|^[·ㆍ・/&+][가-힣]/.test(sentence.slice(token.end))) return { ...token, stem: text, josa: "", role: null };
    }
    // 최이든 씨, 박이나 선배: a surname and a given name that is a particle of two syllables too, before what only follows a name.
    if (stem.length === 1 && /^(?:이든|이나|이랑)$/.test(josa) && text === stem + josa && SURNAMES.has(stem) && tokens[at + 1] && /^\s+$/.test(sentence.slice(token.end, tokens[at + 1].start)) && (SPACED_TITLE.has(tokens[at + 1].stem) || YOUNG_TITLE.has(tokens[at + 1].stem) || ROLE_NOUNS.has(tokens[at + 1].stem)))
      return { ...token, stem: text, josa: "", role: null };
    if (stem.length !== 1 || josa.length !== 1 || text !== stem + josa || !isHangul(text)) return token;
    const whole: Eojeol = { ...token, stem: text, josa: "", role: null };
    // 태이 오늘 학원 안 옴, 세이 또 나 밀침: after an open syllable the subject takes 가, never 이, so a word cut as 태 + 이 is
    // whole when it is a name of the lists or a word no list has that looks like one. Not 아이 or 오이, which are words.
    if (josa === "이" && !hasFinal(stem)) {
      const kind = wordClass(text, context.unlistedNames);
      return kind === "listed" || kind === "known" || kind === "widely" || kind === "shared" || (kind === "unknown" && nameShape(text) >= NAME_THRESHOLDS.evidence)
        ? whole
        : token;
    }
    const next = tokens[at + 1];
    const sure = surelyAfterName(next);
    if (!hasFinal(stem) && (josa === "은" || josa === "을")) {
      // 지은 진짜 왜 저래: opening the sentence, and not before a bound noun (나은 것 같아요), the word is the name.
      const opens = at === 0 && !!next && !BOUND_AFTER_VERB.test(next.text);
      // 제가 지은 집을, 휘발유를 부은 뒤: after a word with a particle of its own, the verb before its noun.
      const afterCase = !!tokens[at - 1]?.josa;
      return !VERB_BEFORE_NOUN.has(text) || (sure && !afterCase) || opens ? whole : token;
    }
    // 유나, 해나, 초아 등이: 나 ("or") is followed by what is joined to it, never by a comma.
    const listedOn = /^\s*[,、]|^[·ㆍ・/&+][가-힣]/.test(sentence.slice(token.end));
    // 해든 왈, 해든 몰래: 든 is cut as the particle (뭐든, 하든), but after a syllable that is no verb's stem the name is whole.
    if (josa === "든") {
      if (PRONOUN_SYLLABLE.has(stem)) return token;
      const kind = wordClass(text, context.unlistedNames);
      const named = kind === "listed" || kind === "known" || kind === "widely";
      // 이든 은근 집착 심함, 막내 이든 작품이야: opening a message or right after who someone is, a name of the lists is whole
      // even after the stem of a verb (이다), but for 하든 말든, 이든 아니든.
      const opening = at === 0 || (!tokens[at - 1].josa && isRelationWord(tokens[at - 1].text));
      if (opening && named && !!next && !/^(?:말|안|못|아니)/.test(next.text) && !BOUND_AFTER_VERB.test(next.text)) return whole;
      if (isVerbStem(stem) || !sure) return token;
      return named || (kind === "unknown" && nameShape(text) >= NAME_THRESHOLDS.evidence) ? whole : token;
    }
    // 너나 나나, 개나 소나: one 나 ("or") after another.
    if (josa !== "나" || PRONOUN_SYLLABLE.has(stem) || (next?.josa === "나" && !listedOn)) return token;
    const kind = wordClass(text, context.unlistedNames);
    if (kind === "listed" || kind === "known" || kind === "widely" || kind === "shared") return whole;
    return (sure || listedOn) && kind === "unknown" && nameShape(text) >= NAME_THRESHOLDS.evidence ? whole : token;
  });
}
/** 나은 것, 지은 지, 지은 게: a bound noun after a verb before a noun. */
const BOUND_AFTER_VERB = /^(?:것|거|게|건|걸|지|데|수|줄|적|척|듯|만큼|대로|뒤|후|다음|채|김|탓|때문)/;

/** 그날, 결국, 아무도: a time or a word that opens what is told of someone, like the words that may stand alone. */
const TOLD_LEAD = new Set("그날 그때 그동안 그날따라 이번에 저번에 전에 예전에 처음 처음에 결국 끝까지 절대 전혀 별로 이미 아예 혼자 같이 다 또 아무것도 아무도 하나도".split(" "));
/** 그냥, 왜, 믿은, 불러서: what follows is told of the name before it, a verb or a word that opens a clause, not a noun. */
function toldOf(next: Eojeol): boolean {
  if (STAND_ALONE.has(next.text) || STAND_ALONE.has(drawnOut(next.text)) || TOLD_LEAD.has(next.text)) return true;
  if (isVerbalWord(next.text) || looksVerbal(next.text)) return true;
  // 믿은, 찾는: a verb's stem before the ending that the tokenizer took for a particle.
  if (next.stem.length === 1 && /^[은는을]$/.test(next.josa) && isVerbStem(next.stem)) return true;
  return !next.josa && isHangul(next.text) && !isWord(next.text) && /(?:서|고|면|니까|는데|은데|던데|더니|다가|지만|어도|아도|려고|러)$/.test(next.text);
}
/** 줄, 것, 수: a bound noun after the copula's ㄴ or ㄹ (도윤인 줄, 하린일 수도), where the name is what someone is. */
const AFTER_COPULA = /^(?:줄|것|거|게|건|걸|듯|데|지|수|리|척|양|만큼|뿐|셈|때)(?:이|가|은|는|을|를|도|만|야|요|예요|에요|이에요|이야|이다|이지|이죠|일|인)?$/;
/**
 * 도윤인 그냥 옆에 있었어요, 하린일 왜 강퇴시킨 건지: as people speak, the linking 이 of a closed given name and the 는 or
 * 를 after it run together (도윤이는 → 도윤인, 하린이를 → 하린일). The word is read as the name with its 이 and the whole
 * particle, so that the name stands where 도윤이는 or 하린이를 would; before 줄, 것 or 수 it is the copula (도윤인 줄
 * 알았어), and the name stands with no role. Not 외국인, 반환일, 생긴일: a word, a word and the 인 of a person or the 일 of a
 * day or a matter, or a verb before 일.
 */
function contractedLinks(sentence: string, tokens: Eojeol[], context: MentionContext): Eojeol[] {
  return tokens.map((token, at) => {
    const { text } = token;
    if (token.josa || token.stem !== text || text.length !== 3 || !isHangul(text) || !/[인일]$/.test(text)) return token;
    const name = text.slice(0, 2), next = tokens[at + 1];
    // 지수일 거예요, 유나인 것 같아요: nor is an open name before what only the copula stands before a surname with 수일.
    if (!hasFinal(text[1]))
      return next && AFTER_COPULA.test(next.text) && !isKnownName(text, context) && (isKnownName(name, context) || /^(?:listed|known|widely|wordlike)$/.test(wordClass(name, context.unlistedNames))) ? { ...token, stem: name, josa: text[2], role: null } : token;
    if (!next || isWord(text) || isKnownName(text, context) || isPredicateStem(name) || looksVerbal(name) || isVerbalWord(name)) return token;
    // 좋은일, 먹은일: a closed stem and the 은 of a verb before a noun, which no given name is.
    if (/[은는던]$/.test(name) && (hasFinal(name[0]) || name[1] !== "은")) return token;
    // 박준우, 이원일, 이연복: a name in a list, written whole.
    if (/^\s*[,、·]/.test(sentence.slice(token.end))) return token;
    const known = isKnownName(name, context), kind = wordClass(name, context.unlistedNames);
    if (!known && !(/^(?:listed|known|widely|shared)$/.test(kind) || (kind === "wordlike" && AFTER_COPULA.test(next.text)) || (kind === "unknown" && nameShape(name) >= NAME_THRESHOLDS.act))) return token;
    if (AFTER_COPULA.test(next.text)) return { ...token, stem: name, josa: text[2], role: null };
    // 재확인 하고, 승인 했어요: a word with 인 that 하다 follows, written apart.
    if (/^(?:하|해|했|할|함|한|합|됐|되|돼)/.test(next.text) && !next.josa) return token;
    // 재선인 유일호, 진앙인 쓰촨성: the copula before the noun it says what is, as written text has it. Only a name of
    // the hand list, or one the case knows, is read so before a noun; any other only before what is told of it.
    if (!known && kind !== "listed" && !toldOf(next)) return token;
    const topic = text[2] === "인";
    return { ...token, stem: name + "이", josa: topic ? "는" : "를", role: topic ? "subject" : "object" };
  });
}

/** 예요, 이었어요, 입니다, 이래요, 인 (것 같아요), 인지 (모르겠어요), 이라면, 뿐이에요: the copula on whoever it names, or supposes it was. */
const NAMED_BY =
  /^(?:뿐(?=[이입임인일였]))?(?:인지(?:도|는|를)?|인가(?:요|봐|봐요)?|일까(?:요|봐)?|일지(?:도|는)?|이?(?:면|라면|라도|라는|란|든|든지)|이?(?:에요|예요|에여|예여|야|다|고|구요|고요|래|래요|라고|라서|라던데요?|라더라|라더라고요?|라네요?|랍니다|거든요?|잖아요?|죠|지요?|네요?|더라|더라고요|더라구요|던데요?|니까|지만)|이?(?:었|였)[가-힣]*|입니다만?|임|이었음|였음|인데요?|인데도|인|일)$/;
/** 맞아요, 아닐까요, 아니에요, 같아요: says that the one before it is who was meant, with no particle between. Not 이서연 같은 애. */
const IS_OR_IS_NOT = /^(?:맞(?:아|는|나|았|습|죠|지|음|을)|아(?:니(?!면)|닐|닌|닙|님|녔)|같(?:아|았|습|네|음|은데))/;
/** 건, 게, 쪽은: ends the clause that tells the act, before whoever is named. */
const TELLS_WHOSE = /^(?:건|게|것은|것이|거는|거가|쪽은|쪽이)$/;
/** 사람은, 놈이, 애가: so does a word for whoever it was. */
const WHOEVER = /^(?:사람|놈|새끼|애|아이|분|자|이|년|인간|녀석|학생|범인|진범|가해자|가해 ?학생|장본인|당사자|남자|여자)들?$/;
/**
 * 저를 때린 건 김민수예요, 돈을 빌려간 놈은 바로 옆집 아저씨입니다: where the clause ends whose act the word at `at` names
 * someone for, or -1. The word is one the copula is on; whether it names anyone is for whoever asks to tell.
 */
const nounBeforeCopula = (text: string) => /^([가-힣]{2,}?)(?:이?(?:에요|예요|야|다|고|래요?|라고[가-힣]*|거든요?|었[가-힣]*)|였[가-힣]*|입니[다까]|임|인[가-힣]*)?$/.exec(text)?.[1] ?? text;
export function namesWhoseAct(tokens: Eojeol[], at: number, spoken = false): number {
  // 때린 사람은 언니 옆에 서 있던 문기범이에요: past what tells which one of them it is.
  let which = at;
  // Not 때린 애는 문기범이에요, whose 는 is of 애.
  if (/(?:던|는)$/.test(tokens[at - 1]?.text ?? "") && !(tokens[at - 1].josa && (ROLE_NOUNS.has(tokens[at - 1].stem) || WHOEVER.test(tokens[at - 1].stem)))) for (which = at - 1; which > at - 6 && which > 1 && !/^(?:은|는|이|가)$/.test(tokens[which - 1].josa) && !TELLS_WHOSE.test(tokens[which - 1].text); ) which--;
  for (let head = which - 1; head >= 1 && head >= at - 8; head--) {
    const { text, stem, josa } = tokens[head], before = tokens[head - 1];
    // 나 때린 거 김민수임, 내 폰 던진 사람 이서연 맞아: with no particle, right before whoever is named. Not 신고한 사람 나라고 오해해요.
    const unmarked = !spoken && at - head <= 3 && (text === "거" || (!josa && WHOEVER.test(text)));
    if (TELLS_WHOSE.test(text) || unmarked || (/^(?:은|는|이|가)$/.test(josa) && (ROLE_NOUNS.has(stem) || WHOEVER.test(stem)))) {
      // 저한테 침을 뱉은 사람은: 은 of a verb, where no topic stands before another.
      if (/[가-힣](?:는|던|은)$/.test(before.text) || (!before.josa && decompose(before.text.at(-1)!)?.final === "ㄴ")) return head - 1;
    }
    // 때린 건 하윤이 아빠예요: whose father it is.
    if (head === at - 1 && josa === "이" && ROLE_NOUNS.has(nounBeforeCopula(tokens[at].text))) continue;
    // 남편이 아니라 시동생이에요: past the one it was not, and no other with a part of its own. 김민수 또는 박지훈이에요: 또는 is no 또 with 는.
    // Not 쌍둥이 중 형인, whose 이 is of the word.
    if (/^(?:이|가|을|를|은|는|에|에서|한테|에게)$/.test(josa) && !/^아니[라고]$/.test(tokens[head + 1].text) && !OR.test(text) && !(josa === "이" && isListedNoun(text))) return -1;
  }
  return -1;
}
/**
 * 언니랑 오빠 둘이에요, 김민수 하나뿐이에요, 둘 중 하나예요, 셋 중에 한 명이에요: where the words begin that only count those named
 * before them, up to the word at `at`, and whether it is one of them that is meant.
 */
export function countOf(tokens: Eojeol[], at: number): { from: number; oneOf: boolean } | null {
  const text = (k: number) => tokens[k]?.text ?? "", counts = (k: number) => /^(?:한|두|세|네|몇|여러|다섯|여섯|일곱|여덟|\d+)$/.test(text(k));
  const last = /^(?:하나|둘|셋|넷|다섯|여섯)(?:뿐)?(?:이|예|였|입|인|일)/.test(text(at)) ? at : /^(?:명|분|사람|놈)(?:뿐)?(?:이|입|인|일)/.test(text(at)) && counts(at - 1) ? at - 1 : -1;
  if (last < 1) return null;
  if (!/^중(?:에|에서)?$/.test(text(last - 1))) return { from: last, oneOf: false };
  const all = /^(?:둘|셋|넷|다섯|여섯)$/.test(text(last - 2)) ? last - 2 : /^(?:명|분|사람)$/.test(text(last - 2)) && counts(last - 3) ? last - 3 : last - 1;
  return { from: all, oneOf: true };
}
/**
 * The word the copula is on, read as whoever it names, with the part the act before it lacks: who did it, or, where the
 * clause says who did (제가 밀친 사람은 동생이었어요), whom it was done to.
 */
function namedByCopula(tokens: Eojeol[], context: MentionContext): Eojeol[] {
  let out = tokens;
  tokens.forEach((token, at) => {
    // 욕한 사람은 선도부 마재원. with nothing after the name.
    const bare = !token.josa && token.text.length >= 2 && (IS_OR_IS_NOT.test(tokens[at + 1]?.text ?? "") || (at === tokens.length - 1 && token.text.length === 3 && looksLikeName(token.text) && !(/[해함]$/.test(token.text) && isPredicateStem(token.text.slice(0, 2) + "하")))) ? classify(token.text, context) : null;
    const base = at > 1 ? whomItNames(token.text, context) ?? (bare?.surface === token.text ? bare.surface : null) ?? titleOnCopula(tokens, at, context) : null, act = base ? namesWhoseAct(tokens, at, /^(?:나|저|너|내|제|네|우리|저희|너희)$/.test(base)) : -1;
    if (!base || act < 0) return;
    if (out === tokens) out = [...tokens];
    // 김민수씨예요: the title is no part of the copula.
    out[at] = { ...token, stem: base, josa: token.text.slice(base.length).replace(/^(?:씨|님)(?=.)/, ""), role: partLacking(tokens, act, context) };
  });
  return out;
}
/** 씨 of 김민수 씨예요 and 서 모 씨입니다, 김민수씨 of 김민수씨였어요: up to the title, where the copula is on it and someone's name before it. */
function titleOnCopula(tokens: Eojeol[], at: number, context: MentionContext): string | null {
  const [, base, title, rest] = /^([가-힣]{2,4}?)?(씨|님)(.+)$/.exec(tokens[at].text) ?? [], previous = tokens[at - 1];
  if (!title || !NAMED_BY.test(rest)) return null;
  if (base) return [...NOT_HONORIFIC].some((word) => (base + title).endsWith(word)) || classify(base + title, context)?.kind !== "person" ? null : base + title;
  return previous && !previous.josa && /[가-힣A-Za-zㄱ-ㅎ○*]$/.test(previous.text) && previous.end + 1 === tokens[at].start && !NOT_HONORIFIC.has(previous.text + title) ? title : null;
}
/** What the act ending at `act` lacks: who did it, or, where the clause says who did, whom it was done to. */
function partLacking(tokens: Eojeol[], act: number, context: MentionContext): "subject" | "object" {
  let from = act;
  while (from > 0 && !/(?:고|서|며|면|데|니까|지만|더니|다가)(?:요)?$/.test(tokens[from - 1].text)) from--;
  const done = tokens.slice(from, act).some((t) => /^(?:제가|내가|네가|니가|지가)$/.test(t.text) || (t.role === "subject" && /^(?:이|가)$/.test(t.josa) && !!classify(t.stem, context)));
  return done ? "object" : "subject";
}
/**
 * 저를 때린 사람은 지수예요, 지수라고 들었어요, 지수가 맞아요, 지수랑 태이예요: whom the copula names for the act before it, by a name the
 * sentence alone gives, and whoever is named beside them.
 */
function namedForAct(sentence: string, tokens: Eojeol[], found: Read[], context: MentionContext): Read[] {
  const taken = (at: number) => found.some((mention) => mention.at === at), out: Read[] = [];
  const add = (at: number, { name, strong }: { name: string; strong: boolean }, role: Role, particle: string) =>
    out.push({ text: name, start: tokens[at].start, end: tokens[at].start + name.length, particle, role, kind: "person", ambiguous: false, firstPerson: false, ...(strong ? {} : { tentative: true }), at });
  let called: ReturnType<typeof calledNames> | undefined;
  tokens.forEach((token, at) => {
    const act = at > 1 ? namesWhoseAct(tokens, at) : -1, next = tokens[at + 1]?.text ?? "";
    if (act < 0) return;
    const role = partLacking(tokens, act, context), of = tokens[act + 1];
    // 김민수 하나예요, 김민수, 박지훈 둘 중 하나예요: those before the count, unless it is 하나 whom the text names.
    const counted = context.knownNames?.has("하나") ? null : countOf(tokens, at), count = counted && counted.from > act + 2 ? counted : null, last = count ? count.from - 1 : at;
    if (counted && !count && !/^하나/.test(token.text)) return;
    if (count) {
      const { text, josa } = tokens[last], one = josa ? null : classify(text, context), given = one || josa ? null : nameAlone(text, true, context);
      if (one ? one.surface !== text || one.kind !== "person" : !given) return;
      if (!one?.ambiguous && !taken(last)) add(last, given ?? { name: text, strong: true }, role, "");
    } else if (!taken(at)) {
      // 지수가 맞아요: 가 before 맞다 does no more than the copula would.
      if (token.role && !(/^[이가]$/.test(token.josa) && /^맞/.test(next))) return;
      const one = (called ??= calledNames(sentence, tokens, context)).find(({ name, start }) => start === token.start && NAMED_BY.test(token.text.slice(name.length))) ??
        givenNameOnCopula(token, next, WHOEVER.test(of.stem) || ROLE_NOUNS.has(of.stem) || tokens.slice(Math.max(0, act - 3), act).some((t) => FIRST_PERSON.has(t.stem) && /^(?:를|한테|에게)$/.test(t.josa)), context);
      if (!one) return;
      add(at, one, role, token.role ? token.josa : "");
    } else if (!NAMED_BY.test(token.text.slice(found.find((mention) => mention.at === at)!.end - token.start)) && !IS_OR_IS_NOT.test(next)) return;
    // 김민수랑 박지훈이에요, 지수나 태이예요, 김민수, 지수, 태이예요, 김민수 또는 박지훈이에요: and those named beside them.
    for (let k = last - 1; k > act + 1; k--) {
      const linked = OR.test(tokens[k].text) || AND.test(tokens[k].text) || tokens[k].text === "그리고", one = tokens[linked ? --k : k];
      const joins = /^(?:와|과|랑|이랑|하고|나|이나)$/.test(one.josa) ? one.josa : !one.josa && (linked || /^\s*[,、]\s*$/.test(sentence.slice(one.end, tokens[k + 1].start))) ? "" : null;
      if (k <= act + 1 || joins === null) return;
      if (taken(k)) continue;
      const person = classify(one.stem, context), given = person ? null : nameAlone(one.stem, true, context);
      if (person && person.surface === one.stem && person.kind === "person" && !person.ambiguous) add(k, { name: one.stem, strong: true }, joins && /나$/.test(joins) ? "subject" : "comitative", joins);
      else if (given) add(k, given, joins && /나$/.test(joins) ? "subject" : "comitative", joins);
      else return;
    }
  });
  return out;
}
/** 지수, 태이: a given name on its own. One no list has, or that is a word as well (지수, 하늘), only where `person` says that someone is named. */
function nameAlone(name: string, person: boolean, context: MentionContext): { name: string; strong: boolean } | null {
  if (!/^[가-힣]{2}$/.test(name) || !nameLike(name) || PRONOUNS.has(name) || ROLE_NOUNS.has(name) || personKind(name)) return null;
  const kind = wordClass(name, context.unlistedNames);
  // 지키고, 버리고: a verb.
  if (kind !== "listed" && (isPredicateStem(name) || looksVerbal(name))) return null;
  if (/^(?:listed|known|widely)$/.test(kind)) return { name, strong: true };
  return person && (/^(?:wordlike|shared)$/.test(kind) || (kind === "unknown" && nameShape(name) >= NAME_THRESHOLDS.act)) ? { name, strong: false } : null;
}
/** 지수 of 지수라고, 해솔 of 해솔일 (거예요), 태이 of 태이가 (맞아요). */
function givenNameOnCopula({ text, josa }: Eojeol, next: string, person: boolean, context: MentionContext) {
  const name = text.slice(0, 2), rest = text.slice(2);
  // 만 원이에요, 석 달 만이에요: 원 and 이에요. 일주일만이에요: 만 of how long. 하라고, 가자며: how a verb ends in what is said.
  if ((name[1] === "이" && hasFinal(name[0]) && !rest.startsWith("예")) || /^[달년일번명개살주]만$/.test(name) || (/[라자다냐]$/.test(name) && /^(?:고|구|며|면|는|니까|길래|더니|던)/.test(rest))) return null;
  const fits = rest && !(rest === josa && /^[이가]$/.test(josa)) ? NAMED_BY.test(rest) && (hasFinal(name) ? /^뿐?[이입인임일]/ : /^(?!이|뿐이)/).test(rest) : IS_OR_IS_NOT.test(next);
  return fits ? nameAlone(name, person, context) : null;
}
/** 김민수 of 김민수예요, 형 of 형이었어요: whoever a word names with the copula on it, or null. */
function whomItNames(text: string, context: MentionContext): string | null {
  for (let cut = Math.min(text.length - 1, 7); cut >= 1; cut--) {
    const base = text.slice(0, cut), rest = text.slice(cut);
    if (!NAMED_BY.test(rest) || (!/^뿐?[이입인임일]/.test(rest) && hasFinal(base)) || /^(?:누구|아무|누군|뭐|어디|언제)/.test(base)) continue;
    // 민수라고, 유나라며: 라고 on a name people have, not 민 with 수라 for a name.
    if (cut === 3 && endsInRa(base, rest) && !isKnownName(base, context) && (GIVEN_NAMES.has(base.slice(0, 2)) || isKnownName(base.slice(0, 2), context) || ROLE_NOUNS.has(base.slice(0, 2)))) continue;
    const found = classify(base, context);
    if (found && !(found.kind === "person" && found.ambiguous && /^(?:이|그|저것|이것|그것|걸|거)$/.test(base)) && !wordWithin(text, cut)) return found.surface;
  }
  return null;
}
/**
 * 이서연, 한로하: a full name sure enough to say whose the next thing is with no particle on it, by a given name of the lists after a surname
 * many people have, or one the text already gave. Not 망가진, 만만한 or a make of car, which only go as a name does.
 */
function ownerInFull(tokens: Eojeol[], at: number, context: MentionContext): boolean {
  const word = tokens[at].text, given = givenPart(word);
  if (!given || tellsOfNoun(word) || tellsOfNext(tokens, at, context) || !namedInFull(word)) return false;
  if (GIVEN_NAMES.has(given) || context.knownNames?.has(word)) return true;
  return FREQUENT_SURNAMES.has(word[0]) && (WORD_LIKE_GIVEN_NAMES.has(given) || /^(?:known|widely)$/.test(wordClass(given, context.unlistedNames)));
}
/** 어제가, 학교를, 우리가, 이거를: when, where, or a word that points, and nothing that is someone's. */
const NOT_OWNED = /^(?:오늘|어제|내일|모레|그제|이번|다음|지난|요즘|최근|아침|점심|저녁|밤|새벽|낮|주말|평일|매일|처음|나중|이제|지금|그때|그날|당시|전|후|뒤|때|날|이거|그거|저거|이것|그것|저것|이게|그게|저게|거|것|게|건|걸|혼자|둘|셋|모두|전부|다들|서로|자기|본인|누구|무엇|뭐|소리|화|술|담배|난리)$/;
/** 제 원고를 베꼈어요, 작가 원고를 버렸어요: what someone wrote, and not the plaintiff. Not 피고는 원고를 폭행하였다. */
const isManuscript = (tokens: Eojeol[], at: number) =>
  tokens[at].stem === "원고" && tokens[at].josa === "를" && !!tokens[at - 1] && (!tokens[at - 1].josa || /^(?:제|내|저희|우리)$/.test(tokens[at - 1].text)) && !tokens.some((word) => /^피고/.test(word.text));
/**
 * 이서연 영상이 돌아요, 김민수가 이서연 일기를 읽었어요: whose a thing is, by a full name with no particle, where the thing is what the
 * clause is of, or where someone else is said to do it. Not 김민수 문을 걷어찼어요, who may be the one who did.
 */
function ownsByFullName(tokens: Eojeol[], at: number, context: MentionContext): boolean {
  const { text, josa } = tokens[at], next = tokens[at + 1];
  // 이서연 정강이도 걷어찼어요, 이서연 목덜미만 잡았어요: whose it was, before what is done to a part of someone.
  if (!josa && next && /^(?:을|를|도|만|까지)$/.test(next.josa) && PART_OF_BODY.test(next.stem) && tokens.slice(at + 2, at + 5).some((t) => DONE_TO_BODY.test(t.text)) && ownerInFull(tokens, at, context)) return true;
  if (josa || !isThingHad(tokens, at + 1) || !ownerInFull(tokens, at, context)) return false;
  if (/^(?:이|가)$/.test(next.josa)) return true;
  const { start } = clauseAround(tokens, at);
  return tokens.slice(start, at).some((token) => /^(?:이|가|께서)$/.test(token.josa) && token.stem !== "");
}
/** 고모부가 지훈 씨 물통을 던졌어요, 지훈 선배 컵이 깨졌어요: whose a thing is, by a name and a title with no particle, as by a full name. */
function ownsByTitle(tokens: Eojeol[], at: number, context: MentionContext, isPerson: (index: number) => boolean): boolean {
  const { stem, josa, start: begins } = tokens[at], before = tokens[at - 1], next = tokens[at + 1];
  const bare = !!before && !before.josa && isHangul(before.text);
  const named = context.titled?.has(begins) || (bare && SPACED_TITLE.has(stem) && !NOT_HONORIFIC.has(before.text + stem)) || (bare && ROLE_NOUNS.has(stem) && !isCommonWord(before.text) && isNameToken(tokens, at - 1, context));
  if (josa || !named || !isThingHad(tokens, at + 1)) return false;
  if (/^(?:이|가)$/.test(next.josa)) return true;
  const { start } = clauseAround(tokens, at);
  return tokens.slice(start, at).some((token, k) => token.stem !== "" && (/^(?:이|가|께서)$/.test(token.josa) || (/^(?:은|는)$/.test(token.josa) && isPerson(start + k))));
}
/** 컵을, 물통이, 비밀번호를: a thing someone may have, by its particle what something is done to or told of. */
function isThingHad(tokens: Eojeol[], at: number): boolean {
  const next = tokens[at];
  if (!next || !/^(?:을|를|이|가|도|만)$/.test(next.josa) || NOT_OWNED.test(next.stem)) return false;
  // 이서연 컵을, 이서연 문도: a thing of one syllable.
  const small = /^[컵문차옷책돈집방폰톡글창병상봉]$/.test(next.stem);
  // 비밀번호를, 초등학교를: a word, or two as one.
  // 케이크를, 텀블러를: a thing no list has, that is no one's name either.
  if (!small && !isWord(next.stem) && !(next.stem.length === 4 && isWord(next.stem.slice(0, 2)) && isWord(next.stem.slice(2))) && !(/^[가-힣]{3,5}$/.test(next.stem) && !looksLikeName(next.stem) && !looksVerbal(next.stem) && personKind(next.stem) === null) &&
    // 식판을 엎었어요, 명패를 부쉈어요: of two syllables, where it looks like no name and is broken, thrown or taken.
    !(/^[가-힣]{2}$/.test(next.stem) && nameShape(next.stem) < 0.2 && personKind(next.stem) === null && tokens.slice(at + 1, at + 4).some((t) => BREAKS_OR_TAKES.test(t.text)))) return false;
  return !((ROLE_NOUNS.has(next.stem) && !isManuscript(tokens, at)) || GENERIC_PERSON.has(next.stem) || PRONOUNS.has(next.stem) || POINTING.has(next.stem));
}
/**
 * 최동욱, 정도현, 남궁민수: a surname and a given name in one word that is no word of its own. Not 부산시, 상담국, 회의중, 오시길 or 밀친: where a
 * word or a verb's stem begins it, or where `strict`, the given name has to be one people are listed with; elsewhere it has to look like one.
 */
function namedInFull(word: string, strict = false): boolean {
  const given = givenPart(word);
  if (!given || !looksLikeName(word) || isWord(word)) return false;
  const head = word.slice(0, 2), begun = word.length === 3 && (isWord(head) || isPredicateStem(head)), also = givenNameAfterSurname(given);
  const listed = GIVEN_NAMES.has(given) || WORD_LIKE_GIVEN_NAMES.has(given) || (!!also && !also.shared);
  // 오시길, 지내시길: what is wished. 넘어진 뒤, 약속한 날: what tells of the word after it, where no particle says that it is someone.
  if (word.endsWith("시길") || (!GIVEN_NAMES.has(given) && tellsOfNoun(word))) return false;
  if (begun) return !strict && (listed || (!!also && !isCommonWord(head) && !COMPOUND_END.has(word[2])));
  return listed || (!strict && !isCommonWord(given) && nameShape(given) >= NAME_THRESHOLDS.act);
}

/** 민수라 in 민수라고, 사기라 in 사기라며: the 라 of the copula, cut with what is before it. */
const endsInRa = (base: string, rest: string) => base.endsWith("라") && /^(?:고|구요|며|면|서|는|도|던|더라|네|니|길래)/.test(rest);
/**
 * 범인은 김지수예요, 제 이름은 박지훈입니다, 집주인은 정하윤이고: someone by their full name, with the copula on it. Not 강요하였다, 우기시고, 사기라고 or
 * 하루종일, which only have the letters of one.
 */
function fullNameSaid(tokens: Eojeol[], at: number, context: MentionContext): string | null {
  const { text } = tokens[at];
  for (let cut = Math.min(text.length - 1, 4); cut >= 3; cut--) {
    const name = text.slice(0, cut), rest = text.slice(cut);
    if (!NAMED_BY.test(rest) || wordWithin(text, cut) || isWord(name + rest[0])) continue;
    // 고, 면, 야, 지만 end a verb as often: 업무보고, 이제보면, 조심해야.
    // 보증 선 사람은 길시내야, 범인은 방구름이에요: a whole name no list has, said of whoever the sentence is about.
    const told = tokens.slice(Math.max(0, at - 4), at).some((word) => /^(?:은|는|이|가)$/.test(word.josa) && (ROLE_NOUNS.has(word.stem) || WHOEVER.test(word.stem) || RECORDED_AS.test(word.stem) || IN_THE_NAME_OF.has(word.stem)));
    if (!isKnownName(name, context) && !(told && /^(?:list|shape|word)$/.test(wholeName(name, context.unlistedNames)?.by ?? "")) && !namedInFull(name, !hasFinal(name) && !/^(?:예요|에요|에여|예여|입니다|인|임|일|였|이?라[고는])/.test(rest))) continue;
    // 박지훈이에요, 김지수예요: 이 after a closed syllable and only there.
    if (/^(?:이|뿐이)/.test(rest) ? !hasFinal(name) : hasFinal(name) && !/^뿐?[입인임일]/.test(rest)) continue;
    if (/[하시]$/.test(name) && !/^(?:예요|에요|에여|예여|입니다|인|임)/.test(rest)) continue;
    if (endsInRa(name, rest) || (rest === "일" && !/^(?:거|것|수|리|때|텐데|가능성|줄|뿐)/.test(tokens[at + 1]?.text ?? ""))) continue;
    return name;
  }
  return null;
}
/** 도리라고, 조연보다: a word of the dictionary, shorter than the name read up to `cut`, with 라고 or 보다 on it. */
const wordWithin = (text: string, cut: number): boolean => {
  for (let end = 2; end < cut; end++) if (isDictionaryWord(text.slice(0, end)) && (NAMED_BY.test(text.slice(end)) || text.slice(end) === "보다")) return true;
  return false;
};

/**
 * 강아지 루이랑, 제 고양이 다온이가: a word for an animal right before a name says that the name is a pet's. A pet
 * is no person of the record, however much it does.
 */
const petName = (tokens: Eojeol[], at: number) => {
  const previous = tokens[at - 1], token = tokens[at];
  // The whole word: 고양이 is cut as 고양 + 이 too.
  return !!previous && ANIMAL.has(previous.text) && !ROLE_NOUNS.has(token.stem) && !PRONOUNS.has(token.stem) && !GENERIC_PERSON.has(token.stem);
};

/** 가가, 가한테, 가캉: 걔 in the speech of the south east, with a particle. Not 가는 or 가도, which are as often of 가다. */
const DIALECT_POINTING = /^가(?:가|한테|캉|랑|하고|를|로)$/;
/** 채율 걔가, 민수 얘가: the words that point at someone just named. 로하 갸가, 해솔 점마, 라온 금마: so do the words of the
 * provinces for them (갸 for 걔; 점마 and 금마 for 저 놈아 and 그 놈아). */
const POINTING = new Set(["걔", "얘", "쟤", "걔네", "얘네", "쟤네", "갸", "점마", "금마"]);

/** What may open a chat message before the one it is about: 어제 민수 나한테 욕함, 근데 채율 왜 저래. */
const OPENERS = new Set(
  "어제 오늘 그제 그저께 아까 방금 지금 이따 요즘 그때 그날 아침 점심 저녁 밤 새벽 근데 그런데 그리고 그래서 아니 야 아 헐 진짜 솔직히 혹시 또 계속 맨날 자꾸 갑자기 결국 드디어 여전히 역시 심지어 게다가 그러다 그러다가 그러더니".split(" "),
);
/** 1교시, 6월, 3일, 월요일, 점심때, 쉬는 시간, 3/5, 2024.3.5, 14:30: the time a line of a record notes before who did what. */
const TIME_LEAD =
  /^(?:\d+(?:교시|차시|월|일|시|분|주차|학기|학년)|\d+시\d+분|\d{1,4}[./-]\d{1,2}(?:[./-]\d{1,2})?\.?|\d{1,2}:\d{2}|[월화수목금토일]요일|주말|평일|오전|오후|점심때|저녁때|아침때|점심시간|쉬는시간|방과후|조회|종례|조례|야자|자습)(?:\([월화수목금토일]\)?)?$/;
/** 아침엔, 오후엔, 점심때도, 월요일에: such a time, or one that may open a message, with the particle of a time. */
const timeLead = (token: Eojeol): boolean => {
  const word = token.text.replace(/(?:엔|에는|에도|에|은|는|도)$/, "");
  return TIME_LEAD.test(word) || (word !== token.text && OPENERS.has(word) && !/^(?:아니|야|아|헐|진짜|솔직히|혹시|또|계속|맨날|자꾸|갑자기|근데|그런데|그리고|그래서)$/.test(word));
};
/**
 * The word at hand read as if a particle followed it: 보람 as 보람이, so that the whole is checked as a word the way a
 * written 보람이 is, not 보람 alone (which a word list has). 이/을 become 가/를 after an open syllable.
 */
function asIf(token: Eojeol, josa: "이" | "을" | "이랑", role: Role): Eojeol {
  const fitted = hasFinal(token.stem) ? josa : josa === "이" ? "가" : josa === "을" ? "를" : "랑";
  return { ...token, text: token.stem + fitted, josa: fitted, role };
}

/**
 * 민수 오늘 학교 안 옴, 채율 나한테 욕함: in a chat the particle after the one a message is about is often left out.
 * Only a word that opens the message, after nothing but a time or a word that opens talk, and not before a word
 * it would describe (민수 엄마, 민수 생일).
 */
/** 1. 로하: 욕설, 2) 해솔 - 폭행, ① 채율: the number of an item in a list, which a record line opens on. */
const listMark = (token: Eojeol, sentence: string) =>
  /^[①-⑳⑴-⒇]$/.test(token.text) || (/^\d{1,2}$/.test(token.text) && /^[.)]\s/.test(sentence.slice(token.end)));
/** 이서연, 박지훈: a surname and a given name the lists have, though 이서 is a word as well. */
const isWholeName = (word: string, context: MentionContext = {}) =>
  namedInFull(word, true) || (word.length === 3 && SURNAMES.has(word[0]) && !isWord(word) && /^(?:listed|known|widely)$/.test(wordClass(word.slice(1), context.unlistedNames)));
/** The word at `at` is among the first of a message, after nothing but 아, ㅋㅋ, a picture or a time. */
function firstWords(tokens: Eojeol[], at: number): boolean {
  return at <= 2 && tokens.slice(0, at).every((before) => !before.josa && (OPENERS.has(before.text) || JAMO_RUN.test(before.text) || PICTURES.test(before.text) || timeLead(before)));
}
function opensMessage(tokens: Eojeol[], at: number, sentence = ""): boolean {
  if (at > 2 || !tokens[at + 1]) return false;
  // ㅋㅋㅋㅋ 리온 진짜: laughter before the name opens nothing. 1교시 유나 지각, 6월 3일 경태 협박 문자: a record line opens
  // on the time it notes.
  let timed = false;
  for (let index = 0; index < at; index++) {
    if (!OPENERS.has(tokens[index].text) && (timeLead(tokens[index]) || (index === 0 && listMark(tokens[index], sentence)))) {
      timed = true;
      continue;
    }
    if (tokens[index].josa || (!OPENERS.has(tokens[index].text) && !JAMO_RUN.test(tokens[index].text) && !PICTURES.test(tokens[index].text))) return false;
  }
  // Not 7일 경주시 등에 따르면: after a date, a line of news names a city or a district as often; a record names someone
  // by the given name.
  if (timed && tokens[at].text.length !== 2) return false;
  // 하엘 ㄹㅇ 선 넘었음: a run of jamo (ㅋㅋ, ㄹㅇ) stands between.
  let next = at + 1;
  while (tokens[next + 1] && JAMO_RUN.test(tokens[next].text)) next++;
  if (placeGoneTo(tokens, at)) return false;
  if (next > at + 1) return true;
  // 로하 개 짜증남, 해솔 개 양아치임: 개 ("very", as people say it) written apart, before what is said of someone.
  if (tokens[next].text === "개" && !!tokens[next + 1] && isHangul(tokens[next + 1].text)) next++;
  // 로하❤️ 오늘 연락 옴, 해솔💢 또 지각: a picture after the name stands between it and what is said of them.
  while (tokens[next + 1] && PICTURES.test(tokens[next].text)) next++;
  // 로하 '난 몰라' 시전 중, 해솔 "안 했어" 이러고 튐: words in quotation marks right after the name, then told as said.
  if (tokens[next].opensQuote && speaksAfter(sentence, tokens[next - 1])) return true;
  // 로하 날 밀침, 해솔 절 무시했어요, 로하 날 버림: 나를 or 저를 cut short, before what is done to a person. Not 그 날.
  if (/^(?:날|절)$/.test(tokens[next].text) && !!tokens[next + 1] && (DONE_TO_SOMEONE.test(tokens[next + 1].text) || /^(?:차?버리|차?버렸|차?버림|차?버려|두고|놔두고)/.test(tokens[next + 1].text)))
    return true;
  // 민수 두 시간째 잠수 탐, 민수 세 번 때림: a count of how long or how often before what someone did.
  const count = countedSpan(tokens, next);
  if (count && tokens[next + count]) {
    const done = next + count;
    return actWrittenApart(tokens, done) || doneByPerson(tokens[done].text) || DONE_TO_SOMEONE.test(tokens[done].text) || suffered(tokens[done].text) || actEnds(sentence, tokens, done);
  }
  // 은서 시험 끝나자마자 잠수 탐, 영재 보증금 얘기만 나오면 시치미 뗌: when, a noun or two and 끝나다 or 나오다,
  // before what someone did.
  const ended = whenClause(tokens, next);
  if (ended) {
    let done = next + ended;
    if (tokens[done + 1] && BEFORE_ACT_NOUN.test(tokens[done]?.text ?? "")) done++;
    const act = tokens[done];
    if (act) return actWrittenApart(tokens, done) || doneByPerson(act.text) || DONE_TO_SOMEONE.test(act.text) || suffered(act.text) || actEnds(sentence, tokens, done) || idiomApart(act.text, tokens[done + 1]?.text ?? "");
  }
  // 지성 딴 번호로 또 문자 옴: by what means, before a message that came.
  if (sentByMeans(tokens, next)) return true;
  // 태율 마트 바닥에 드러누워서: where, a bare noun and the part of it the particle of place is on.
  if (!tokens[next].josa && isHangul(tokens[next].text) && !!tokens[next + 1] && PLACE_PART.test(tokens[next + 1].stem) && /^(?:에|에서|에서도|에선|에다|에다가|로|으로|까지)$/.test(tokens[next + 1].josa))
    return true;
  // 해솔 반성 안 함, 태이 연락 됨?: what someone did, a noun with its 하다 written apart. 로하 보면 숨이 막혀요: whom the
  // speaker sees or meets.
  // 지훈 수지 갔다가: who, then where they went, both bare.
  if (standsApart(tokens[next]) || placeGoneTo(tokens, next) || actWrittenApart(tokens, next) || SEEN.test(tokens[next].text) || DONE_TO_SOMEONE.test(tokens[next].text)) return true;
  // 로하 접속 중, 해솔 통화 중이었음: what someone is in the middle of.
  if (ongoingAt(tokens, next)) return true;
  // 채율 보기 싫어, 해솔 꼴보기 싫음: whom the speaker cannot bear to see.
  if (LOATHE_SEEING.test(tokens[next].text) && !!tokens[next + 1] && /^(?:싫|실|짜증|역겨|불편|거북|괴로|힘들|무서|무섭)/.test(tokens[next + 1].text)) return true;
  // 로하 결석, 해솔 지각, 팀장은 모른 척함: the noun of what someone did ends the message or its clause, its 하다 left out.
  if (actEndAt(sentence, tokens, next) >= 0) return true;
  // 로하 가방 던짐, 해솔 돈 안 갚음: the thing, bare, between who and what they did to it.
  if (thingThenAct(tokens, next)) return true;
  // 이서연 냉장고도 열었어요, 이서연 물통만 가져갔어요: who, then the thing with 도 or 만, after a whole name.
  if (tokens[at].text.length === 3 && next === at + 1 && /^(?:도|만|까지)$/.test(tokens[next].josa) && isListedNoun(tokens[next].stem) && personKind(tokens[next].stem) === null && isWholeName(tokens[at].text) && !!tokens[next + 1] &&
    // 이서연 냉장고도 박지훈이 열었어요: whose it is, where someone else does it.
    !tokens.slice(next + 1).some((t) => /^(?:이|가|께서|은|는)$/.test(t.josa) && !isListedNoun(t.stem))) return true;
  // 해솔 단톡 강퇴당함, 로하 학교 결석: where, bare, between who and what they did or went through.
  const done = tokens[next + 1];
  return (
    !tokens[next].josa && WHERE_ONE_BELONGS.has(tokens[next].text) && !!done &&
    (suffered(done.text) || doneByPerson(done.text) || actWrittenApart(tokens, next + 1) || actEnds(sentence, tokens, next + 1))
  );
}
/** 보기, 꼴보기, 꼴도 보기: seeing someone, before what the speaker feels about it (보기 싫어). */
const LOATHE_SEEING = /^(?:꼴)?보기(?:가|도|만)?$/;
/** 바닥, 앞, 구석: the part of a place something happens at (마트 바닥에, 학교 앞에서, 교실 구석에서). */
const PLACE_PART = /^(?:바닥|앞|뒤|옆|안|밖|위|아래|밑|근처|구석|입구|출구|복도|계단|화장실|주차장|창가|뒷자리|앞자리|가운데|한가운데|한복판|쪽|뒤편|앞쪽|뒤쪽|건너편|맞은편)$/;
/** 끝나자마자, 끝나고, 나오면, 되면: once something is over, comes up or comes round. */
const WHEN_DONE = /^(?:끝나(?:자마자|고|고서|면|서|니까|니|는대로)|마치(?:자마자|고|면)|나오(?:면|자|자마자|니까)|되(?:면|자|자마자|니까)|시작되(?:면|자|자마자)|시작하(?:면|자|자마자))$/;
/**
 * 시험 끝나자마자, 학교 끝나고, 보증금 얘기만 나오면, 수업 끝난 뒤, 주말 되면: when, a noun or two and a verb that
 * something, not someone, does. The number of words it takes at `at`, or 0.
 */
function whenClause(tokens: Eojeol[], at: number): number {
  for (let nouns = 1; nouns <= 2; nouns++) {
    const words = tokens.slice(at, at + nouns);
    const plain = (word: Eojeol, k: number) => isHangul(word.stem) && !PRONOUNS.has(word.stem) && (!word.josa || (k === nouns - 1 && /^(?:만|도|이|가)$/.test(word.josa)));
    if (words.length < nouns || !words.every(plain)) continue;
    const verb = tokens[at + nouns];
    if (!verb) return 0;
    if (WHEN_DONE.test(verb.text)) return nouns + 1;
    if (/^(?:끝난|마친)$/.test(verb.text) && /^(?:뒤|후|뒤에|후에|다음|다음에|담에)$/.test(tokens[at + nouns + 1]?.text ?? "")) return nouns + 2;
  }
  return 0;
}
/**
 * 결석, 지각,: the noun of what someone did, ending the message or its clause at a comma (or a slash, or only laughter
 * after it: 땡땡이ㅋㅋ), its 하다 left out.
 */
function actEnds(sentence: string, tokens: Eojeol[], at: number): boolean {
  const noun = tokens[at];
  // 강요 is cut as 강 + 요, the 요 of politeness.
  if (!noun || (noun.josa && noun.josa !== "요") || !actNoun(noun.text)) return false;
  if (/^\s*[,，/;]/.test(sentence.slice(noun.end))) return true;
  const rest = tokens.slice(at + 1).filter((after) => !JAMO_RUN.test(after.text) && !PICTURES.test(after.text));
  // 도현 거짓말 너무 잘함, 이든 집착 심함: how much or how well, said at the end of the line, or ending a clause in the
  // ㅁ of a chat message (도현 거짓말 너무 잘함 표정 하나 안 변해).
  let k = 0;
  while (k < rest.length - 1 && DEGREE_BEFORE.test(rest[k].text)) k++;
  return !rest.length || (DEGREE_TAIL.test(rest[k].text) && (k === rest.length - 1 || chatPredicate(rest[k].text)));
}
/** 잘함, 심함, 쩔어, 장난 아님: how much or how well someone does it, ending the line. */
const DEGREE_TAIL =
  /^(?:잘함|잘해|잘해요|잘하네|잘하더라|잘하던데|잘하지|잘하잖아|심함|심해|심해요|심하네|심하더라|심하던데|심하지|심하잖아|쩔어|쩔음|쩐다|쩔더라|오짐|오지네|오져|작렬|대박|미침|장난아님|장난아냐|장난없음|레전드|역대급|일상|기본)[ㅋㅎ]*$/;
/** 너무, 은근, 진짜: how much, before it. */
const DEGREE_BEFORE = /^(?:너무|넘|진짜|진심|완전|엄청|겁나|존나|개|되게|은근|은근히|좀|꽤|많이|원래|원체|워낙|늘|항상|맨날|자꾸|또|매번|제일|젤)$/;
/** 또, 이번에도, 결국: words that may stand between who and the noun of what they did at the end of a line. */
const BEFORE_ACT_NOUN =
  /^(?:또|또다시|다시|결국|끝내|역시|이번에도|이번엔|이번에|오늘도|어제도|저번에도|요즘|요새|늘|항상|계속|자꾸|맨날|매일|아직|아직도|무단|몰래|일부러|혼자)$/;
/**
 * 건우 또 땡땡이, 상현 이번에도 불참, 태현 술 강요, 하은 등교 거부, 형석 음주 출근: past an adverb or two and at most one
 * bare noun (what or where it was done to), the noun of what someone did ending the line or its clause. The index of
 * that noun, or -1.
 */
function actEndAt(sentence: string, tokens: Eojeol[], at: number): number {
  let index = at;
  for (let gap = 0; gap < 2 && tokens[index + 1] && BEFORE_ACT_NOUN.test(tokens[index].text); gap++) index++;
  if (actEnds(sentence, tokens, index)) return index;
  const noun = tokens[index];
  return noun && !noun.josa && isHangul(noun.text) && !ROLE_NOUNS.has(noun.text) && !GENERIC_PERSON.has(noun.text) && !PRONOUNS.has(noun.text) &&
    !STAND_ALONE.has(noun.text) && !isVerbalWord(noun.text) && !looksVerbal(noun.text) && actEnds(sentence, tokens, index + 1)
    ? index + 1
    : -1;
}
/**
 * 엄마, 팀장, 선배: words for who someone is to the speaker that hardly ever name anything but a person, so that one
 * may open a chat message bare as a name does. Not 이사, 기사, 경비, 검사, 대리, 알바, 소장: words that are as often a
 * move, an article, a cost, a check, a stand-in, a job or a complaint.
 */
const BARE_ROLE = new Set(
  (
    "엄마 아빠 어머니 아버지 어머님 아버님 부모님 할머니 할아버지 형 누나 언니 오빠 동생 남동생 여동생 아들 딸 남편 아내 와이프 신랑 " +
    "삼촌 이모 고모 숙모 외삼촌 큰아버지 작은아버지 사촌 조카 시어머니 시아버지 장인 장모 시누이 올케 처남 처제 매형 형부 형수 새아버지 새어머니 계부 계모 " +
    "친구 남친 여친 남자친구 여자친구 전남친 전여친 전남편 전처 룸메 룸메이트 짝꿍 남사친 여사친 " +
    "친오빠 친언니 친형 친누나 새엄마 새아빠 시엄마 시아빠 시누 직장상사 " +
    "선배 후배 동기 담임 쌤 선생님 교수 교감 교장 코치 원장 " +
    "팀장 사장 대표 부장 과장 차장 실장 점장 매니저 상사 사수 선임 본부장 센터장 지점장 집주인 건물주"
  ).split(" "),
);
const bareRole = (word: string): boolean =>
  BARE_ROLE.has(word) || (word.length > 2 && /[님들]$/.test(word) && bareRole(word.slice(0, -1)));
/** 박씨, 최씨: by the surname alone, before 아저씨 or 할머니. */
const surnameAlone = (word: string) => /^[가-힣]씨$/.test(word) && SURNAMES.has(word[0]);
/** 옆집, 윗집: where people live or sit beside the speaker, said before 아저씨, 사람 or 애 (옆집 아저씨, 윗집 사람). */
const NEIGHBOUR = new Set("옆집 윗집 아랫집 앞집 뒷집 옆방 윗층 위층 아래층 아랫층 옆자리 옆반 옆동".split(" "));
/** 전, 옛, 새, 현: a former, a new or the present one, said before who someone is (해솔 전 남친이, 로하 새 엄마가). */
const WHICH_ONE = new Set(["전", "옛", "새", "현"]);
/**
 * 경찰 신고함, 담임 상담함, 엄마 연락함, 아빠 기다림, 엄마 보고 싶음, 팀장 차단함: what the speaker does to, with or
 * about who someone is, said right after them. Bare before it, the word is whom it is done to.
 */
const DONE_WITH_ROLE =
  /^(?:신고|고소|고발|제보|상담|면담|문의|보고|부탁|일렀|일러|고자질|알렸|알려|알림|여쭤|여쭈|물어|물었|물음|질문|만나|만났|만남|기다|불러|불렀|부름|부르|찾아|보러|뵈러|뵙|뵀|봤|봄$|보면|봐야|봐$|봐요|봅|볼$|도와|도움|위로|달래|그리워|그립|닮|사랑|좋아|싫|미워|차단|무시|의심|피하|피해|피했|따라|모시|데리|데려|챙기|챙김|챙겨|설득|용서|이겼|이김|졌|짐$)/;
/**
 * 엄마 연락함, 팀장 전화함, 엄마한테 말함: calling or telling, which the speaker does to who someone is as often as
 * the other way round. After 계속, 자꾸 or 또, the one it keeps coming from (전남친 계속 연락함).
 */
/** 와서, 찾아와서, 나가더니: someone coming or going, and then doing something. */
const CAME_OR_WENT = /^(?:(?:찾아|따라|쫓아|들어|나|몰려|올라|내려)?(?:와|가)(?:서|서는|선|가지고|갖고|가지구)|(?:찾아|따라|쫓아|들어|나|몰려|올라|내려)?(?:오|가)(?:더니|면서|길래|니까))$/;
/** 닫을 때쯤, 퇴근할 무렵: the end of a clause of when, after which a message goes on as if it opened there. */
const WHEN_THEN = /^(?:때|때쯤|쯤|무렵|즈음|때마다)$/;
const TOLD_OR_CALLED = /^(?:연락|전화|문자|카톡|톡|디엠|말하|말했|말함|말해|얘기|이야기)/;
const AGAIN_AND_AGAIN = /^(?:계속|자꾸|또|맨날|매일|하루종일|밤마다|새벽마다|수시로|시도때도없이)$/;
/**
 * 엄마 또 화냄, 팀장 오늘 또 야근 시킴, 김 팀장 회의에서 나만 갈굼: who someone is to the speaker, opening a chat message
 * bare, before what they did. Only a word of BARE_ROLE (with 님 or not), or one with a surname before it written apart
 * (김 팀장), after nothing but a time or a word that opens talk, and only where the clause tells what a person did,
 * did to the speaker or where they went (actsAsSubject). Not before whose it is (엄마 생일, 팀장 자리) or what is done
 * to them (DONE_WITH_ROLE), unless someone or something else in the clause is what it is done to (엄마 내 폰 봤음).
 * Gives the index of the first word, the surname if there is one, or -1.
 */
function bareRoleOpens(tokens: Eojeol[], at: number, sentence: string, isPerson: (index: number) => boolean): number {
  const token = tokens[at];
  const before = tokens[at - 1];
  const apart = !!before && !before.josa && /^\s+$/.test(sentence.slice(before.end, token.start));
  // 옆집 아저씨 밤마다 쿵쿵거림: someone of next door, by where they live.
  const neighbour = apart && NEIGHBOUR.has(before.text) && GENERIC_PERSON.has(token.text);
  if (token.josa || (!bareRole(token.text) && !neighbour)) return -1;
  // 엄마 아빠 또 싸움: the first of a pair opens nothing of its own; the second tells what the two did. 엄마 친구 딸
  // 결혼함, 친구 엄마가 전화함: before another who someone is, whose friend or mother it is.
  const following = tokens[at + 1];
  if (following && /^\s+$/.test(sentence.slice(token.end, following.start)) && (pairedRoles(token.text, following.stem) || ROLE_NOUNS.has(following.stem) || GENERIC_PERSON.has(following.stem)))
    return -1;
  // 친구 민수 또 지각, 동생 상우 오늘 학교 안 옴: the word for who someone is, right before their name, is not someone else.
  if (following && isRelationWord(token.text) && /^\s+$/.test(sentence.slice(token.end, following.start)) && nameAfterRole(following)) return -1;
  // 차장 형석, 제 보고서를 던짐 · 팀장 김민수, 회의 중 고함: a post and the name of who holds it, set off by a comma.
  if (
    following && !following.josa && /^\s+$/.test(sentence.slice(token.end, following.start)) && /^\s*,/.test(sentence.slice(following.end)) &&
    (nameAfterRole(following) || looksLikeName(following.text))
  )
    return -1;
  // 엄마 아빠 또 싸움, 엄마랑 아빠 또 싸움: the second of a pair opens the message with the first.
  const pairedBefore = !!before && !neighbour && (apart || /^(?:랑|이랑|하고|와|과)$/.test(before.josa)) && pairedRoles(before.stem, token.text);
  const titled = neighbour || (apart && before.text.length === 1 && SURNAMES.has(before.text));
  const lead = titled || pairedBefore ? at - 1 : at;
  if (lead > 2) return -1;
  for (let index = 0; index < lead; index++)
    if (tokens[index].josa || (!OPENERS.has(tokens[index].text) && !JAMO_RUN.test(tokens[index].text) && !PICTURES.test(tokens[index].text))) return -1;
  let next = at + 1;
  while (tokens[next + 1] && JAMO_RUN.test(tokens[next].text)) next++;
  const after = tokens[next];
  if (!after || owning(after) || possessing(after) || isBelonging(after)) return -1;
  // The verb or the noun of what was done that closes the clause, and whether something else is what it is done to.
  let other = false, again = false;
  for (let index = next; index < tokens.length && index <= at + 6; index++) {
    const word = tokens[index];
    const object = word.role === "object" || word.role === "dative" || (!word.josa && /^(?:내|제)$/.test(word.text));
    const done = DONE_WITH_ROLE.test(word.text) || (!word.josa && DONE_WITH_ROLE.test(word.text + "하"));
    if (done && !other) return -1;
    if (!word.josa && AGAIN_AND_AGAIN.test(word.text)) again = true;
    // 전남친 계속 연락함: calling again and again, from them. 엄마 연락함: who called whom, the message does not say.
    if (TOLD_OR_CALLED.test(word.text) && !other) return again ? lead : -1;
    if (object) other = true;
    if (looksVerbal(word.text) || isVerbalWord(word.text) || chatPredicate(word.text) || doneByPerson(word.text)) break;
  }
  return actsAsSubject(tokens, at, isPerson) ? lead : -1;
}
/** 민수, 상우가, 채율: a word after the word for who someone is that may be their given name. */
/** 총무, 회원, 직원, 동업자: a word for who someone is, right before their name. */
/** 설명, 응대, 면담: what a note says someone did, in a noun. */
const NOTED_DOING = /^(?:설명|응대|안내|면담|사과|방문|도착|출동|제지|중재|신고|보고|호출|인계|대기|퇴장|귀가|요구|항의|욕설|폭언|폭행|고성|확인|운행|근무|상담|접수|조치|합류|출근|퇴근|비상벨|병원)[^가-힣]*$/;
/** 고객, 승객, 취객: who comes by, right after the name of whoever works there. */
const COMES_BESIDE = /^(?:손님|고객|보호자|환자|어르신|민원인|승객|취객|입주민|주민|방문객|학부모|투숙객|행인)$/;
const POST_BEFORE_NAME = /^(?:총무|회원|회장|부회장|직원|학생|교사|강사|코치|기사|인턴|사원|대리|과장|차장|부장|팀장|실장|점장|조장|반장|부반장|주임|선임|매니저|친구|동료|선배|후배|이웃|동업자|룸메이트|룸메|관장|원장|목사|신도|경비원|간호사|간병인|동기|담당자|담당|상담사|운전자|승객|손님|고객|주민|입주민|남자친구|여자친구|남친|여친|복학생|신입생|신입|후임|이장|제자|의사|변호사|형사|사장|대표|이사|조카|사촌|동서|처남|처제|올케|시누이|형부|매형|매제|사위|며느리|형|누나|언니|오빠|동생|남동생|여동생|이모|고모|삼촌|숙모|남편|아내|와이프|아들|딸|손자|손녀|약혼자|동거인|세입자|집주인|임차인|임대인|가해자|피해자|고소인|피고소인|목격자|증인|신고인)$/;
/** 대리, 사원, 과장: a post written after a name. */
const POST_AFTER_NAME = /^(?:사원|인턴|대리|과장|차장|부장|팀장|실장|점장|주임|선임|책임|수석|조교|교사|강사|코치|기사|매니저|일병|상병|병장|이병|하사|중사|상사|순경|경장|경사)(?:님)?$/;
/** 방기준, 구본아, 문겨레: a surname and two more syllables that are no word all together, though the last two may be. */
const surnameThen = (word: string, beside = false) =>
  isHangul(word) && word.length === 3 && SURNAMES.has(word[0]) && !isWord(word) && !isListedNoun(word) && (!looksVerbal(word) || /[아어]$/.test(word)) && !isVerbStem(word.slice(0, 2)) && !isPredicateStem(word.slice(0, 2)) && personKind(word) === null &&
  !/[팀부과실처국반조층점동사소원단회급측당들쪽씨님내끼리서만씩째분]$/.test(word) && !(/[한된던는할될은]$/.test(word) && (isListedNoun(word.slice(0, 2)) || isWord(word.slice(0, 2)))) && (isListedNoun(word.slice(1)) || Array.from(word.slice(1))[beside ? "some" : "every"]((c) => NAME_SYLLABLES.has(c)));
/** 어르신, 코치, 병장, 선생님: what stands right after someone's whole name. */
const TITLE_AFTER_WHOLE = /^(?:어르신|할머니|할아버지|선생|여사|학생|환자|환자분|목수|코치|감독|관장|사범|회장|총무|원장|사장|대표|이사|상무|전무|병장|상병|일병|이병|하사|중사|상사|소위|중위|대위|기사|간호사|의사|교수|강사|조교|팀장|과장|부장|차장|대리|주임|실장|점장|매니저|반장|조장|주장|형|누나|언니|오빠|이모|삼촌|씨)(?:님)?$/;
/** 국판돌, 하지람, 피건호, 장보늬: a surname, be it a rare one, and two syllables, no word of any list; read only beside what someone is. */
const unlistedWhole = (word: string, context: MentionContext) =>
  /^[가-힣]{3}$/.test(word) && ANY_SURNAME.has(word[0]) && wordClass(word, context.unlistedNames) === "unknown" && !isWord(word) && !isListedNoun(word) && personKind(word) === null && !/[한된던는할될은쪽측팀부과실반번째님씨]$/.test(word) && !/(?:하고|하며|하지|지만|면서|니까|어서|아서)$/.test(word) && !verbGoesOn(word) && !isOfVerb(word) &&
  // 오전조 선생님, 야간조 선생님: those who work together.
  !(/[조층국처점동소단]$/.test(word) && isListedNoun(word.slice(0, 2)));
/** 기다린, 데려올: a verb before a noun. */
function isOfVerb(word: string): boolean {
  const last = decompose(word.at(-1)!);
  if (!last || !/^[ㄴㄹㅁ]$/.test(last.final)) return false;
  const stem = word.slice(0, -1) + compose(last.initial, last.vowel);
  return isVerbStem(stem) || isPredicateStem(stem);
}
function nameAfterRole(next: Eojeol): boolean {
  const word = next.josa && !isWord(next.text) ? next.stem : next.text;
  if (!isHangul(word) || word.length < 2 || word.length > 3) return false;
  if (ROLE_NOUNS.has(word) || GENERIC_PERSON.has(word) || PRONOUNS.has(word) || POINTING.has(word) || STAND_ALONE.has(word) || OPENERS.has(word)) return false;
  if (looksVerbal(word) || isVerbalWord(word) || isRelationWord(word)) return false;
  const kind = wordClass(word);
  // 상우 is a name of the lists though 상우다 could be a stem.
  if (/^(?:listed|known|widely|shared)$/.test(kind)) return true;
  return /^(?:unknown|wordlike)$/.test(kind) && !isPredicateStem(word) && nameShape(word) >= NAME_THRESHOLDS.act;
}
/**
 * 주간회의 – 차장 형석, 제 보고서를 던짐 · 팀장 김민수, 회의 중 고함: the post someone holds, then their name and a comma
 * before what they did, as a line of a record names who did it. The post opens its line, or follows a heading set off by
 * a dash, a colon or a bracket. Not 차장 회의, 보고서 검토 or 팀장 오늘, 또 야근: a word of the dictionary, or when.
 */
/** 담당, 작성자, 서기: who a line of minutes or a report puts down for a task (안건 2 - 담당 해솔, 견적 공유하기로 함). */
const RECORD_POST = new Set("담당 담당자 책임 책임자 발표 발표자 작성 작성자 진행 진행자 사회 사회자 총무 서기 간사 회계 주무관 담당관".split(" "));
function postNamed(tokens: Eojeol[], at: number, sentence: string): boolean {
  const token = tokens[at], post = tokens[at - 1];
  if (!post || post.josa || token.josa || !(bareRole(post.text) || RECORD_POST.has(post.text)) || isRelationWord(post.text)) return false;
  if (!/^\s+$/.test(sentence.slice(post.end, token.start)) || !/^\s*,/.test(sentence.slice(token.end))) return false;
  if (!nameAfterRole(token) && !looksLikeName(token.text)) return false;
  if (at < 2) return true;
  const lead = sentence.slice(tokens[at - 2].end, post.start);
  return /[–—:：\]\)】>]\s*$|\s-\s*$|\n\s*$/.test(lead) || (at === 2 && !tokens[0].josa && (OPENERS.has(tokens[0].text) || JAMO_RUN.test(tokens[0].text) || PICTURES.test(tokens[0].text)));
}
/** 앞에선, 앞에서만, 앞에서는: in front of someone. */
const IN_FRONT = /^앞(?:에서|에선|에서는|에서만|에서도)$/;
/**
 * 성재 앞에선 베프인 척 뒤에선 다 fake임, 로하 앞에서만 착한 척함: in front of someone, before putting on a face for them or
 * against what is done behind their back. Not 학교 앞에서 만나: a word of the lists is a place.
 */
function inFrontOf(tokens: Eojeol[], at: number): boolean {
  const token = tokens[at], next = tokens[at + 1];
  if (token.josa || !next || !IN_FRONT.test(next.text) || !isHangul(token.text) || token.text.length !== 2) return false;
  return tokens.slice(at + 2, at + 7).some((after) => /^척/.test(after.text) || /^체(?:하|함|해|했)/.test(after.text) || /^뒤(?:에서|에선|에서는)$/.test(after.text));
}
/** 받는분, 입금자, 예금주: who a transfer goes to or comes from, as a bank record labels them. */
const PAYEE_LABEL = new Set(
  "받는분 보낸분 보내는분 받는사람 보낸사람 보내는사람 받는이 보낸이 입금자 입금자명 출금자 송금인 송금자 수취인 수취인명 예금주 예금주명 입금인 의뢰인 수신인 발신인".split(" "),
);
/** 입금, 출금, 이체, 송금: what a line of a bank record notes. */
const TRANSFER_WORD = /^(?:입금|출금|이체|송금|계좌이체|자동이체|입금됨|출금됨|이체됨|송금됨|입금완료|이체완료|송금완료)$/;
/** 50,000원, 3만, 20만원, 35,000: an amount of money. */
const MONEY = /^(?:\d[\d,.]*(?:원|만원|천원|만|천|억)|\d{1,3}(?:,\d{3})+|[일이삼사오육칠팔구십백천만억]+원)$/;
/** 2회, 3번, 10만, 원만, 안: how many times or how much, between a name and what a ledger notes of them. */
const COUNT_OR_MONEY = /^(?:\d+(?:회|번|개월|달|차|번째)|\d[\d,.]*(?:원|만원|천원|만|천)?(?:만|씩)?|원만|원씩|원|만원|안|못|또|아직|아직도)$/;
/** 완납, 미납, 연체, 냄: what a ledger notes of who paid. */
const PAID_STATUS = /^(?:완납|미납|납부|납입|미입금|입금완료|연체|체납|미지급|환불|냄|냈음|냈어|냈다|냈어요|안냄|못냄|보냄|보냈음|갚음|갚았음|안갚음)$/;
/** 용돈, 학원비, 병원비: money spent on someone, which a ledger notes by their name. */
const SPENT_ON = new Set(
  ("용돈 학원비 과외비 레슨비 수강료 교재비 급식비 등록금 학비 교육비 생활비 양육비 병원비 치료비 수술비 입원비 간병비 약값 " +
    "세뱃돈 축의금 부의금 조의금 곗돈 회비 월급 알바비 폰값 폰요금 휴대폰비 통신비 교통비 택시비 밥값 식비").split(" "),
);
/** 용돈, 생활비, 병원비: money a person is given or spends to live, said after whose it is. Not 학원비 or 레슨비, which follow
 * what is learned (수영 학원비). */
const SPENT_BY_PERSON = new Set("용돈 생활비 양육비 병원비 치료비 수술비 입원비 간병비 약값 세뱃돈 월급 알바비 폰값 폰요금 휴대폰비 통신비 교통비 밥값 식비 급식비 등록금 학비".split(" "));
/** 신한, 국민, 하나: banks, which a bank record names where a payee stands. */
const BANKS = new Set("신한 국민 하나 우리 농협 기업 카뱅 케뱅 토스 새마을 우체국 수협 신협 씨티 대구 부산 경남 광주 전북 제주".split(" "));
/** Where an item of a ledger starts: the sentence, a heading's dash or colon, a comma, a slash or a quotation mark. */
const itemStarts = (tokens: Eojeol[], at: number, sentence: string) =>
  at === 0 || !!tokens[at].opensQuote || /^[/|–—\-:：·•]+$/.test(tokens[at - 1].text) ||
  /[:：/,，–—\]\)]\s*$|\s-\s*$|\n\s*$/.test(sentence.slice(tokens[at - 1].end, tokens[at].start));
/**
 * [입금] 해솔 50,000원, 출금 120,000원 받는분 로하, 회비 입금 채율 30,000, 곗돈 장부 – 로하 완납, 해솔 2회 미납, 채율
 * 10만 원만 냄, 가계부: 이레 영어 학원비 25만: a line of a bank record or a ledger names who paid, was paid or had money
 * spent on them, bare. The word given back is the name, or null. Not [입금] 급여 2,500,000원, 받는분 관리사무소 or
 * 신한 50,000원: a word of the dictionary, a shop or a bank.
 */
function ledgerName(tokens: Eojeol[], at: number, sentence: string): { name: string; labelled: boolean; spent: boolean; kinSpent?: boolean } | null {
  const token = tokens[at];
  const name = token.josa === "이" && token.stem.length === 1 ? token.text : token.josa ? "" : token.text;
  if (!isHangul(name) || name.length < 2 || name.length > 4 || BANKS.has(name) || !nameLike(name)) return null;
  const before = tokens[at - 1], after = tokens[at + 1];
  const close = (a: Eojeol, b: Eojeol) => /^\s*[:：]?\s*$/.test(sentence.slice(a.end, b.start));
  // 받는분 로하, 받는 분: 해솔, 예금주 채율
  if (before && !before.josa && close(before, token) &&
    (PAYEE_LABEL.has(before.text) || (/^(?:분|사람|이)$/.test(before.text) && /^(?:받는|보낸|보내는|받을|보낼)$/.test(tokens[at - 2]?.text ?? ""))))
    return { name, labelled: true, spent: false };
  // [입금] 해솔 50,000원, 회비 입금 채율 30,000 · 해솔 50,000원 입금
  // 로하 5만 원 입금: 원 written apart from the sum.
  const afterSum = tokens[at + 2]?.text === "원" ? tokens[at + 3] : tokens[at + 2];
  if (after && MONEY.test(after.text) && ((before && !before.josa && TRANSFER_WORD.test(before.text)) || TRANSFER_WORD.test(afterSum?.text ?? "")))
    return { name, labelled: false, spent: false };
  if (!itemStarts(tokens, at, sentence) && !(before && !before.josa && isRelationWord(before.text) && itemStarts(tokens, at - 1, sentence))) return null;
  // 로하 완납, 해솔 2회 미납, 채율 10만 원만 냄: what the ledger notes, closing the item.
  let next = at + 1;
  while (next < tokens.length && next <= at + 3 && COUNT_OR_MONEY.test(tokens[next].text)) next++;
  const status = tokens[next];
  if (status && PAID_STATUS.test(status.text) && (!tokens[next + 1] || /[,，/.;]/.test(sentence.slice(status.end, tokens[next + 1].start))))
    return { name, labelled: false, spent: false };
  // 이레 영어 학원비 25만, 동생 로하 용돈 10만, '채율 용돈'이라는 이름으로 20만 원씩: money spent on them, and how much.
  for (let k = at + 1; k <= at + 2 && k < tokens.length; k++) {
    if (SPENT_ON.has(tokens[k].stem) && tokens.slice(k + 1, k + 4).some((later) => MONEY.test(later.text)))
      // 동생 지혜 생활비 20만: after a word for kin, the money the one named lives on.
      return { name, labelled: false, spent: true, kinSpent: k === at + 1 && SPENT_BY_PERSON.has(tokens[k].stem) && !!before && !before.josa && isRelationWord(before.text) };
    if (tokens[k].josa) break;
  }
  return null;
}
/** →, ➡️, ↔: an arrow written as a word of its own between two of a chain. */
const ARROW_WORD = /^(?:[→←↔⇒⇔⟶⟵⟷➔➜➝➞⇨⇦]|[➡⬅↔]\uFE0F?)$/;
/** -> or => between two words, which the words themselves do not keep. */
const ARROW_GAP = /^\s*(?:->|=>|<-|[→←↔⇒⇔⟶⟵⟷➔➜➝➞]|[➡⬅↔]\uFE0F?)\s*$/;
/** 다시 건우, 내 전남친: what may come before the one a link of a chain names. */
const BEFORE_LINK = /^(?:다시|또|결국|최종|마지막|그리고|내|제|우리|저희)$/;
/** 셋이, 둘 다, 세 명: how many people the chain before it links. */
const COUNTED_AFTER = /^(?:둘|셋|넷|다섯|여섯)(?:이|이서|은|이랑|다|도)?$|^\d명(?:이|은|이서|이랑)?$|^(?:두|세|네|다섯)명(?:이|은|이서)?$/;
/** 라인, 서열, 무리: words for how people stand to each other, before the chain that shows it. */
const PEOPLE_ORDER = new Set("라인 서열 무리 일당 패거리 관계 관계도 삼각관계 순서 계보".split(" "));
type Chain = { heads: number[]; cued: boolean };
const CHAINS = new WeakMap<Eojeol[], Map<number, Chain>>();
/**
 * 나 → 건우 → 시현 → 다시 건우, 시윤 ➡️ 하엘 ➡️ 내 전남친, 얘네 라인 다현 ↔ 지율 ↔ 윤아 셋이, 민찬→나 5만: the words a
 * chain of arrows links, by the word that names each link, and whether the chain is of people: the speaker or a word
 * for a person is a link of it, a count of people follows it or a word for how people stand comes before it. Not
 * 서울 → 부산 → 대전 or 카톡 ➡️ 인스타.
 */
function arrowChains(tokens: Eojeol[], sentence: string): Map<number, Chain> {
  const cached = CHAINS.get(tokens);
  if (cached) return cached;
  const chains = new Map<number, Chain>();
  // The arrows: after the word at k, the next link starts at the index given.
  const after = new Map<number, number>();
  for (let k = 0; k + 1 < tokens.length; k++) {
    if (ARROW_WORD.test(tokens[k].text) || ARROW_WORD.test(tokens[k + 1].text) && !tokens[k + 2]) continue;
    if (ARROW_WORD.test(tokens[k + 1].text)) after.set(k, k + 2);
    else if (ARROW_GAP.test(sentence.slice(tokens[k].end, tokens[k + 1].start))) after.set(k, k + 1);
  }
  const headOf = (start: number) => (BEFORE_LINK.test(tokens[start]?.text ?? "") && tokens[start + 1] && !tokens[start].josa ? start + 1 : start);
  const seen = new Set<number>();
  for (const [first] of after) {
    if (seen.has(first)) continue;
    // The first link is the word right before the first arrow (내 전남친 → …: past 내).
    const heads = [first];
    const words = [first];
    if (first > 0 && BEFORE_LINK.test(tokens[first - 1].text) && !tokens[first - 1].josa) words.push(first - 1);
    // Each link after an arrow is named by its first word, past 다시 or 내; the next arrow, if any, follows that word.
    for (let at = first; after.has(at) && !seen.has(at); ) {
      seen.add(at);
      const start = after.get(at)!;
      const head = headOf(start);
      heads.push(head);
      words.push(start, head);
      at = head;
    }
    const last = heads[heads.length - 1];
    const person = (k: number) => FIRST_PERSON.has(tokens[k].stem) || FIRST_PERSON.has(tokens[k].text) || ROLE_NOUNS.has(tokens[k].stem) || GENERIC_PERSON.has(tokens[k].stem) || isRelationWord(tokens[k].stem);
    const cued =
      words.some(person) ||
      COUNTED_AFTER.test(tokens[last + 1]?.text ?? "") || (/^(?:둘|셋|넷|두|세|네)$/.test(tokens[last + 1]?.text ?? "") && /^(?:다|명)/.test(tokens[last + 2]?.text ?? "")) ||
      (first > 0 && PEOPLE_ORDER.has(tokens[first - 1].stem)) || (first > 1 && PEOPLE_ORDER.has(tokens[first - 2].stem) && !tokens[first - 1].josa);
    const chain = { heads, cued };
    for (const head of heads) chains.set(head, chain);
  }
  // 멤버 추가된 순서 1) 아린 2) 나 3) 세아: a numbered list is a chain too, of the words right after its numbers.
  const marks = tokens.map((token, k) => (listMark(token, sentence) && !!tokens[k + 1] && !chains.has(k + 1) ? k : -1)).filter((k) => k >= 0);
  if (marks.length >= 2) {
    const heads = marks.map((k) => headOf(k + 1));
    const words = marks.flatMap((k) => [k + 1, headOf(k + 1)]);
    const person = (k: number) => FIRST_PERSON.has(tokens[k].stem) || FIRST_PERSON.has(tokens[k].text) || ROLE_NOUNS.has(tokens[k].stem) || GENERIC_PERSON.has(tokens[k].stem);
    const lead = tokens.slice(Math.max(0, marks[0] - 3), marks[0]);
    const cued = words.some(person) || lead.some((before) => PEOPLE_ORDER.has(before.stem) || /^(?:멤버|명단|참석자|가해자|피해자|목격자|증인)/.test(before.stem));
    const chain = { heads, cued };
    for (const head of heads) if (!chains.has(head)) chains.set(head, chain);
  }
  CHAINS.set(tokens, chains);
  return chains;
}
/** 그다음, 다음엔, 마지막으로: the next one of a sequence. */
const NEXT_IN_LINE = /^(?:그다음|그다음엔|그다음은|그담|그담엔|다음|다음엔|다음은|다음으로|그리고|마지막|마지막엔|마지막은|마지막으로|두번째|세번째|두번째는|세번째는|두번째로|세번째로)$/;
/**
 * 사진 처음 받은 애 로하, 그다음 해솔, 그다음 단톡: after 그다음 opening an item of the sentence, a bare word that closes
 * the item is the next one of a sequence whose first, before it, is someone. Not 처음엔 학교, 그다음 학원.
 */
/** 지분, 비율, 과실: a word for how a whole is split among people, before the shares it lists. */
const SHARE_HEAD = new Set("지분 지분율 비율 과실 과실비율 책임 잘못 몫 분배 배분 정산 점유율 참여율 기여 기여도 비중 할당".split(" "));
/** 70%, 25프로, 30퍼: a share, as a percentage. */
const SHARE = /^\d+(?:\.\d+)?(?:%|프로|퍼|퍼센트)$/;
const SHARES = new WeakMap<Eojeol[], Set<number>>();
/**
 * 단톡 지분 로하 70% 해솔 25% 나머지 5%, 과실 비율은 로하 7 대 해솔 3, 기여도: 로하 40%, 해솔 35%, 나 25%: after a
 * word for how a whole is split, the bare words each share follows, two or more of them. Not 국어 70% 수학 30%, where
 * no such word comes first.
 */
function sharedOut(tokens: Eojeol[]): Set<number> {
  const cached = SHARES.get(tokens);
  if (cached) return cached;
  const named = new Set<number>();
  const head = tokens.findIndex((token) => SHARE_HEAD.has(token.stem));
  if (head >= 0) {
    const found: number[] = [];
    let shares = 0;
    for (let k = head + 1; k + 1 < tokens.length; ) {
      const word = tokens[k], share = tokens[k + 1];
      const counted = SHARE.test(share.text) || (/^\d+$/.test(share.text) && tokens[k + 2]?.text === "대") || (/^\d+/.test(share.text) && tokens[k - 1]?.text === "대");
      if (!word.josa && isHangul(word.text) && counted) {
        shares++;
        if (word.text.length >= 2 && word.text.length <= 4 && word.text !== "나머지" && !FIRST_PERSON.has(word.text)) found.push(k);
        k += tokens[k + 2]?.text === "대" ? 3 : 2;
        continue;
      }
      if (found.length || shares) break;
      k++;
    }
    if (shares >= 2) for (const k of found) named.add(k);
  }
  SHARES.set(tokens, named);
  return named;
}
function nextInLine(tokens: Eojeol[], at: number, sentence: string, isSomeone: (index: number) => boolean): boolean {
  const token = tokens[at], lead = tokens[at - 1], next = tokens[at + 1];
  if (token.josa || !lead || lead.josa && !NEXT_IN_LINE.test(lead.text) || !NEXT_IN_LINE.test(lead.text)) return false;
  // 그 다음 해솔: 다음 written apart from 그.
  const opener = /^다음/.test(lead.text) && tokens[at - 2]?.text === "그" ? at - 2 : at - 1;
  if (opener > 0 && !/[,，/;]/.test(sentence.slice(tokens[opener - 1].end, tokens[opener].start)) && !/^[/|–—\-]+$/.test(tokens[opener - 1].text)) return false;
  if (next && !/[,，.;!?…]/.test(sentence.slice(token.end, next.start)) && !/^[ㄱ-ㅎㅏ-ㅣ]+$/.test(next.text)) return false;
  for (let k = 0; k < opener; k++) if (isSomeone(k)) return true;
  return false;
}
/** 엄마 아빠, 할머니 할아버지, 팀장 과장: two of one kind, named side by side as a pair (엄마 아빠 또 싸움). */
const PAIRED_ROLES = [
  "엄마 아빠 어머니 아버지 어머님 아버님",
  "할머니 할아버지",
  "시어머니 시아버지 시엄마 시아빠 장인 장모 장인어른 장모님",
  "형 누나 언니 오빠",
  "팀장 부장 과장 차장 실장 사장 대표 본부장 센터장 점장 매니저 상무 전무",
].map((group) => new Set(group.split(" ")));
const pairedRole = (word: string): string | null =>
  PAIRED_ROLES.some((group) => group.has(word)) ? word
  : word.length > 2 && word.endsWith("님") && PAIRED_ROLES.some((group) => group.has(word.slice(0, -1))) ? word.slice(0, -1)
  : null;
/** 엄마 아빠, 부장님 과장님: not 엄마 친구 or 친구 엄마, whose friend or mother it is. */
function pairedRoles(first: string, second: string): boolean {
  const one = pairedRole(first), other = pairedRole(second);
  return !!one && !!other && one !== other && PAIRED_ROLES.some((group) => group.has(one) && group.has(other));
}
/**
 * 엄마 아빠 또 싸움, 엄마 아빠가 또 싸웠어요: the first of a pair named bare before the second, which opens the message
 * and acts. It is with the second, as 엄마랑 is in 엄마랑 아빠가 싸웠어요.
 */
function pairedRoleFirst(tokens: Eojeol[], at: number, sentence: string, isPerson: (index: number) => boolean): boolean {
  const token = tokens[at], second = tokens[at + 1];
  if (!second || token.josa || !pairedRoles(token.text, second.stem) || !/^\s+$/.test(sentence.slice(token.end, second.start))) return false;
  if (!second.josa) return bareRoleOpens(tokens, at + 1, sentence, isPerson) >= 0;
  if (!/^(?:가|이|은|는|도)$/.test(second.josa) || at > 2) return false;
  for (let index = 0; index < at; index++)
    if (tokens[index].josa || (!OPENERS.has(tokens[index].text) && !OUR.has(tokens[index].text) && !JAMO_RUN.test(tokens[index].text) && !PICTURES.test(tokens[index].text)))
      return false;
  return actsAsSubject(tokens, at + 1, isPerson);
}
/** 단톡, 학교, 회사: where someone belongs or posts, said bare between who and what they did (해솔 단톡 강퇴당함). */
const WHERE_ONE_BELONGS = new Set("단톡 단톡방 톡방 반톡 카톡방 단체방 단체톡 학교 학원 회사 반 동아리 팀 모임 카페 인스타 학과 교회 알바 수업 회의".split(" "));
/** 성수, 수지, 서현: given names of the hand list that are as well places people go to (성수동, 수지구, 서현동). */
const PLACES_TOO = new Set("성수 수지 서현 정자 영남 영광 영주 진주 경주".split(" "));
/** 갔다가, 가서, 왔어, 간다는 얘기: going to a place or coming from it. Not 온다는: who is said to come is a person (수지 온다는데). */
const GOING = /^(?:갔|가서|감$|가고|가는|가려|간다는|와서|왔|옴$|오고|오는|들렀|들러|다녀)/;
/** 성수 갔다가: a bare word that is a place as well as a name, right before going there, is where someone went. */
const placeGoneTo = (tokens: Eojeol[], at: number) => PLACES_TOO.has(tokens[at].text) && GOING.test(tokens[at + 1]?.text ?? "");
const JAMO_RUN = /^[ㄱ-ㅎㅏ-ㅣ]+$/;
/** 학교에서, 반톡에, 시간마다, 아침부터: the particles of where and when something happened. */
const SETTING = /^(?:에|에서|에선|에서는|에서도|에는|엔|에도|마다|부터|까지|에다|에다가)$/;
/** 오늘도, 어제는: a time with a particle that hides the case. */
const TIME_HIDDEN = /^(?:도|은|는)$/;
/** 때, 뒤, 후, 다음, 동안: the time a clause or a noun before it says (갈 때, 끝난 뒤, 수업 때). */
const WHEN = new Set("때 뒤 후 다음 동안 무렵 즈음 직후 직전".split(" "));
/**
 * 아까 매점 앞에서 로하 봤는데, 회사에서 오늘도 해솔 내 자리 와서, 끝나고 나오는데 편의점 앞에 라온 서 있었어요: the
 * particle after the one a clause is about is left out after where and when it happened as well, and where a clause
 * starts after another. Only a word of two syllables with nothing before it in its clause but a time, a place, an
 * adverb or a word that opens talk, and before a word it cannot make one noun with. A word that opens the message is
 * opensMessage's.
 */
function opensClause(tokens: Eojeol[], at: number, sentence = ""): boolean {
  const token = tokens[at], next = tokens[at + 1];
  // 복도에 로하들 쫙 깔려 있어서: a name with 들, the crowd that goes with someone, before they gather.
  const crowd = /^[가-힣]{2}이?들$/.test(token.text) && !ROLE_NOUNS.has(token.text.slice(0, -1)) && !GROUP_AFTER_NAME.has(token.text.slice(0, -1)) && GATHERED.test(next?.text ?? "");
  // 다음 날 김민수 또 욕함, 회의 끝나고 박지훈 소리 지름: a full name as well.
  const full = namedInFull(token.text);
  if (!next || token.josa || !isHangul(token.text) || (token.text.length !== 2 && !crowd && !full)) return false;
  // 거라고 하니, 보니, 가니: a verb going on to the next clause.
  if (isPredicateStem(token.text) || looksVerbal(token.text) || conjugatedWithNi(token.text) || placeGoneTo(tokens, at)) return false;
  // 로하 결석, 해솔 지각: after a comma a bare word opens a clause of its own, as it opens a message. After a noun the
  // comma sets off as what is spoken of (그 장면, 가희 백미였어요 for 가히 백미), only before what someone did.
  // 체육 시간 정리: 은찬 공 던짐, 유나 지각 / 건우 결석: a colon or a slash sets off what follows as a comma does.
  const fresh = at > 0 && /[,，:：/]/.test(sentence.slice(tokens[at - 1].end, token.start));
  // 동업하던 성호 결국 뒤통수 쳤어, 전학 갔다는 서연 결국 자퇴했어요: the one a verb before describes, or is said about, then,
  // past an adverb or two, what only a person does. After a quoted verb a name that is no word of the dictionary may be
  // followed by anything a clause's own name is (전학 왔다는 서연 만났어요), but not 한다는 시연 또 미뤘어요, the thing.
  const described = at > 0 ? tokens[at - 1] : undefined;
  if (
    !fresh && described && describesNoun(described) && !timeLead(described) && !STAND_ALONE.has(described.text) && !OPENERS.has(described.text) &&
    (/던$/.test(described.text) || isVerbalWord(described.text) || looksVerbal(described.text) || quotedVerb(described.text))
  ) {
    let act = at + 1;
    for (let gap = 0; gap < 2 && tokens[act + 1] && (BEFORE_ACT.test(tokens[act].text) || BEFORE_ACT_NOUN.test(tokens[act].text)); gap++) act++;
    const quoted = !!quotedVerb(described.text);
    if ((act > at + 1 || quoted) && !!tokens[act] &&
      (doneByPerson(tokens[act].text) || MET.test(tokens[act].text) || actWrittenApart(tokens, act) || idiomApart(tokens[act].text, tokens[act + 1]?.text ?? ""))) return true;
    if (!quoted || isDictionaryWord(token.text)) return false;
  }
  const topic = fresh && setOffTopic(tokens[at - 1]);
  const lead = fresh ? { start: at, setting: true } : clauseLead(tokens, at, sentence);
  if (!lead || (!lead.setting && lead.start === 0)) return false;
  const { start } = lead;
  let after = at + 1;
  // 로하 개 짜증남, 해솔 개 양아치임: 개 ("very", as people say it) written apart, like a run of jamo, says nothing itself.
  while (tokens[after + 1] && (JAMO_RUN.test(tokens[after].text) || (tokens[after].text === "개" && isHangul(tokens[after + 1].text)))) after++;
  // 인스타에 릴스 올렸는데, 편의점에서 포카 샀는데: right before a verb that takes a thing, with nothing else taken in the
  // clause, the bare word is what was taken.
  if (THING_TAKEN.test(tokens[after].text) && !tokens.slice(start, at).some((before) => before.role === "object")) return false;
  // 오늘 수업, 로하 또 때림: after a set-off noun, an adverb and then what someone did.
  let act = after;
  while (topic && tokens[act + 1] && BEFORE_ACT.test(tokens[act].text)) act++;
  if (act > after && (doneByPerson(tokens[act].text) || DONE_TO_SOMEONE.test(tokens[act].text) || actWrittenApart(tokens, act))) return true;
  // 어제 지훈 수지 갔다가: who, then where they went, both bare.
  return (!topic && (standsApart(tokens[after]) || placeGoneTo(tokens, after))) || actWrittenApart(tokens, after) || DONE_TO_SOMEONE.test(tokens[after].text) || SEEN.test(tokens[after].text) || sentByMeans(tokens, after) ||
    (STANDING.test(tokens[after].text) && /^있/.test(tokens[after + 1]?.text ?? "")) || actEndAt(sentence, tokens, after) >= 0 || thingThenAct(tokens, after) ||
    // 다 들켰는데도 로하 '난 거기 없었음' 시전 중: words in quotation marks right after the name, then told as said.
    (!!tokens[after].opensQuote && speaksAfter(sentence, tokens[after - 1])) ||
    // 그 시간에 로하 접속 중이었던 거: what someone was in the middle of.
    ongoingAt(tokens, after);
}
/** 그 문제로, 이 일로, 카톡으로: over what, or by what means. */
const overThis = (token: Eojeol) => /^(?:로|으로)$/.test(token.josa) && /^(?:문제|일|건|이유|핑계|전화|카톡|톡|문자|디엠|메일|메시지|영상통화)$/.test(token.stem);
/** 다음 날, 그 뒤로, 사흘 뒤, 얼마 후에, 두 시간 전: when it was, told from something else, with a particle or without. */
const TIME_PHRASE =
  /^(?:(?:그|바로|그 바로) ?)?(?:(?:다음|이튿) ?(?:날|주|달|해|학기)|(?:하루|이틀|사흘|나흘|열흘|보름|며칠|얼마|잠시|조금|한참|일주일|(?:한|두|세|네|몇|\d+) ?(?:일|주|주일|달|개월|시간|분|년|해)) ?(?:뒤|후|전|만)|(?:뒤|후|이후|이래|때|날|일))(?:에|로|으로|부터|에도|엔|에는|로는|부터는|이후|이후로)?$/;
/** How many words from `at` on, up to `end`, make up such a time, or 0. */
function timePhrase(tokens: Eojeol[], at: number, end: number): number {
  for (let words = Math.min(4, end - at); words > 0; words--) {
    const text = tokens.slice(at, at + words).map((token) => token.text).join(" ");
    // Not 때 or 뒤 alone, which follow a verb or a place.
    if (TIME_PHRASE.test(text) && !/^(?:뒤|후|때|날|일)/.test(text)) return words;
  }
  return 0;
}
/** 점심시간, 쉬는 시간, 그날 저녁: a noun of a time. */
const TIME_NOUN = /(?:시간|시각|날|때|무렵|즈음|아침|점심|저녁|오전|오후|새벽|주말|평일|방과후|하교|등교|퇴근|출근)$/;
/**
 * 그 장면, 오늘 수업: a bare noun of the dictionary before a comma, which is no time, no one spoken to, nothing someone
 * did and no shift someone works (로하 오픈조, 해솔 마감조), is what the words after the comma speak of.
 */
function setOffTopic(previous: Eojeol): boolean {
  const word = previous.text;
  // Not 혜성 때림, 예진 망봄: 때림 is the noun of 때리다 as well, but a chat message ends a clause on it.
  return !previous.josa && isHangul(word) && isDictionaryWord(word) && !actNoun(word) && !isVerbalWord(word) && !OPENERS.has(word) && !STAND_ALONE.has(word) &&
    !ROLE_NOUNS.has(word) && !GENERIC_PERSON.has(word) && !GIVEN_NAMES.has(word) && !WHEN.has(word) && !TIME_NOUN.test(word) && !onShift(word);
}
/** 올렸는데, 샀어, 먹음, 숨김: verbs that take a thing, which a bare word right before them is more often than who did it. */
const THING_TAKEN =
  /^(?:올리|올렸|올림|올려|올린|찍었|찍음|찍어|찍은|보냈|보냄|보내|샀|삼$|사서|팔았|팜$|시켰|시킴|먹었|먹음|먹어|마셨|마심|만들|만듦|썼|씀$|그렸|바꿨|바꿈|지웠|지움|삭제|공유|저장|캡처|캡쳐|녹음|녹화|숨겼|숨김|뺏었|뺏음|뺏어|훔쳤|훔침|버렸|버림|잃어버|빌렸|빌림|갚았|갚음|받았|받음|가져갔|가져감|퍼뜨|퍼트|꺼냈|꺼냄|고쳤|고침|켰|껐|열었|닫았|입었|입음|벗었|벗음|읽었|읽음)/;
/**
 * 뺏음, 던졌어, 찢음, 안 갚음, 베낌: what someone does to a thing, by taking, spoiling, hiding or owing it. Not a verb of
 * giving (줌, 빌려줌, 보냄): the bare word before a thing given is more often whom it went to.
 */
const DONE_TO_THING = new RegExp(
  "^(?:" +
    "뺏|빼앗|훔치|훔쳤|훔침|훔쳐|가져가|가져갔|가져감|숨기|숨겼|숨김|숨겨|감추|감췄|감춤|버리|버렸|버림|버려|던지|던졌|던짐|던져|찢|부수|부숴|부쉈|부숨|" +
    "망가뜨|망가트|밟|걷어차|엎|쏟|낙서|뒤지|뒤졌|뒤짐|뒤져|베끼|베꼈|베낌|베껴|만지|만졌|만짐|갚|빌리|빌렸|빌림|빌려(?!주|줬|줌|준|줄|드)|" +
    // 문 잠금, 텀블러 깨놓고, 노트북 떨궈서, 법인카드 긁고 다님, 소파 지져 놨어, 돈 꿔가고: locking, breaking, dropping,
    // running up, scorching and borrowing.
    "잠그|잠갔|잠금|잠가|잠궈|잠궜|깨뜨|깨트|깨놓|깨놨|깨버|깼|깸$|떨구|떨궈|떨궜|떨굼|떨어뜨|떨어트|긁|지져|지졌|지짐|태웠|태움|꿔가|꿔갔|꿔감|꿨|" +
    // 영상 올림, 사진 찍음, 글 퍼뜨림: posting, filming and spreading what someone has or made.
    "올리|올렸|올림|올려|올린|찍었|찍음|찍어|찍은|퍼뜨|퍼트|유포|뿌렸|뿌림|돌렸|돌림|캡처|캡쳐" +
    ")",
);
/** 함, 했어, 해 옴: 하다 after the work someone has to do (숙제 안 함, 과제 안 해 옴). */
const DOING_WORK = /^(?:함|했|해|하|한|할)/;
/** 또, 다, 몰래: words that may stand between a thing and what is done to it. */
const BEFORE_ACT = /^(?:또|다|막|몰래|계속|그냥|진짜|자꾸|맨날|일부러|아직|아직도|끝까지|절대|여태|아예|그대로|통째로|전부|싹)$/;
/**
 * 로하 가방 던짐, 해솔 돈 안 갚음, 로하 숙제 안 함: in a message that leaves its particles out, a bare thing right after a
 * bare word and before what is done to it is what the act was done to, and the bare word who did it. With a particle on
 * the thing (로하 가방을 던졌어) the word is whose it is, and before a verb of giving (로하 돈 줌) whom it went to.
 */
function thingThenAct(tokens: Eojeol[], at: number): boolean {
  let first = at;
  // 은호 새 신발, 보람 내 반찬통, 도윤 우리 집 게임기, 준호 회사 노트북: past what says whose or which thing it is.
  for (let skip = 0; skip < 2 && tokens[first + 1] && !tokens[first].josa && THING_OWNER.has(tokens[first].text) && !THINGS.has(tokens[first].text); skip++) first++;
  const thing = tokens[first];
  // (수행평가 is cut as 수행평 + 가: a thing of the list is whole.)
  if (!thing || !(THINGS.has(thing.text) || (!thing.josa && AMOUNT.test(thing.text))) || (thing.josa && isWord(thing.stem))) return false;
  let next = first + 1;
  // 폰 액정: the part of the thing.
  while (tokens[next + 1] && !tokens[next].josa && THINGS.has(tokens[next].text) && !tokens[next - 1].josa) next++;
  // 돈 또 안 갚음, 돈 세 번째 안 갚음, 반찬통 석 달째: past an adverb or a count. 수행평가 내 거 그대로 베낌, 소파 담뱃불로
  // 지짐, 법인카드 개인 용도로 긁음, 가방 바닥에 던짐: past whose it was, and what with, what for or where.
  for (let span = 0, steps = 0; tokens[next + 1] && steps < 4; next += span, steps++) {
    const word = tokens[next], after = tokens[next + 1];
    span =
      BEFORE_ACT.test(word.text) ? 1
      : countedSpan(tokens, next) ||
        (/^(?:내|제|니|네|걔|쟤|얘)$/.test(word.text) && /^(?:거|꺼|것)$/.test(after.text) ? 2 : 0) ||
        (THROUGH.test(word.josa) && isHangul(word.stem) && !ROLE_NOUNS.has(word.stem) && !GENERIC_PERSON.has(word.stem) && !PRONOUNS.has(word.stem) ? 1 : 0) ||
        (!word.josa && isHangul(word.text) && THROUGH.test(after.josa) && !!tokens[next + 2] && !ROLE_NOUNS.has(word.text) && !GENERIC_PERSON.has(word.text) ? 2 : 0);
    if (!span || !tokens[next + span]) break;
  }
  const denied = !!tokens[next + 1] && /^(?:안|못)$/.test(tokens[next].text);
  if (denied) next++;
  const act = tokens[next];
  if (!act || (act.josa && act.josa !== "요")) return false;
  return (
    DONE_TO_THING.test(act.text) ||
    (/^(?:숙제|과제)$/.test(thing.text) && DOING_WORK.test(act.text)) ||
    // 반찬통 석 달째 안 돌려줌: keeping what is someone else's.
    (denied && /^(?:돌려주|돌려줘|돌려줬|돌려줌|돌려준|돌려줄|반납)/.test(act.text)) ||
    // 폰 액정 박살 내 놓고: an act written as a noun and a verb apart.
    (!act.josa && !!tokens[next + 1] && idiomApart(act.text, tokens[next + 1].text)) ||
    // 곗돈 들고 잠적함, 회비 챙겨서 도망감, 돈 들고 튐, 회비 들고 잠수 탐: carrying it off, as only a person does.
    (CARRYING.test(act.text) &&
      !!tokens[next + 1] &&
      (doneByPerson(tokens[next + 1].text) || RAN_OFF.test(tokens[next + 1].text) || idiomApart(tokens[next + 1].text, tokens[next + 2]?.text ?? "")))
  );
}
/** 떠넘김, 미룸, 맡김, 돌림: handing a thing on to someone. */
const HANDED_ON = /^(?:떠넘기|떠넘겼|떠넘김|떠넘겨|넘기|넘겼|넘김|넘겨|맡기|맡겼|맡김|맡겨|떠맡기|떠맡겼|떠맡김|미루|미뤘|미룸|미뤄|돌리|돌렸|돌림|돌려(?!주|줬|줌|준|줄))/;
/**
 * 수정 나한테 떠넘김, 지원 나 빼고 다 받음: the message ends on a verb that takes a thing, and its clause has nothing taken
 * in it, so a bare word of the dictionary before it is as likely that thing as someone. Not 로하 내 프사 캡처함, where 프사
 * is taken.
 */
function thingLeftOpen(tokens: Eojeol[], at: number): boolean {
  let end = tokens.length - 1;
  while (end > at && !isHangul(tokens[end].text[0] ?? "")) end--;
  const verb = tokens[end];
  if (end <= at || (verb.josa && verb.josa !== "요") || !(THING_TAKEN.test(verb.text) || DONE_TO_THING.test(verb.text) || HANDED_ON.test(verb.text))) return false;
  for (let index = Math.max(at + 1, clauseAround(tokens, end).start); index < end; index++) {
    const word = tokens[index];
    if (word.role === "object") return false;
    if (!word.josa && (THINGS.has(word.text) || (isWord(word.text) && !isAdverbWord(word.text) && !OPENERS.has(word.text) && !BEFORE_ACT.test(word.text) && !PRONOUNS.has(word.text) && !FIRST_PERSON.has(word.text))))
      return false;
  }
  return true;
}
/** 새 신발, 내 반찬통, 우리 집 게임기, 회사 노트북: what says whose or which a thing is, right before it. */
const THING_OWNER = new Set("새 헌 내 제 니 네 우리 저희 걔 쟤 얘 남의 우리집 회사 학교 집 개인 공용 교실 반 동생 엄마 아빠".split(" "));
/** 오만원, 5만원, 삼천 원: an amount of money, what is borrowed and owed as a thing is. */
const AMOUNT = /^(?:\d[\d,]*|[일이삼사오육칠팔구십백천만몇]+)(?:원|만원|천원)$/;
/** 담뱃불로, 용도로, 바닥에, 나한테: what with, what for, where or to whom something was done. */
const THROUGH = /^(?:로|으로|에|에다|에다가|한테|에게)$/;
/**
 * Whether only a time, a place, an adverb or a word that opens talk comes before the word at `at` in its clause; where
 * the clause starts, and whether a time or a place (with its particle) is among them.
 */
function clauseLead(tokens: Eojeol[], at: number, sentence = ""): { start: number; setting: boolean } | null {
  let { start } = clauseAround(tokens, at);
  // 1교시 유나 지각, 3교시 건우 또 땡땡이: a comma, a colon or a slash starts a clause of its own, though no verb ends the
  // one before it.
  if (sentence)
    for (let index = at; index > start; index--)
      if (/[,，:：/;]/.test(sentence.slice(tokens[index - 1].end, tokens[index].start))) {
        start = index;
        break;
      }
  // 연출하는 바인 영상을, 숨겨 놓은 상자: right after a verb in front of the noun it describes, the bare word is that noun.
  // Not after a quoted verb (전학 왔다는 서연 만났어요): what was said is about the one named next.
  if (start === at && at > 0 && describesNoun(tokens[at - 1]) && !quotedVerb(tokens[at - 1].text)) return null;
  let setting = false;
  for (let index = start; index < at; index++) {
    const before = tokens[index], times = timePhrase(tokens, index, at);
    if (times) {
      setting = true;
      index += times - 1;
      continue;
    }
    // 그 시간에 로하 접속 중이었음, 이 자리에서 해솔 또: 그 or 이 bare before a time or a place is "that", not "he".
    const that =
      !before.josa && /^(?:그|이|저)$/.test(before.text) && index + 1 < at &&
      (SETTING.test(tokens[index + 1].josa) || WHEN.has(tokens[index + 1].stem) || TIME_NOUN.test(tokens[index + 1].stem) ||
        // 그 일은 로하 혼자 도맡아 해요: 그 before the thing talked of.
        (index + 2 === at && topicOfThing(tokens[index + 1])) || overThis(tokens[index + 1]));
    if (!that && (ROLE_NOUNS.has(before.stem) || GENERIC_PERSON.has(before.stem) || PRONOUNS.has(before.stem) || POINTING.has(before.stem))) return null;
    // 3교시 건우 또 땡땡이, 아침엔 하은 등교 거부: the time a line of a record notes.
    if (timeLead(before)) {
      setting = true;
      continue;
    }
    // 학교의 복도에서, 회의 때 (cut as 회 + 의): with 의 a word goes with the one after it, as a bare word does.
    if (!before.josa || before.josa === "의") {
      if (!before.josa && (OPENERS.has(before.text) || STAND_ALONE.has(before.text) || JAMO_RUN.test(before.text) || PICTURES.test(before.text))) continue;
      // 매점 앞에서, 하교 시간마다, 팀 회식 여섯 명 중에, 갈 때, 수업 끝난 뒤: bare words that make one place or time with
      // a word further on, which ends the run with the particle of a place or a time, or is 때, 뒤 or 후 itself.
      let end = index + 1;
      while (end < at && (!tokens[end].josa || tokens[end].josa === "의") && !WHEN.has(tokens[end].text) && !(end + 1 === at && SIDE_OF_PLACE.has(tokens[end].text))) end++;
      const ender = tokens[end];
      if (end < at && (SETTING.test(ender.josa) || overThis(ender) || (WHEN.has(ender.stem) && (!ender.josa || SETTING.test(ender.josa) || TIME_HIDDEN.test(ender.josa))))) continue;
      // 그 일은 로하 혼자 도맡아 해요, 돈 관리는 해솔 혼자 함: the thing talked of, then who does it, bare.
      if (end + 1 === at && topicOfThing(ender)) {
        setting = true;
        index = end;
        continue;
      }
      // 학원 차 안 라온 내 머리채 잡아당김, 매점 앞 로하 서 있었음: a noun and the side of it, bare, as a note gives where.
      if (end < at && end + 1 === at && !ender.josa && SIDE_OF_PLACE.has(ender.text) && end > index) {
        setting = true;
        index = end;
        continue;
      }
      // 갈 때 해솔 데리고 갔어요: 때 after the verb that ends the clause before it (index === start > 0).
      if (index > 0 && !before.josa && WHEN.has(before.text)) {
        setting = true;
        continue;
      }
      return null;
    }
    // 그 문제로 김도윤 불러서, 카톡으로 이서연 또 욕함: over what, and by what means.
    if (overThis(before)) {
      setting = true;
      continue;
    }
    if (SETTING.test(before.josa) || (TIME_HIDDEN.test(before.josa) && (STAND_ALONE.has(before.stem) || OPENERS.has(before.stem) || (index > 0 && WHEN.has(before.stem))))) {
      setting = true;
      continue;
    }
    // 숙제는 로하 혼자 했어요: the thing talked of, right before who did it.
    if (index + 1 === at && topicOfThing(before)) {
      setting = true;
      continue;
    }
    return null;
  }
  return { start, setting };
}
/**
 * 이름은, 제목은, 별명은: what something is called. The word after it is the name itself (행사 이름은 다솜 한마당으로,
 * 가게 이름은 해솔 식당으로), not who did what the sentence tells.
 */
const NAMING_WORDS = new Set("이름 제목 명칭 상호 상호명 가게명 팀명 단체명 동아리명 별명 별칭 애칭 닉네임 아이디 계정명 호칭 가명 예명".split(" "));
/** 숙제는, 그 일은, 돈 관리는: a word of the dictionary or an everyday word, with 은 or 는, that is no one. */
function topicOfThing(token: Eojeol): boolean {
  const stem = token.stem;
  if (!/^[은는]$/.test(token.josa) || !isHangul(stem) || stem.length < 1) return false;
  if (ROLE_NOUNS.has(stem) || GENERIC_PERSON.has(stem) || PRONOUNS.has(stem) || POINTING.has(stem) || FIRST_PERSON.has(stem) || isRelationWord(stem)) return false;
  if (NAMING_WORDS.has(stem)) return false;
  return isCommonWord(stem) || isDictionaryWord(stem);
}
/** 안, 앞, 옆: the side of a place, said bare after it (차 안, 매점 앞). */
const SIDE_OF_PLACE = new Set("안 앞 뒤 옆 밖 위 밑 속 근처 쪽 건너편 맞은편 입구 구석".split(" "));
/** 하는, 놓은, 때린, 괴롭히던: a verb in front of the noun it describes. Not 했지만 or 있거든, which go on. */
function describesNoun(token: Eojeol): boolean {
  const text = token.josa === "은" || token.josa === "는" ? token.text : token.josa ? "" : token.text;
  // 정리하면, 보면: the 면 of a condition ends on ㄴ as well, and goes on to a clause of its own.
  if (!text || !isHangul(text) || /(?:든|만|면)$/.test(text)) return false;
  if (token.josa) return looksVerbal(token.stem) || isVerbStem(token.stem);
  return /[는던]$/.test(text) || decompose(text[text.length - 1])?.final === "ㄴ";
}
/** 같이, 서로, 둘이: how two act together. */
const TOGETHER = /^(?:같이|서로|둘이|둘이서|함께|사이좋게)$/;
/**
 * 태오 연서 사귄대, 아까 복도에서 우진 승현 나 째려봄: two bare words side by side that open a clause, before a word
 * neither could make one noun with. Each is read as if the first had 랑 and the second 이/가: two who act together.
 * Both must look like names: not a word of the dictionary or an everyday one (해솔 지각 안 함 is 해솔 and what they
 * did), nor a word that looks little like a name (준우 상메 봤어? is whose status message).
 */
function pairOpens(tokens: Eojeol[], at: number, context: MentionContext): boolean {
  const first = tokens[at], second = tokens[at + 1];
  if (!first || !second || first.josa || second.josa) return false;
  // 로하 인성 쓰레기임: someone and what they are like, not two people.
  if (INNER_TRAIT.has(second.text)) return false;
  for (const word of [first.text, second.text]) {
    const kind = wordClass(word, context.unlistedNames);
    // 현서 동하 또 싸움: a name of the lists, though 동하다 could be a stem. Bare, a stem is no word.
    if (!isHangul(word) || word.length !== 2 || (isPredicateStem(word) && !/^(?:listed|known|widely|shared)$/.test(kind)) || looksVerbal(word) || conjugatedWithNi(word)) return false;
    if (ROLE_NOUNS.has(word) || GENERIC_PERSON.has(word) || PRONOUNS.has(word) || POINTING.has(word) || STAND_ALONE.has(word) || OPENERS.has(word)) return false;
    // 준우 상메 봤어?: whose thing it is, before a word that does not look like a name.
    if (!/^(?:listed|known|widely|shared)$/.test(kind) && !(/^(?:unknown|wordlike)$/.test(kind) && nameShape(word) >= NAME_THRESHOLDS.act)) return false;
  }
  if (!clauseLead(tokens, at)) return false;
  let after = at + 2;
  while (tokens[after + 1] && JAMO_RUN.test(tokens[after].text)) after++;
  const next = tokens[after];
  if (!next || THING_TAKEN.test(next.text) || placeGoneTo(tokens, at + 1)) return false;
  return standsApart(next) || actWrittenApart(tokens, after) || DONE_TO_SOMEONE.test(next.text) || TOGETHER.test(next.text) || /^사이(?:가|는|도|에)?$/.test(next.text) ||
    // 로하 해솔 사귄대: what two people do with each other, in a form the verb lists do not know (사귄대, 만난대).
    (!next.josa && doneWithSomeone(next.text)) ||
    (next.text === "그" && /^(?:둘|셋|두|세)/.test(tokens[after + 1]?.text ?? "")) ||
    // 이현 은재 쌍둥이가, 로하 해솔 두 분이: the two gathered as a group.
    gatheredAt(tokens, after) >= 0;
}
/** 동현이랑 유빈 또 붙었대: a bare word of two syllables right after a word with 랑, 하고 or 와, which opens its clause. */
function joinedBare(tokens: Eojeol[], at: number, context: MentionContext): boolean {
  const token = tokens[at], before = tokens[at - 1];
  if (token.josa || !before || !/^(?:랑|이랑|하고|와|과)$/.test(before.josa) || !isHangul(token.text) || token.text.length !== 2) return false;
  // 현서랑 동하 또 싸움: a name of the lists, though 동하다 could be a stem.
  const stem = isPredicateStem(token.text) && !/^(?:listed|known|widely|shared)$/.test(wordClass(token.text, context.unlistedNames));
  if (stem || looksVerbal(token.text) || conjugatedWithNi(token.text) || STAND_ALONE.has(token.text) || ROLE_NOUNS.has(token.text) || PRONOUNS.has(token.text)) return false;
  // 퇴근하고 성수 간다는 문자를: where someone is going, not who.
  if (placeGoneTo(tokens, at)) return false;
  if (!clauseLead(tokens, at - 1)) return false;
  let after = at + 1;
  while (tokens[after + 1] && JAMO_RUN.test(tokens[after].text)) after++;
  const next = tokens[after];
  return !!next && !THING_TAKEN.test(next.text) && (standsApart(next) || actWrittenApart(tokens, after) || TOGETHER.test(next.text) || (!next.josa && doneWithSomeone(next.text)));
}
/**
 * 영업팀, 인사팀, 3반, 옆 반, 같은 반: the team or the class someone is in, said bare before their name (영업팀 해솔 진짜 일
 * 왜 그렇게 함?, 옆 반 로하 있잖아).
 */
function affiliation(tokens: Eojeol[], at: number): boolean {
  const word = tokens[at]?.text ?? "";
  if (/^[가-힣]{1,4}(?:팀|부서|본부|지점|매장)$/.test(word) || /^[0-9]{1,2}반$/.test(word) || word === "옆반" || word === "같은반" || GATHERING.has(word)) return true;
  return word === "반" && /^(?:옆|다른|우리|저희|같은|[0-9]{1,2})$/.test(tokens[at - 1]?.text ?? "");
}
/** 계모임 영자, 동아리 로하, 학원 해솔: a group or a place people meet in, said bare before someone of it. */
const GATHERING = new Set("계모임 동호회 동아리 모임 학원 교회 성당 직장 알바 알바처 단톡 단톡방 조모임 팀플 스터디 과외 독서실 헬스장 체육관 산악회 조기축구".split(" "));
/** 우리 시우, 저희 로하: how a parent or a sibling speaks of their own. */
const OUR = new Set(["우리", "저희"]);
/**
 * 친구 로하 오늘 학원 안 감, 처남 해솔 또 돈 얘기 꺼냄, 우리 라온 오늘 맞고 왔어요: a bare word right after a word for who
 * someone is (or 우리, as a parent says it), which opens its clause, before a time, an adverb, the speaker or a word with
 * a particle of its own. It is read as if 이/가 followed, with the evidence a subject needs. Not 친구 생파 감 or 동생 수영
 * 다님: right before a verb the bare word may be what the friend does or goes to; nor 친구 생일 or 친구 결혼, words that
 * look little like a name or are everyday words.
 */
function afterRelation(tokens: Eojeol[], at: number, context: MentionContext): boolean {
  const token = tokens[at], relation = tokens[at - 1];
  // 남편 최동욱 또 욕함: with the surname as well.
  const full = namedInFull(token.text);
  if (!relation || relation.josa || token.josa || !isHangul(token.text) || (token.text.length !== 2 && !full)) return false;
  if (!isRelationWord(relation.text) && !OUR.has(relation.text) && !affiliation(tokens, at - 1) && !childsParent(tokens, at - 1)) return false;
  const word = token.text;
  const kind = wordClass(word, context.unlistedNames);
  // 동생 상우: a name of the lists, though 상우다 could be a stem.
  if ((isPredicateStem(word) && !/^(?:listed|known|widely|shared)$/.test(kind)) || looksVerbal(word) || conjugatedWithNi(word) || isRelationWord(word) || placeGoneTo(tokens, at)) return false;
  if (ROLE_NOUNS.has(word) || GENERIC_PERSON.has(word) || PRONOUNS.has(word) || POINTING.has(word) || STAND_ALONE.has(word) || OPENERS.has(word)) return false;
  if (!full && (kind === "everyday" || (/^(?:unknown|wordlike)$/.test(kind) && nameShape(word) < NAME_THRESHOLDS.act))) return false;
  // Before the relation word in its clause: where and when, or words that make one group with it (같은 반 친구, 고등학교
  // 동창). Not someone who acts or is acted on already (엄마가 동생 로하 데리고).
  const { start } = clauseAround(tokens, at);
  for (let index = start; index < at - 1; index++) {
    const before = tokens[index];
    // 남편 친구 상우, 아들 친구 도윤: whose friend it is, bare, right before the word for who they are.
    // 애 아빠 로하: the child whose other parent it is.
    if (index === at - 2 && !before.josa && (ROLE_NOUNS.has(before.stem) || isRelationWord(before.stem) || childsParent(tokens, at - 1))) continue;
    if (ROLE_NOUNS.has(before.stem) || GENERIC_PERSON.has(before.stem) || POINTING.has(before.stem)) return false;
    if (!before.josa || SETTING.test(before.josa) || (TIME_HIDDEN.test(before.josa) && (STAND_ALONE.has(before.stem) || OPENERS.has(before.stem)))) continue;
    return false;
  }
  let after = at + 1;
  while (tokens[after + 1] && JAMO_RUN.test(tokens[after].text)) after++;
  // 아들 영재 보증금 얘기만 나오면 시치미 뗌: past when, to what the clause tells.
  const when = whenClause(tokens, after);
  if (when && tokens[after + when]) {
    after += when;
    if (tokens[after + 1] && BEFORE_ACT_NOUN.test(tokens[after].text)) after++;
  }
  const next = tokens[after];
  if (!next || THING_TAKEN.test(next.text)) return false;
  // 친구 로하 있잖아, 옆 반 해솔 알아?: someone there, or whom the listener may know. Not 친구 릴스 있잖아: a word that looks
  // borrowed is a thing of theirs.
  if (after === at + 1 && THERE_OR_KNOWN.test(next.text)) return !foreignLooking(word);
  // A verb right after it may take the bare word as what is done or gone to; only what is done to a person, or what a
  // person does, says it is the one who acts.
  if (!next.josa && isHangul(next.text) && !STAND_ALONE.has(next.text) && !OPENERS.has(next.text) && !PRONOUNS.has(next.text) && !POINTING.has(next.text) &&
    !BARE_SPEAKER.has(next.text) && !DONE_TO_SOMEONE.test(next.text) && !doneByPerson(next.text) && !actWrittenApart(tokens, after) && !thingThenAct(tokens, after))
    return false;
  return standsApart(next) || actWrittenApart(tokens, after) || DONE_TO_SOMEONE.test(next.text) || BARE_SPEAKER.has(next.text) || thingThenAct(tokens, after);
}
/** 맞지?, 맞아?, 아님?: whether it is that one, asked. */
const WHO_ASKED = /^(?:맞(?:지|죠|아|아요|음|냐|니|나|잖아)|아니(?:야|지|냐|에요|죠)|아님|아냐)$/;
/**
 * 걔 로하 진짜 이상해, 얘 해솔 맞지?, 쟤 민수 또 지각함: a bare word of two syllables right after 걔, 얘 or 쟤 written bare,
 * which the word points at, before an adverb, a time, a word with a particle of its own, what is done to a person or the
 * question whether it is them. Not 걔 학원 감 or 걔 라면 좋아함: right before another verb the bare word may be where the
 * one pointed at goes or what they like; nor 걔 프사 봤어?, where it is theirs.
 */
function afterPointing(sentence: string, tokens: Eojeol[], at: number, context: MentionContext): boolean {
  const token = tokens[at], pointer = tokens[at - 1], next = tokens[at + 1];
  if (!pointer || pointer.josa || !POINTER.has(pointer.text) || token.josa || !next || !isHangul(token.text) || token.text.length !== 2) return false;
  if (!/^\s+$/.test(sentence.slice(pointer.end, token.start))) return false;
  const word = token.text;
  const kind = wordClass(word, context.unlistedNames);
  if (!/^(?:listed|known|widely|unknown)$/.test(kind) || (kind === "unknown" && nameShape(word) < NAME_THRESHOLDS.act)) return false;
  if (isPredicateStem(word) || looksVerbal(word) || conjugatedWithNi(word) || isRelationWord(word) || foreignLooking(word) || isBelonging(token)) return false;
  if (ROLE_NOUNS.has(word) || GENERIC_PERSON.has(word) || PRONOUNS.has(word) || POINTING.has(word) || STAND_ALONE.has(word) || OPENERS.has(word)) return false;
  if (WHO_ASKED.test(next.text)) return true;
  if (!next.josa && isHangul(next.text) && !STAND_ALONE.has(next.text) && !OPENERS.has(next.text) && !PRONOUNS.has(next.text) && !POINTING.has(next.text) &&
    !BARE_SPEAKER.has(next.text) && !DONE_TO_SOMEONE.test(next.text) && !doneByPerson(next.text) && !actWrittenApart(tokens, at + 1) && !thingThenAct(tokens, at + 1))
    return false;
  return standsApart(next) || actWrittenApart(tokens, at + 1) || DONE_TO_SOMEONE.test(next.text) || BARE_SPEAKER.has(next.text) || thingThenAct(tokens, at + 1);
}
/** 맞고, 맞아서, 다쳤어: hit or hurt, as a person is. Not 맞아 or 맞음, which also say that something is right. */
const HURT = /^(?:맞고|맞아서|맞았|다쳤|다침$|다쳐서|다친)/;
/** 서 있었어요, 누워 있음: how someone stood or lay, before 있다. */
const STANDING = /^(?:서|앉아|누워|숨어|기대|붙어|와|나와|들어와|찾아와|남아|쓰러져)$/;
/** 봤는데, 마주쳤어, 만났음: whom the speaker saw or met, which a bare word before it is. */
const SEEN = /^(?:봤|봄$|보자마자|마주쳤|마주침|마주친|마주쳐|만났|만남$|만나서|보면$|봐도$|보니까$|보니$|보기만$|볼$|마주치면$|마주칠$|만나면$|보러$|만나러$)/;
/** 만났어, 마주쳤는데: what one does with a person only, where 봤어 may be a thing seen. */
const MET = /^(?:만나|만났|만난|만남$|마주치|마주쳤|마주친|마주침$)/;
/** 데리러, 데리고, 데려왔어, 모시고: taking someone along or fetching them. Bare before it, a name is the one taken. */
const TAKEN_ALONG = /^(?:데리러|데리고|데려|모시러|모시고|모셔)/;
/** 만나서, 불러서, 밀친: what is done to a person, met, called, pushed or hit. */
const DONE_TO_SOMEONE =
  /^(?:만나|만났|만남|불러|부르|불렀|부름|밀치|밀친|밀쳤|밀침|밀어|밀었|때리|때린|때렸|때림|때려|괴롭|놀리|놀린|놀렸|놀림|따돌|왕따|차단|고소|데려|데리|기다|의심|무시|욕하|욕했|욕함|욕한|협박|폭행|스토킹|쫓아|감싸|편들|도와|도왔|꼬셔|꼬시|혼내|혼냈|혼냄|혼난|째려|노려|건드|만졌|만지|껴안|찾아갔|찾아가|불렀|봤는데|봤어|봤음|봄|보자마자|(?:탈퇴|강퇴|퇴학|전학|정학|자퇴|해고|왕따|퇴장|퇴출)시[키켰킴켜킨])/;
/** 나, 저, 난: the speaker, bare, as the one who does it. */
const BARE_SPEAKER = new Set(["나", "저", "난", "전", "우리", "저희"]);
/**
 * 쌤이 민혁 불러서, 나 그때 서하 밀친 거: a bare word of two syllables right before what is done to a person, after
 * the one who does it (a subject or the speaker, bare). The word is read as a name only with the evidence an object
 * needs (readGivenName).
 */
/** 한 대, 두 대, 몇 대: how many blows, between the one struck and the verb (로하 한 대 쳤어요). */
const BLOWS = /^(?:한|두|세|네|몇|여러|수십|열)$/;
const STRUCK = /^(?:쳤|친|치|때리|때렸|때린|때림|갈기|갈겼|갈긴|맞|박|박았|후려|후려쳤|패|팼|팬|칠|쳐)/;
function objectLeftBare(tokens: Eojeol[], at: number): boolean {
  const token = tokens[at];
  // 제가 해솔 한 대 친 것도 있는데: a count of blows, then the verb, after the one struck.
  const struck = !!tokens[at + 1] && !tokens[at + 1].josa && BLOWS.test(tokens[at + 1].text) && /^대(?:씩|나|를|만|도)?$/.test(tokens[at + 2]?.text ?? "") &&
    STRUCK.test(tokens[at + 3]?.text ?? "");
  const next = struck ? tokens[at + 3] : tokens[at + 1];
  // 애들이 해솔 투명인간 취급해요, 다들 로하 죄인 취급함: the one treated as what only a person is, whoever does it.
  if (isHangul(token.text) && token.text.length === 2 && !!next && !next.josa && TREATED_AS.has(next.text) && /^취급/.test(tokens[at + 2]?.text ?? "")) return true;
  if (!next || !isHangul(token.text) || token.text.length !== 2 || (!struck && !DONE_TO_SOMEONE.test(next.text))) return false;
  for (let index = at - 1; index >= 0; index--) {
    const before = tokens[index];
    if (before.role === "subject" || (!before.josa && BARE_SPEAKER.has(before.text))) return true;
  }
  return false;
}
/**
 * The role of a name 걔 points back at, written bare: whose it is before what a person has or a word that says whose
 * doing it is (로하 걔 때문에), the one something is done to after someone who does it (나 어제 로하 걔 봤어), or else
 * the one who acts.
 */
function pointedRole(tokens: Eojeol[], at: number): Role {
  const next = tokens[at + 1];
  if (owning(next, tokens[at + 2]) || possessing(next) || isBelonging(next)) return "genitive";
  const doer = tokens.slice(0, at - 1).some((token) => token.role === "subject" || (!token.josa && BARE_SPEAKER.has(token.text)));
  return doer && !!next && DONE_TO_SOMEONE.test(next.text) ? "object" : "subject";
}
/** 😤, 🙄: emoji, which open a message as laughter does. */
const PICTURES = /^[\p{Extended_Pictographic}\u200d\ufe0f]+$/u;
/** 시아 없으면, 민수 있어?: whether someone is there. */
const THERE_OR_NOT = /^(?:없|있)(?:으면|으니까|으니|어|었|음|대|냐|니|던데|는데|다|잖)/;
/**
 * 언팔함, 손절각임, 짜증남, 웃김: the verb of a chat message, which ends in the ㅁ that makes it a noun (함, 임, 남, 김), or
 * in 했네 or 하네.
 */
const CHAT_PREDICATE = /^[가-힣]{1,4}(?:했네|하네)$/;
const chatPredicate = (text: string) => CHAT_PREDICATE.test(text) || (/^[가-힣]{2,5}$/.test(text) && closesOn(text, 16 /* ㅁ */));
/** The last syllable of a Hangul word ends in the given final consonant (its index among the 28). */
const closesOn = (text: string, final: number) => {
  const code = text.charCodeAt(text.length - 1) - 0xac00;
  return code >= 0 && code < 11172 && code % 28 === final;
};
/** 개무서움, 개웃기네, 개킹받게: 개 ("very", as people say it) before a word that tells how someone is or what they did. */
const VERY = /^개[가-힣]{1,4}(?:게|네|다|요|어|아|지|냐|노|듯|ㅋ+)$/;
/**
 * 아린이나 해린이한테, 로하나 해솔이가: one name or the other, each as written bare. Not 하나하나, 안 나오나 or 세 시간이나:
 * the word is of two syllables and the one after it takes a case of its own.
 */
function eitherName(tokens: Eojeol[], at: number): boolean {
  const token = tokens[at], next = tokens[at + 1], previous = tokens[at - 1];
  if (/^(?:이나|나)$/.test(token.josa) && token.stem.length === 2 && isHangul(token.stem) && !!next?.role && next.josa !== "의") return true;
  // 김민수나 박지훈이, 이서연이나 언니한테, 김민수 씨나 박지훈 씨가: a full name, before someone else who takes a case.
  const taking = next && !next.josa && SPACED_TITLE.has(tokens[at + 2]?.stem ?? "") ? tokens[at + 2] : next, name = next?.stem.replace(/(?:씨|님)$/, "") ?? "";
  if (/^(?:이나|나)$/.test(token.josa) && !!givenPart(token.stem) && fullName(token.stem) && !!taking?.role && taking.josa !== "의" && (ROLE_NOUNS.has(next!.stem) || (!!givenPart(name) && fullName(name)))) return true;
  // 형준이나 동욱이나 똑같아요, 로하든 해솔이든 상관없어요: each with the particle, before what says it makes no odds.
  const either = (word: Eojeol | undefined) => !!word && /^(?:이나|나|이든|든|이든지|든지)$/.test(word.josa) && word.stem.length === 2 && isHangul(word.stem);
  if (!either(token)) return false;
  return (either(next) && alikeAt(tokens, at + 2)) || (either(previous) && alikeAt(tokens, at + 1));
}
/** 업무, 새벽, 협박: what kind of message it is, said bare before the word for it. */
const MESSAGE_KIND = new Set("업무 새벽 밤 심야 주말 단체 개인 협박 욕 욕설 폭언 사과 항의 독촉 장문 음성 영상 공지 생일 축하 경고 해명 단톡 단톡방 단체방 친구".split(" "));
const MESSAGE_WORD = new Set("카톡 문자 메시지 메세지 톡 전화 연락 디엠 메일 이메일 보이스톡 영통 페메 쪽지 답장 초대 친추".split(" "));
/** 옴, 왔어, 와서: a message that came. */
const CAME = /^(?:옴|왔|와$|와서|와요|온|올|오네|오더라|오던데|오는데|오고)/;
/** 번호, 계정, 폰: by what means a message is sent. */
const MEANS = new Set("번호 전화번호 계정 폰 핸드폰 휴대폰 아이디 부계 부계정 본계 메일 이메일".split(" "));
/** 딴 번호로 또 문자 옴: by what means, then a message that came, from the word at `at` on. */
function sentByMeans(tokens: Eojeol[], at: number): boolean {
  const means = meansSpan(tokens, at);
  if (!means) return false;
  let sent = at + means;
  if (tokens[sent + 1] && BEFORE_ACT_NOUN.test(tokens[sent].text)) sent++;
  return MESSAGE_WORD.has(tokens[sent]?.stem ?? "") && CAME.test(tokens[sent + 1]?.text ?? "");
}
/** 딴 번호로, 다른 계정으로, 부계로: the means a message was sent by. The number of words it takes at `at`, or 0. */
function meansSpan(tokens: Eojeol[], at: number): number {
  const lead = /^(?:딴|다른|새|모르는|자기|지|새로운|가짜)$/.test(tokens[at]?.text ?? "") ? 1 : 0;
  const word = tokens[at + lead];
  return word && /^(?:로|으로)$/.test(word.josa) && MEANS.has(word.stem) ? lead + 1 : 0;
}
/** 롤, 배그: a game, and the name someone plays it under. */
const GAMES = new Set("게임 겜 폰겜 롤 배그 피파 오버워치 메이플 로블록스 마크 스팀".split(" "));
const PLAYED_UNDER = new Set("아이디 아뒤 닉 닉네임 계정 부계 본계 부계정".split(" "));
/**
 * 경민 업무 카톡, 로하 새벽 전화, 해솔 협박 문자: the kind of a message, bare between whose it is and the word for it.
 * 해솔 롤 아이디가, 로하 게임 계정으로: the game, bare before the name someone plays it under.
 */
const messageKindAt = (tokens: Eojeol[], at: number) =>
  !!tokens[at] && !tokens[at].josa && !!tokens[at + 1] &&
  ((MESSAGE_KIND.has(tokens[at].text) && MESSAGE_WORD.has(tokens[at + 1].stem)) || (GAMES.has(tokens[at].text) && PLAYED_UNDER.has(tokens[at + 1].stem)));
/** 똑같아요, 다 마찬가지, 둘 다 상관없어요: what says two are alike, or that it makes no odds which. */
const ALIKE = /^(?:똑같|똑같|마찬가지|비슷|매한가지|도긴개긴|오십보백보|한통속|상관없|상관 없|관계없|거기서|그게|다를)/;
function alikeAt(tokens: Eojeol[], at: number): boolean {
  let k = at;
  while (k < tokens.length && k < at + 2 && /^(?:다|둘|둘다|둘이|모두|전부|진짜|완전|그냥|걍|딱|거의|뭐)$/.test(tokens[k].text)) k++;
  return ALIKE.test(tokens[k]?.text ?? "");
}
/**
 * 저도 루아처럼 당할까 봐, 제가 로하보다: someone the speaker, right beside, is likened to. Not 일본 성우보다 우리나라
 * 성우들. 준우보다 지완이가, 선우처럼 생긴 애가: someone else read as a person right after, or a word for a person said to
 * look like it, as names.ts reads it.
 */
function likenedToSpeaker(tokens: Eojeol[], at: number, isPerson: (index: number) => boolean): boolean {
  // 예린이도 소희 못지않게: written bare before the word that measures, which stands where the particle would.
  const apart = !tokens[at].josa && /^(?:못지않|뺨치|뺨칠)/.test(tokens[at + 1]?.text ?? "") && isHangul(tokens[at].stem) && tokens[at].stem.length <= 3;
  if (!apart && !/^(?:처럼|만큼|보다)(?:은|는|도)?$/.test(tokens[at].josa)) return false;
  const measure = apart ? at + 1 : at;
  for (let index = Math.max(0, at - 2); index < Math.min(tokens.length, measure + 3); index++)
    if (index !== at && FIRST_PERSON.has(tokens[index].stem) && /^(?:도|는|은|가|이|만)$/.test(tokens[index].josa)) return true;
  const next = tokens[measure + 1], previous = tokens[at - 1];
  // 전 담임 로하처럼, 예전 팀장 해솔처럼, 친구 라온만큼: someone named after who they are, written bare right before.
  // Not 엄마 아빠처럼: a word of the dictionary is who someone is, not their name.
  if (
    !apart && previous && !previous.josa && (isRelationWord(previous.text) || ROLE_NOUNS.has(previous.text) || bareRole(previous.text)) &&
    !isDictionaryWord(tokens[at].stem) && !ROLE_NOUNS.has(tokens[at].stem) && !GENERIC_PERSON.has(tokens[at].stem) && isHangul(tokens[at].stem) && tokens[at].stem.length === 2
  )
    return true;
  // 해솔이 로하보다 더 나빠요: someone read as a person right before, measured against it. Not a word of the dictionary
  // (이준 씨는 성우만큼 연기를 잘해서), which is what that person is measured against.
  if (previous && isPerson(at - 1) && /^(?:이|가|은|는|도|만|께서)$/.test(previous.josa) && !isDictionaryWord(tokens[at].stem)) return true;
  // 해솔 말투가 로하보다 험해요, 해솔이 키가 로하보다 커요, 라온 성격이 해솔보다 나아요: what someone has or is like,
  // measured against another's.
  const owner = tokens[at - 2];
  if (
    previous && owner && /^(?:이|가|은|는|도)$/.test(previous.josa) && MEASURED_TRAIT.has(previous.stem) && isPerson(at - 2) &&
    (!owner.josa || /^(?:의|이|가|은|는)$/.test(owner.josa)) && !isDictionaryWord(tokens[at].stem)
  )
    return true;
  return (
    !!next &&
    ((isPerson(measure + 1) && /^(?:이|가|은|는|도|만|께서)$/.test(next.josa)) ||
      (/^(?:생긴|생겼|닮은|닮았|닮아)/.test(next.text) && !next.josa && !!tokens[measure + 2] && GENERIC_PERSON.has(tokens[measure + 2].stem)) ||
      // 로하처럼 착한 애가, 해솔만큼 못된 사람은: what a person is like, said of a person by the measure of the word.
      (LIKE_IN_KIND.test(next.text) && !!tokens[measure + 2] && GENERIC_PERSON.has(tokens[measure + 2].stem.replace(/들$/, ""))) ||
      // 해솔보다 말 험한 사람은 못 봤어, 로하보다 나를 힘들게 한 사람은 없었어: measured against a person a clause right
      // after describes. Not 돈보다 중요한 사람: what is measured is a word of the dictionary.
      (!apart && /^보다/.test(tokens[at].josa) && !isDictionaryWord(tokens[at].stem) && describedPersonAhead(tokens, at)))
  );
}
/** 말 험한 사람은, 나를 힘들게 한 사람이: a word for a person that a clause, a few words after `from`, describes. */
function describedPersonAhead(tokens: Eojeol[], from: number): boolean {
  for (let index = from + 2; index < Math.min(tokens.length, from + 6); index++) {
    const token = tokens[index], before = tokens[index - 1];
    if (!GENERIC_PERSON.has(token.stem.replace(/들$/, "")) || !/^(?:은|는|이|가|도|)$/.test(token.josa)) continue;
    // 만든 사람: the tokenizer may cut 만든 as 만 + 든, and 갚은 as 갚 + 은.
    return (!before.josa || (/^(?:은|는|든)$/.test(before.josa) && before.text.length <= 3)) && isHangul(before.text) && describing(before.text);
  }
  return false;
}
const DOING = /^(?:하(?!고|구)|해|했|할|함|한(?!테))/;
/** Words that stand on their own after a name opening a message, rather than make one word with it. */
const STAND_ALONE = new Set(
  (
    "오늘 어제 그제 내일 아까 방금 지금 요즘 요새 이따 진짜 진짜로 정말 너무 완전 계속 맨날 자꾸 또 왜 갑자기 먼저 다시 이제 벌써 아직 아직도 원래 그냥 걍 막 좀 안 못 걔 얘 쟤 나 저 내 제 " +
    // 로하 엄청 째려봄, 해솔 매일 늦음, 채율 혼자 남음, 로하 잘 지내?: how much, how often, how well, and alone.
    "엄청 되게 겁나 존나 매일 항상 늘 혼자 잘 " +
    // 채율 진심 싫어, 태이 레알 소름: "seriously", as people chat. 해솔 대체 왜 저럼, 로하 갈수록 심해짐: "on earth", and
    // more and more.
    "진심 레알 리얼 대체 도대체 갈수록 점점 날로 요즘따라 은근 은근히 대놓고 또다시 " +
    // 태오 일부러 내 발 걸어서 넘어뜨림, 해솔 몰래 내 폰 봄: on purpose, or behind the speaker's back.
    "일부러 일부로 고의로 몰래 굳이 슬쩍 억지로 함부로 끝까지 " +
    // 로하 저번에도 그랬잖아, 해솔 그때 진짜 무서웠어: when before now (the tokenizer cuts 저번에도 as 저번에 + 도).
    "그때 그땐 저번 저번에 지난번 지난번에 전에 예전에 옛날에 처음에 나중에 요전에 " +
    // 로하 이번에도 잠수탐, 해솔 매번 늦음: this time again, and every time.
    "이번 이번에 요번 요번에 매번 오늘따라 " +
    // 로하 그날 집에 있었대, 해솔 밤새 안 들어옴, 라온 여태 연락 없음: that day, all day or night, and until now.
    "그날 그날따라 하루종일 온종일 종일 밤새 밤새도록 그동안 그새 여태 여태껏 지금껏 평소 평소에 " +
    // 주하 언제 와?, 민수 어디야?: what is asked about someone.
    "언제 어디 어디서 어디야 어디임 어딨어 어딨음 뭐해 뭐함 뭐하냐 뭐래 뭐라고 뭐라함"
  ).split(" "),
);
/** 모여서, 몰려와서, 몰려다님, 뭉쳐 다녀, 떼로: gathering, or going about together. */
const GATHERED = /^(?:모여|모였|모이더니|모이면|모이기만|몰려|뭉쳐|뭉치|떼로|떼지어|우르르|단체로|쫙|좍|깔려|깔렸|깔림|진치|진쳤|진침|둘러싸|에워싸)/;
/** 짜증, 화, 신경질: a feeling 나다 brings on (짜증나, 화나), which the tokenizer cuts as the noun and the particle 나. */
const FEELING_COMES = /^(?:개)?(?:짜증|화|신경질|성질|열불|부아)$/;
/** 짜증나네, 짜증나요, 화나서: the same, with the ending kept on it. */
const FEELING_CAME = /^(?:개)?(?:짜증|화|신경질|성질|열불|부아)(?:나|났|난|날|남)/;
/** 극혐, 꼴불견, 비호감: what the speaker thinks of someone, said bare after them in a chat message. */
const VERDICT = new Set("극혐 개극혐 꼴불견 비호감 노답 밉상 최악 별로 소름 개소름 짜증 개짜증 혐오 노잼 비매너 무개념 개념없음".split(" "));
/** 정떨어져, 정뚝떨, 밥맛없어, 꼴사나워: the same, as a verb. */
const AVERSION = /^(?:정떨어|정뚝떨|밥맛없|밥맛떨어|꼴사나|꼴사납|꼴같잖|꼴값|킹받|열받|빡치|빡쳐|빡쳤|빡침|재수없|역겨|징그러|징그럽|한심|거슬려|거슬리|거슬림)/;
/** 진짜아아, 완전ㅋㅋ: a word drawn out as it is said, or with laughter on it. */
const drawnOut = (text: string) => text.replace(/(?:[아어야]{1,4}|[ㅋㅎㅠㅜ]+)$/, "");
/**
 * After a bare word that opens a message, a word that cannot make one noun with it: a time or an adverb (민수 오늘),
 * a verb (민수 왔어), someone with a particle (민수 나한테, 민수 걔가) or a place or a thing it goes to or takes (민수
 * 학교에, 민수 돈을). Not 바인 영상에는, 재선 군의원인, 박근혜 정부의: there the two words are one noun.
 */
function standsApart(next: Eojeol): boolean {
  // 로아 하느라, 롤 하다가: before 하다 a bare word is what someone does (a game, a sport), not who does it. 민수
  // 하고 is "with 민수", and 민수 한테 a particle written apart.
  if (!next.josa && DOING.test(next.text)) return false;
  // 로하 시키는 대로 (cut as 시키 + 는): a verb of what a person does, before the noun it describes.
  if (/^[은는]$/.test(next.josa) && doneByPerson(next.text)) return true;
  // 로하들 모여서, 해솔이들 몰려다님: a gang gathering or going about together.
  if (!next.josa && GATHERED.test(next.text)) return true;
  // 로하 오픈조, 해솔 마감조임: the shift someone works, in a roster line or a message.
  if (onShift(next.text)) return true;
  // 해솔 짜증나, 채율 화나: a feeling and the 나다 it comes with, cut as a noun and the particle 나.
  if ((next.josa === "나" && FEELING_COMES.test(next.stem)) || FEELING_CAME.test(next.text)) return true;
  // 해솔 꼴불견, 태이 극혐, 채율 정떨어져: what the speaker thinks of someone, as a noun or a verb said bare.
  // 로하 개빡쳐, 해솔 개극혐: with 개 ("very") on it.
  if ((!next.josa || next.josa === "요" || next.josa === "임") && (VERDICT.has(next.stem) || AVERSION.test(next.text) || AVERSION.test(next.text.replace(/^개(?=[가-힣]{2})/, ""))))
    return true;
  // 해솔 끝까지 사과 안 함: a word that stands alone, though the tokenizer cut a particle from it (끝 + 까지).
  if (next.josa && next.text.length > 2 && STAND_ALONE.has(next.text)) return true;
  // 하엘 무서워요: 요 is cut as a particle of its own.
  if (!next.josa || next.josa === "요")
    return STAND_ALONE.has(next.text) || STAND_ALONE.has(drawnOut(next.text)) || (isHangul(next.text) && (isVerbalWord(next.text) || looksVerbal(next.text))) ||
      // 로하 잠수탐, 해솔 사고침: what only a person does, a noun and its verb written as one word.
      idiomJoined(next.text) ||
      // 채아 맞고 넘어짐, 로하 다침: hit or hurt.
      HURT.test(next.text) ||
      ((chatPredicate(next.text) || VERY.test(next.text)) && !isWord(next.text)) || THERE_OR_NOT.test(next.text) ||
      // 로하 착함, 라온 진짜 너무해: how someone treats others, though 착함 is a word of the dictionary too.
      doneByPerson(next.text);
  // 시율 오늘도 지각함, 민수 어제는: a time with a particle that hides the case.
  // 주하 어디야?: a question word with the 야 of the copula.
  if (STAND_ALONE.has(next.stem) && /^(?:도|은|는|만|부터|까지|야)$/.test(next.josa)) return true;
  if (PRONOUNS.has(next.stem) || POINTING.has(next.stem)) return true;
  // 해솔 학교에서도 그래: where, with 도 or 는 as well.
  return /^(?:에|에서|을|를|한테|한텐|에게|에겐|랑|이랑|하고|로|으로|에도|에는|엔|에서도|에서는)$/.test(next.josa) && !ROLE_NOUNS.has(next.stem) && !GENERIC_PERSON.has(next.stem);
}
/**
 * A name that may open a message bare: a given name of the hand list, a name the case knows, or a full name whose
 * given name is one people are listed with. Not 모바일, 소소한, 최우수: a surname-like syllable before name
 * syllables is far more often a word.
 */
/**
 * How much a bare word read as someone has to look like a name: less before what only a person does to the speaker
 * (초아 내 프사 캡처해 감), but not where the word is also a form of a verb (데리고 가서 나를 못 보게 해).
 */
const bareShapeNeeded = (read: GivenName) => (read.by === "speaker" && !conjugatesStem(read.name) ? NAME_THRESHOLDS.evidence : NAME_THRESHOLDS.act);
/** 더 편해짐, 좀 나아짐: words of how much, which an adverb of degree is followed by. */
const DEGREE = new Set(["더", "덜", "좀", "조금", "훨씬", "많이", "약간", "한층", "꽤", "제법"]);
/**
 * 한결 나음, 한결 더 편해짐, 한결 같은 마음, 상호 폭행으로, 상호 간에: right after a name that is also an adverb, what
 * the adverb would go with. A verb or an adjective, a word of how much, or for a name that is an ordinary noun as well
 * (상호), a noun it makes one with. Not 한결 요즘 왜 저럼, 초롱 기다리는데, 한결 나 밀침, 상호 오늘 결석: a time, what
 * is done to a person, or a person leave the word a name.
 */
function adverbGoesWith(word: string, next: Eojeol | undefined): boolean {
  if (!next || !isHangul(next.stem)) return false;
  if (DEGREE.has(next.text)) return true;
  // 한결 같은: 한결같이 written apart.
  if (/^같/.test(next.text) && isWord(word + "같이")) return true;
  if (BARE_SPEAKER.has(next.stem) || FIRST_PERSON.has(next.stem) || PRONOUNS.has(next.stem) || POINTING.has(next.stem) || ROLE_NOUNS.has(next.stem) || GENERIC_PERSON.has(next.stem))
    return false;
  if ((!next.josa && next.stem.length === 1) || isAdverbWord(next.stem) || OPENERS.has(next.stem) || TIME_LEAD.test(next.stem)) return false;
  // Not 상호 휴대폰: a thing someone has.
  if (isWord(next.stem)) return isCommonWord(word) && !THINGS.has(next.stem) && !isBelonging(next);
  return !DONE_TO_SOMEONE.test(next.text) && !SEEN.test(next.text) && !TAKEN_ALONG.test(next.text);
}
/**
 * 이자를, 계약을, 사과를: a noun the bare word before it may say the kind of. Not a thing someone has (가방을), a person,
 * a time or an adverb (오늘, 또), and not a verb (때렸어요), after which the bare word is who acts.
 */
function kindOfNext(next: Eojeol | undefined): boolean {
  if (!next || !isHangul(next.stem) || next.stem.length < 2 || !isWord(next.stem) || isVerbalWord(next.stem)) return false;
  // 재원 상민 내 돈 들고 튐: two names side by side.
  if (GIVEN_NAMES.has(next.stem) || WORD_LIKE_GIVEN_NAMES.has(next.stem)) return false;
  if (BARE_SPEAKER.has(next.stem) || FIRST_PERSON.has(next.stem) || PRONOUNS.has(next.stem) || POINTING.has(next.stem) || ROLE_NOUNS.has(next.stem) || GENERIC_PERSON.has(next.stem))
    return false;
  if (isAdverbWord(next.stem) || OPENERS.has(next.stem) || TIME_LEAD.test(next.stem) || DEGREE.has(next.text)) return false;
  return !THINGS.has(next.stem) && !isBelonging(next);
}
function firmBare(stem: string, context: MentionContext, next?: Eojeol): boolean {
  if (MASKED.test(stem) || isKnownName(stem, context)) return true;
  if (!isHangul(stem)) return false;
  // 한결 나음, 상호 협력: a name of the hand list that is also an adverb needs the sentence to give a person before
  // what the adverb goes with.
  // 지연 이자를, 인수 인계를, 정식 계약을: so a name of the hand list that is also an everyday word, before a noun it says
  // what kind of thing is.
  if (stem.length === 2) return GIVEN_NAMES.has(stem) && !(isAdverbName(stem) && adverbGoesWith(stem, next)) && !(isCommonWord(stem) && kindOfNext(next));
  // 사소한, 소소해: a word and the ending of an adjective, not a surname and a given name.
  if (stem.length === 3 && isWord(stem.slice(0, 2)) && "한해하히".includes(stem[2])) return false;
  return stem.length === 3 && SURNAMES.has(stem[0]) && !isWord(stem) && looksLikeName(stem);
}
/**
 * 민수 등이, 김민수 등을: a word a list is closed on by 등 alone names someone only if it is a name of the hand list or the
 * case, or a surname and a given name people are listed with. Not 가디언 등이, 연혁실 등을: syllables that only look so.
 */
function listedBare(stem: string, context: MentionContext): boolean {
  if (MASKED.test(stem) || isKnownName(stem, context)) return true;
  if (!isHangul(stem)) return false;
  if (stem.length === 2) return GIVEN_NAMES.has(stem);
  return stem.length === 3 && SURNAMES.has(stem[0]) && !isWord(stem) && (GIVEN_NAMES.has(stem.slice(1)) || wordClass(stem.slice(1), context.unlistedNames) === "widely");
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
/** 인간, 자식, 양아치: what people call someone they are angry with, as well as a plain word for a person. */
const POINTED_PERSON = new Set([
  ...GENERIC_PERSON, ..."인간 자식 새끼 녀석 양아치 사기꾼 꼰대 쓰레기 인간쓰레기 미친놈 미친년 진상".split(" "),
  // 라온 그 자슥이, 해솔 그 가시나가, 로하 그 머스마가: the same words in the speech of the provinces, and 넘 typed for 놈.
  ..."자슥 가시나 가스나 머스마 머시마 문디 넘".split(" "),
]);
/**
 * 로하 그 인간이, 해솔 그 자식 때문에, 채율 그 여자가: a name, then 그 and a word for a person that points back at it. The
 * word with the name, or null.
 */
function namedThenPointed(sentence: string, tokens: Eojeol[], at: number, context: MentionContext): { token: Eojeol; tentative: boolean } | null {
  const that = tokens[at - 1], named = tokens[at - 2];
  // 태오 이 인간이: and 이, as one says of someone one is angry with.
  if (!that || !named || that.josa || !/^[그이]$/.test(that.text) || !POINTED_PERSON.has(tokens[at].stem)) return null;
  if (!/^\s+$/.test(sentence.slice(named.end, that.start)) || !/^\s+$/.test(sentence.slice(that.end, tokens[at].start))) return null;
  const text = pointedText(named);
  if (!text || ROLE_NOUNS.has(text) || GENERIC_PERSON.has(text) || PRONOUNS.has(text) || POINTING.has(text) || isPredicateStem(text) || looksVerbal(text)) return null;
  if (pointedName(text, context)) return { token: named, tentative: false };
  // 이레 그 여자가: a word of the dictionary that looks like a name, as a guess.
  return text.length === 2 && wordClass(text, context.unlistedNames) === "dictionary" && nameLike(text) && nameShape(text) >= NAME_THRESHOLDS.act
    ? { token: named, tentative: true }
    : null;
}

/** 첫째, 둘째, 마지막으로: the words that count the points of what is said, as well as children. */
const ORDINAL = /^(?:첫째|둘째|셋째|넷째|다섯째|여섯째|일곱째|여덟째|아홉째|열째|첫번째|두번째|세번째|네번째|다섯번째)$/;
/** 로하 및 해솔이, 로하 & 해솔이: written between two of a list with a space on both sides. */
const AND = /^[및&＆]$/;
/** 김민수 또는 박지훈이, 엄마 아니면 아빠가: written between the two when it was one of them. */
export const OR = /^(?:또는|혹은|아니면)$/;
/** 로하, 해솔 · 로하·해솔 · 로하/해솔 · 로하&해솔: a comma, or a mark written between two words with no space, parts a list. */
const LIST_GAP = /^\s*[,、]\s*$|^[·ㆍ・/&+]$/;
/**
 * 민수, 지훈, 루아가 같이 왔어요: names listed with commas take what the last of them takes. The index of the word
 * that ends the list, or -1.
 */
/** 쌍둥이가, 남매가, 셋이, 걔네가: a word that gathers the people named right before it as one group. */
const GROUPED = /^(?:쌍둥이|남매|형제|자매|커플|부부|둘|셋|넷|다섯|걔네|얘네|쟤네|걔들|얘들|쟤들|이들|그들)$/;
/** 두 분이, 걔네 셋이, 세 명이: how many of them there are, then the group. */
const COUNTING = /^(?:두|세|네|다섯|걔네|얘네|쟤네)$/;
const COUNTED = /^(?:분|명|사람|애|놈|녀석|둘|셋|넷|다섯|쌍둥이|남매|형제|자매)$/;
/**
 * The index of the word that gathers the names before `at` as a group and takes their case (쌍둥이가, 두 분이, 걔네
 * 셋이), or of the group bare, ending the sentence or before what they did (걔네 셋, 걔네 둘 사귄대), or -1.
 */
function gatheredAt(tokens: Eojeol[], at: number): number {
  const first = tokens[at], second = tokens[at + 1];
  const cased = (token: Eojeol) => (!!token.role && token.role !== "genitive" && token.role !== "locative") || AUXILIARY.test(token.josa);
  // 걔네 둘 사귄대, 둘 다 왔어, 쌍둥이 또 싸움: the group bare, then what they did, past a word for how often or all.
  const verbal = (token: Eojeol | undefined) => !!token && (looksVerbal(token.text) || chatPredicate(token.text) || doneWithSomeone(token.text) || DONE_TO_SOMEONE.test(token.text));
  const ends = (index: number) =>
    index === tokens.length - 1 || verbal(tokens[index + 1]) ||
    (!!tokens[index + 1] && /^(?:다|또|맨날|매일|진짜|자꾸|계속|같이|요즘|이제|완전)$/.test(tokens[index + 1].text) && verbal(tokens[index + 2]));
  if (!first) return -1;
  // 쌍둥이 bare is cut as 쌍둥 + 이, as if 이 were its particle.
  if (first.josa && !GROUPED.test(first.text) && GROUPED.test(first.stem)) return cased(first) ? at : -1;
  if (first.josa || !COUNTING.test(first.text) || !second || !COUNTED.test(second.stem)) return GROUPED.test(first.text) && ends(at) ? at : -1;
  return cased(second) || (!second.josa && ends(at + 1)) ? at + 1 : -1;
}
/** 쿵쿵, 쾅쾅, 쿵쾅쿵쾅: a sound written by saying it again. */
const REPEATED_SOUND = /^(?:([가-힣])\1+|([가-힣]{2})\2+)$/;
function listEnd(sentence: string, tokens: Eojeol[], at: number): number {
  // 쿵쿵 소리, 윗집 진우에게: after a sound written twice, what it is the sound of, not the first of a list of people.
  if (at > 0 && !tokens[at - 1].josa && REPEATED_SOUND.test(tokens[at - 1].text) && /^\s+$/.test(sentence.slice(tokens[at - 1].end, tokens[at].start))) return -1;
  // 셋째, 정부는 …, 둘째로, …: opening the sentence, the count of the points of what is said, not a list of people.
  if (at === 0 && ORDINAL.test(tokens[0].text) && !tokens[0].josa && !!tokens[1] && /^\s*[,、]/.test(sentence.slice(tokens[0].end, tokens[1].start))) return -1;
  let parted = false;
  // 민수, 지훈 그리고 서윤이가: once a comma has parted the list, 그리고 alone joins the last of it.
  const commaBefore = at > 0 && LIST_GAP.test(sentence.slice(tokens[at - 1].end, tokens[at].start)) && !tokens[at - 1].josa;
  for (let index = at; index < tokens.length - 1; index++) {
    const gap = sentence.slice(tokens[index].end, tokens[index + 1].start);
    // 강민 선배, 태윤 선배, 서진 선배가: a name and its title are one of the list, once a comma shows there is one.
    if (/^\s+$/.test(gap) && titleWord(tokens[index + 1]) && !titleWord(tokens[index])) {
      const title = tokens[index + 1];
      if (title.josa) return parted && ((title.role && title.role !== "genitive" && title.role !== "locative") || AUXILIARY.test(title.josa)) ? index + 1 : -1;
      continue;
    }
    // 누나 지선, 그리고 막내 하영이가: who the next one is to the others, before their name. 담임 박선영, 교감 김철수 등이:
    // or what they are.
    if (index > at && parted && /^\s+$/.test(gap) && !tokens[index].josa && (isRelationWord(tokens[index].text) || ROLE_NOUNS.has(tokens[index].text))) {
      const next = tokens[index + 1];
      if (next.josa) return (next.role && next.role !== "genitive" && next.role !== "locative") || AUXILIARY.test(next.josa) ? index + 1 : -1;
      continue;
    }
    // 주원 및 다솜은: 및 joins two of a list as a comma does. 서후와 하린, 그리고 지안이가: so does 그리고 after a comma.
    if (AND.test(tokens[index + 1].text) && /^\s+$/.test(gap) && tokens[index + 2] && !AND.test(tokens[index + 2].text[0])) {
      index++;
    } else if (LIST_GAP.test(gap) && /^(?:그리고|또|또는|혹은)$/.test(tokens[index + 1].text) && tokens[index + 2] && /^\s+$/.test(sentence.slice(tokens[index + 1].end, tokens[index + 2].start))) {
      index++;
    } else if (
      // 김민수 그리고 박지훈이, 김민수 아니면 박지훈이: with no comma either, between two full names.
      (parted || commaBefore || (fullName(tokens[index].text) && fullName(tokens[index + 2]?.stem ?? ""))) && /^\s+$/.test(gap) && (tokens[index + 1].text === "그리고" || OR.test(tokens[index + 1].text)) && tokens[index + 2] &&
      /^\s+$/.test(sentence.slice(tokens[index + 1].end, tokens[index + 2].start))
    ) {
      index++;
    } else if (!LIST_GAP.test(gap)) {
      // 현서, 소망, 건우 등이: 등 after the last of a list takes the case of all of them. 건우 등 3명이, 건우 외 두 명에게:
      // so does the count of them.
      if (/^\s+$/.test(gap) && LIST_CLOSE.test(tokens[index + 1].text) && !onTheBack(tokens, index + 1)) return index + 1;
      const total = /^\s+$/.test(gap) && AND_OTHERS.test(tokens[index + 1].text) ? countedAt(tokens, index + 2) : -1;
      if (total >= 0) return total;
      // 채율, 로하, 해솔 걔네 셋이, 로하, 해솔 두 분이: the list gathered as a group, which takes the case of all of them.
      return parted && /^\s+$/.test(gap) ? gatheredAt(tokens, index + 1) : -1;
    }
    parted = true;
    const next = tokens[index + 1];
    // 이달 중순, 이유비씨의 핸드폰을: before 의 or 에 a comma ends a phrase, not a list of people.
    if (next.josa) return (next.role && next.role !== "genitive" && next.role !== "locative") || AUXILIARY.test(next.josa) ? index + 1 : -1;
  }
  return -1;
}
/** 김민수 등 3명, 최유나 외 두 명, 박지훈 포함 총 4명: what stands between whoever is named and how many they are with the others. */
export const AND_OTHERS = /^(?:등|외|포함)$/;
/** 3명이, 두 명에게, 총 2인을: where the count of people that begins at a token ends, or -1. */
export function countedAt(tokens: Eojeol[], at: number): number {
  const from = /^(?:총|모두|전부|도합)$/.test(tokens[at]?.text ?? "") ? at + 1 : at, number = /^(?:\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|여러|몇)/, who = /^(?:명|인|분|사람|놈)$/;
  const word = tokens[from], lead = number.exec(word?.stem ?? "")?.[0];
  if (!lead) return -1;
  return who.test(word.stem.slice(lead.length)) ? from : word.stem === lead && !word.josa && who.test(tokens[from + 1]?.stem ?? "") ? from + 1 : -1;
}
/** 선배, 팀장님, 씨: a title or a word for who someone is, written after a name. */
const titleWord = (token: Eojeol | undefined) =>
  !!token && (ROLE_NOUNS.has(token.stem) || SPACED_TITLE.has(token.stem) || (token.stem.length > 1 && token.stem.endsWith("님") && ROLE_NOUNS.has(token.stem.slice(0, -1))));
/** 등이, 등은, 등을: 등 ("and others") closing a list, with the case of the whole list. Not 등에서 or 등의. */
const LIST_CLOSE = /^등(?:이|은|을|과|도|만|에게|한테|으로부터|이랑)$/;
/** 박지훈이 등을 떠밀었어요, 아이 등을 세게 때렸어요: the back, by what is done to it, and no others. */
export const onTheBack = (tokens: Eojeol[], at: number) =>
  tokens[at]?.text === "등을" && [tokens[at + 1], tokens[at + 2]].some((t, k) => !!t && (k === 0 || !tokens[at + 1].josa || /^(?:손|주먹|발|손바닥|팔꿈치|막대기|책)/.test(tokens[at + 1].stem)) && /^(?:떠?밀|떠?미[는니]|때[리려렸린]|치(?:고|며|면서|는|더|지)|쳤|쳐|친|칩|두[드들]|토닥|긁|찼|차[고며]|찔|쓰다듬|어루만|만[지졌져]|밟|꼬집|툭|퍽|확|탁|세게)/.test(t.text));
/**
 * A list is of people when one of them is read as a person: the last, which takes the case (민수, 지훈이가), or any
 * other of it (유나, 해나, 초아가 · 현서, 소망, 건우 등이).
 */
function listVouched(sentence: string, tokens: Eojeol[], at: number, last: number, isPerson: (index: number) => boolean): number {
  let count = isPerson(last) ? 1 : 0;
  let first = at;
  while (first > 0) {
    const gap = sentence.slice(tokens[first - 1].end, tokens[first].start);
    if (LIST_GAP.test(gap) && !tokens[first - 1].josa) first--;
    else if (AND.test(tokens[first - 1].text) && first > 1 && !tokens[first - 2].josa) first -= 2;
    // 팀장 로하, 대리 해솔 등이: what the next one is, between a comma and their name.
    else if (
      /^\s+$/.test(gap) && first > 1 && !tokens[first - 1].josa && ROLE_NOUNS.has(tokens[first - 1].text) && !tokens[first - 2].josa &&
      LIST_GAP.test(sentence.slice(tokens[first - 2].end, tokens[first - 1].start)) && !ROLE_NOUNS.has(tokens[first - 2].text)
    ) first -= 2;
    else break;
  }
  // A word for a person (대표, 원내대표) vouches for no name beside it.
  for (let k = first; k < last; k++)
    if (k !== at && !AND.test(tokens[k].text) && isPerson(k) && !ROLE_NOUNS.has(tokens[k].stem) && !GENERIC_PERSON.has(tokens[k].stem)) count++;
  return count + (joinedBefore(sentence, tokens, first, isPerson) ? 1 : 0);
}
/** 다온과 윤슬 및 주하가: someone read as a person, joined by 와 to the first of a list, is one of it. */
function joinedBefore(sentence: string, tokens: Eojeol[], first: number, isPerson: (index: number) => boolean): boolean {
  const lead = tokens[first - 1];
  return !!lead && /^(?:와|과|랑|이랑|하고)$/.test(lead.josa) && /^\s+$/.test(sentence.slice(lead.end, tokens[first].start)) && isPerson(first - 1) &&
    !ROLE_NOUNS.has(lead.stem) && !GENERIC_PERSON.has(lead.stem);
}
/**
 * 다온과 윤슬 및 주하가, 민수, 지훈, 루아가: how many of the words of a list before the one that takes its case are read as
 * people, with one joined by 와 right before them.
 */
function listBehind(sentence: string, tokens: Eojeol[], last: number, isPerson: (index: number) => boolean): number {
  let count = 0, at = last;
  const comma = (index: number) => LIST_GAP.test(sentence.slice(tokens[index - 1].end, tokens[index].start));
  while (at > 0) {
    if (comma(at) && !tokens[at - 1].josa) at--;
    else if (AND.test(tokens[at - 1].text) && at > 1 && !tokens[at - 2].josa) at -= 2;
    else if (/^(?:그리고|또는|혹은)$/.test(tokens[at - 1].text) && at > 1 && !tokens[at - 2].josa && (comma(at - 1) || (at > 2 && comma(at - 2) && !tokens[at - 3].josa))) at -= 2;
    else break;
    if (isPerson(at) && !ROLE_NOUNS.has(tokens[at].stem) && !GENERIC_PERSON.has(tokens[at].stem)) count++;
  }
  return at === last ? 0 : count + (joinedBefore(sentence, tokens, at, isPerson) ? 1 : 0);
}
/** 로하와 해솔, 그리고 채율이가: after the word, a list of bare words with someone read as a person in it. */
/**
 * 해솔이 로하를 밀었어요, 태이는 라온한테 욕했어요: the one something is done to, where the subject of the clause is
 * read only as a guess. Leaning on it, the word may be read as a guess too.
 */
function guessActsOn(tokens: Eojeol[], at: number, isGuess: (index: number) => boolean): boolean {
  if (tokens[at].role !== "object" && tokens[at].role !== "dative") return false;
  for (let index = at - 1; index >= Math.max(0, at - 4); index--) {
    const before = tokens[index];
    if (!before.josa && isVerbalWord(before.text)) return false;
    if (before.role === "subject") return isGuess(index);
  }
  return false;
}
function listAhead(sentence: string, tokens: Eojeol[], at: number, isPerson: (index: number) => boolean): boolean {
  const next = tokens[at + 1];
  if (!next || !/^\s+$/.test(sentence.slice(tokens[at].end, next.start)) || (next.josa && next.josa !== "이")) return false;
  const last = listEnd(sentence, tokens, at + 1);
  return last >= 0 && listVouched(sentence, tokens, at + 1, last, isPerson) > 0;
}
/** 둘이, 셋이서, 넷이서도, 둘 다: how many people the words before it are. 두 명이, 3명이서 too. */
const COUNTS: Record<string, number> = { 둘: 2, 셋: 3, 넷: 4, 다섯: 5, 여섯: 6, 두: 2, 세: 3, 네: 4 };
/** What may follow a count of people: 3명이, 세 사람만, 모두 4명이다. */
const COUNTED_CASE = "(?:이|이서|이서는|이서도|이가|은|이는|이나|으로|이었|이에요|입니다|이다|이었다|이며|이고|만|도|뿐|뿐이었|뿐이에요)?";
function peopleCounted(tokens: Eojeol[], at: number): { count: number; first: number } | null {
  const token = tokens[at], previous = tokens[at - 1], next = tokens[at + 1];
  // 셋이요, 넷이에요, 둘이었어요: the count as the answer, with the copula.
  const bare = /^(둘|셋|넷|다섯|여섯)(?:이(?:서)?(?:는|도|만|요)?|이에요|이었어요|이었어|이었음|이야|임)[.!?~]*$/.exec(token.text);
  if (bare) return { count: COUNTS[bare[1]], first: at };
  // 로하 채율 둘 다: both.
  if (/^(둘|셋|넷)$/.test(token.text) && next?.text === "다") return { count: COUNTS[token.text], first: at };
  const digits = new RegExp(`^(\\d)명${COUNTED_CASE}$`).exec(token.text);
  if (digits) return { count: Number(digits[1]), first: at };
  // 세 명이, 도윤, 예솔, 시온 세 사람만: a number and 명 or 사람.
  if (previous && new RegExp(`^(?:명|사람)${COUNTED_CASE}$`).test(token.text)) {
    const number = /^(두|세|네|다섯|여섯|\d)$/.exec(previous.text)?.[1];
    if (number) return { count: COUNTS[number] ?? Number(number), first: at - 1 };
  }
  return null;
}
/** 이렇게 넷이, 모두 셋이서, 등 3명이: words that may stand between the names and their count. */
const BEFORE_COUNT = /^(?:이렇게|요렇게|그렇게|저렇게|모두|전부|다|다들|등)$/;
/** The two to four syllables a word in a list of people stands for: 태린이 → 태린, 재이 (cut as 재 + 이) → 재이. */
function listedItem(token: Eojeol): { name: string; spoken: boolean } | null {
  const { stem, josa } = token;
  if (!isHangul(stem)) return null;
  // 강이든, 오태율 둘이서: 이든 is of the name.
  if (/^(?:이든|이나|이랑)$/.test(josa) && stem.length === 1 && looksLikeName(stem + josa)) return { name: stem + josa, spoken: false };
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
    // Set apart by commas or 및, the words are named one by one.
    let apart = false;
    while (index >= 0 && items.length < counted.count) {
      // 가을 및 하은 2명으로: 및 between two of them, as a comma.
      if (items.length && AND.test(tokens[index].text) && index > 0) { index--; apart = true; }
      const token = tokens[index], after = tokens[index + 1];
      const gap = sentence.slice(token.end, after.start);
      if (items.length && !/^\s*[,、]?\s*$/.test(gap) && !LIST_GAP.test(gap) && !AND.test(after.text)) break;
      if (items.length && /[,、·ㆍ・/&+]/.test(gap)) apart = true;
      // 은서, 지환, 우현 및 태준으로 모두 4명이다: the last of them may take the 으로 the count is said with.
      const item = listedItem(token) ?? (items.length === 0 && /^(?:으로|로)$/.test(token.josa) && isHangul(token.stem) && token.stem.length === 2 ? { name: token.stem, spoken: false } : null);
      if (!item) break;
      items.unshift([index, item]);
      index--;
    }
    if (items.length !== counted.count) return;
    // 서후 태오 둘이: each word has to be a person or look like a name; one that does not ends the count.
    const people = items.every(([at, { name }]) => {
      if (PRONOUNS.has(name) || ROLE_NOUNS.has(name) || classify(name, context)?.kind === "person") return true;
      // 오태율 둘이서: a surname, and a given name no list has.
      if (name.length === 3 && SURNAMES.has(name[0]) && !isWord(name) && !isListedNoun(name) && !looksVerbal(name) && !isVerbStem(name.slice(0, 2)) && !isPredicateStem(name.slice(0, 2)) && wordClass(name.slice(1), context.unlistedNames) !== "everyday" && nameShape(name.slice(1)) >= NAME_THRESHOLDS.evidence) return true;
      if (name.length !== 2 || looksVerbal(name) || isPredicateStem(name)) return false;
      // 중년 신사 두 명이, 학생 두 명이: words for people are counted too, so a word of the dictionary has to look much
      // like a name (이레), and one no list has somewhat (서후). Named one by one, with commas or 및, a word of the
      // dictionary has only to look like a name (가을 및 하은 2명).
      const kind = wordClass(name, context.unlistedNames);
      const shape = nameShape(name);
      return kind === "dictionary" ? shape >= (apart ? NAME_THRESHOLDS.act : NAME_THRESHOLDS.dictionaryEvidence)
        : kind === "unknown" ? shape >= NAME_THRESHOLDS.evidence : kind !== "everyday" && !!tokens[at];
    });
    if (!people) return;
    for (const [at, item] of items) if (!PRONOUNS.has(item.name) && !ROLE_NOUNS.has(item.name)) out.set(at, item);
  });
  return out;
}

/** 아저씨(해솔) 때문에, 작은아버지(로하) 쪽에서: whose doing or side it is, when no particle follows the bracket. */
const bracketRole = (next: Eojeol | undefined): Role => (next && (OWNED.test(next.text) || SIDE_OF.test(next.text) || SIDE.test(next.text)) ? "genitive" : "subject");

/**
 * 남자애(태오)가, 담임(김지수)이: a word for a person and a name in brackets right after it. Not 친구(가명), 학생(남) or
 * 동생(중2): what the brackets hold has to be a name, or a word no list has that looks like one.
 */
function bracketedName(token: Eojeol, context: MentionContext, sentence = ""): { name: string; tentative: boolean; shut?: boolean } | null {
  // 아저씨(해솔) 때문에, 애(채율) 둘 다: with a space after it, the tokenizer leaves the closing bracket out of the word.
  // 아버지(태이) 쪽에서: the 이 the name ends in is taken for a particle, so the word is read whole.
  const open = /^([가-힣]+)\(([가-힣]{2,4})$/.exec(token.text);
  const shut = !!open && sentence[token.end] === ")";
  const match = shut ? open : /^([가-힣]+)\(([가-힣]{2,4})\)$/.exec(token.stem);
  if (!match || (!token.role && !shut)) return null;
  const [, word, name] = match;
  // 심부름 시킴(로하), 욕설(해솔), 폭행(로하): what someone did, and who did it in brackets, as a record notes it. Not
  // 욕함(캡처), 폭행(3회): a note on the deed. Only a name of the lists, or a word no list has that looks much like one.
  if (shut && !GENERIC_PERSON.has(word) && !ROLE_NOUNS.has(word) && (doneByPerson(word) || DONE_TO_SOMEONE.test(word) || suffered(word) || actNoun(word) || isDeed({ text: word, stem: word, josa: "", role: null, start: 0, end: 0 }, true))) {
    if (NAME_NOTE.test(name) || name.length !== 2 || isPredicateStem(name)) return null;
    const kind = wordClass(name, context.unlistedNames);
    if (kind === "listed" || kind === "known" || kind === "widely") return { name, tentative: false, shut };
    return (kind === "unknown" && nameShape(name) >= NAME_THRESHOLDS.act) || kind === "shared" ? { name, tentative: true, shut } : null;
  }
  if (!GENERIC_PERSON.has(word) && !ROLE_NOUNS.has(word) && !/(?:애|자|생)$/.test(word)) return null;
  // 친구(가명), 학생(대학생): a note on the person, not their name.
  if (NAME_NOTE.test(name)) return null;
  const entity = classify(name, context);
  if (entity?.kind === "person" && !entity.ambiguous) return { name: entity.surface, tentative: false, shut };
  if (entity || name.length !== 2) return null;
  const kind = wordClass(name, context.unlistedNames);
  const shape = nameShape(name);
  if (kind === "known" || kind === "widely" || kind === "shared") return { name, tentative: false, shut };
  // 엄마(수정)가, 담임(이레)이: a word that is also a name, in brackets after a word for a person, is that person's name,
  // as a guess, if it looks like one.
  return (kind === "unknown" && shape >= NAME_THRESHOLDS.evidence) || (kind === "dictionary" && shape >= NAME_THRESHOLDS.act) || kind === "wordlike"
    ? { name, tentative: true, shut }
    : null;
}

/**
 * 초아쓰, 하은쓰가: the 쓰 friends add to a name. 유준이형이, 주원이형, 지수언니가, 민수쌤, 로하선배님이, 정우매니저님이:
 * a name with the family word, 쌤, 선배 or a post written on. 형 on a bare name is read only after a name the lists
 * have, where the three syllables are no full name and no word of 형 (type): 준기형, not 유준형 (유 and 준형), nor
 * 재균형 (재 and 균형) or 비선형.
 */
const NICKNAME = /^([가-힣]{2})(이?)(형님|형|오빠|언니|누나|쌤|쓰|선배님|선배|(?:매니저|팀장|과장|부장|차장|대리|주임|실장|점장)님)$/;
/** The words after a name that the linking 이 may stand before: 유준이형, 지안이언니, 민준이쌤. */
const LINKED_NICK = new Set(["형님", "형", "오빠", "언니", "누나", "쌤"]);
/** 클, 트, 플: ㅡ after a hard or aspirated consonant, as words borrowed from abroad are written and names hardly are. */
const borrowedSyllable = (word: string) =>
  Array.from(word).some((syllable) => {
    const parts = decompose(syllable);
    return !!parts && parts.vowel === "ㅡ" && "ㅋㅌㅍㅊㅈㅂㅃㄸㄲㅆ".includes(parts.initial);
  });
/** 준형, 수형: two syllables a full name may end in (유준형), which a list has as a given name. */
function fullNameGiven(word: string, context: MentionContext) {
  const kind = wordClass(word, context.unlistedNames);
  return kind === "listed" || kind === "known" || kind === "widely" || kind === "shared";
}
function nicknamed(token: Eojeol, context: MentionContext): { name: string; tentative: boolean } | null {
  const match = NICKNAME.exec(token.stem);
  // 원무과장님이, 시설팀장님께: by the part of the place they work in.
  if (match && DEPARTMENT.test(match[1])) return null;
  if (!match || isWord(token.stem)) return null;
  const [, name, link, after] = match;
  // 돈카쓰, 가쓰오: a food, not a friend. 클래쓰: a word borrowed from abroad (클래스), as it is said.
  if (after === "쓰" && (/[카까가츠]$/.test(name) || foreignLooking(name) || borrowedSyllable(name))) return null;
  if (link ? !hasFinal(name) || !LINKED_NICK.has(after) : after === "형" && ((SURNAMES.has(name[0]) && fullNameGiven(name[1] + after, context)) || isCommonWord(name[1] + after))) return null;
  if (isWord(name + link) || ROLE_NOUNS.has(name) || PRONOUNS.has(name) || isPredicateStem(name) || looksVerbal(name)) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "listed" || kind === "known" || kind === "widely") return { name, tentative: false };
  if (!link && after === "형") return null;
  if (kind === "shared" || kind === "wordlike") return { name, tentative: true };
  return kind === "unknown" && nameShape(name) >= NAME_THRESHOLDS.evidence ? { name, tentative: true } : null;
}

/** 첫째, 둘째, 막내, 장남: which child someone is, which a family writes where a name would stand. */
const ORDINAL_KIN = /^(?:첫|둘|셋|넷|다섯|여섯|일곱|여덟|아홉|열)째$|^(?:막내|장남|장녀|차남|차녀|삼남|삼녀|외동|외동딸|외아들|맏이|맏딸|맏아들)$/;
/** 가명, 16세, 15, 남, 중2: what a report puts in brackets after a person's name. */
/** 로하(가해), 해솔(피해), 채율(목격): which side of what happened a report puts someone on. */
const SIDE_NOTE = /^(?:가해|피해|목격|주동|방관|가담|동조|신고|제보)(?:자|측|학생)?$/;
const NAME_NOTE = /^(?:가명|실명|본명|익명|\d{1,2}(?:세|살)?|만\s?\d{1,2}세|[남여]|[남여]성|[남여]자|[초중고]\d|[초중고]등학생|대학생|회사원|직장인)$/;
/**
 * 새봄(가명)은, 연우(가명, 16세)는, 가해자 이현(15), 가을(26)이라는 사람이: a name a report marks as a pseudonym or gives
 * an age. A pseudonym is a person's outright; an age only of a word that may be a name, or after a word for a person.
 */
function annotatedName(sentence: string, tokens: Eojeol[], at: number, context: MentionContext) {
  const token = tokens[at];
  let text = token.stem, last = token, skip = 0;
  // 로하 (가해자), 해솔 (17세)가: a space before the brackets, as a form or a list is often typed. The tokenizer leaves the
  // brackets out of the words they hold.
  if (/^[가-힣]{2,3}$/.test(token.text) && /^ \(/.test(sentence.slice(token.end))) {
    const close = sentence.indexOf(")", token.end);
    if (close < 0 || sentence.slice(token.end + 2, close).includes("(")) return null;
    for (let k = at + 1; k < Math.min(tokens.length, at + 6) && !skip; k++) {
      if (tokens[k].start > close) break;
      if (tokens[k].end >= close) {
        last = tokens[k];
        skip = k - at;
      }
    }
    if (!skip) return null;
    text = token.text + sentence.slice(token.end + 1, close + 1);
  } else if (/^[가-힣]{2,3}\([^)]*$/.test(text) && sentence[token.end] === ")") {
    // 연우(가명, 16세)는: the tokenizer cuts at the comma, into 연우(가명 and 16세)는.
    // 이현(15) 계속: the bracket closes on its own, with no particle after it.
    text = sentence.slice(token.start, token.end + 1);
  } else if (/^[가-힣]{2,3}\([^)]*$/.test(text)) {
    // 해솔(같은 과 동기)이, 로하(전 룸메)가: what the brackets hold may run over a few words, to the one that closes them.
    for (let k = at + 1; k < Math.min(tokens.length, at + 5) && !skip; k++) {
      const word = tokens[k];
      if (word.stem.includes("(")) return null;
      if (/\)$/.test(word.stem)) text = sentence.slice(token.start, word.start + word.stem.length);
      else if (!word.josa && sentence[word.end] === ")") text = sentence.slice(token.start, word.end + 1);
      else continue;
      last = word;
      skip = k - at;
    }
    if (!skip) return null;
  }
  const match = /^([가-힣]{2,3})\(([^()]+)\)$/.exec(text);
  if (!match) return null;
  const [, name, note] = match;
  const notes = note.split(/[,，·]\s*/).map((part) => part.trim());
  // 초등학교 동창, 같은 과 동기, 전 룸메: who the person is to the one writing, a few words that end in a word for a person.
  const relationNote = (part: string) => {
    const words = part.split(/\s+/);
    const end = words.at(-1)!;
    return words.length <= 4 && (ROLE_NOUNS.has(end) || isRelationWord(end) || GENERIC_PERSON.has(end));
  };
  // 로하(가해), 해솔(피해): a side of the case is a note on a name too, but makes no other word one (사건(가해), 학교(가해측)).
  if (!notes.every((part) => NAME_NOTE.test(part) || relationNote(part) || SIDE_NOTE.test(part))) return null;
  const related = notes.some(relationNote);
  if (ROLE_NOUNS.has(name) || GENERIC_PERSON.has(name) || PRONOUNS.has(name) || isPredicateStem(name) || RANKS.has(name)) return null;
  // 송모 순경(32), 김 모 씨(40): after a name what the brackets follow is a post.
  const before = tokens[at - 1];
  if (before && !before.josa && (/^[가-힣]모$/.test(before.text) || before.text === "모")) return null;
  const entity = classify(name, context);
  const pseudonym = notes.some((part) => /^(?:가명|실명|본명|익명)$/.test(part));
  let tentative = false;
  if (!(entity?.kind === "person" && !entity.ambiguous) && !pseudonym) {
    if (name.length !== 2) return null;
    const kind = wordClass(name, context.unlistedNames), shape = nameShape(name);
    // 회원(교사), 조합원(교사): a word of the dictionary with only a post in brackets is the kind of people the post is.
    // 미소(초등학교 동창), 가을(26): who someone is to the writer, or an age, still makes it a name.
    const kin = notes.some((part) => isRelationWord(part.split(/\s+/).at(-1)!)), noted = notes.some((part) => NAME_NOTE.test(part));
    if (kind === "dictionary" && !kin && !noted) return null;
    const previous = tokens[at - 1];
    const afterPerson = !!previous && !previous.josa && (isRelationWord(previous.text) || ROLE_NOUNS.has(previous.text) || GENERIC_PERSON.has(previous.text));
    const looks =
      kind === "listed" || kind === "known" || kind === "widely" || kind === "shared" || kind === "wordlike" ||
      (kind === "unknown" && shape >= NAME_THRESHOLDS.evidence) || (kind === "dictionary" && shape >= NAME_THRESHOLDS.act);
    // 미소(초등학교 동창)가: who someone is to the writer, in brackets, makes even an everyday word a name, as a guess, if
    // it looks a little like one. Not 둘째(남편): a word for which child someone is.
    const relatedName = related && !ORDINAL_KIN.test(name) && (kind === "unknown" || kind === "wordlike" || kind === "shared" || shape >= NAME_THRESHOLDS.act);
    if ((kind === "everyday" && !relatedName) || !(looks || afterPerson || relatedName)) return null;
    tentative = !/^(?:listed|known|widely)$/.test(kind);
  }
  return { name, josa: last.josa, role: last.role ?? (last.josa ? ("subject" as Role) : bracketRole(tokens[at + skip + 1])), skip, tentative };
}

/** Someone a sentence makes act without naming them: 애들이, 사람들이, 친구가. */
const someoneActs = (token: Eojeol | undefined) =>
  !!token && /^(?:이|가|께서)$/.test(token.josa) && (GENERIC_PERSON.has(token.stem.replace(/들$/, "")) || ROLE_NOUNS.has(token.stem));

/** `settled`: the role is the one read, whatever else the clause has (민수, 지훈이가: 민수 is with 지훈). */
type Read = Mention & { at: number; settled?: boolean };

/**
 * 가방, 집, 얼굴, 폭언: what someone carries, wears, lives in, is made of or does to others. No message, number, account or
 * matter, which 전세문의 문자 (전세 문의) and 이용동의 번호 (이용 동의) have as well.
 */
const OF_A_PERSON = new Set(
  (
    "휴대폰 핸드폰 폰 스마트폰 휴대전화 가방 책가방 지갑 필통 사물함 책상 신발 실내화 운동화 옷 교복 체육복 패딩 점퍼 모자 안경 우산 공책 교과서 일기장 " +
    "노트북 태블릿 자전거 킥보드 도시락 소지품 숙제 차 차량 자동차 승용차 오토바이 집 방 생일 결혼식 장례식 " +
    "얼굴 표정 목소리 머리 머리카락 뺨 목 멱살 어깨 팔 다리 손 손목 발 발목 말투 성격 태도 폭언 폭행 협박 욕설 거짓말 잘못"
  ).split(" "),
);
/**
 * 피도하가 제 손등을 꼬집었어요, 옹세찬이 저를 욕했어요: a whole name no list has, in a word no list has either, where the sentence tells of the given name in
 * it as it does of a person. Not 영업팀이 저를 불렀어요 or 돌멩이가 제 머리를 쳤어요.
 */
function fullNameByContext(sentence: string, tokens: Eojeol[], at: number, isPerson: (index: number) => boolean, context: MentionContext) {
  const token = tokens[at], { stem } = token, cut = stem.length === 4 && COMPOUND_SURNAMES.has(stem.slice(0, 2)) ? 2 : 1, given = stem.slice(cut);
  if (!isHangul(stem) || stem.length !== cut + 2 || token.text !== stem + token.josa || (cut === 1 && !ANY_SURNAME.has(stem[0])) || wordClass(stem, context.unlistedNames) !== "unknown" || personKind(stem) !== null) return null;
  // 초인종을 눌렀어요, 미수금 천이백만 원, 모르지만: a noun some list has after all, a number, and the stem of a verb.
  if (isListedNoun(stem) || /^[영공일이삼사오육륙칠팔구십백천만억조]+$/.test(stem) || (AFTER_STEM.has(stem.at(-1)!) && !/^(?:listed|known|widely)$/.test(wordClass(given, context.unlistedNames)) && (isVerbStem(stem.slice(0, -1)) || isPredicateStem(stem.slice(0, -1))))) return null;
  // 조세정의 실현, 부르시는 바람에: what is of a thing, and a verb said of someone one looks up to.
  // 조치경과 상의하고: 조치 and 경과.
  // 간미래의 책상을 걷어찼어요: but whose a thing of someone's own is.
  if (token.josa === "의" && OF_A_PERSON.has(tokens[at + 1]?.stem ?? "")) return nameShape(given) >= NAME_THRESHOLDS.dictionaryEvidence && !isWord(stem.slice(0, 2)) ? { strong: false } : null;
  if (token.josa === "의" || (isWord(stem.slice(0, 2)) && isWord(stem.slice(2) + token.josa)) || (stem.endsWith("시") && (isPredicateStem(stem.slice(0, -1)) || isVerbStem(stem.slice(0, -1))))) return null;
  if (looksVerbal(stem) || isPredicateStem(stem) || isCommonWord(given) || ROLE_NOUNS.has(given) || nameShape(given) < 0.5 || (given[1] === "이" && hasFinal(given[0]))) return null;
  // 매건우가, 궁서연이: a given name of the hand list leaves nothing else the word could be.
  if (GIVEN_NAMES.has(given) && !!token.role) return { strong: true };
  if (isWord(stem.slice(0, 2)) && (COMPOUND_END.has(stem[2]) || DERIVING.has(stem[2]) || PARTICLE_LIKE.has(stem[2]) || NOT_A_NAME_ENDING.has(stem[2]))) return null;
  const told = { ...token, stem: given, text: token.text.slice(cut), start: token.start + cut };
  const evidence = givenNameEvidence([...tokens.slice(0, at), told, ...tokens.slice(at + 1)], at, isPerson, { ...context, sentence });
  return evidence && decideGivenName({ ...evidence, kind: evidence.kind === "dictionary" || evidence.kind === "shared" ? "unknown" : evidence.kind });
}
/** 글씨, 서명: what is by someone's own hand or voice. */
const IN_ONES_HAND = /^(?:글씨|필체|서명|사인|지문|목소리|말투|말|번호|카톡|톡|문자|메시지)$/;
/** 어제, 내일, 아침에: what a note opens with before it says who. */
const SINCE_WHEN = /^(?:어제|오늘|내일|모레|그저께|엊그제|아까|방금|지금|아침에?|점심에?|저녁에?|밤에?|새벽에?|오전에?|오후에?|주말에?|평소에?|요즘|또|결국|갑자기)$/;
/** 피의자, 피고소인, 증인: a word a record puts right before someone's name. */
const RECORDED_AS = /^(?:피의자|피고소인|피고인|고소인|진정인|피진정인|신고인|신고자|참고인|증인|목격자|가해자|피해자|상대방|신청인|피신청인|채무자|채권자|임차인|임대인|세입자|집주인|보호자|담임|당사자)$/;
/** Particles only a living being takes. */
const OF_THE_LIVING = /^(?:한테|에게|께|더러|한테서|에게서|한텐|에겐|한테는|에게는|한테도|에게도)$/;
/**
 * 방구름이 저를 밀쳤어요, 여달래와 저는, 피의자 염곤을, 목기쁨에게: a surname and a given name no list has together, where what stands around them says
 * that someone is told of. A name of one syllable, or one nothing tells of but that it is no word, stays a guess.
 */
function wholeNameByContext(sentence: string, tokens: Eojeol[], at: number, isPerson: (index: number) => boolean, context: MentionContext): { strong: boolean } | null {
  const token = tokens[at], name = token.text === token.stem + token.josa ? wholeName(token.stem, context.unlistedNames) : null, before = tokens[at - 1], next = tokens[at + 1];
  if (!name) return null;
  const likely = name.by !== "short" && name.by !== "odd";
  // 피의자 염곤을, 담임 옥지완은, 친구 류건이: right after a word for who someone is.
  const beside = !!before && !before.josa && before.text === before.stem && (ROLE_NOUNS.has(before.stem) || POST_BEFORE_NAME.test(before.stem) || RECORDED_AS.test(before.stem)) && /^\s+$/.test(sentence.slice(before.end, token.start));
  if (OF_THE_LIVING.test(token.josa)) return { strong: likely };
  if (beside && token.josa) return { strong: likely };
  // 여달래와 저는, 언니랑 방구름이랑: with someone else.
  if (/^(?:와|과|랑|이랑|하고)$/.test(token.josa) && !!next && (isPerson(at + 1) || FIRST_PERSON.has(next.stem)) && !name.pointing) return { strong: likely };
  if (token.josa === "의") return !!next && OF_A_PERSON.has(next.stem) && !name.pointing ? { strong: false } : null;
  // 여막동하고 말다툼한 게: with whom one quarrels, meets or talks.
  if (/^(?:와|과|랑|이랑|하고)$/.test(token.josa)) return tokens.slice(at + 1, at + 4).some((word) => /^(?:말다툼|다투|다퉜|다툰|싸우|싸웠|싸운|통화|만나|만났|만난|얘기|이야기|대화|약속|계약|합의|헤어[지졌진])/.test(word.text)) && !name.pointing ? { strong: false } : null;
  if (!token.josa || name.by === "odd") return null;
  // As if the given name stood alone: what tells of it as of a person, and what only a person does.
  const told: Eojeol = name.by === "short" ? token : { ...token, stem: name.given, text: name.given + token.josa, start: token.start + name.surname.length };
  const evidence = givenNameEvidence([...tokens.slice(0, at), told, ...tokens.slice(at + 1)], at, isPerson, { ...context, sentence });
  const { from, to } = { from: at + 1, to: at + 6 }, said = tokens.slice(from, to).map((word) => word.text).join(" ");
  // 김건이 어제 회의에 안 왔어요, 배잔디가 옆에 있어 줬어요: with no one else there who would.
  const alone = !tokens.some((word, k) => k !== at && word.role === "subject" && (isPerson(k) || FIRST_PERSON.has(word.stem)));
  const goes = alone && !name.pointing && (/(?:^| )(?:안|못) ?(?:왔|나왔|옴|나옴|와|나와|온|나온|갔|감|받)/.test(said) || /[아어여해와워려겨] (?:줬|주셨|줌|주심|주더라|주었)/.test(said));
  if (goes) return { strong: false };
  if (!evidence) return null;
  if (alone && name.by === "short" && (evidence.act || evidence.acts || evidence.moves)) return { strong: false };
  const human = evidence.humanActsDirectly || evidence.toSpeakerDirectly || evidence.personActsDirectly || evidence.actedOnByPerson || evidence.quotes || evidence.ordered || evidence.romance || evidence.aPerson;
  if (name.pointing || name.by === "short" ? !human : !human && !evidence.actsDirectly && !evidence.moves && !evidence.felt && !(alone && evidence.acts)) return null;
  return { strong: likely && !name.pointing };
}
/** 범인은 유효주로 밝혀졌어요, 작성자가 유효주로 확인됐어요: does a word for who someone is, as what is told of, stand before `at`? */
const toldOfSomeone = (tokens: Eojeol[], at: number) =>
  tokens.slice(Math.max(0, at - 4), at).some((word) => /^(?:은|는|이|가|도)$/.test(word.josa) && (IN_THE_NAME_OF.has(word.stem) || ROLE_NOUNS.has(word.stem) || GENERIC_PERSON.has(word.stem)));

/**
 * 이하정의 가방, 이하정의 엄마가, 전세연도 저를 욕했어요, 한도연도 그날 결근했어요: the sentence tells of a person in the
 * word at `at`, a surname and a given name that reads as two everyday words as well. Only what no two such words would
 * have said of them counts: who is theirs, or what a person carries, wears or is made of, after 의; whose name a title is
 * in (명의는 유효주로 돼 있어요); what is said about them (유효주에 대한 소문, but 사용전에 비해 is a time); otherwise what
 * nothing but a person does, a word or a deed to the speaker, or what a person does to them. 채용제도 같이 바꿔야 해요,
 * 이용대가 저한테 청구됐어요 and 소송경과 상의하러 갔어요 are said of things.
 */
function toldAsPerson(sentence: string, tokens: Eojeol[], at: number, isPerson: (index: number) => boolean, context: MentionContext): boolean {
  const token = tokens[at], next = tokens[at + 1];
  if (token.josa === "의") return !!next && (ROLE_NOUNS.has(next.stem) || OF_A_PERSON.has(next.stem));
  if (token.josa === "로") return !!throughWhom(tokens, at) && (!TAKEN_FOR.test(next!.text) || toldOfSomeone(tokens, at));
  if (token.josa === "에") return ABOUT.test(next?.text ?? "") && !/[전후중시내외간앞뒤옆위밑]$/.test(token.stem);
  // Read as if 이 or 가 followed where 은, 는, 도 or 만 does: who does it is the same.
  const asSubject = /^(?:은|는|도|만)$/.test(token.josa) ? { josa: hasFinal(token.stem) ? "이" : "가", role: "subject" as const } : {};
  const given = { ...token, stem: token.stem.slice(1), text: token.text.slice(1), start: token.start + 1, ...asSubject };
  const evidence = givenNameEvidence([...tokens.slice(0, at), given, ...tokens.slice(at + 1)], at, isPerson, { ...context, sentence });
  if (!evidence) return false;
  // 이용남은 약속을 어겼어요: with what is done named and no one else before who would do it (팀장님이 채용제도 저한테 설명했어요).
  const alone = !tokens.slice(0, at).some((word) => /^(?:은|는|이|가|께서)$/.test(word.josa)) && (evidence.toSpeakerDirectly || tokens.slice(at + 1, at + 5).some((word) => word.role === "object"));
  return (
    evidence.humanActsDirectly || (evidence.personActsDirectly && alone) || evidence.quotes || evidence.ordered || evidence.actedOnByPerson || evidence.aPerson || evidence.romance
  );
}

function readMentions(
  sentence: string, tokens: Eojeol[], context: MentionContext, isPerson: (index: number) => boolean, isGuess: (index: number) => boolean = () => false,
): Read[] {
  const found: Read[] = [];
  const counted = countedNames(sentence, tokens, context);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    // 칼로 그은 자국: drawn. After 그 it is 는, never 은.
    if (token.text === "그은") continue;
    const countedItem = counted.get(i);
    if (countedItem) {
      // 윤재, 이레, 태린이 셋이서: the count says they are people, and they act together.
      const entity = classify(countedItem.name, context);
      const surface = entity?.kind === "person" && !entity.ambiguous ? entity.surface : countedItem.name;
      const begin = token.start + Math.max(0, token.text.indexOf(surface));
      found.push({
        at: i, text: surface, start: begin, end: begin + surface.length,
        particle: countedItem.spoken || token.josa === "이" || surface === token.stem + token.josa ? "" : baseParticle(token.josa),
        role: "subject", kind: "person", ambiguous: false, firstPerson: false, settled: true,
      });
      continue;
    }
    const nick = nicknamed(token, context);
    if (nick) {
      // 초아쓰 또 단톡에, 유준이형이 돈 빌려 가고, 주원이형 폰에: the name with what friends add to it.
      found.push({
        at: i, text: nick.name, start: token.start, end: token.start + nick.name.length, particle: baseParticle(token.josa),
        role: token.role ?? (isBelonging(tokens[i + 1]) ? "genitive" : "subject"), kind: "person", ambiguous: false, firstPerson: false,
        settled: true, ...(nick.tentative ? { tentative: true } : {}),
      });
      continue;
    }
    const known = notedPerson(sentence, tokens, i, context) ?? numberedPerson(sentence, tokens, i);
    if (known) {
      while (found.length && found.at(-1)!.start >= known.start) found.pop();
      found.push({
        at: i, text: known.surface, start: known.start, end: known.start + known.surface.length, particle: baseParticle(token.josa),
        role: token.role ?? (token.josa ? "subject" : bracketRole(tokens[i + 1])), kind: "person", ambiguous: known.ambiguous, firstPerson: false, settled: true,
      });
      continue;
    }
    // (주)한빛이, 한빛(주)는, 주식회사 한빛에: a firm by its name.
    const firm = token.josa ? firmAt(tokens, i) : -1;
    if (firm >= 0) {
      const begin = tokens[firm].start - (/^[주유]\)/.test(tokens[firm].text) && sentence[tokens[firm].start - 1] === "(" ? 1 : 0);
      while (found.length && found.at(-1)!.start >= begin) found.pop();
      // 한빛 주식회사에서: where, and no name of 한빛 before it. acts.ts reads what was done there.
      if (!token.role) continue;
      const surface = sentence.slice(begin, token.start + token.stem.length);
      found.push({ at: i, text: surface, start: begin, end: begin + surface.length, particle: baseParticle(token.josa), role: token.role!, kind: "organization", ambiguous: false, firstPerson: false, settled: true });
      continue;
    }
    const noted = annotatedName(sentence, tokens, i, context);
    if (noted) {
      found.push({
        at: i, text: noted.name, start: token.start, end: token.start + noted.name.length, particle: baseParticle(noted.josa),
        role: noted.role, kind: "person", ambiguous: false, firstPerson: false, settled: true, ...(noted.tentative ? { tentative: true } : {}),
      });
      i += noted.skip;
      continue;
    }
    const bracketed = bracketedName(token, context, sentence);
    if (bracketed) {
      // 같은 반 남자애(태오)가, 담임(김지수)이: the name of the one a word for a person means, in brackets after it.
      const begin = token.start + token.text.indexOf(`(${bracketed.name}`) + 1;
      found.push({
        at: i, text: bracketed.name, start: begin, end: begin + bracketed.name.length, particle: bracketed.shut ? "" : baseParticle(token.josa),
        role: bracketed.shut ? bracketRole(tokens[i + 1]) : token.role ?? "subject", kind: "person", ambiguous: false, firstPerson: false, settled: true,
        ...(bracketed.tentative ? { tentative: true } : {}),
      });
      continue;
    }
    // 채율이도, 루아만: a particle that stands where 이/가 or 을/를 would. Only a named person is read from it.
    // 아린이나 해린이한테: one name or the other, in the case of the other. 저도 루아처럼: likened to the speaker, as
    // someone the clause speaks of without making them act.
    const either = !token.role && eitherName(tokens, i), likened = !token.role && likenedToSpeaker(tokens, i, isPerson);
    // 채율보다 로하가 더 무서웠어요: likened to someone read only as a guess.
    const likenedToGuess = !token.role && !likened && likenedToSpeaker(tokens, i, (index) => isPerson(index) || isGuess(index));
    // 서진이며 효린이며 다 봤는데: one name and the other, each with 며.
    const both = !token.role && /^(?:이며|며)$/.test(token.josa) && token.stem.length === 2 &&
      (/^(?:이며|며)$/.test(tokens[i + 1]?.josa ?? "") || /^(?:이며|며)$/.test(tokens[i - 1]?.josa ?? ""));
    const auxiliary = !token.role && (AUXILIARY.test(token.josa) || either || likened || likenedToGuess || both);
    // 로하와 해솔, 그리고 채율이가: joined by 와 to a list of bare words that someone read as a person is in.
    const aheadOfList = token.role === "comitative" && /^(?:와|과|랑|이랑|하고)$/.test(token.josa) && listAhead(sentence, tokens, i, isPerson);
    const doneByGuess = guessActsOn(tokens, i, isGuess);
    // 루아 때문에: a name with no particle before a noun that says whose it is. Only a name already known is read.
    // 하은 몰래, 예나 왈, 윤우 보고: whose back it is done behind, who speaks, who is told.
    const beside = !token.josa && isHangul(token.stem) ? besideRole(tokens[i + 1], tokens[i + 2]) : null;
    // 라온이 보고 하래: whom it was said to, with the 이 a spoken name takes (라온이) before 보고.
    const toldTo = token.josa === "이" && token.stem.length === 2 && hasFinal(token.stem) && tokens[i + 1]?.text === "보고" && toldAfter(tokens, i + 2);
    // 우리나라도, cut as 우리나 + 라도: the word with the particle's first syllable is a word, and the rest a particle.
    if (auxiliary && token.josa.length >= 2 && AUXILIARY.test(token.josa.slice(1)) && isWord(token.stem + token.josa[0])) continue;
    // 채율 하는 소리, 로하 하는 짓: what someone says or does, as people put it.
    const saysWhat = !token.josa && tokens[i + 1]?.text === "하는" && SAID_OR_DONE.test(tokens[i + 2]?.text ?? "");
    const side = !token.josa && SIDE.test(tokens[i + 1]?.text ?? "") && isHangul(token.stem) && token.stem.length === 2 && wordClass(token.stem, context.unlistedNames) !== "shared";
    // 김민수로 인해, 명의가 김민수로 돼 있어요: a name with 로 or 으로 where only a person's can stand.
    const through = throughWhom(tokens, i);
    // 로하 가방 던짐, 어제 해솔 돈 안 갚음: who did something to the bare thing after them, not whose it is. Not a word
    // for who someone is (엄마 돈 훔침: whose money it was is as likely).
    const doerOfThing =
      !token.josa && thingThenAct(tokens, i + 1) && !ROLE_NOUNS.has(token.stem) && !GENERIC_PERSON.has(token.stem) && !PRONOUNS.has(token.stem) &&
      !POINTING.has(token.stem) && (opensMessage(tokens, i, sentence) || opensClause(tokens, i, sentence));
    const byFullName = ownsByFullName(tokens, i, context) && /^\s+$/.test(sentence.slice(token.end, tokens[i + 1].start));
    // Not 한결 같은 마음: 한결같이 written apart.
    const likeWord = tokens[i + 1]?.text === "같은" && isWord(token.stem + "같이");
    const owner =
      !token.josa && !doerOfThing &&
      ((owning(tokens[i + 1], tokens[i + 2]) && !likeWord) || possessing(tokens[i + 1]) || ownedThingAt(tokens, i + 1) || !!beside || saysWhat || deedJudged(tokens, i + 1) || side || heeded(tokens, i + 1));
    // 로하 가방에, 민수 머리를: a bare word before what a person has, read only as a given name whose it is.
    // Not 수백 개의 차명 계좌: after a word with 의, the bare word is what kind of thing it is, not whose.
    // 태이 연락 됨?, 로하 뒷담 함: before what someone did, with its 하다 or 되다 written apart, the word is who did it.
    // 로하 사과 안 받았어요, 해솔 반성문 받았어요: opening a message, whose deed it is, the deed bare or with 을/를 before
    // what is done with it.
    const deedOpens =
      !token.josa && !owner && !doerOfThing && isDeed(tokens[i + 1], true) && /^(?:|을|를)$/.test(tokens[i + 1].josa) && !!tokens[i + 2] && firstWords(tokens, i);
    const belongsTo =
      !token.josa && !owner && !doerOfThing && (isBelonging(asBelonging(tokens[i + 1])) || isDeed(tokens[i + 1]) || messageKindAt(tokens, i + 1) || ownsByTitle(tokens, i, context, isPerson)) && tokens[i - 1]?.josa !== "의" &&
      (!actWrittenApart(tokens, i + 1) || aboutWhom(tokens[i + 1]));
    // 민수 오늘 학교 안 옴: a bare word that opens a chat message, read as if 이/가 followed it.
    const opening = !token.josa && !owner && !belongsTo && opensMessage(tokens, i, sentence);
    const ownsWhatIs = opening && belongingIs(tokens[i + 1]?.text);
    // Whose deed it is, where nothing else reads the word (로하 거짓말 너무 잘함 is who lies).
    const deedOwner = deedOpens && !belongsTo && !opening;
    // 쌤이 민혁 불러서, 나 오늘 수민 만나서: the 을/를 after the one something is done to, left out as people speak.
    const bareObject = !token.josa && !owner && !belongsTo && !opening && objectLeftBare(tokens, i);
    // 아까 매점 앞에서 로하 봤는데, 회사에서 오늘도 해솔 내 자리 와서: a bare word that opens a clause after where and when.
    const clauseOpening = !token.josa && !owner && !belongsTo && !opening && !bareObject && opensClause(tokens, i, sentence);
    // 태오 연서 사귄대: two bare words side by side, the first with the second. 동현이랑 유빈 또 붙었대: a bare word right
    // after someone with 랑, with them.
    const pairFirst = !token.josa && !owner && !belongsTo && !opening && !clauseOpening && pairOpens(tokens, i, context);
    const pairSecond = !token.josa && !owner && !belongsTo && !opening && !clauseOpening && i > 0 && (pairOpens(tokens, i - 1, context) || joinedBare(tokens, i, context));
    // 친구 로하 오늘 학원 안 감, 우리 라온 오늘 맞고 왔어요: a bare word right after who someone is, opening its clause.
    const relationBare = !token.josa && !owner && !belongsTo && !opening && !bareObject && !clauseOpening && !pairFirst && !pairSecond && afterRelation(tokens, i, context);
    // 차장 형석, 제 보고서를 던짐: the name of who holds the post, set off by a comma before what they did.
    const postBare = !token.josa && !owner && !belongsTo && !opening && !bareObject && !clauseOpening && !pairFirst && !pairSecond && !relationBare && postNamed(tokens, i, sentence);
    // 성재 앞에선 베프인 척: whom someone puts on a face in front of.
    const facedBare = !token.josa && !owner && !belongsTo && !opening && !bareObject && !clauseOpening && !pairFirst && !relationBare && !postBare && inFrontOf(tokens, i);
    // [입금] 해솔 50,000원, 받는분 로하, 로하 완납, 해솔 2회 미납: who paid or was paid, as a line of a bank record names them.
    const ledgerBare = !owner && !belongsTo && !pairFirst && !postBare && !facedBare ? ledgerName(tokens, i, sentence) : null;
    // 나 → 건우 → 시현, 시윤 ➡️ 하엘 ➡️ 내 전남친, 다현 ↔ 지율 ↔ 윤아 셋이: a link of a chain of people.
    const chained = (!token.josa || (token.josa === "이" && token.stem.length === 1)) && !ledgerBare && arrowChains(tokens, sentence).get(i)?.cued === true;
    // 처음 받은 애 로하, 그다음 해솔: the next of a sequence whose first is someone.
    const nextBare = !ledgerBare && !chained && nextInLine(tokens, i, sentence, (k) => isPerson(k) || isGuess(k));
    // 단톡 지분 로하 70% 해솔 25%: a share of a whole split among people.
    const shareBare = !token.josa && !ledgerBare && !chained && !nextBare && sharedOut(tokens).has(i);
    // 돈만 받고 잠수탄 정훈 ㅋㅋ, 집앞까지 찾아온 재윤..: the one the clause before tells of, closing the message.
    const head =
      (!token.josa || (token.josa === "이" && token.stem.length === 1)) && !owner && !belongsTo && !opening && !bareObject && !clauseOpening && !pairFirst && !relationBare && !postBare
        ? clauseHeadName(tokens, i, sentence, { ...context, sentence })
        : // 귓속말하는 로하랑 해솔 ㅡㅡ: the first of the two, with 랑.
          /^(?:랑|이랑|하고|와|과)$/.test(token.josa) && !owner && !belongsTo
          ? clauseHeadName(tokens, i, sentence, { ...context, sentence })
          : null;
    // 걔 로하 진짜 이상해, 얘 해솔 맞지?: a bare word right after 걔, 얘 or 쟤 written bare, the one it points at.
    const pointedBare =
      !token.josa && !owner && !belongsTo && !opening && !bareObject && !clauseOpening && !pairFirst && !pairSecond && !relationBare && afterPointing(sentence, tokens, i, context);
    // 로하 봤는데, 해솔 마주쳤어: with no one before it to do so, whom the speaker saw or met.
    // 로하 보면 숨이 막혀요, 해솔 만났는데: opening a message, the one the speaker sees or meets as well.
    // 해솔 데리러 갔는데, 로하 데리고 왔어: the one taken along, as well.
    const seenOrTaken = (text: string) => SEEN.test(text) || TAKEN_ALONG.test(text);
    const seen =
      (clauseOpening && seenOrTaken(tokens[i + 1].text) && !tokens.slice(clauseAround(tokens, i).start, i).some((before) => before.role === "subject")) ||
      (opening && seenOrTaken(tokens[i + 1].text));
    // 로하 걔 진짜 이상해, 나 어제 로하 걔 봤어: 걔 written bare right after a bare word points back at it, as 걔가 does.
    const prior = tokens[i - 1];
    const pointsBack =
      !token.josa && POINTING.has(token.text) && !!prior && !prior.josa && !!tokens[i + 1] && /^\s+$/.test(sentence.slice(prior.end, token.start)) &&
      pointedName(prior.text, context);
    // 민수, 지훈, 루아가: a name in a list, with no particle of its own or only the 이 a spoken name takes (채율이,).
    const last = (!token.josa || token.josa === "이") && !owner ? listEnd(sentence, tokens, i) : -1;
    const listed = last >= 0;
    // 계좌 주인이 태린이라는 사람이었어요: the person noun ends the sentence, with the copula and no role of its own.
    const personIs = !token.role && !!personIsWord(token.text);
    // 로하라는 애 있잖아, 해솔이란 애 알아?: the word for the person introduced, with no particle of its own.
    const introducedBare =
      !token.josa && !personIs && (PLAIN_PERSON.test(token.stem) || ROLE_NOUNS.has(token.stem) || GENERIC_PERSON.has(token.stem)) && !!introducedName(tokens, i, context);
    // 우리 반에 라온이라고 있는데, 혹시 태이라고 알아?: someone named and then said to be there, or asked after.
    const namedAside = token.role === null && /^이?라고$/.test(token.josa) ? nameGivenAside(sentence, tokens, i, context) : null;
    // 로하 엄마 화났대, 채율 선배 진짜 친절함: a name and who someone is to them open a message, the particle left out.
    // 로하 엄마 와서 난리 쳤어요: coming or going, then what they did. 문 닫을 때쯤 로하 남자친구 와서: after a clause of
    // when, the message opens again.
    const kinOpening =
      !token.josa && ROLE_NOUNS.has(token.text) && !!prior && !prior.josa && !!tokens[i + 1] && (standsApart(tokens[i + 1]) || CAME_OR_WENT.test(tokens[i + 1].text)) &&
      ((tokens.slice(0, i - 1).every((before) => !before.josa && (OPENERS.has(before.text) || JAMO_RUN.test(before.text) || PICTURES.test(before.text))) && i <= 3) ||
        (i >= 2 && WHEN_THEN.test(tokens[i - 2].text))) &&
      (isNameToken(tokens, i - 1, context) || !!nameBefore(tokens, i - 1, token, context));
    // 엄마 또 화냄, 김 팀장 오늘 또 야근 시킴: who someone is to the speaker, opening a chat message bare, before what
    // they did.
    const roleOpening = !token.josa && !owner && !belongsTo && !listed && bareRoleOpens(tokens, i, sentence, isPerson) >= 0;
    // 엄마 아빠 또 싸움: the first of two of a kind named together, with the second.
    const rolePairFirst = !token.josa && !owner && !belongsTo && !listed && !roleOpening && pairedRoleFirst(tokens, i, sentence, isPerson);
    // 상호 폭행으로, 상호 합의로: a name that is also an ordinary noun and an adverb, bare before a noun it makes one with.
    // Not 상호 때문에, 상호 가방 던짐: whose doing it is, or who did something to the thing.
    if (!token.josa && !owner && !belongsTo && !doerOfThing && isAdverbName(token.stem) && isCommonWord(token.stem) && !!tokens[i + 1] && isWord(tokens[i + 1].stem) && adverbGoesWith(token.stem, tokens[i + 1]))
      continue;
    // 때린 건 로하 일당이에요, 해솔 일행이었고: a gang after a name, with the copula and no role of its own.
    const groupIs = !token.role && !!tokens[i - 1] && !tokens[i - 1].josa && /^\s+$/.test(sentence.slice(tokens[i - 1].end, token.start)) && !!groupThenCopula(token.text);
    // 로하 그 애 알아요?, 해솔 그 인간 또 지각함: the name and 그 애 written bare after it, as 그 애가 would point back.
    const thatOneBare = !token.josa && !token.role && /^[그이]$/.test(tokens[i - 1]?.text ?? "") && !!tokens[i + 1] && !!namedThenPointed(sentence, tokens, i, context);
    // 나랑 은채아 둘 다 맞았어요, 언니랑 김민수 둘이서: a whole name with no particle, between someone and how many they are.
    const countedBare = !token.josa && !token.role && /^(?:와|과|랑|이랑|하고)$/.test(tokens[i - 1]?.josa ?? "") && /^(?:둘|셋|넷|다섯|둘이|둘이서|셋이|셋이서|모두)$/.test(tokens[i + 1]?.text ?? "") && token.stem.length > 2 && looksLikeName(token.stem);
    if (
      !token.role && !auxiliary && !countedBare && !owner && !listed && !belongsTo && !opening && !personIs && !bareObject && !pointsBack && !kinOpening && !clauseOpening && !pairFirst &&
      !pairSecond && !relationBare && !pointedBare && !roleOpening && !rolePairFirst && !introducedBare && !namedAside && !groupIs && !deedOwner && !through && !thatOneBare && !postBare && !head && !facedBare &&
      !ledgerBare && !chained && !nextBare && !shareBare && !byFullName
    )
      continue;
    if (namedAside) {
      const begin = token.start + token.text.indexOf(namedAside);
      found.push({
        at: i, text: namedAside, start: begin, end: begin + namedAside.length, particle: "", role: "subject", kind: "person",
        ambiguous: false, firstPerson: false, settled: true,
      });
      continue;
    }
    if (petName(tokens, i)) continue;
    if (isManuscript(tokens, i)) continue;
    if (byFullName) {
      found.push({ at: i, text: token.text, start: token.start, end: token.end, particle: "", role: "genitive", kind: "person", ambiguous: false, firstPerson: false, settled: true });
      continue;
    }
    // 효린이 "엄마한테: a quote, a comma or a bracket between two words keeps them apart, so they make no 효린이 엄마.
    const previous = i > 0 && /^\s*$/.test(sentence.slice(tokens[i - 1].end, token.start)) ? tokens[i - 1] : undefined;
    // 정해진 금액을, 심해진 괴롭힘이에요, 모아진 돈을: what came to be so, before the noun it tells of. Not 정해진 씨가 or
    // 정해진이 또: with a title or a particle of its own it is the name.
    if (becameSoBefore(sentence, tokens, i, context)) continue;
    // 표현하는, 사라지는: a verb before its ending, not a name before 는.
    if (/^는/.test(token.josa) && /[하되지]$/.test(token.stem) && token.stem.length >= 3 && isWord(token.stem.slice(0, -1))) continue;
    // 적은 양이지만, 공이지요: a noun and the copula 이지 with its ending, not a surname and the given name 이지.
    if (token.stem.length === 3 && token.stem.endsWith("이지") && /^(?:만|요|만요)$/.test(token.josa) && !isKnownName(token.stem, context)) continue;
    if (owner && isWord(ADNOMINAL.exec(token.stem)?.[1] ?? "")) continue;
    if (owner && isWord(ATTACHED.exec(token.stem)?.[1] ?? "")) {
      // 노지후 때문에: unless what follows the surname is a given name of the short list.
      const given = givenPart(token.stem);
      if (!given || wordClass(given, context.unlistedNames) !== "listed") continue;
    }
    // 고성방가 등: the word as written is a word of the lists, though the tokenizer cut it before a particle it ends like.
    const wordAsWritten = !!token.josa && token.stem.length >= 3 && isWord(token.text) && !isKnownName(token.stem, context);
    // 임명동의 절차, 손해보는 사람: the word as written is two everyday words (임명 + 동의, 손해 + 보는), not a surname, a
    // given name no list has and a particle. A given name of the lists stays a name: 이수민의 (이수 + 민의), 한지민의. With
    // 는 the second word is a verb (보는, 하는), since a noun and its 는 is no word of its own: 이외수는 (이외 + 수는)
    // stays a name, and so does a name before 를, which ends no word.
    // 이하정의 가방, 전세연도 저를 욕했어요: a given name the lists hold for few people and the dictionary holds too is the
    // name where the sentence tells of a person there; 조세정의 실현, 채용제도 개선안 are the two words.
    const twoWords =
      token.josa.length === 1 && token.josa !== "를" && (token.josa !== "는" || isOneSyllableVerb(token.stem[2])) && token.stem.length === 3 &&
      token.text === token.stem + token.josa && SURNAMES.has(token.stem[0]) &&
      isCommonWord(token.stem.slice(0, 2)) && isCommonWord(token.stem[2] + token.josa) && !isKnownName(token.stem, context);
    const givenClass = twoWords ? wordClass(token.stem.slice(1), context.unlistedNames) : null;
    const twoWordsAsWritten =
      twoWords && !/^(?:listed|known|widely|wordlike)$/.test(givenClass!) && !(givenClass === "shared" && toldAsPerson(sentence, tokens, i, isPerson, context));
    let entity =
      wordAsWritten || twoWordsAsWritten || ((belongsTo || deedOwner) && !listed && !bareRole(token.stem) && !ownerInFull(tokens, i, context)) || ((opening || clauseOpening || pairFirst || pairSecond || relationBare || pointedBare) && !firmBare(token.stem, context, tokens[i + 1]) && !roleOpening && !rolePairFirst)
        ? null
        : classify(token.stem, context);
    // 내 story만, 피드에 post를, reels도: a word of English written small is a thing unless it takes a particle only a person
    // takes (jake한테, amy랑).
    if (entity?.kind === "person" && /^[a-z]{3,}$/.test(token.stem) && !/^(?:한테|한텐|에게|에겐|께|더러|랑|이랑|하고|와|과)/.test(token.josa)) entity = null;
    // Read as the one something is done to, in a clause with no one who does it (갈 때 해솔 데리고 갔어요).
    let doneTo = false;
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

    const introduced = ROLE_NOUNS.has(token.stem) || GENERIC_PERSON.has(token.stem) || personIs || introducedBare ? introducedName(tokens, i, context) : null;
    const pointedAt = introduced ? null : namedThenPointed(sentence, tokens, i, context);
    // 친구들, 선배들: people of a kind, more than one. 무리, 패거리: a gang, after whose it is.
    const plural = token.stem.length > 2 && token.stem.endsWith("들") && ROLE_NOUNS.has(token.stem.slice(0, -1));
    // 채율 부부가, 로하 라인 애들이: the named person and their spouse or kin, or their clique. 로하 일당이에요, 해솔
    // 일행이었고: so with the copula after them.
    const groupStem = token.stem.length > 2 && token.stem.endsWith("들") ? token.stem.slice(0, -1) : token.stem;
    const groupNoun = GROUP_AFTER_NAME.has(groupStem) || PAIR_AFTER_NAME.has(groupStem) ? token.stem : !token.role ? groupThenCopula(token.text) : null;
    const group = !!groupNoun;
    if (personIs && !introduced) continue;
    // 김모(45) 씨가: a note may close between the name and its title.
    const hidden = i > 0 && /^\)?\s*$/.test(sentence.slice(tokens[i - 1].end, token.start)) ? hiddenBefore(sentence, tokens, i) : null;
    // ○○을 샀어요: two marks alone are a person only where someone acts, is told something or is with someone.
    if (entity && entity.surface.length === 2 && token.stem === entity.surface && onlyMarks(entity.surface) && !/^(?:subject|dative|source|comitative)$/.test(token.role ?? "")) entity = null;
    // 비타민 C가, 플랜 B를: a letter that tells things apart. 업체 B가, 은행 C에서: a firm.
    // 같은 반 A가, 우리 팀 C한테: someone there.
    if (entity && letterFor(token.stem) && previous && !previous.josa && !ROLE_NOUNS.has(previous.text) && !(/^(?:조|반|팀)$/.test(previous.text) && i > 1 && AMONG_US.test(tokens[i - 2].text))) {
      if (ORGANIZATION_SUFFIX.test(previous.text)) {
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "organization", ambiguous: true };
        while (found.length && found.at(-1)!.start >= start) found.pop();
      } else if (LETTERED.test(previous.text)) entity = null;
    }
    if (introduced) {
      start = introduced.token.start;
      entity = { surface: introduced.name, kind: "person", ambiguous: false };
    } else if (pointedAt) {
      // 로하 그 인간이: the name the words after it point back at.
      start = pointedAt.token.start;
      entity = { surface: pointedText(pointedAt.token)!, kind: "person", ambiguous: false, ...(pointedAt.tentative ? { tentative: true } : {}) };
      while (found.length && found.at(-1)!.start >= pointedAt.token.start) found.pop();
    } else if (hidden) {
      start = hidden.start;
      entity = { surface: hidden.surface, kind: "person", ambiguous: true };
      while (found.length && found.at(-1)!.start >= start) found.pop();
    } else if (
      previous &&
      (ROLE_NOUNS.has(token.stem) || (token.stem.length > 1 && token.stem.endsWith("님") && ROLE_NOUNS.has(token.stem.slice(0, -1))) ||
        plural || group || NAMED_ELDER.has(token.stem) || (token.stem === "샘" && !previous.josa) ||
        // 피건호 병장이, 하지람 감독이: a rank or a post no list of roles has, after a whole name.
        (!previous.josa && /^(?:병장|상병|일병|이병|하사|중사|상사|소위|중위|대위|감독|코치|사범|목수|간호사|관장|총무)(?:님)?$/.test(token.stem) && !found.some((one) => one.start === previous.start) && unlistedWhole(previous.text, context)))
    ) {
      const lead = previous.text;
      if (group || plural) {
        // 로하 친구들이, 채율이네 무리가: only a name before them makes them someone's. Not 한국의 여친들 or 대전 동생들,
        // where a word of the dictionary says what kind of people they are.
        const noun = groupNoun && groupNoun !== token.stem ? { ...token, stem: groupNoun, josa: "" } : token;
        before = isNameToken(tokens, i - 1, context) ? null : nameBefore(tokens, i - 1, noun, context);
        const kind = before ? wordClass(before.name, context.unlistedNames) : null;
        // 진수 일가와, 보람 가족이: before a family a name of the lists that is also a word is the name.
        if (before && (kind === "dictionary" || kind === "everyday" || (kind === "wordlike" && !FAMILY_GROUP.has(noun.stem.replace(/들$/, ""))))) before = null;
        if ((isNameToken(tokens, i - 1, context) && !becameSoBefore(sentence, tokens, i - 1, context) && !actsHerself(tokens, i, context)) || before) {
          start = previous.start;
          entity = { surface: sentence.slice(start, token.start + noun.stem.length), kind: "person", ambiguous: false, tentative: before ? !before.strong : undefined };
          const last = found.at(-1);
          if (last && last.start >= previous.start && last.end <= previous.end) found.pop();
        }
      } else if (!previous.josa && DEMONSTRATIVE.has(lead) && GENERIC_PERSON.has(token.stem) && !(lead === "한" && tokens[i - 2]?.role === "object")) {
        // "그 친구가": a demonstrative plus a generic person noun.
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
      } else if (
        !previous.josa && (YOUNG_TITLE.has(lead) || (lead === "학생" && FAMILY_OF_STUDENT.has(token.stem))) && !!tokens[i - 2] && !tokens[i - 2].josa &&
        /^\s+$/.test(sentence.slice(tokens[i - 2].end, previous.start)) && youngTitled(tokens[i - 2].text, context)
      ) {
        // "하린 양 어머님이", "민준 군 아버님께": the family of a young person named with 양 or 군. Not 양 (a surname) and
        // 어머님. "로하 학생 어머님이", "해솔 학생 부모님께": as a school writes of a student's family; a word no list has
        // stays a guess there, as before 학생 alone.
        start = tokens[i - 2].start;
        const guess = lead === "학생" && tokens[i - 2].text.length === 2 && !isKnownName(tokens[i - 2].text, context) && wordClass(tokens[i - 2].text, context.unlistedNames) === "unknown";
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: false, ...(guess ? { tentative: true } : {}) };
        const last = found.at(-1);
        if (last && last.start >= start && last.end <= previous.end) found.pop();
      } else if (
        !previous.josa && (ROLE_NOUNS.has(lead) || WHICH_ONE.has(lead) || (previous.end === token.start && ROLE_NOUNS.has(lead + token.stem))) &&
        !!tokens[i - 2] && !tokens[i - 2].josa && /^\s+$/.test(sentence.slice(tokens[i - 2].end, previous.start)) &&
        !ROLE_NOUNS.has(tokens[i - 2].stem) && !PRONOUNS.has(tokens[i - 2].stem) &&
        // 오기 전 엄마가, 출발하기 전 팀장님이: before someone came or set out, not someone's former one.
        !(lead === "전" && tokens[i - 2].stem.endsWith("기") && !isNameToken(tokens, i - 2, context) && (tokens[i - 2].stem.length > 2 || isVerbStem(tokens[i - 2].stem.slice(0, -1)))) &&
        (isNameToken(tokens, i - 2, context) ||
          !!(before = nameBefore(tokens, i - 2, previous.end === token.start ? { ...token, stem: lead + token.stem } : ROLE_NOUNS.has(lead) ? previous : token, context)))
      ) {
        // "로하 담임 선생님께", "민수 친구 엄마가": two words for who someone is, after the name they belong to. "해솔 전
        // 남친이", "로하 새 엄마가": a former, a new or the present one. Not 김 팀장: 전 and 현 are surnames too, but only
        // after a name. "로하 학원쌤이": one word the spacing model cut in two (학원 쌤).
        start = tokens[i - 2].start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: false, tentative: before ? !before.strong : undefined };
        while (found.length && found.at(-1)!.start >= start) found.pop();
      } else if (!previous.josa && ((lead.length === 1 && SURNAMES.has(lead) && !(lead === "어" && i === 1) && !(lead === "한" && tokens[i - 2]?.role === "object")) || COMPOUND_SURNAMES.has(lead))) {
        // "김 팀장이": a surname with a title. Not 어 남편이, 어 팀장님이, where someone starts to speak, nor 욕을 한 팀장님을.
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
      } else if (!previous.josa && ((NEIGHBOUR.has(lead) && GENERIC_PERSON.has(token.stem)) || (surnameAlone(lead) && !(lead === "한" && tokens[i - 2]?.role === "object")))) {
        // "옆집 아저씨가": someone of next door. "박씨 할아버지한테": by the surname.
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
      // 욕을 한 고모부를, 전화를 한 팀장님이: 한 of 하다, and no 한 씨.
      } else if (!isSmallThing(tokens, i - 1) && !NO_NAME_BEFORE.test(previous.text) && !(previous.text === "한" && tokens[i - 2]?.role === "object") && !isPassbook(tokens, i) && !(previous.josa === "이" && /^(?:유치원생|초등학생|초딩|중학생|고등학생|대학생|어린애|애기|아기|갓난아기)$/.test(token.stem)) && !actsHerself(tokens, i, context) && !seasonThen(tokens, i - 1) && !doingThen(previous, tokens[i - 2]) && (isNameToken(tokens, i - 1, context) || (before = nameBefore(tokens, i - 1, token, context)) || (!previous.josa && ((POST_AFTER_NAME.test(token.stem) && surnameThen(previous.stem)) || ((TITLE_AFTER_WHOLE.test(token.stem) || (ROLE_NOUNS.has(token.stem) && /^(?:list|word)$/.test(wholeName(previous.text, context.unlistedNames)?.by ?? "") && !looksVerbal(previous.text) && !isWord(previous.text.slice(0, 2)))) && (unlistedWhole(previous.text, context) || (!!wholeName(previous.text, context.unlistedNames) && !/[한된던는할될은운]$/.test(previous.text) && !isOfVerb(previous.text)))))))) {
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
        ? !!splitName(previous, context, token.stem) || (previous.text.length === 3 && (looksLikeName(previous.text) || (token.stem === "씨" && titledApart(previous.text, token.stem, context))))
        : titledApart(withoutNote(previous).text, token.stem, context))
    ) {
      // "지원 씨가", "하람 님이", "김민수(45) 씨가": a name and its title written apart. The title is the evidence, so the name
      // need not be a listed one.
      // 제갈린 씨가, cut as 제 + 갈린 (my, ground): the surname of two syllables goes with it.
      const cut = tokens[i - 2], whole = !!cut && !cut.josa && cut.end === previous.start && COMPOUND_SURNAMES.has(cut.text + previous.text[0]);
      start = whole ? cut.start : previous.start;
      entity = { surface: (whole ? cut.text : "") + withoutNote(previous).text, kind: "person", ambiguous: false };
      // What was read inside the name on its own (김하 of 김하나) gives way to it.
      const last = found.at(-1);
      if (last && last.start >= previous.start && last.end <= previous.end) found.pop();
    } else if (previous && !previous.josa && YOUNG_TITLE.has(token.stem) && youngTitled(previous.text, context)) {
      // "해솔 양이", "로하 군한테": a name and the 양 or 군 of a young person, written apart. 음식 양이 is an amount.
      start = previous.start;
      entity = { surface: previous.text, kind: "person", ambiguous: false };
      const last = found.at(-1);
      if (last && last.start >= previous.start && last.end <= previous.end) found.pop();
    } else if (previous && !previous.josa && DEMONSTRATIVE.has(previous.text) && GENERIC_PERSON.has(token.stem) && !(previous.text === "한" && tokens[i - 2]?.role === "object")) {
      // "그 사람이", "이 분이".
      start = previous.start;
      entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
    } else if (previous && !previous.josa && (NEIGHBOUR.has(previous.text) || (surnameAlone(previous.text) && !(previous.text === "한" && tokens[i - 2]?.role === "object"))) && GENERIC_PERSON.has(token.stem)) {
      // "옆집 아저씨가", "윗집 사람이": someone of next door. "최씨 아저씨가": by the surname.
      start = previous.start;
      entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
    } else if (previous && (POINTING.has(token.stem) || DIALECT_POINTING.test(token.text)) && pointedText(previous) && pointedName(pointedText(previous)!, context)) {
      // "채율 걔가", "민수 얘가", "가온이 걔는": a name and the word that points at its bearer. "로하 가가": 가 is 걔 in the
      // speech of the south east, written with the particle it takes.
      start = previous.start;
      entity = { surface: pointedText(previous)!, kind: "person", ambiguous: false };
      const last = found.at(-1);
      if (last && last.start >= previous.start && last.end <= previous.end) found.pop();
    }
    // 선배들 나 빼고 단톡 만듦: people of a kind, opening the message.
    if ((roleOpening || rolePairFirst) && (!entity || entity.kind !== "person")) entity = { surface: token.stem, kind: "person", ambiguous: true };
    if (!entity && !owner && !belongsTo && !deedOwner && !(listed && !token.josa)) {
      // A given name no list has: read with the sentence around it.
      const given = readGivenName(tokens, i, isPerson, { ...context, sentence });
      if (given) entity = { surface: given.name, kind: "person", ambiguous: false, tentative: !given.strong };
    }
    // 로하로 인해 피해를 입었어요, 채율이로 인해: what a harm came from, a name of the name lists, or as a guess a word no
    // list has that looks like one. Not 과로로 인해 or 태풍으로 인해: a word of the dictionary is the cause it says.
    // 예금주가 해솔로 돼 있어요, 입금자명이 '로하'로 찍혀: as a guess too, the one a title or an account stands in.
    const cause = through === "source" || (through === "genitive" && REGISTERED.test(tokens[i + 1]?.text ?? ""))
      ? (token.stem.length === 3 && token.stem.endsWith("이") && hasFinal(token.stem[1]) ? token.stem.slice(0, 2) : token.stem) : "";
    const causeKind = cause.length === 2 ? wordClass(cause, context.unlistedNames) : null;
    if (
      !entity && causeKind && (causeKind === "known" || causeKind === "widely" || (causeKind === "unknown" && nameShape(cause) >= NAME_THRESHOLDS.act)) &&
      nameLike(cause, cause !== token.stem) && !isPredicateStem(cause) && !looksVerbal(cause)
    )
      entity = { surface: cause, kind: "person", ambiguous: false, tentative: causeKind === "unknown" };
    if (!entity && token.role && token.role !== "genitive" && token.role !== "locative" && isHangul(token.stem)) {
      // 다온과 윤슬 및 주하가: the one that takes the case of a list someone in it is read as a person, as the others are.
      const name = token.stem.length === 3 && token.stem.endsWith("이") && hasFinal(token.stem[1]) ? token.stem.slice(0, 2) : token.stem;
      const kind = name.length === 2 ? wordClass(name, context.unlistedNames) : "everyday";
      if (
        (/^(?:known|widely|shared)$/.test(kind) || (kind === "unknown" && nameShape(name) >= NAME_THRESHOLDS.evidence)) &&
        !isPredicateStem(name) && listBehind(sentence, tokens, i, isPerson) > 0
      )
        entity = { surface: name, kind: "person", ambiguous: false, tentative: kind !== "known" && kind !== "widely" };
    }
    if (!entity && (aheadOfList || likenedToGuess || doneByGuess)) {
      // As if the word right after it, the first of the list, the one it is likened to or the one who does something to
      // it, were read already: a guess.
      const leaning = (index: number) => isPerson(index) || (aheadOfList ? index === i + 1 : isGuess(index));
      const given = readGivenName(tokens, i, leaning, { ...context, sentence });
      if (given) entity = { surface: given.name, kind: "person", ambiguous: false, tentative: true };
    }
    if (!entity && either && !listed) {
      // 로하나 해솔이나 똑같아요: each of a pair no list has, shaped like a name, as a guess, when the other is a name too.
      const partner = /^(?:이나|나|이든|든|이든지|든지)$/.test(tokens[i + 1]?.josa ?? "") ? tokens[i + 1] : tokens[i - 1];
      const named = (word: Eojeol) => {
        const kind = wordClass(word.stem, context.unlistedNames);
        return /^(?:listed|known|widely|shared)$/.test(kind) || (kind === "unknown" && nameShape(word.stem) >= NAME_THRESHOLDS.act && !isPredicateStem(word.stem) && !looksVerbal(word.stem));
      };
      if (wordClass(token.stem, context.unlistedNames) === "unknown" && named(token) && partner && named(partner))
        entity = { surface: token.stem, kind: "person", ambiguous: false, tentative: true };
    }
    if (!entity && !listed && !token.josa && isHangul(token.stem) && token.stem.length === 2 && /^(?:못지않|뺨치|뺨칠)/.test(tokens[i + 1]?.text ?? "")) {
      // 로하 못지않게 해솔도 심해요: as if 만큼 stood in place of the word that measures.
      const as: Eojeol = { ...token, text: token.stem + "만큼", josa: "만큼", role: null };
      const read = readGivenName([...tokens.slice(0, i), as, ...tokens.slice(i + 2)], i, (index) => isPerson(index > i ? index + 1 : index) || isGuess(index > i ? index + 1 : index), { ...context, sentence });
      if (read && (read.strong || nameShape(read.name) >= NAME_THRESHOLDS.act)) entity = { surface: read.name, kind: "person", ambiguous: false, tentative: !read.strong };
    }
    // 오늘도 해솔 지각, 팀장은 모른 척함: read only the clause that ends on the noun of what was done, at the comma.
    const actEnd = actEndAt(sentence, tokens, i + 1);
    const clauseOf = (list: Eojeol[]) => (actEnd >= 0 ? list.slice(0, actEnd + 1) : list);
    // 수정 나한테 떠넘김: a word the dictionary has, bare before a verb that still lacks the thing it takes, is that thing.
    const worded = /^(?:wordlike|dictionary)$/.test(wordClass(token.stem, context.unlistedNames)) && thingLeftOpen(tokens, i);
    // 로하들 모여서, 해솔이들 또 몰려옴: a name and 들, bare, opening the message.
    const pluralBare = /^[가-힣]{2}이?들$/.test(token.stem) && !ROLE_NOUNS.has(token.stem.slice(0, -1)) && !GROUP_AFTER_NAME.has(token.stem.slice(0, -1));
    if (!entity && opening && !listed && isHangul(token.stem) && (token.stem.length === 2 || pluralBare) && !isAdverbWord(token.stem) && !worded) {
      // As if 이/가 followed: the same evidence a subject needs, and a shape like a name for any guess. As if 을/를
      // followed before seeing or meeting (로하 보면 숨이 막혀요). Not 대충 나 무시함 or 그래 나 무시해라: an adverb or an
      // interjection says how, not who.
      const subject: Eojeol = seen ? asIf(token, "을", "object") : asIf(token, "이", "subject");
      let read = readGivenName(clauseOf([...tokens.slice(0, i), subject, ...tokens.slice(i + 1)]), i, isPerson, { ...context, sentence });
      // 해솔 데리러 갔는데: before what is done to a person, with nothing read of the word as the one who does it, the one it
      // is done to.
      if (!read && !seen && DONE_TO_SOMEONE.test(tokens[i + 1]?.text ?? "")) {
        read = readGivenName([...tokens.slice(0, i), asIf(token, "을", "object"), ...tokens.slice(i + 1)], i, isPerson, { ...context, sentence });
        doneTo = !!read;
      }
      // 초아 내 프사 캡처해 감: what only a person does to the speaker or what is theirs needs less of a name's look.
      // 보람 왜 나 무시함, 수영 나 빼고 감: a word the dictionary has, bare, stays a guess (수영 may be where they went).
      if (read && (read.strong || nameShape(read.name) >= bareShapeNeeded(read)))
        entity = { surface: read.name, kind: "person", ambiguous: false, tentative: !read.strong || /^(?:wordlike|dictionary)$/.test(wordClass(read.name, context.unlistedNames)) };
      else {
        doneTo = false;
        // ㅋㅋㅋㅋ 리온 진짜 미쳤나 봐: a word no list has that looks very much like a name, opening a message, as a guess.
        if (
          !read && !pluralBare && wordClass(token.stem, context.unlistedNames) === "unknown" && nameShape(token.stem) >= NAME_THRESHOLDS.cue &&
          !isPredicateStem(token.stem) && !looksVerbal(token.stem) && !conjugatedWithNi(token.stem)
        )
          entity = { surface: token.stem, kind: "person", ambiguous: false, tentative: true };
      }
    }
    if (!entity && clauseOpening && !listed && !isAdverbWord(token.stem) && !worded) {
      // As if 이/가 followed, or 을/를 before what the speaker saw or met: the evidence a subject or an object needs, and
      // a shape like a name. Nothing is read from the shape alone here.
      const object = asIf(token, "을", "object");
      const as = seen ? object : asIf(token, "이", "subject");
      let read = readGivenName(clauseOf([...tokens.slice(0, i), as, ...tokens.slice(i + 1)]), i, isPerson, { ...context, sentence });
      // 갈 때 해솔 데리고 갔어요: before what is done to a person, with nothing read of the word as the one who does it,
      // the one it is done to.
      if (!read && !seen && DONE_TO_SOMEONE.test(tokens[i + 1]?.text ?? "") && !tokens.slice(clauseAround(tokens, i).start, i).some((before) => before.role === "subject")) {
        read = readGivenName([...tokens.slice(0, i), object, ...tokens.slice(i + 1)], i, isPerson, { ...context, sentence });
        doneTo = !!read;
      }
      if (read && (read.strong || nameShape(read.name) >= bareShapeNeeded(read)))
        entity = { surface: read.name, kind: "person", ambiguous: false, tentative: !read.strong || /^(?:wordlike|dictionary)$/.test(wordClass(read.name, context.unlistedNames)) };
      else doneTo = false;
    }
    if (!entity && token.josa && !listed) {
      const read = fullNameByContext(sentence, tokens, i, isPerson, context) ?? wholeNameByContext(sentence, tokens, i, isPerson, context);
      if (read) entity = { surface: token.stem, kind: "person", ambiguous: false, tentative: !read.strong };
    }
    if (!entity && relationBare && !listed && !isAdverbWord(token.stem)) {
      // As if 이/가 followed: the evidence a subject needs, the relation word right before it, and something the clause
      // tells of it (친구 네일 진짜 예쁨 is the friend's nails). Bare, a word no hand list has stays a guess.
      const as = asIf(token, "이", "subject");
      const evidence = givenNameEvidence([...tokens.slice(0, i), as, ...tokens.slice(i + 1)], i, isPerson, { ...context, sentence });
      const told = !!evidence && (evidence.act || evidence.moves || evidence.felt || evidence.toSpeaker || evidence.aPerson || evidence.actedOn || evidence.actedOnByPerson);
      let read = told ? decideGivenName(evidence) : null;
      // 친구 로하 있잖아, 옆 반 해솔 알아?: someone the listener may know, by who they are. A word of the dictionary (언니
      // 니트 있잖아) only where the sentence then points back at a person.
      if (!read && THERE_OR_KNOWN.test(tokens[i + 1]?.text ?? "")) {
        const kind = wordClass(token.stem, context.unlistedNames);
        const pointed = tokens.slice(i + 2).some((after, k) => POINTED_BACK.test(after.stem) || (after.stem === "그" && !after.josa && GENERIC_PERSON.has(tokens[i + 3 + k]?.stem ?? "")));
        if (!/^(?:dictionary|wordlike)$/.test(kind) || pointed) read = introducedGivenName(token.stem, context, false);
      }
      if (read && (read.strong || nameShape(read.name) >= NAME_THRESHOLDS.act))
        entity = { surface: read.name, kind: "person", ambiguous: false, tentative: !read.strong || !/^(?:listed|known|widely)$/.test(wordClass(read.name, context.unlistedNames)) };
    }
    if (!entity && head && !listed) entity = { surface: head.name, kind: "person", ambiguous: false, tentative: !head.strong };
    if (!entity && facedBare && !listed) {
      const kind = wordClass(token.stem, context.unlistedNames);
      if (/^(?:listed|known|widely)$/.test(kind)) entity = { surface: token.stem, kind: "person", ambiguous: false };
      else if (/^(?:unknown|shared)$/.test(kind) && nameShape(token.stem) >= NAME_THRESHOLDS.act) entity = { surface: token.stem, kind: "person", ambiguous: false, tentative: true };
    }
    if (!entity && (chained || nextBare || shareBare) && !listed) {
      // A name of the lists is the one the link names; a word no list has, or one people are named with, by its shape a guess.
      const name = token.josa ? token.text : token.stem, kind = wordClass(name, context.unlistedNames);
      if (isHangul(name) && name.length >= 2 && name.length <= 4 && nameLike(name)) {
        if (looksLikeName(name) || /^(?:listed|known|widely)$/.test(kind)) entity = { surface: name, kind: "person", ambiguous: false };
        else if ((/^(?:unknown|shared)$/.test(kind) && nameShape(name) >= NAME_THRESHOLDS.act) || (kind === "wordlike" && nameShape(name) >= NAME_THRESHOLDS.dictionaryEvidence))
          entity = { surface: name, kind: "person", ambiguous: false, tentative: true };
      }
    }
    if (!entity && ledgerBare && !listed) {
      // A full name or a name of the lists is the one the record names; a given name alone, by its shape, a guess. A word
      // that is a name and a word of the dictionary as well (수영, 재수) only where a label of the record says it is who
      // was paid (받는분 수영): 수영 학원비 is what was paid for.
      const name = ledgerBare.name, kind = wordClass(name, context.unlistedNames);
      if (looksLikeName(name) || /^(?:listed|known|widely)$/.test(kind)) entity = { surface: name, kind: "person", ambiguous: false };
      else if (
        ((kind === "unknown" || (kind === "shared" && !(ledgerBare.spent && isDictionaryWord(name)))) && nameShape(name) >= NAME_THRESHOLDS.act) ||
        (kind === "wordlike" && (ledgerBare.labelled || ledgerBare.kinSpent) && nameShape(name) >= NAME_THRESHOLDS.dictionaryEvidence)
      )
        entity = { surface: name, kind: "person", ambiguous: false, tentative: true };
    }
    if (!entity && postBare && !listed) {
      // A full name is the one who holds the post; a given name alone, by its shape, is a guess unless a list has it. In a
      // list of posts and names (팀장 로하, 대리 해솔 등이), the list reads them.
      const kind = wordClass(token.stem, context.unlistedNames);
      if (looksLikeName(token.stem) || /^(?:listed|known|widely)$/.test(kind)) entity = { surface: token.stem, kind: "person", ambiguous: false };
      else if (nameShape(token.stem) >= NAME_THRESHOLDS.act) entity = { surface: token.stem, kind: "person", ambiguous: false, tentative: true };
    }
    if (!entity && pointedBare && !listed && !isAdverbWord(token.stem)) {
      // 걔 민수 진짜 이상해: a name of the lists is the one 걔 points at. A word no list has is read as if 이/가 followed, by
      // its shape, as a guess.
      const kind = wordClass(token.stem, context.unlistedNames);
      if (kind === "listed" || kind === "known" || kind === "widely") entity = { surface: token.stem, kind: "person", ambiguous: false };
      else {
        const read = readGivenName([...tokens.slice(0, i), asIf(token, "이", "subject"), ...tokens.slice(i + 1)], i, isPerson, { ...context, sentence });
        if (read && nameShape(read.name) >= NAME_THRESHOLDS.act) entity = { surface: read.name, kind: "person", ambiguous: false, tentative: true };
      }
    }
    const one = pairFirst ? i : i - 1;
    if (!entity && (pairFirst || pairSecond) && !listed && !isAdverbWord(tokens[one].stem) && !isAdverbWord(tokens[one + 1].stem)) {
      // As if the first had 랑 and the second 이/가: the evidence of two who act together, and shapes like names.
      const asWith = tokens[one].josa ? tokens[one] : asIf(tokens[one], "이랑", "comitative");
      const asSubject = asIf(tokens[one + 1], "이", "subject");
      const as = [...tokens.slice(0, one), asWith, asSubject, ...tokens.slice(one + 2)];
      const read = readGivenName(as, i, isPerson, { ...context, sentence });
      if (read && (read.strong || nameShape(read.name) >= NAME_THRESHOLDS.act))
        entity = { surface: read.name, kind: "person", ambiguous: false, tentative: !read.strong || /^(?:wordlike|dictionary)$/.test(wordClass(read.name, context.unlistedNames)) };
    }
    if (!entity && bareObject && !isAdverbWord(token.stem)) {
      // As if 을/를 followed: the same evidence the one something is done to needs, and a shape like a name.
      const read = readGivenName([...tokens.slice(0, i), asIf(token, "을", "object"), ...tokens.slice(i + 1)], i, isPerson, { ...context, sentence });
      if (read && (read.strong || nameShape(read.name) >= NAME_THRESHOLDS.act))
        entity = { surface: read.name, kind: "person", ambiguous: false, tentative: !read.strong || /^(?:wordlike|dictionary)$/.test(wordClass(read.name, context.unlistedNames)) };
    }
    // 고모부가 지훈 씨 물통을 던졌어요: the title, taken out of the words, says that the name is someone's.
    if (!entity && belongsTo && context.titled?.has(token.start) && ownsByTitle(tokens, i, context, isPerson)) entity = { surface: token.stem, kind: "person", ambiguous: false };
    // 채율이 휴대폰을, 로하 가방에, 채율이 때문에: whose thing, doing or word it is says that the word is someone.
    let vouched = false, bareOwner = false;
    // A guess from the act gives way to whose thing it is: 민수가 채율이 얼굴을 때렸어요.
    // 서하 때문에, 로아 몰래: a name of the lists that is also a rare entry is no firm name bare, but may still be read
    // from the word after it as a name no list has would be.
    const unsureOwner = !!entity && !entity.tentative && (owner || belongsTo || deedOwner) && !firmOwner(token, entity, start, context);
    if ((!entity || entity.tentative || unsureOwner) && !listed && !doerOfThing) {
      const next = tokens[i + 1];
      const said = !!next && (OWNED.test(next.text) || SAID.test(next.text) || THOUGHT.test(next.text));
      // 가을이 때문에, 선율이 거예요, 구슬이 쪽에서: what only a person's can be, after the 이 only a spoken name takes.
      // 해든이 몰래 만났어요; 노을이 대신 제가 전화했어요, where another does what is done instead.
      const forced =
        !!next && (toldTo || saysWhat || OWNED.test(next.text) || THING_OF.test(next.text) || SIDE_OF.test(next.text) || next.text === "몰래" || deedJudged(tokens, i + 1) ||
          (next.text === "대신" && /^(?:이|가|께서)$/.test(tokens[i + 2]?.josa ?? "")));
      // 엄마가 사준 패딩, 누나가 사준 가방: right after the one who does it, a bare word that is a verb before a noun tells
      // what they did with the thing, not whose it is, unless the lists call it a name outright (도준, 서준).
      const verbAfterDoer =
        !token.josa && i > 0 && tokens[i - 1].role === "subject" && /^(?:이|가|께서)$/.test(tokens[i - 1].josa) && conjugatesStem(token.text) &&
        !/^(?:listed|known|widely)$/.test(wordClass(token.text, context.unlistedNames));
      const whose = verbAfterDoer ? null :
        givenNameOwning(token, messageKindAt(tokens, i + 1) ? tokens[i + 2] : asBelonging(next), context, deedOwner) ??
        (said || forced || possessing(next) || (!!next && (WHOSE.test(next.text) || DEED_HELD.test(next.text))) ? linkedGivenName(token, context, !said && !forced, forced) : null) ??
        (owner && !BY_MEANS.test(next?.text ?? "") ? bareGivenName(token, context, !!next && SAID.test(next.text)) ?? (beside === "subject" ? speakerBefore(token, context) : null) : null);
      if (whose && (!entity || whose.strong || unsureOwner)) {
        entity = { surface: whose.name, kind: "person", ambiguous: false, tentative: !whose.strong };
        vouched = true;
        // 태이 카톡을: the 이 the word was cut at is the name's own, so the name stands bare before the thing.
        bareOwner = whose.name === token.text;
      }
    }
    if (!entity && !listed && !token.josa) {
      const name = wholeName(token.text, context.unlistedNames), next = tokens[i + 1];
      if (name && name.by !== "odd") {
        // 피온유 차 블랙박스에, 어금별 글씨가 맞아요: whose what a person has or writes is.
        if (!name.pointing && next && (OF_A_PERSON.has(next.stem) || IN_ONES_HAND.test(next.stem)) && (tokens[i + 2] || next.josa)) {
          entity = { surface: token.text, kind: "person", ambiguous: false, tentative: true };
          vouched = bareOwner = true;
        }
        // 야 방구름 너 내 돈 언제 갚을 거야: called so.
        else if (/^(?:야|어이)$/.test(previous?.text ?? "") && next && /^(?:너|니가|네가|넌|너는|니|내)$/.test(next.text)) entity = { surface: token.text, kind: "person", ambiguous: false, tentative: name.by === "short" };
        else if (opening || clauseOpening || seen || SINCE_WHEN.test(previous?.text ?? "")) {
          // 어제 봉여울 안 옴, 내일 서문별하 만나서: as if 이 or 을 followed.
          const met = seen || /^(?:만나|만났|데리|불러|보러|찾아)/.test(next?.text ?? "");
          const read = met ? { strong: false } : wholeNameByContext(sentence, [...tokens.slice(0, i), asIf(token, "이", "subject"), ...tokens.slice(i + 1)], i, isPerson, context);
          if (read) { entity = { surface: token.text, kind: "person", ambiguous: false, tentative: true }; doneTo ||= met; }
        }
      }
    }
    // 채율이, 루아, 하엘이가: a name of the name lists that is no hand list's, or a word no list has that looks much like
    // a name, in a list with someone already read as a person. Not a word of the dictionary that only looks like one
    // (의한, 중순). 태이, is the name 태이, not 태 with the spoken 이.
    const item = token.josa && !(token.josa === "이" && token.stem.length < 2) ? token.stem : token.text;
    const itemClass = wordClass(item, context.unlistedNames);
    const vouchers = listed ? listVouched(sentence, tokens, i, last, isPerson) : 0;
    const vouchedList = vouchers > 0;
    let readAsList = false;
    // 나래 및 미르가: beside someone read only as a guess, a word no list has or one people are named with that looks
    // like a name, as a guess too.
    if (!entity && listed && !vouchedList && listVouched(sentence, tokens, i, last, isGuess) > 0 &&
      ((itemClass === "unknown" || itemClass === "wordlike") && nameShape(item) >= NAME_THRESHOLDS.act)) {
      entity = { surface: item, kind: "person", ambiguous: false, tentative: true };
      readAsList = true;
    }
    // 유나, 해나, 초아 등이, 나래 및 미르가: with a person in the list, a word no list has that looks a little like a name,
    // or a word people are named with. 현서, 소망, 건우 등이: between two people, even a word of the dictionary that
    // looks a little like a name.
    if (
      !entity && vouchedList &&
      (/^(?:known|widely|shared)$/.test(itemClass) || (itemClass === "unknown" && nameShape(item) >= NAME_THRESHOLDS.evidence) ||
        (itemClass === "wordlike" && nameShape(item) >= NAME_THRESHOLDS.act) ||
        (itemClass === "dictionary" && vouchers >= 2 && item.length === 2 && !isPredicateStem(item) && nameShape(item) >= NAME_THRESHOLDS.linkedDictionary))
    )
      entity = { surface: item, kind: "person", ambiguous: false, tentative: itemClass !== "known" && itemClass !== "widely" && itemClass !== "shared" };
    // 채율, 로하, 이레 등이 저를 따돌렸어요: with no one in the list read yet, what the list does, or has done to it, is
    // told of each of them as if the case were its own, as a guess.
    // Not 위원장 인선 등을: one word and 등 is no list of people.
    const many = listed && (!LIST_CLOSE.test(tokens[last].text) || i < last - 1 ||
      (i > 0 && (LIST_GAP.test(sentence.slice(tokens[i - 1].end, token.start)) || AND.test(tokens[i - 1].text))));
    if (!entity && many && i < last && isHangul(item) && item.length === 2 && itemClass !== "everyday" && itemClass !== "listed") {
      const role = tokens[last].role;
      const josa = role === "subject" ? (hasFinal(item) ? "이" : "가") : role === "object" ? (hasFinal(item) ? "을" : "를") : "";
      const as: Eojeol = { ...token, text: item + josa, stem: item, josa, role };
      const read = josa ? readGivenName([...tokens.slice(0, i), as, ...tokens.slice(last + 1)], i, isPerson, { ...context, sentence }) : null;
      if (read && (read.strong || itemClass === "dictionary" || nameShape(read.name) >= NAME_THRESHOLDS.act)) {
        entity = { surface: read.name, kind: "person", ambiguous: false, tentative: true };
        readAsList = true;
      }
    }
    // 서진이며 효린이며: with 며 beside a person read already, one more of those named. 채율이며 로하며: each looking
    // like a name, both as a guess.
    const nameLikeAt = (at: number) => {
      const kind = wordClass(tokens[at]?.stem ?? "", context.unlistedNames);
      return /^(?:known|widely|shared|wordlike)$/.test(kind) || (kind === "unknown" && nameShape(tokens[at].stem) >= NAME_THRESHOLDS.act);
    };
    if (!entity && both && nameLikeAt(i)) {
      const beside = isPerson(i - 1) || isPerson(i + 1);
      const partner = /^(?:이며|며)$/.test(tokens[i + 1]?.josa ?? "") ? i + 1 : i - 1;
      if (beside || nameLikeAt(partner)) entity = { surface: token.stem, kind: "person", ambiguous: false, ...(beside ? {} : { tentative: true }) };
    }
    if (!entity) continue;
    // 사고로 인해, 그 사람으로 인해: only someone named is read with 로, and by the word itself (not 유일한 가족으로 밝혀졌다).
    // 태풍 하이옌으로 인한: what kind of thing bears the name, bare before it.
    if (through && (entity.kind !== "person" || entity.ambiguous || start !== token.start || (!!previous && !previous.josa && NAMED_KIND.has(previous.text)))) continue;
    // 엄마 때문에, 팀장 잔소리 너무 심함: whose doing or word it is; 엄마도 화냄, 선생님도 몰랐대: one who acts as well. A
    // word of BARE_ROLE is someone there, though no one named. Not 친구도 없음, where no one is.
    const roleKept =
      roleOpening ||
      rolePairFirst ||
      (entity.kind === "person" && entity.ambiguous && (bareRole(token.stem) || (surnameAlone(token.stem) && (auxiliary || beside === "dative"))) &&
        (((owner || ((belongsTo || deedOwner) && !listed)) && !doerOfThing && !(beside === "dative" && !toldAfter(tokens, i + 2))) || (auxiliary && !either && !likened && !likenedToGuess && !both && actsAsSubject(tokens, i, isPerson))));
    if ((auxiliary || owner || listed || opening || clauseOpening || pairFirst || pairSecond || relationBare || pointedBare) && (entity.kind !== "person" || (entity.ambiguous && !roleKept))) continue;
    if ((owner || (listed && !vouchedList && !readAsList)) && !vouched && !roleKept && !firmOwner(token, entity, start, context)) continue;
    // 가디언 등이, 국가정보원장 등을, K5 및 K9을: a list that 등 closes, with no one in it to vouch, names someone only by a
    // word that may stand bare as a name; and a word with a digit is a model or a code.
    if (listed && /\d/.test(token.stem)) continue;
    const closer = !listed ? -1 : LIST_CLOSE.test(tokens[last].text) ? last : tokens.findIndex((word, k) => k > i && k < last && AND_OTHERS.test(word.text) && countedAt(tokens, k + 1) === last);
    const closedByDeung = closer >= 0;
    if (closedByDeung && !vouchedList && !readAsList && start === token.start && !listedBare(token.stem, context)) continue;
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
        beside ? beside
        : through ? through
        : toldTo ? "dative"
        : saysWhat ? "subject"
        : owner || ((belongsTo || deedOwner || bareOwner) && !listed) || likened || likenedToGuess || ownsWhatIs ? "genitive"
        : closedByDeung && i + 1 === closer ? tokens[last].role ?? "comitative"
        : listed ? "comitative"
        : either ? tokens[i + 1].role ?? "subject"
        : bareObject || seen || doneTo ? "object"
        : pairFirst || rolePairFirst ? "comitative"
        : pointsBack ? pointedRole(tokens, i)
        // 어제 걔 로하 만났어: whether 걔 is 로하 or the one who met them, 로하 is the one met.
        : pointedBare ? (DONE_TO_SOMEONE.test(tokens[i + 1]?.text ?? "") ? "object" : pointedRole(tokens, i))
        : token.role ?? "subject",
      kind: entity.kind,
      ambiguous: entity.ambiguous,
      firstPerson: entity.firstPerson ?? false,
      ...(entity.tentative ? { tentative: true } : {}),
      ...(listed || belongsTo || deedOwner || bareOwner || likened || likenedToGuess || either || ownsWhatIs || beside || through || toldTo || bareObject || seen || doneTo || pairFirst || rolePairFirst || pointsBack || pointedBare || doerOfThing ||
      ((opening || clauseOpening) && actEndAt(sentence, tokens, i + 1) >= 0)
        ? { settled: true }
        : {}),
    });
  }
  return settleRoles(tokens, [...found, ...restOfWholeNames(sentence, tokens, found, context)].sort((a, b) => a.start - b.start));
}
/** Particles that say what part a noun has in its clause, and no ending of a verb or of 이다 (이에요, 래요). */
const CASE = /^(?:이|가|께서|을|를|은|는|의|도|만|와|과|랑|이랑|하고|한테|에게|께|더러|한테서|에게서|한테는|에게는|한테도|에게도)$/;
/** 회사, 가게, 엄마: what is told of as someone's, right after their name. */
const THEIRS_TO_NAME = /^(?:회사|가게|매장|사무실|학원|병원|집|방|차|동네|친구|일행|부인|남편|아내|아들|딸|동생|언니|오빠|누나|형|엄마|아빠|어머니|아버지|편|쪽|측|밑|옆|앞|뒤)$/;
/**
 * 강민지 회사에 다녀요, 갈소람은 대꾸도 안 했다, 필체가 유성민 같아요, 헬스장 관장 국도영 씨 밑에서: whole names that nothing above has read. In the
 * training sentences, 22,000 of them, every word of this look with a particle of case was someone's name; without one, a verb may look so too
 * (부서진, 서운해). Each stays a guess, for this sentence alone.
 */
function restOfWholeNames(sentence: string, tokens: Eojeol[], found: Read[], context: MentionContext): Read[] {
  const out: Read[] = [];
  tokens.forEach((token, at) => {
    const word = token.josa ? token.stem : token.text, name = wholeName(word, context.unlistedNames), next = tokens[at + 1];
    if (!name || name.pointing || /^(?:short|odd)$/.test(name.by) || (token.josa ? token.text !== token.stem + token.josa || !CASE.test(token.josa) : false)) return;
    if (found.some((read) => read.start < token.end && read.end > token.start)) return;
    const push = (role: Role) => out.push({ at, text: word, start: token.start, end: token.start + word.length, particle: baseParticle(token.josa), role, kind: "person", ambiguous: false, firstPerson: false, settled: true, tentative: true });
    // Not 가디언 등이, 적은 양이지만.
    if (petName(tokens, at) || isManuscript(tokens, at) || /^등/.test(next?.text ?? "") || (word.endsWith("이지") && token.josa === "만")) return;
    if (token.josa) return void push(token.role ?? "subject");
    // 부서진 문짝, 서운해 죽겠어요, 하시자, 조카인: a verb, or a noun and 이다.
    if (name.by === "shape" || (name.by !== "word" && (looksVerbal(word) || isOfVerb(word))) || (name.surname.length === 1 && !SURNAMES.has(name.surname) && !RARE_SURNAMES.has(name.surname)) || (name.by !== "word" && /[해한할함합했다자니인길래]$/.test(word) && isWord(word.slice(0, -1))) ||
      // 안 나타남: a verb made a noun. Not 유아름, whose given name the lists have.
      (name.by !== "word" && decompose(word.at(-1)!)?.final === "ㅁ" && !/^(?:listed|known|wordlike)$/.test(wordClass(name.given, context.unlistedNames)))) return;
    if (name.by === "list" && name.surname.length === 1 && isWord(word.slice(0, 2))) return;
    if (next && SPACED_TITLE.has(next.stem)) return void push(next.josa && next.role ? next.role : tokens[at + 2] && !next.josa ? "genitive" : "subject");
    // 야 고노을 너 어디야: called so. 방여울 때문에: whose doing it is.
    if (next && /^(?:야|어이|얘)$/.test(tokens[at - 1]?.text ?? "") && /^(?:너|니가|네가|넌|너는|니|내)$/.test(next.text)) return void push("subject");
    if (next && /^(?:때문|덕분|탓|대신|몰래|말고|빼고)/.test(next.text)) return void push("genitive");
    if (next && (THEIRS_TO_NAME.test(next.stem) || OF_A_PERSON.has(next.stem) || IN_ONES_HAND.test(next.stem))) return void push("genitive");
    // Not 모바일 게임: right before another noun, unless something parts them.
    if (next && !looksVerbal(next.text) && !/^(?:같|맞|아니|또|안$|못$|그|걔|쟤|있|알|말이)/.test(next.text) && /^\s+$/.test(sentence.slice(token.end, next.start))) return;
    // 탁연우가 체육시간에 봉준혁 밀었어: done to them, where someone else does it.
    const { start } = clauseAround(tokens, at), acts = tokens.slice(start, at).some((before) => before.role === "subject" && /^(?:이|가|께서|은|는)$/.test(before.josa));
    push(acts && !!next && looksVerbal(next.text) && !/^(?:같|맞|아니|있|없|이)/.test(next.text) ? "object" : "subject");
  });
  return out;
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

/** 한수빈은 이서연이 돈을 돌려줬다는 말을 들었다: the 이 that runs a given name on (채율이 휴대폰) does not follow a whole name, so here it marks who acts. */
const surnamed = (name: string) => (name.length === 3 && (SURNAMES.has(name[0]) || (ANY_SURNAME.has(name[0]) && wordClass(name) === "unknown"))) || (name.length === 4 && COMPOUND_SURNAMES.has(name.slice(0, 2)));
/** 저는 채율이 돈을 갚았다고 들었어요: what one hears is what another did, and no one else is named as having done it. */
function toldToHear(tokens: Eojeol[], at: number) {
  const verb = tokens.findIndex((token, k) => k > at && /(?:[다라냐자]고|[다라]는|단)$/.test(token.text));
  return verb >= 0 && tokens.slice(verb + 1, verb + 4).some((token) => /^(?:들었|들은|들어서|전해)/.test(token.text));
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
      const after = tokens[mention.at + 2];
      if ((!token.josa && (owning(next, after) || possessing(next))) || (token.josa === "이" && (owning(next, after) || SIDE_OF.test(next?.text ?? "") || next?.text === "몰래"))) {
        mention.role = "genitive";
        continue;
      }
      // 채율이 대신 제가 혼났어요, 채율이 휴대폰을 제가 가져갔어요: when someone else is the one who acts right after
      // it, the place or the thing is 채율's. Alone (채율이 대신 갔어요) 채율 may well be the one who went.
      const actor = byToken.get(mention.at + 2);
      if (
        token.josa === "이" && mention.role === "subject" && owned(next) &&
        ((actor && actor.kind === "person" && /^(?:이|가|께서|은|는)$/.test(tokens[actor.at].josa)) || someoneActs(tokens[mention.at + 2]) ||
          (subjectBefore(tokens, mention.at, byToken) && !surnamed(mention.text) && !toldToHear(tokens, mention.at)))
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
/**
 * 너 어디야?, 밥 먹었어, 빨리 와 ㅋㅋ: what follows a colon is said, with a verb, a question, an exclamation, laughter or
 * someone it is said to. Not 서울 → 부산 → 대전 or 접수, 심사, 결과: a list or a heading's words.
 */
const saidLine = (text: string) =>
  /[?？!！]|[ㅋㅎㅠㅜ]{2}/.test(text) ||
  tokenize(text).some((token) => (!token.josa && (looksVerbal(token.text) || isVerbalWord(token.text))) || SPOKEN_TO.has(token.stem) || FIRST_PERSON.has(token.stem));
/** 너, 니가, 당신, 야: words said straight to someone. */
const SPOKEN_TO = new Set("너 니 네 당신 너네 니네 너희 야 얘들아".split(" "));
function speakerOf(line: ChatLine, context: MentionContext): (Found & { start: number; named: boolean }) | null {
  // 채율♥, ★민수★: the name in a nickname, where there is one.
  const label = /[가-힣A-Za-z](?:[가-힣A-Za-z0-9 ]*[가-힣A-Za-z0-9])?/.exec(line.speaker.text)?.[0] ?? line.speaker.text;
  const found = classify(label, context);
  const named: Found | null =
    found?.kind === "person" ? found
    : (isHangul(label) && (looksLikeName(label) || (label.length === 2 && !!introducedGivenName(label, context)))) || /^[A-Z][a-z]/.test(label)
      ? { surface: label, kind: "person", ambiguous: false }
      : null;
  if (line.typed && (!(named && (label.length >= 2 || FIRST_PERSON.has(label))) || HEADS_A_LINE.test(label))) return null;
  // 경로: 서울 → 부산, 순서: 접수, 심사, 결과: typed by hand, a word of the dictionary before the colon heads what follows,
  // unless what follows is said to someone (이레: 너 어디야?, 바다: 밥 먹었어).
  if (line.typed && found?.kind !== "person" && wordClass(label, context.unlistedNames) === "dictionary" && !saidLine(line.message.text)) return null;
  const read: Found = named ?? (found?.kind === "organization" ? found : { surface: line.speaker.text, kind: "person", ambiguous: false });
  const at = line.speaker.text.indexOf(read.surface);
  return at < 0 ? null : { ...read, start: line.speaker.start + at, named: !!named };
}
/** Who sent a line of a conversation, as the word before its colon or in its first brackets calls them; null where that is no one. */
export const speakerIn = (line: ChatLine, context: MentionContext) => speakerOf(line, context);
/** 내용: 저를 때렸습니다, 증거: 사진 세 장: what heads a line of a form, and no one who says it. */
const HEADS_A_LINE = /^(?:내용|사유|제목|언제|장소|어디|시간|일시|날짜|기간|시기|증거|자료|경위|경과|상황|상태|증상|피해|피해내용|요청|요구|바람|희망|유형|종류|구분|관계|성함|이름|성명|나이|연령|성별|직업|직책|소속|부서|회사|학교|연락처|전화|주소|횟수|빈도|진단|치료|목격|신고|조치|대응|결과|결론|비고|참고|메모|기타|특이사항|계기|원인|이유|목적|질문|문의|답변)$/;
/** Whether a line is of a conversation: saved by a messenger, or typed out by hand after the name of whoever says it. */
export function isChatLine(sentence: string, context: MentionContext = {}): boolean {
  const line = chatLine(sentence);
  return !!line && (!line.typed || !!speakerOf(line, context));
}

/** 닉네임, 길드장, 판매자: right before what someone goes by online, in quotation marks. */
const GOES_BY = /^(?:닉네임|닉|별명|별칭|아이디|아뒤|계정|대화명|활동명|유저|유저명|게이머|길드장|길드원|길마|방장|부방장|운영자|판매자|구매자|상대방|상대|작성자|글쓴이|회원|스트리머|유튜버|비제이|팀원|멤버)$/;
/** 닉네임 '초코문어'가, '검은고래'가 나한테, '두부김밥'한테: someone known only by the name they use. Not '바보'라고 했어요, 영화 '가비'가. */
function nicknamesIn(sentence: string, tokens: Eojeol[]): Array<{ from: number; at: number; name: string; josa?: string }> {
  return tokens.flatMap((first, from) => {
    const at = tokens.findIndex((token, k) => k >= from && k <= from + 2 && token.closesQuote);
    if (!first.opensQuote) return [];
    // '탱크' 님이, '번개'님이: with a title, whatever else the word is.
    const [, called, titled] = /^([가-힣A-Za-z0-9 _.-]{2,14})["'”’」』] ?(?:님|씨)(이|가|은|는|을|를|한테|에게|께서|께|의|도|과|와|랑|이랑|하고|)(?=[\s,.]|$)/.exec(sentence.slice(first.start)) ?? [];
    if (called && titled !== undefined) {
      const ends = first.start + called.length + 1, last = tokens.findIndex((token, k) => k >= from && token.end > ends);
      if (last >= 0) return [{ from, at: last, name: called, josa: titled }];
    }
    if (at < 0) return [];
    const last = tokens[at], name = sentence.slice(first.start, last.start + last.stem.length), before = tokens[from - 1];
    if (!/^[가-힣A-Za-z0-9 _.-]{2,14}$/.test(name) || !/^['"’”」』]/.test(last.text.slice(last.stem.length)) || (from === at && looksVerbal(last.stem)) || (before && TITLE_KIND.has(before.stem))) return [];
    // 유튜버 '해솔'이, '3반 로하'가: read as any other name is.
    if ((name.length < 3 && !/^(?:닉네임|닉|아이디|아뒤|계정|대화명|활동명|유저명|별명|별칭)$/.test(before?.text ?? "")) || (from !== at && (/^\d|(?:반|팀|과|부|층|호)$/.test(first.text) || ROLE_NOUNS.has(first.text)))) return [];
    const named = !!before && !before.josa && (GOES_BY.test(before.text) || (ROLE_NOUNS.has(before.text) && /^(?:이|가|은|는|한테|에게|을|를)$/.test(last.josa))), animate = /^(?:한테|에게|께|더러|한테서|에게서|로부터)/.test(last.josa);
    const toMe = /^(?:이|가|은|는)$/.test(last.josa) && (tokens.slice(at + 1, at + 5).some((t) => FIRST_PERSON.has(t.stem) && /^(?:한테|에게|를|더러|보고)$/.test(t.josa)) || tokens.some((t, k) => (k < from || k > at) && /^(?:한테|에게|더러)$/.test(t.josa)));
    return named || animate || toMe ? [{ from, at, name }] : [];
  });
}
/** 닉네임, 대화명: right before what someone goes by, with or without marks around it. 닉네임 변경이: and what is done with one. */
const GOES_BY_NICK = /^(?:닉네임|닉|아이디|아뒤|대화명|활동명|별명|별칭)$/, ABOUT_NICKNAMES = /^(?:변경|설정|등록|검색|삭제|공개|추천|중복|수정|확인|도용|사용|칸|창|목록|옆|뒤|앞|밑|아래|위|비밀번호|비번|하나|두|세|여러|계정|카드|패스|로그인|로그아웃|해킹|호칭|짓|번호|정보|이름|명의|접속|차단|신고|양도|판매|거래|구매|생성|탈퇴|정지|복구|분실|유출|추적|주인|소유자|공유|대여|인증|아이콘|사진|프로필|글자|뜻|의미)/;
/** 욕하다, 보내다, 가져가다: what whoever goes by it does, and no thing of the same word. */
const NICK_ACTS = /차단|저격|스토킹|퍼뜨|퍼트|유포|도배|줬|안 줘|잠수|탈퇴|욕|협박|때[리렸려]|밀[쳤치]|말[했하]|보[냈내]|가져|뺏|빼앗|사기|신고|올[렸리려]|달았|달아|댓글|전화|연락|놀[리렸려]|괴롭|강퇴|초대|만나|만났|나타|나왔|나옴|비웃|조롱|소리|고함|훔[쳤치]|속[였이]|부탁|사과|알려/;
/** 닉네임 밤고래가 제 검을 가져갔어요, 아이디 초록우산이 욕을 올렸어요, 닉네임 까치발 님이: known only by that. */
function unquotedNicknames(tokens: Eojeol[]): Array<{ from: number; at: number; name: string; josa?: string }> {
  return tokens.flatMap((token, k) => {
    const next = tokens[k + 1], title = tokens[k + 2];
    if (!GOES_BY_NICK.test(token.text) || !next || next.opensQuote || token.opensQuote || ABOUT_NICKNAMES.test(next.text) || !/^[가-힣A-Za-z0-9_]{2,12}$/.test(next.stem)) return [];
    const cased = /^(?:이|가|은|는|을|를|한테|에게|의|랑|이랑|하고|와|과|도|께|한테서|에게서|이라는|라는)$/.test(next.josa) && next.text === next.stem + next.josa, called = !next.josa && /^(?:님|씨)$/.test(title?.stem ?? "");
    // 닉네임 카드를, 아이디 화면이: a word for a thing only where it does what someone does (닉네임 초코우유가 욕을 했어요), or is spoken to.
    const thing = isListedNoun(next.stem) && !called && !/^(?:한테|에게|께|한테서|에게서|이라는|라는)$/.test(next.josa) && !(/^(?:이|가|은|는|도)$/.test(next.josa) && tokens.slice(k + 2).some((t) => NICK_ACTS.test(t.text))) &&
      // 닉네임 딸기를 신고했어요: and is reported or shut out.
      !(/^[을를]$/.test(next.josa) && /^(?:신고|차단|고소|강퇴|추방|저격|고발)/.test(title?.text ?? ""));
    return (cased && !thing) || called ? [{ from: k + 1, at: k + 1, name: next.stem }] : [];
  });
}
/** 두고 보자는 말, 그만하자고: what one says to do together, and no one called so. */
const LET_US = /^(?:보자|가자|하자|먹자|놀자|살자|주자|두자|죽자|만나자|나가자|그만하자)$/;
/** 제 동생 의자를 던졌어요, 이모 시계를 밟았어요: a thing broken or thrown, though a few people are named so. */
const isThingBroken = (mention: Mention, tokens: Eojeol[]) => {
  if (mention.kind !== "person" || mention.firstPerson || !/^[을를]$/.test(mention.particle) || !/(?:^(?:의자|시계|모자|사과|보석|구슬|기타|상자|양말|단추)|(?:^|[ ])(?:통장|훈장|상장|방석|[가-힣]{1,3}(?:컵|통|걸레|방석|병|상자|가방|봉투)))$/.test(mention.text)) return false;
  const next = tokens.find((t) => t.start >= mention.end + mention.particle.length)?.text ?? "";
  return BREAKS_OR_TAKES.test(next) || /^(?:발로|바닥에|벽에|창밖|망가|엎|태[우웠워])/.test(next);
};
/** 원숭이가 제 안경을 부숴서, 오토바이가 제 가방을 긁어서: a beast or a machine, and no one called 원숭. */
const isNoOne = (mention: Mention) => mention.kind === "person" && !mention.firstPerson && /^(?:바람|태풍|폭우|우박|파도|번개|소나기|셔터|기계|원숭|원숭이|까마귀|오토바이|자전거|강아지|고양이|비둘기|멧돼지|고라니|트럭|버스|택시|드론|로봇|아니)$/.test(mention.text);
export function findMentions(
  sentence: string,
  tokens: Eojeol[] = tokenize(sentence),
  context: MentionContext = {},
): Mention[] {
  const nicks = [...(/['"‘“「『]/.test(sentence) ? nicknamesIn(sentence, tokens) : []), ...unquotedNicknames(tokens)];
  if (nicks.length) {
    context = { ...context, knownNames: new Set([...(context.knownNames ?? []), ...nicks.map(({ name }) => name)]) };
    // '검은고래'가: cut in two where it is no word of its own.
    tokens = tokens.flatMap((token, k) => {
      const nick = nicks.find(({ from, at }) => from <= k && k <= at);
      return !nick || (nick.from === nick.at && nick.josa === undefined) ? [token] : k === nick.at ? [{ ...token, start: tokens[nick.from].start, text: nick.name + (nick.josa ?? token.text.slice(token.stem.length)), stem: nick.name, ...(nick.josa !== undefined ? { josa: nick.josa } : {}), opensQuote: true as const, quoted: "alone" as const }] : [];
    });
  }
  if (!context.knownNames?.has("갑") && callsParties(sentence)) context = { ...context, knownNames: new Set([...(context.knownNames ?? []), ...PARTY_LETTERS]) };
  const line = chatLine(sentence);
  const speaker = line && speakerOf(line, context);
  // 창문 너머로 내 멱살을 잡음, 복도 안쪽에서: where, and no one guessed at.
  if (!line || !speaker) return mentionsIn(sentence, tokens, context).filter((m) => !(m.kind === "person" && LET_US.test(m.text)) && !isThingBroken(m, tokens) && !isNoOne(m) && !isColour(m, tokens) && !(m.tentative && !m.particle && /^(?:너머|틈|틈새|안쪽|바깥|바깥쪽|위쪽|아래쪽)/.test(tokens.find((t) => t.start >= m.end)?.text ?? "")));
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

/** 그 해 겨울 아버지가, 작년 봄 어머니가: a season after its year says when, not whose father it is. */
const seasonThen = (tokens: Eojeol[], at: number) => /^(?:봄|여름|가을|겨울)$/.test(tokens[at]?.text ?? "") && /(?:해|년|년도|올|작년|재작년|지난|올해|다음|매년)$/.test(tokens[at - 1]?.text ?? "");

/** 영화 '가비'가, 노래 ‘봄날’이, 책 『소년』을: the kind of work or thing a title in quotation marks names. */
const TITLE_KIND = new Set(
  (
    "영화 드라마 노래 곡 신곡 앨범 음반 책 소설 시 시집 동화 작품 연극 뮤지컬 공연 전시 전시회 프로그램 방송 예능 코너 웹툰 웹소설 만화 " +
    "애니 애니메이션 게임 캠페인 제도 정책 사업 행사 축제 뮤직비디오 뮤비 영상 광고 슬로건 표어 구호 문구 제목 브랜드 상품 제품 메뉴 " +
    "앱 어플 채널 가게 식당 카페 단체 그룹 밴드 법 법안 조례 작전 프로젝트 시리즈 칼럼 기사 논문 보고서"
  ).split(" "),
);
/** '3반 로하'가, '2학년 해솔'이, '7번 라온'이, '우리 반 로하'가: a class, a year or a number that labels someone. */
const LABEL_OF_SOMEONE = /^(?:\d+(?:반|학년|번|조|팀|호|동|기|학번|층|호실)|반|학년|조|팀)$/;
/** '유튜버 해솔'이, 'BJ 로하'가, '국민MC 유재석'이: what someone is known as, which may end a longer word. */
const KNOWN_AS = /(?:탐정|MC|엠씨|기자|배우|작가|개그맨|개그우먼|아나운서|앵커|화가|시인|소설가|유튜버|BJ|비제이|스트리머|크리에이터|인플루언서)$/;
/**
 * '사랑해서 남주나'는, '텍사스 복권국'은: the last word of a quotation of more than one word, or of one whose opening
 * mark is not in the text, is the end of a title or a phrase, not someone; '감독 유지태'를, '3반 로하'가 and '유튜버 해솔'이,
 * after a word for who someone is, is, and '로하 엄마'로 ends on who someone is. 영화 '가비'가: neither is a word in
 * quotation marks after the kind of work it names. ‘채율’한테 is someone.
 */
function quotedTitle(tokens: Eojeol[], at: number): boolean {
  const token = tokens[at];
  if (!token?.quoted) return false;
  const before = tokens[at - 1];
  if (token.quoted === "alone") return !!before && !before.josa && TITLE_KIND.has(before.text);
  if (ROLE_NOUNS.has(token.stem) || GENERIC_PERSON.has(token.stem)) return false;
  return !(
    before &&
    !before.josa &&
    (ROLE_NOUNS.has(before.text) || GENERIC_PERSON.has(before.text) || LABEL_OF_SOMEONE.test(before.text) || KNOWN_AS.test(before.text))
  );
}

/**
 * 김민수 씨 어머니가, 김민수 씨의 형이, 김민수씨나 박지훈씨가, 어제 김민수 씨 또 안 옴: the name as if its title were not there, where no
 * particle on the title says what part they take. Whoever has a title is someone, so the name stands though no list has it.
 */
function untitled(sentence: string, tokens: Eojeol[], context: MentionContext): { tokens: Eojeol[]; context: MentionContext } {
  const names: string[] = [], titled = new Set<number>(), out: Eojeol[] = [];
  // 유선님의, 태연 씨의: a name that is also a word is known for one by its title, and keeps it. Not 하늘 씨 어머니가, whose she is.
  const holds = (name: string, next?: Eojeol) => name.length > 2 || isKnownName(name, { ...context, knownNames: new Set([name]) }) || (!!next && (ROLE_NOUNS.has(next.stem) || GENERIC_PERSON.has(next.stem)));
  for (const [at, token] of tokens.entries()) {
    const name = out.at(-1), [, base, title] = /^([가-힣]{2,4})?(씨|님)$/.exec(token.stem) ?? [];
    if (title && /^(?:이?나|의)?$/.test(token.josa)) {
      if (base && holds(base, tokens[at + 1]) && !NOT_HONORIFIC.has(token.stem)) {
        const read = classify(token.stem, context);
        if (read?.kind === "person" && !read.ambiguous && read.surface === base) {
          names.push(base);
          titled.add(token.start);
          out.push({ ...token, text: base, stem: base });
          continue;
        }
      } else if (!base && name && !name.josa && /^\s$/.test(sentence.slice(name.end, token.start)) && holds(name.text, tokens[at + 1]) && !NOT_HONORIFIC.has(name.text + title) && titledApart(name.text, title, context)) {
        names.push(name.text);
        titled.add(name.start);
        out[out.length - 1] = { ...token, text: name.text, stem: name.text, start: name.start };
        continue;
      }
    }
    out.push(token);
  }
  return names.length ? { tokens: out, context: { ...context, titled, knownNames: new Set([...(context.knownNames ?? []), ...names]) } } : { tokens, context };
}

/** 만나요, 혼냄: verbs that take someone, which the dictionary has as nouns or not at all. */
const TAKES_SOMEONE = /^(?:만나|만남|혼내|혼냄|데려|데리)/;
/** 머리를 때렸어요, 손목을 잡았어요: what is done to a part of someone. */
/** 던지다, 부수다, 뺏다, 숨기다: what someone does to another's things. */
const BREAKS_OR_TAKES = /^(?:던[지져졌진질짐]|집어던|내던|부[수숴쉈순숨]|박살|망가|밟|걷어[차찼]|찢|뺏|빼앗|숨[기겨겼긴]|버[리려렸린]|훔[치쳐쳤친]|가져[가갔간]|뒤[지져졌진]|깨|떨어뜨|엎|쏟|낙서|구[기겨겼])/;
const PART_OF_BODY = /^(?:머리|머리채|머리카락|얼굴|뺨|볼|코|귀|목|목덜미|멱살|어깨|팔|팔뚝|손|손목|손등|가슴|배|등|등짝|옆구리|허리|엉덩이|허벅지|다리|종아리|정강이|무릎|발|발등|발목|뒤통수|이마|턱)$/;
const DONE_TO_BODY = /^(?:때[리려렸린릴림]|내리[치쳐쳤친칠침]|후려|쳤|치[고는다]|쳐|침|밀[치쳐쳤친침]|밀[었어고]|밂|꼬집|할[퀴퀸큄]|깨[물문묾]|움켜|잡[았고아은는음]|걷어[차찼찬참]|찼|차[고는]|참$|비[틀튼틂]|꺾|눌[렀러]|누[르른름]|조[르른름]|졸[랐라]|만[졌지져진짐]|더듬|긁)/;
/**
 * 선배가 온유 머리를 내리쳤어요, 박 상병이 이준호 뒤통수 때림: whose part of the body someone does something to, by a whole name or by a word that looks much
 * like one, which stays a guess. Undefined where it is no one.
 */
function whoseBody(tokens: Eojeol[], at: number, read: (at: number) => Read | undefined): "sure" | "guess" | undefined {
  const { text, stem, josa } = tokens[at], next = tokens[at + 1];
  if (josa || text !== stem || !next || !/^[을를]?$/.test(next.josa)) return undefined;
  // 봉구가 나래 폰을 벽에 던졌어요: a name of the lists, though it is a word as well, before what someone carries and another breaks or takes.
  if (next.josa && OF_A_PERSON.has(next.stem) && !PART_OF_BODY.test(next.stem) && (GIVEN_NAMES.has(text) || WORD_LIKE_GIVEN_NAMES.has(text)) && !THINGS.has(text) && tokens.slice(at + 2, at + 6).some((t) => BREAKS_OR_TAKES.test(t.text)) && tokens.slice(0, at).some((t, k) => /^(?:이|가|은|는|께서)$/.test(t.josa) && read(k)?.kind === "person")) return "guess";
  if (!PART_OF_BODY.test(next.stem) || !tokens.slice(at + 2, at + 6).some((t) => DONE_TO_BODY.test(t.text))) return undefined;
  if (text.length === 3 && looksLikeName(text) && !isWord(text)) return "sure";
  if (text.length !== 2 || isCommonWord(text) || THINGS.has(text) || /^(?:인형|동상|석상|조각|로봇|미라|해골|돼지|토끼|여우|늑대|사자)$/.test(text) || personKind(text) !== null || nameShape(text) < NAME_THRESHOLDS.dictionaryEvidence) return undefined;
  return tokens.slice(0, at).some((t, k) => /^(?:이|가|은|는|께서)$/.test(t.josa) && read(k)?.kind === "person") ? "guess" : undefined;
}
/** 갔어요, 왔어요, 다녀요: after which a bare word is where to, and not who. */
const MOVES = /^(?:가|갔|간|갈|갑|오|왔|온|와|다녀|다녔|다니|들러|들렀|들르|살아|살았|산다|삽니|도착|출발|떠나|떠났|거쳐|지나)/;
/**
 * 김민수 박지훈 때림, 김민수 박지훈 돈 안 갚음: two full names side by side in a note, which leaves their particles out; and 김민수가 박지훈 때렸어요, where the
 * one before the verb is whom it was done to. Not 김민수, 박지훈 때림, a list, nor a name beside a word that only looks like one.
 */
/** 가방, 폰, 안경: what someone has with them. */
const ONES_THINGS = /^(?:가방|책가방|폰|핸드폰|휴대폰|휴대전화|스마트폰|노트북|태블릿|지갑|안경|컵|텀블러|필통|공책|노트|교과서|책|우산|신발|운동화|구두|옷|점퍼|외투|모자|시계|이어폰|에어팟|자전거|차|사물함|서랍|의자|책상|물통|도시락|일기장|카드|키보드|인형|장난감)$/;
const isCalledSo = (word: string) => isGivenName(word) || GIVEN_NAMES.has(word) || WORD_LIKE_GIVEN_NAMES.has(word) || /^(?:가을|여름|겨울|노을|이슬|샛별|은별|한별|다솜|아름|보람)$/.test(word);
/** 보라 가방, 하늘색 우산, 가을 옷: what it is like, and not whose. */
const isColour = (mention: Mention, tokens: Eojeol[]) => mention.kind === "person" && !mention.firstPerson && !mention.particle && /^(?:보라|하늘|분홍|노랑|파랑|초록|빨강|주황|하양|검정|은색|금색|회색|갈색|남색|가을|여름|겨울|봄|진주)$/.test(mention.text) && ONES_THINGS.test(tokens.find((t) => t.start >= mention.end)?.stem ?? "");
function namesLeftBare(tokens: Eojeol[], found: Read[], context: MentionContext): Read[] {
  const readAt = new Map(found.map((mention) => [mention.at, mention])), read = (at: number) => readAt.get(at) ?? (out.at(-1)?.at === at ? out.at(-1) : undefined);
  const full = (at: number, strict: boolean) => { const { text, stem, josa } = tokens[at]; return !josa && text === stem && text.length === 3 && (isKnownName(text, context) || namedInFull(text, strict)); };
  const bare = (at: number, role: Role): Read => ({ at, text: tokens[at].text, start: tokens[at].start, end: tokens[at].end, particle: "", role, kind: "person", ambiguous: false, firstPerson: false });
  const out: Read[] = [];
  // 걔 있잖아 유나, 걔 있잖아 전에 말한 하윤이: the name of whoever is brought up, said last.
  const end = tokens.length - 1, last = tokens[end], asked = tokens.findIndex((t) => /^(?:있잖아|있자나|있지|알지|알아|기억나|기억나지)[^가-힣]*$/.test(t.text));
  // 걔 있잖아 박지훈, 그 박지훈 있지: and no guess where it is a whole name.
  const said = asked > 0 && tokens.slice(0, asked).some((t) => POINTING.has(t.stem) || /^[그저]$/.test(t.text)) ? read(asked < end ? end : end - 1) : undefined;
  if (said?.tentative && end - asked <= 4 && said.text.length === 3 && namedInFull(said.text, false)) delete said.tentative;
  if (last && asked > 0 && asked < end && end - asked <= 4 && !read(end) && /^이?$/.test(last.josa) && tokens.slice(0, asked).some((t) => POINTING.has(t.stem)) && (last.stem.length === 2 ? !!introducedGivenName(last.stem, context, true) : last.stem.length === 3 && namedInFull(last.stem, true)))
    out.push({ at: end, text: last.stem, start: last.start, end: last.start + last.stem.length, particle: last.josa, role: "subject", kind: "person", ambiguous: false, firstPerson: false, ...(isKnownName(last.stem, context) || last.stem.length === 3 || /^(?:listed|known|widely)$/.test(wordClass(last.stem, context.unlistedNames)) ? {} : { tentative: true as const }) });
  for (let at = 0; at + 1 < tokens.length; at++) {
    const next = tokens[at + 1];
    // 박지훈 이서연이 저를 때렸어요: both, by two whole names side by side.
    if (!read(at) && read(at + 1)?.kind === "person" && !read(at + 1)!.tentative && /^[이가]$/.test(next.josa) && next.stem.length === 3 && next.start - tokens[at].end === 1 && full(at, true) && isCalledSo(tokens[at].text.slice(1)) && SURNAMES.has(next.stem[0]) && isCalledSo(next.stem.slice(1))) { out.push(bare(at, "subject")); continue; }
    // 하늘이 가방을 던졌어요, 이다은 폰을 부쉈어요, 최하나 컵을 던졌어요: whose it was, by a word that people are called as well.
    const { stem: called, josa: ending, text: whole_ } = tokens[at];
    if (!read(at) && ONES_THINGS.test(next.stem) && /^(?:을|를|도|만)?$/.test(next.josa) && next.start - tokens[at].end === 1 && tokens.slice(at + 2, at + 5).some((t) => BREAKS_OR_TAKES.test(t.text))) {
      const given = ending === "이" && called.length === 2 && hasFinal(called) && isCalledSo(called) ? called : undefined, inFull = !given && whole_.length === 3 && SURNAMES.has(whole_[0]) && isCalledSo(whole_.slice(1)) && !isListedNoun(whole_) ? whole_ : undefined;
      if (given || inFull) { out.push({ at, text: (given ?? inFull)!, start: tokens[at].start, end: tokens[at].start + (given ?? inFull)!.length, particle: given ? "이" : "", role: "genitive", kind: "person", ambiguous: false, firstPerson: false, ...(inFull ? {} : { tentative: true }) }); continue; }
    }
    // 작업반장이 저와 뚜안을 밀쳤어요, 티엔과 저를 불렀어요: a word no list has, joined to the one who writes in what is done to people.
    const joined = !read(at + 1) && !!read(at)?.firstPerson && /^(?:와|과|랑|이랑|하고)$/.test(tokens[at].josa) && next.start - tokens[at].end === 1 && /^(?:을|를|한테|에게)$/.test(next.josa) && isHangul(next.stem) && next.stem.length >= 2 && next.stem.length <= 4 && wordClass(next.stem, context.unlistedNames) === "unknown" && !isListedNoun(next.stem) && personKind(next.stem) === null && !looksVerbal(next.stem) && tokens.slice(at + 2, at + 6).some((t) => DONE_TO_BODY.test(t.text) || /^(?:불[러렀]|욕|협박|놀[리려렸]|혼[냈내]|괴롭|따[돌라])/.test(t.text));
    // 석진이랑 두리가 이한이를 밀었어요: a word that looks like a name, joined to someone in what is done to another.
    // 문재희와 구본아가 저를 꼬집었어요: a surname and a name no list has, joined to someone.
    const whole = !joined && !read(at + 1) && read(at)?.kind === "person" && !read(at)!.firstPerson && /^(?:와|과|랑|이랑|하고)$/.test(tokens[at].josa) && next.start - tokens[at].end === 1 && /^(?:이|가|은|는|에게|한테|을|를)$/.test(next.josa) && surnameThen(next.stem, /^(?:이|가|은|는|에게|한테)$/.test(next.josa));
    // 총무 방기준이 문자를 보냈어요, 회원 설유나에게: who someone is, and then their name.
    const post = !whole && !joined && !read(at + 1) && !tokens[at].josa && POST_BEFORE_NAME.test(tokens[at].text) && next.start - tokens[at].end === 1 && (/^(?:이|가|은|는|에게|한테|을|를|과|와|께서|의)$/.test(next.josa) || (!next.josa && /^(?:알[지죠아]|기억나|기억하|생각나|있잖|있지|말이|말인|얘기|이야기|말하는)/.test(tokens[at + 2]?.text ?? "")) ||
      // 담당자 서지혜 설명, 팀장 남기훈 면담, 직원 한효주 고객에게: as notes are written.
      (!next.josa && next.text.length === 3 && (NOTED_DOING.test(tokens[at + 2]?.text ?? "") || COMES_BESIDE.test(tokens[at + 2]?.stem ?? "")) && (isCalledSo(next.text.slice(1)) || nameShape(next.text.slice(1)) >= 0.5))) && (surnameThen(next.stem, /^(?:이|가|은|는|에게|한테)$/.test(next.josa)) || unlistedWhole(next.stem, context));
    // 고등학교 친구 봄이가 전화했어요: a name of one syllable, with the 이 it is always said with.
    if (!read(at + 1) && !tokens[at].josa && POST_BEFORE_NAME.test(tokens[at].text) && next.start - tokens[at].end === 1 && /^[가-힣]이(?:가|는|를|한테|에게|랑|의|도)$/.test(next.text) && hasFinal(next.text[0]) && !isListedNoun(next.text.slice(0, 2))) {
      const particle = next.text.slice(2);
      out.push({ at: at + 1, text: next.text.slice(0, 2), start: next.start, end: next.start + 2, particle, role: /^[가는]$/.test(particle) ? "subject" : particle === "를" ? "object" : /^(?:한테|에게)$/.test(particle) ? "dative" : particle === "의" ? "genitive" : "comitative", kind: "person", ambiguous: false, firstPerson: false, tentative: true });
      continue;
    }
    if (whole || post) { out.push({ at: at + 1, text: next.stem, start: next.start, end: next.start + next.stem.length, particle: next.josa, role: next.role ?? "subject", kind: "person", ambiguous: false, firstPerson: false, tentative: true }); continue; }
    const alike = !joined && !read(at + 1) && read(at)?.kind === "person" && !read(at)!.firstPerson && /^(?:와|과|랑|이랑|하고)$/.test(tokens[at].josa) && next.start - tokens[at].end === 1 && /^[이가]$/.test(next.josa) && isHangul(next.stem) && next.stem.length === 2 && !isCommonWord(next.stem) && personKind(next.stem) === null && nameShape(next.stem) >= NAME_THRESHOLDS.dictionaryEvidence && tokens.slice(at + 2, at + 8).some((t) => DONE_TO_BODY.test(t.text) || /^(?:욕|놀[리려렸]|협박)/.test(t.text)) && found.some((m) => m.at > at + 1 && (m.kind === "person") && /^(?:을|를|한테|에게)$/.test(m.particle));
    if (alike) { out.push({ at: at + 1, text: next.stem, start: next.start, end: next.start + next.stem.length, particle: next.josa, role: "subject", kind: "person", ambiguous: false, firstPerson: false, tentative: true }); continue; }
    // 조장이 빈센트의 등을 때렸어요: a word no list has, whose body someone hits.
    const { stem: whose, josa: of } = tokens[at];
    if (!read(at) && of === "의" && isHangul(whose) && whose.length >= 2 && whose.length <= 4 && wordClass(whose, context.unlistedNames) === "unknown" && !isListedNoun(whose) && personKind(whose) === null && PART_OF_BODY.test(next.stem) && /^[을를]$/.test(next.josa) && tokens.slice(at + 2, at + 6).some((t) => DONE_TO_BODY.test(t.text))) {
      out.push({ at, text: whose, start: tokens[at].start, end: tokens[at].start + whose.length, particle: "의", role: "genitive", kind: "person", ambiguous: false, firstPerson: false, tentative: true });
      continue;
    }
    if (joined) { out.push({ at: at + 1, text: next.stem, start: next.start, end: next.start + next.stem.length, particle: next.josa, role: /^[을를]$/.test(next.josa) ? "object" : "dative", kind: "person", ambiguous: false, firstPerson: false, tentative: true }); continue; }
    const body = !read(at) && next.start - tokens[at].end === 1 ? whoseBody(tokens, at, read) : undefined;
    if (body) { out.push({ ...bare(at, "genitive"), ...(body === "guess" ? { tentative: true } : {}) }); continue; }
    if (next.start - tokens[at].end !== 1 || (read(at) && read(at + 1)) || !full(at, false)) continue;
    if (full(at + 1, !full(at, true)) && tokens.slice(at + 2, at + 6).some((after) => isVerbalWord(after.text))) {
      out.push(...[at, at + 1].filter((k) => !read(k)).map((k) => bare(k, "subject")));
      continue;
    }
    if (read(at)) continue;
    const verb = /^(?:안|못|또|막|자꾸|계속|매일|맨날|먼저|그냥)$/.test(next.text) ? tokens[at + 2] : next, before = [at - 1, at - 2].map(read).find((mention) => !!mention);
    if (!verb || !before || !full(at, true) || !(isVerbalWord(verb.text) || TAKES_SOMEONE.test(verb.text)) || MOVES.test(verb.text)) continue;
    if (/^(?:이|가|은|는|께서|도)$/.test(before.particle) && !tokens.slice(before.at + 1, at).some((token) => isVerbalWord(token.text) || token.role)) out.push(bare(at, "object"));
  }
  return out;
}
function mentionsIn(sentence: string, tokens: Eojeol[], context: MentionContext): Mention[] {
  ({ tokens, context } = untitled(sentence, tokens, context));
  // A person read once vouches for a neighbour the next time round: 채율이랑 한울이가, 저랑 채율은.
  let people = new Set<number>(), guesses = new Set<number>();
  let found: Read[] = [];
  const spoken = namedByCopula(contractedLinks(sentence, wholeNames(sentence, spokenParticles(spacedParticles(sentence, joinedTold(tokens, context), context), context), context), context), context);
  for (let round = 0; round < 4; round++) {
    found = readMentions(sentence, spoken, context, (index) => people.has(index), (index) => guesses.has(index)).filter(
      (mention) => mention.kind !== "person" || !quotedTitle(spoken, mention.at),
    );
    const sure = new Set(found.filter((mention) => mention.kind === "person" && !mention.tentative).map((mention) => mention.at));
    const guessed = new Set(found.filter((mention) => mention.kind === "person" && mention.tentative).map((mention) => mention.at));
    if (sure.size === people.size && guessed.size === guesses.size) break;
    people = sure;
    guesses = guessed;
  }
  // Not 이모네 가게에서, 언니네 집에: whose place it is.
  const names = (at: number) => NAMED_BY.test(spoken[at]?.josa ?? "") && !!spoken[at].role && !(spoken[at].josa === "네" && !!spoken[at + 1] && spoken[at + 1].start - spoken[at].end <= 1);
  found = [...found, ...namesLeftBare(spoken, found, context)];
  for (const { start, end } of context.seen?.get(sentence) ?? []) if (!found.some((mention) => mention.start < end && start < mention.end)) {
    const at = spoken.findIndex((token) => token.start <= start && start < token.end), token = spoken[at];
    // 규민 의자를 걷어찼다, 민재 익명 계정으로: whose it is, where it stands bare before a thing. 정희야 내 말 좀 들어 봐: and only spoken to.
    if (token && !/^(?:이?야|아)[^가-힣]*$/.test(token.text.slice(end - token.start))) found.push({ at, text: sentence.slice(start, end), start, end, particle: end < token.start + token.text.length ? token.josa : "", role: token.role ?? (spoken[at + 1] && !isVerbalWord(spoken[at + 1].text) ? "genitive" : "subject"), kind: "person", ambiguous: false, firstPerson: false });
  }
  return [...found, ...namedForAct(sentence, spoken, found, context)]
    .sort((a, b) => a.start - b.start)
    .map(({ at, settled: _settled, ...mention }) => {
      if (names(at)) return { ...mention, copula: true as const };
      // 저를 때린 사람이 지수라고 들었어요: so does the copula on a name read by what the sentence says of it.
      const rest = !mention.particle && mention.kind === "person" && !mention.firstPerson ? tokens[at].text.slice(Math.max(0, mention.end - tokens[at].start)) : "";
      return rest && NAMED_BY.test(rest) && namesWhoseAct(spoken, at) >= 0 ? { ...mention, particle: rest, role: mention.role ?? ("subject" as const), copula: true as const } : mention;
    });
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
  const said = tokens.flatMap((token, at) => {
    const name = token.role ? null : fullNameSaid(tokens, at, context);
    return name ? [{ name, start: token.start, end: token.start + name.length, strong: true }] : [];
  });
  const only = [...calledNames(sentence, tokens, context), ...titledNames(sentence, tokens, context), ...said].sort((a, b) => a.start - b.start);
  for (const called of only) {
    while (next < names.length && names[next].end <= called.start) next++;
    if (next < names.length && names[next].start < called.end) continue;
    given.push({ text: called.name, start: called.start, end: called.end, ...(called.strong ? {} : { tentative: true }) });
  }
  return [...names, ...given].sort((a, b) => a.start - b.start);
}

/** 씨, 님 with no case of its own: calling (김효진 씨, 이리 오세요), the copula (범인은 김효진 씨였어요) or the end. */
const TITLE_ONLY = /^(씨|님)(?:요|야|예요|에요|이에요|였어요|였어|였다|였고|였는데|였습니다|였죠|이었어요|이었다|이었고|이었는데|이었습니다|입니다|이다|이야|이고|인데|잖아요|잖아|이잖아요|이잖아)?$/;

/**
 * A name its title vouches for where the title takes no case: "김효진 씨, 이리 오세요", "역을 맡은 김효진 씨.",
 * "범인은 김효진 씨였어요", "민수씨예요". The title says it is someone, as it does before 가 or 를 (readMentions); with
 * no case, it is a name the sentence gives rather than one who acts in it. 수박 씨 is a seed, 하나 님 is God.
 */
function titledNames(sentence: string, tokens: Eojeol[], context: MentionContext) {
  const out: Array<{ name: string; start: number; end: number; strong: true }> = [];
  tokens.forEach((token, i) => {
    if (token.role) return;
    const apart = TITLE_ONLY.exec(token.text);
    if (apart) {
      const previous = tokens[i - 1], title = apart[1];
      if (!previous || !/^\s+$/.test(sentence.slice(previous.end, token.start)) || NOT_HONORIFIC.has(previous.text + title)) return;
      const name = previous.josa
        ? splitName(previous, context, title) ?? (previous.text.length === 3 && looksLikeName(previous.text) ? previous.text : null)
        : titledApart(previous.text, title, context) ? previous.text : null;
      if (name) out.push({ name, start: previous.start, end: previous.start + name.length, strong: true });
      return;
    }
    // 민수씨예요, 김효진님이었어요: the title written on.
    const on = /^([가-힣]{2,4}?)(씨|님)/.exec(token.text);
    if (!on || !TITLE_ONLY.test(token.text.slice(on[1].length))) return;
    const [, base, title] = on;
    // 말솜씨, 붓글씨, 파지아저씨: a word that ends in 씨 of its own.
    if ([...NOT_HONORIFIC].some((word) => (base + title).endsWith(word))) return;
    // 장난아님, 국가주석님: 아님 is "it is not", and a post is no one's name. A name that looks like one, one the case
    // gives, or one the title would vouch for written apart (채율씨, 이경실씨) is.
    const named = looksLikeName(base) || isKnownName(base, context) || (!(title === "님" && base.endsWith("아")) && titledApart(base, title, context));
    if (!named) return;
    const found = classify(base + title, context);
    if (found?.kind === "person" && !found.ambiguous && found.surface === base)
      out.push({ name: base, start: token.start, end: token.start + base.length, strong: true });
  });
  return out;
}

/** 지훈이 (엄마) → 지훈, 민수의 (누나) → 민수, 채율이네 (엄마) → 채율, 채율네 → 채율, 민수네 (엄마) → 민수. 태이 and 채이 end in 이 themselves. */
function bareName(part: string, followed: boolean) {
  if (part.length < 3) return part;
  if (followed) {
    // A household is called after one of its people: 이네 after a closed syllable, 네 after any (채율네 as written).
    const household = /^(.{2,}?)(이?)네$/.exec(part);
    if (household && householdOf(household[1], household[2])) return household[1];
  }
  return looksLikeName(part) ? part : part.replace(/[이의]$/, "");
}

/**
 * The names in the wording of a person, and where each begins: 박서준 대리 → 박서준, 지훈이 엄마 → 지훈, 채율이네 엄마 → 채율.
 * Posts and family words are left out, as are the linking 이, 의 and 네.
 */
/**
 * 해솔엄마, 로하담임쌤, 해솔쌤: a word for who someone is, or a title, that the spacing model found written onto the name
 * (해솔 + 엄마). The name is what comes before it, but not a surname alone. Not 김준형: a title of one syllable that ends a
 * name too (형, 양, 군) is left on.
 */
function withoutRoleWrittenOn(part: string) {
  for (let k = 2; k < part.length; k++) {
    const head = part.slice(0, k), tail = part.slice(k);
    if (SURNAMES.has(head) || COMPOUND_SURNAMES.has(head)) continue;
    const role = tail.length >= 2 ? ROLE_NOUNS.has(tail) || (tail.endsWith("님") && ROLE_NOUNS.has(tail.slice(0, -1))) : /^(?:쌤|샘|님|씨)$/.test(tail);
    if (role) return head;
  }
  return part;
}

export function namesOfMention(text: string): Array<{ text: string; at: number }> {
  const out: Array<{ text: string; at: number }> = [];
  const parts = text.split(/(\s+)/);
  let at = 0;
  parts.forEach((part, index) => {
    // 선배님, 언니님: a title or a word for family with 님 is no name either.
    // 친구들, 무리: people of a kind, or a gang, after whose they are.
    const role =
      ROLE_NOUNS.has(part) || HONORIFICS.includes(part) || (part.length > 1 && part.endsWith("님") && ROLE_NOUNS.has(part.slice(0, -1))) ||
      (part.length > 2 && part.endsWith("들") && (ROLE_NOUNS.has(part.slice(0, -1)) || GROUP_AFTER_NAME.has(part.slice(0, -1)))) || GROUP_AFTER_NAME.has(part) ||
      PAIR_AFTER_NAME.has(part) || NAMED_ELDER.has(part);
    if (part.trim() && !role && part.length >= 2) out.push({ text: bareName(withoutRoleWrittenOn(part), index < parts.length - 1), at });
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

/** 엄마 of 채율이 엄마 and 어머니 of 채율이 어머니: one word for one of somebody's family. */
const FAMILY_OF: Array<[string, RegExp]> = [
  ["엄마", /^(?:엄마|어머니|어머님|모친)$/], ["아빠", /^(?:아빠|아버지|아버님|부친)$/], ["부모님", /^부모님?$/], ["남편", /^(?:남편|신랑)$/], ["아내", /^(?:아내|와이프|부인|집사람)$/],
  ["남자친구", /^(?:남자친구|남친)$/], ["여자친구", /^(?:여자친구|여친)$/],
  ...["형", "누나", "언니", "오빠", "동생", "남동생", "여동생", "할머니", "할아버지", "이모", "고모", "삼촌", "아들", "딸"].map((word): [string, RegExp] => [word, new RegExp(`^${word}$`)]),
];
/** What someone is called by after their own name, besides the titles of HONORIFICS: 지훈 형, 박지훈 선배, 김민수 매니저. */
const CALLED_BY = new Set(["사원", "매니저", "수석", "책임", "선임", "본부장", "센터장", "지점장", "소장", "국장", "감독", "코치", "강사", "단장", "조장", "회장", "부회장", "총무", "선배", "형", "누나", "언니", "오빠", "샘", "학생"].flatMap((title) => [title, title + "님"]));
/**
 * One name for one person across a case: 김도하 대리 and 김도하 씨 are 김도하, and 도하 is 김도하 when no other full
 * name of the case has that given name. A word for family or friends after a name is someone else (채율이 엄마,
 * 루아 친구), whose word is told one way however it is written: 이서연 엄마 for 서연이 엄마 and 이서연의 어머니.
 */
export function personIdentity(labels: Iterable<string>): (label: string) => string {
  const owners = new Map<string, Set<string>>();
  for (const label of labels) {
    const name = withoutTitle(label);
    const given = givenPart(name);
    if (given && fullName(name)) owners.set(given, (owners.get(given) ?? new Set()).add(name));
  }
  const isName = (word: string) => owners.has(word) || (!!givenPart(word) && fullName(word)) || looksLikeName(word);
  const whole = (label: string) => {
    const name = withoutTitle(label, isName);
    const full = owners.get(name);
    return full?.size === 1 ? [...full][0] : name;
  };
  return (label) => {
    const [, head, last] = /^(.+?)\s(\S+)$/.exec(label.normalize("NFC").trim().replace(/\s+/g, " ")) ?? [];
    const relative = last && FAMILY_OF.find(([, words]) => words.test(last))?.[0];
    // 작은 아버지, 새 엄마: which of them, and nobody's name.
    if (!relative || /^(?:큰|작은|새|친|양|의붓|첫째|둘째|셋째|막내)$/.test(head)) return whole(label);
    // 서연이, 서연이네, 이서연의, 이서연 씨의: whose mother it is. 유이 is a name that ends so itself.
    const theirs = head.replace(/의$/, ""), named = theirs.replace(/ ?(?:씨|님)$/, ""), owner = named !== theirs && isName(named) ? named : theirs, family = owner.replace(/(?:이네|네)$/, ""), short = family.replace(/이$/, "");
    const who = [...(short !== family && short.length > 1 && hasFinal(short) && !owners.has(family) && (isName(short) || !isWord(short)) ? [short] : []), ...[owner, family].filter(isName)][0];
    // 지훈 형, 채율 언니: who is called so, while 지훈이 형 is a brother of 지훈.
    if (who && who === head && CALLED_BY.has(last)) return whole(label);
    return `${who ? whole(who) : family} ${relative}`;
  };
}

/** 김도하 대리, 유나 씨, 도하 대리님: a post or a title after a name is the same person. */
function withoutTitle(label: string, isName?: (word: string) => boolean): string {
  const name = label.normalize("NFC").trim().replace(/\s+/g, " ");
  const space = name.lastIndexOf(" ");
  if (space < 0) return name;
  const head = name.slice(0, space), title = name.slice(space + 1);
  if (/\s/.test(head)) {
    // 영업팀 김민수 과장: where someone works, before their name.
    const last = head.slice(head.lastIndexOf(" ") + 1);
    return isName && (HONORIFICS.includes(title) || CALLED_BY.has(title)) && givenPart(last) && fullName(last) ? last : name;
  }
  if (!HONORIFICS.includes(title)) return isName && CALLED_BY.has(title) && isName(head) ? head : name;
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
export const namesInText = (sentences: string[], context: MentionContext = {}): Set<string> => atOnce(namingText(sentences, context));
/** The same, a sentence at a time. */
export function* namingText(sentences: string[], context: MentionContext = {}): Steps<Set<string>> {
  const names = new Set<string>(context.knownNames ?? []);
  for (const sentence of sentences) {
    for (const name of findNames(sentence, undefined, context)) if (!name.tentative) names.add(name.text);
    yield;
  }
  // 피해자: 저와 동료 바트: and those a form gives outright.
  for (const sentence of sentences) for (const name of namesGiven(sentence, context.unlistedNames)) names.add(name);
  for (const name of [...names]) {
    const given = givenPart(name);
    if (given) names.add(given);
  }
  if (callsParties(sentences.join(" "))) for (const letter of PARTY_LETTERS) names.add(letter);
  return names;
}

/** Names worth offering for masking before text leaves the device. */
export const suggestNames = (text: string, limit = 40, context: MentionContext = {}): string[] => atOnce(suggestingNames(text, limit, context));
/** The same, a little at a time. */
export const suggestNamesInTurns = (text: string, limit = 40, context: MentionContext = {}): Promise<string[]> => inTurns(suggestingNames(text, limit, context));
function* suggestingNames(text: string, limit: number, context: MentionContext): Steps<string[]> {
  // A sentence at a time, as the analysis reads: what a later sentence says is no reason to read a name in this one.
  const lines = splitSentences(text).map((sentence) => sentence.text);
  const whole = { ...context, knownNames: yield* namingText(lines, context) };
  const names = new Set<string>();
  for (const line of lines) {
    yield;
    for (const name of findNames(line, undefined, whole)) names.add(name.text);
    if (names.size >= limit) break;
  }
  return [...names].slice(0, limit);
}
