/**
 * 채여울, 방구름, 제갈린, 염곤: a surname and a given name that together are no word of any list, and whose given name no list of names has either, or has
 * as an ordinary word. How the two go together only says that they may be someone's name; what stands around them has to say that someone is
 * told of (`fullNameByContext`, `titledApart` and the like in mentions.ts).
 */
import { hasFinal, isHangul } from "./hangul";
import { ANY_SURNAME, COMPOUND_SURNAMES, PRONOUNS, ROLE_NOUNS } from "./lexicon";
import { isDictionaryWord, isPredicateStem, isVerbStem, nameShape, wordClass } from "./names";
import { personKind } from "./people";
import { isListedNoun } from "./spacing-lattice";
import { looksVerbal } from "./text";
import { isCommonWord } from "./vocabulary";

/** Ordinary words that people are named with, mostly of nature and of what one wishes a child. After a surname only: 여름 alone is the season. */
const NAMED_AFTER = new Set(
  (
    "봄날 여름 가을 겨울 새벽 노을 달빛 별빛 햇살 햇빛 구름 바다 파도 물결 시내 여울 나루 호수 이슬 단비 봄비 은비 잔디 나무 들꽃 꽃잎 풀잎 솔잎 새싹 새봄 새날 열매 씨앗 장미 진주 은하 우주 태양 샛별 " +
    "초록 파랑 하양 연두 보라 기쁨 소망 믿음 은총 축복 평화 온유 진리 지혜 은혜 찬송 나라 누리 마루 가람 노래 소리 나비 달래 다래 앵두 머루 보리 이랑 산들 버들 미르 바위 모래 하루 한결 으뜸 " +
    "두리 세리 나래 다솜 도담 라온 마음 바름 슬기 아람 여명 예술 온누리 용기 인내 자유 정의 천사 하나 햇님 달님 별님 별하 솔바람 은별 금별 한별"
  ).split(" "),
);
/** The syllables a name of one syllable is mostly of (염곤, 노훈, 구슬); 건 and 진 are words as well, which only what stands around them can tell apart. */
const NAMED_IN_ONE = new Set(Array.from("건결경곤관광국권규균근기남단담덕도란람랑량련렬록룡률린림만명목무민범별병복봄빈빛산상새서석선설섭성솔송수숙순슬승식신심안애언업연열엽영온옥완용우욱운웅원월유윤율은음응익임장재전정종주준중진찬창채천철춘충치탁태택표하학한해향혁현협형혜호홍화환훈휘흠희힘"));
/** 이 여름, 한 겨울, 온 나라, 전 우주: surnames that are words before a noun as well, and so may be no surname at all. */
const POINTS_AT = new Set(Array.from("이한온전주본"));
/** 영업팀, 고객사, 안내문, 공사중: what a word that is no name ends in. */
const ENDS_A_WORD = /[팀부과실처국반조층점동사소회급측당들쪽씨님끼서만씩째분번호실장원중후전문권증금비료재]$/;

export type WholeName = {
  surname: string; given: string;
  /** Why it may be a name: a list has the given name, it looks like one, it is a word people are named with, it is one syllable, or nothing says it is not. */
  by: "list" | "shape" | "word" | "short" | "odd";
  /** The surname is as well a word before a noun (이여름, 전우주). */
  pointing: boolean;
};

/** The surname and the given name of a word that no list has, or null where it is a word, a verb or a word for who someone is. */
export function wholeName(word: string, unlisted?: ReadonlySet<string>): WholeName | null {
  if (!isHangul(word) || word.length < 2 || word.length > 4 || ROLE_NOUNS.has(word) || PRONOUNS.has(word) || personKind(word) !== null) return null;
  if (isCommonWord(word) || isDictionaryWord(word) || isListedNoun(word) || isPredicateStem(word)) return null;
  const compound = COMPOUND_SURNAMES.has(word.slice(0, 2)), cut = compound && word.length > 2 ? 2 : 1, surname = word.slice(0, cut), given = word.slice(cut);
  if ((cut === 1 && !ANY_SURNAME.has(surname)) || given.length > 2 || !given) return null;
  const pointing = cut === 1 && POINTS_AT.has(surname);
  // Not 가서, 가진, 배운: a verb, whatever its first syllable is.
  if (given.length === 1 && cut === 1 && (looksVerbal(word) || isVerbStem(surname))) return null;
  if (given.length === 1) return NAMED_IN_ONE.has(given) && wordClass(word, unlisted) === "unknown" ? { surname, given, by: "short", pointing } : cut === 2 && !/[이가은는을를도만의에]/.test(given) ? { surname, given, by: "odd", pointing } : null;
  if (NAMED_AFTER.has(given)) return { surname, given, by: "word", pointing };
  // 채율이, 채율네, 채율아: a given name with what a spoken one takes, and no 채 with 율이.
  if (cut === 1 && (word[2] === "네" || (hasFinal(word[1]) && (word[2] === "이" || (word[2] === "아" && !/^(?:listed|known)$/.test(wordClass(given, unlisted))))))) return null;
  // 배우다, 지나기, 신청한: a verb and its ending, or a word with something on it, is no surname and a name.
  const head = word.slice(0, 2), kind = wordClass(given, unlisted), shape = nameShape(given);
  // Not 공하랑, whose 하랑 the lists have and nothing says could be 공하 with 랑.
  if (cut === 1 && (isCommonWord(head) || ((isVerbStem(head) || isPredicateStem(head)) && !(/^(?:listed|known|widely)$/.test(kind) && shape >= 0.9)))) return null;
  // 포장재, 단열재: 포장 and 단열 with one more syllable, though a few people bear 장재 and 열재.
  const begun = cut === 1 && (isDictionaryWord(head) || isListedNoun(head));
  if (/^(?:listed|known|widely|shared|wordlike)$/.test(kind) && !(kind === "shared" && shape < 0.2)) return { surname, given, by: begun && /^(?:shared|wordlike)$/.test(kind) ? "odd" : "list", pointing };
  if (kind === "everyday" || (kind === "dictionary" && shape < 0.85)) return null;
  if (shape >= 0.5) return begun ? (ENDS_A_WORD.test(word) ? null : { surname, given, by: "odd", pointing }) : { surname, given, by: "shape", pointing };
  return ENDS_A_WORD.test(word) || (cut === 1 && (isDictionaryWord(head) || isListedNoun(head))) || !hasFinal(given) && /[하시리지기]$/.test(given) ? null : { surname, given, by: "odd", pointing };
}
