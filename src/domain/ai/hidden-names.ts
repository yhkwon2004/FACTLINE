/**
 * Names that hide whose they are: 김○○, 박OO, 최*수, 이ㅇㅇ, ○○○, 최 모 씨, A 씨, ㄱ씨. Court papers, news and posts write
 * people this way, and people do so themselves when they would rather not name someone. The text tells of a person, whom
 * it does not name: the same letters in another paper may be someone else.
 */
import { COMPOUND_SURNAMES, HONORIFICS, ORGANIZATION_SUFFIX, SURNAMES } from "./lexicon";

/** 나 among them: 나○○, 나모 씨. */
const SURNAME = `(?:${[...COMPOUND_SURNAMES].join("|")}|[${[...SURNAMES].join("")}나])`;
/** What is written for a syllable. A zero and a small jamo do so too, but only where a surname or a title says it. */
const MARK = "[○◯〇●OX*×△▲□■◇◆]";
/** 김○○, 남궁OO, 김00, 이ㅇㅇ; 김○수, 최*수; 김민○, 박지*. */
const AFTER_SURNAME = new RegExp(`^${SURNAME}(?:(${MARK}|[0ㅇㅁ])\\1|[○◯〇O*×ㅇ][가-힣]|[가-힣][○◯〇*])$`);
/** ○○○, OOO, ㅇㅇㅇ: a whole name. ○○, OO: a given name, or whatever else goes unsaid. */
const ALL_MARKS = new RegExp(`^(${MARK}|[ㅇㅁ])\\1{1,2}$`);
const LETTER = /^[A-Zㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊ]$/;
/** 최모, A모: a surname and 모, someone or other. */
const SOMEONE_OR_OTHER = new RegExp(`^(?:${SURNAME}|[A-Z])모$`);

/** 김○○, 박OO, 최*수, 이ㅇㅇ: a name with marks for its syllables. */
export const hidesName = (word: string) => AFTER_SURNAME.test(word);
/** ○○, OOO: marks alone. A person only where the sentence tells of one. */
export const onlyMarks = (word: string) => ALL_MARKS.test(word);
/** A, B, ㄱ, ㄴ: one letter for a person. */
export const letterFor = (word: string) => LETTER.test(word);
/** 최모, 박모, A모: what 최모 씨 has before its title. Without a title 이모 and 고모 are aunts and 부모 parents. */
export const someoneOrOther = (word: string) => SOMEONE_OR_OTHER.test(word);
const MARKS_FIRST = new RegExp(`^(${MARK}|[ㅇㅁ])\\1{1,2}(?=[가-힣])`);
/** ○○초, OO여고, ○○대: the short word for a school after marks. */
const SCHOOL_IN_SHORT = /^(?:초|중|고|대|여중|여고|남중|남고|고교|초교)$/;
/** ○○중학교, OO병원, ○○초, A사: a place or a firm that goes unnamed, by what kind it is. */
export function hidesPlace(word: string) {
  const marks = MARKS_FIRST.exec(word)?.[0].length;
  return marks ? ORGANIZATION_SUFFIX.test(word.slice(marks)) || SCHOOL_IN_SHORT.test(word.slice(marks)) : /^[A-Z]사$/.test(word);
}

/** 갑, 을, 병, 정: what a contract or a ruling calls its parties. */
export const PARTY_LETTERS = ["갑", "을", "병", "정"] as const;
/**
 * Whether a text calls its parties 갑 and 을: both stand in it with a particle someone takes. Elsewhere 갑 is a pack, 을 a
 * particle, 병 an illness and 정 a fondness.
 */
export const callsParties = (text: string) =>
  /(?:^|[\s"'“‘(])갑(?:은|이|과|의|에게|측|["'”’])/.test(text) && /(?:^|[\s"'“‘(])을(?:은|이|과|의|에게|측|["'”’])/.test(text);

const TITLE = `(?:${[...HONORIFICS, "학생"].join("|")})`;
const PARTICLE = "(?:이?(?:가|는|를|도|만|한테(?:서|서는|는|도)?|한텐|에게(?:서|서는|는|도)?|에겐|께(?:서)?(?:는|도)?|의|와|랑|하고|네|라고|라는|란|야|예요|에요|입니다|이에요)|이|은|을|과|아)?";
/** ㄱ이, ㄴ한테, ㄷ은: the particles a letter alone takes when it is someone. */
const AFTER_LETTER = "(?:이|가|은|는|을|를|도|만|한테(?:서|는|도)?|한텐|에게(?:서|는|도)?|께|의|와|과|랑|이랑|하고|네|이가|이는|이를|이한테|보고|더러)";
/** 김ㅇㅇ이, 박ㅇ수한테, ㅇㅇ이가, ㄱ씨가, (이ㅇㅇ): the whole of what stands between two spaces, where a small jamo is part of a name. */
const WITH_JAMO = new RegExp(
  `^["'“”‘’([{<「『]*(?:${SURNAME}(?:ㅇㅇ|ㅁㅁ|[ㅇㅁ][가-힣])${TITLE}?${PARTICLE}|(?:ㅇㅇㅇ?|ㅁㅁㅁ?)(?:${TITLE}${PARTICLE}|이(?:가|는|를|랑|도|한테|의|네)|(?:이|은|을|한테|에게|의|랑|초|중|고|대)[가-힣]*)|[ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊ](?:(?:씨|군|양|님)${PARTICLE}|${AFTER_LETTER}))["'“”‘’)\\]}>」』.,!?…:;~]*$`,
);
/** ㄱ, ㄴ: a small jamo that stands for a person, as A does. */
export const jamoLetter = (word: string) => /^[ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊ]$/.test(word);
/** 친구1이, 가해학생2는: people told apart by a number, written on to what they are called. */
export const NUMBERED = /^([가-힣]{1,6})(\d{1,2})(?:이|가|은|는|을|를|도|만|한테(?:서|는|도)?|한텐|에게(?:서|는|도)?|께|의|와|과|랑|이랑|하고|네|보고|더러)$/;
/** Whether small jamo in a chunk are part of a name, and not a laugh, a yes or a slip (ㅋㅋ, ㅇㅇ 알겠어요). */
export const jamoInName = (chunk: string) => /[ㄱ-ㅎ]/.test(chunk) && WITH_JAMO.test(chunk);
