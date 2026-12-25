/**
 * The word lattice of the spacing model: every way a run of Hangul written without spaces can be read as words, each
 * a head the dictionaries know (a noun, a verb or adjective stem in one of its written forms, an adverb, a pronoun)
 * and the particles or endings written on to it (학교 + 에서 + 는, 밀치 → 밀쳤 + 어요), and the cheapest such reading.
 * A place where the cheapest reading starts a word, and how much dearer the best reading without a word there is,
 * are features of the model (spacing.ts boundaryFeatures); the model, not the lattice, decides.
 *
 * The lattice knows no sentence. Its words are those of models/words.json and models/spacing-words.json (both built
 * by scripts/train-names.ts from two open dictionaries), the short lists below, and the words the spacing model met
 * in its training text that no list has (learnWords). What is cheap or dear is set here by hand, not trained.
 */
import { compose, decompose, stemSyllables } from "./hangul";
import { COMPOUND_SURNAMES, ROLE_NOUNS, SURNAMES } from "./lexicon";
import { GIVEN_NAMES, WORD_LIKE_GIVEN_NAMES } from "./name-lists";
import { shapeFeatures } from "./name-shape";
import givenNames from "./models/given-names.json";
import shapeModel from "./models/name-shape.json";
import spacingWords from "./models/spacing-words.json";
import words from "./models/words.json";

type Words = { two: Record<string, string>; three: string; four: string; stems: Record<string, string>; longStems: string };
type Lists = {
  nouns3: string; nouns4: string; long?: string; stems3: string; stems4: string; stemsLong?: string;
  endings: string; rareEndings: string; often: Record<string, string>; seldom?: Record<string, string>; seldomStems?: Record<string, string>; oftenStems?: Record<string, string>; others: string; adverbs?: string; notNouns: Record<string, string>; roots?: string;
};
const WORDS = words as unknown as Words, LISTS = spacingWords as unknown as Lists;

const pieces = (all: string, size: number) => {
  const set = new Set<string>();
  for (let i = 0; i + size <= all.length; i += size) set.add(all.slice(i, i + size));
  return set;
};
const THREE = new Set([...pieces(WORDS.three, 3), ...pieces(LISTS.nouns3, 3)]);
const FOUR = new Set([...pieces(WORDS.four, 4), ...pieces(LISTS.nouns4, 4)]);
// 신고한|사람이, 이상한|글을, 요청한|문자예요: 한 is the ending of the word before it as a rule, whatever name or old word is written so.
for (const word of "사람 마음 문자 동생 음식 사업 걸음 갈등 공중 다리 대사 복지 전설 정지 천명 천지 첫날 장치 일자 인지 풀이 가을 아씨 나라".split(" ")) THREE.delete("한" + word);
/** Nouns and places of five and six syllables (아르바이트, 인도네시아). None in a spacing-words.json written before the list was. */
const LONG = new Set((LISTS.long ?? "").split(" ").filter(Boolean));
// 여자친구, 사촌동생, 담임선생님, 전남친: the words for who someone is that people write whole and no dictionary has as
// one word. Cut, the reading of who it was keeps only the last piece (여자 친구가 → 친구).
const ROLES_ONLY = new Set<string>();
for (const word of ROLE_NOUNS) {
  const list = word.length === 3 ? THREE : word.length === 4 ? FOUR : word.length === 5 || word.length === 6 ? LONG : undefined;
  if (list && !list.has(word)) (list.add(word), ROLES_ONLY.add(word));
}
const STEMS3 = new Set([...pieces(LISTS.stems3, 3), ...pieces(WORDS.longStems, 3)]);
const STEMS4 = pieces(LISTS.stems4, 4);
/** Stems of five and six syllables (비아냥거리, 뒤집어씌우). None in a spacing-words.json written before the list was. */
const STEMS_LONG = new Set((LISTS.stemsLong ?? "").split(" ").filter(Boolean));
const OTHERS = new Set(LISTS.others.split(" "));
/** 흐릿, 뻐근, 시큰둥: no word alone, and one with 하다, 거리다, 대다 or 스럽다 written on to it (흐릿한데, 두근거렸어요, 시큰둥하게). */
const ROOTS = new Set((LISTS.roots ?? "").split(" ").filter(Boolean));
/**
 * 너무, 빨리, 일부러: an adverb and nothing else. It takes 도, 는, 만, 요 and their like, and neither a particle that tells who or
 * what (자주|가, 다시|를) nor the copula (너무|지쳐서 is no 너무지 and 쳐서).
 */
const ADVERBS = new Set((LISTS.adverbs ?? "").split(" ").filter(Boolean));
const AFTER_ADVERB = /^(?:도|는|은|만|까지|부터|이나|라도|이라도|들|요|야|이야)/;
/** 정말이에요, 아직이에요, 물론이죠: the adverbs that take the copula. */
const SAID_OF_THINGS = new Set("정말 진짜 아직 별로 그냥 따로 대충 제법 여전 겨우 당연 애초 절대 물론 먼저 금방 매번 매년 매월 항상 분명 그만 고작 약간 다소 우선 같이 함께 서로 이만큼 그만큼 이만치 그만치 이대로 그대로 제대로 마음대로 맘대로 뜻대로 조금씩 일부러 억지로 진심으로".split(" "));
/** 무슨, 어떤, 이런: what stands before a noun, and takes no particle (무슨|요일 is no 무슨 and 요). */
const DETERMINERS = new Set("무슨 어떤 어느 이런 그런 저런 이딴 그딴 저딴 모든 다른 여러 온갖 갖은 서너 두어 두세 네댓 대여섯 예닐곱 웬만한 아무런 별별 어떠한 이러한 그러한 저러한 기나긴 머나먼 애먼".split(" "));
/** 누가, 솔직히, 그런데: an adverb, a conjunction, a pronoun, a determiner or an interjection of two to four syllables. */
export const isFunctionWord = (word: string) => OTHERS.has(word);
/** Endings: 1 for one written often (고, 는데, 어요), 2 for a rare one (고라, 노라고). */
const EOMI = new Map<string, 1 | 2>([...LISTS.rareEndings.split(" ").map((ending) => [ending, 2] as const), ...LISTS.endings.split(" ").map((ending) => [ending, 1] as const)]);
/**
 * Words the spacing model met in its training text that no list has (알바, 캡처, 단톡방; 앱, 법 of one syllable), and
 * listed nouns that text writes often. They come with the model (models/spacing.json), not with the dictionaries.
 */
let SEEN: ReadonlySet<string> = new Set<string>();
/** Tells the lattice the words of the model's training text. The model does it once, before any run is read. */
export function learnWords(seen: Iterable<string>) {
  SEEN = new Set(seen);
}
/** The lists a word may be forgotten from: the given names, the nouns and other words, the stems, the words of the text. */
export type WordList = "name" | "noun" | "stem" | "seen";
/**
 * For training only. The model has to learn what the lattice does with a word or a name it does not know, and its
 * training text has few of those: the words of that text were read into the lattice (learnWords) and about half the
 * names put in its sentences are in the lists. So while scripts/train-spacing.ts makes its examples the lattice is told to
 * forget part of what it knows, another part for every sentence: `rule(word, list)` says whether the word is unknown
 * for now. Nothing forgets anything where the model runs.
 */
let FORGET: ((word: string, list: WordList) => boolean) | undefined;
export function forgetting(rule?: (word: string, list: WordList) => boolean) {
  FORGET = rule;
}
/** Is the word of `list` forgotten for now? Asked only of a word the list holds. */
export const isForgotten = (word: string, list: WordList) => FORGET !== undefined && FORGET(word, list);
const isSeen = (word: string) => SEEN.has(word) && !isForgotten(word, "seen");
const set = (text: string) => new Set(text.split(" ").filter(Boolean));
const syllables = (text: string) => new Set(Array.from(text.replace(/\s/g, "")));

/** Nouns of one syllable people write often (방, 돈, 말): a word of its own only at a price, since any syllable is one. */
const ONE_NOUN = syllables(
  "값 겁 곳 글 길 꽃 꿈 끝 날 남 낮 눈 돈 뒤 땀 땅 때 떡 뜻 말 맘 맛 몸 문 물 밑 밖 반 발 밤 밥 방 배 벌 벽 병 볼 봄 불 비 빚 빛 빵 뼈 뺨 살 상 색 선 속 손 술 숨 쌀 안 앞 애 약 옆 옷 일 입 잠 장 절 점 정 죄 줄 집 짐 짓 짝 차 책 춤 칼 코 키 턱 팀 팔 피 힘 형 딸 귀 목 등 국 돌 산 강 개 닭 소 새 쥐 곰 꿀 표 흙 밭 논 풀 잎 달 해 별 침 혀 털 몫 넋 덕 복 욕 화 열 폰 톡 썰 짱 꼴 판 편 칸 층 통 솜 솥 솔 숲 섬 샘 삽 삶 벗 뱀 밧 못 멋 맥 맘 떼 똥 땜 덫 덤 닻 늪 낯 낫 김 금 굴 굿 곁 겉 강 갓 간 " +
    "멍 컵 탓 팁 댁 쌤 샵 앱 썸 답 법 틈 팬 팩 캔 뇌 빽 뻥 쇼 셈 혼 끈 껌 엿 룰 짬 룸 벨 봇 펜 핀 퀵 템 탭 샷 컷 꾐 면 창 틀",
);
/** Pronouns, determiners, adverbs and interjections of one syllable (제, 새, 안, 또), and the short forms 난, 널, 걸. */
const ONE_FUNCTION = syllables(
  "둘 셋 넷 나 너 저 제 내 네 니 그 이 걔 얘 쟤 뭐 뭘 뭔 누 난 넌 전 날 널 절 걸 게 건 거 새 한 두 세 첫 옛 온 각 딴 헌 맨 몇 웬 총 약 매 별 안 못 또 다 더 좀 잘 꼭 왜 참 막 딱 곧 늘 꽤 덜 푹 쭉 확 걍 쫌 꽉 갓 젤 탁 툭 콱 휙 싹 쏙 쓱 뚝 아 어 음 응 예 야 와 헐 흠 앗 엇",
);
/** 난, 널, 건, 게: the ones with their particle drawn in take no other (건을 and 건이 are of the noun 건; 게들은 is no word of 한테 들은). */
const DRAWN_IN = syllables("난 넌 널 걸 건 뭘 게 절 뭔");
/** 한, 첫, 새, 각: what stands before a noun takes no particle. */
const DETERMINES = syllables("한 두 세 첫 옛 온 각 딴 헌 맨 웬 총");
/** 아, 음, 헐: a cry stands at the start of what is said. */
const INTERJECTIONS = syllables("아 어 음 응 예 야 와 헐 흠 앗 엇");
/** Nouns that count or stand only after another word (번, 명, 원, 것, 수, 때). */
const ONE_COUNTER = syllables("것 수 줄 때 후 번 명 개 살 원 등 중 쪽 곳 분 척 듯 뿐 채 데 바 지 적 년 월 일 시 초 주 호 층 반 위 차 회 권 장 대 병 잔 통 건 달 해 배 벌 쌍 판 편 곡 평 칸 톤 끼 탕 군 측 놈 짝 푼 돈 줌 점 살 발 방 알 채 척 톨 모 닢 장");
/** 값, 돈, 나, 안, 번: is the syllable a word the lattice reads on its own? */
export const isOneSyllableWord = (char: string) => ONE_NOUN.has(char) || ONE_FUNCTION.has(char) || ONE_COUNTER.has(char);
const COUNTERS = set("시간 개월 학년 교시 주일 퍼센트 프로 달러 미터 킬로 그램 리터 번째 인분 만원 천원 개국 가지 군데 마리 켤레 그루 송이 박스 봉지 조각 페이지 세트 포인트 단계 차례 바퀴 주년 세기 년대 년도 분기 학기 회차 등급");
/** Verb and adjective stems of one syllable. */
const ONE_STEM = syllables(
  "가 오 하 되 보 주 자 사 서 타 차 파 까 나 내 대 매 배 새 재 채 캐 패 깨 빼 떼 세 메 베 데 켜 펴 치 지 피 끼 띠 비 시 기 쓰 크 끄 뜨 트 쉬 뛰 쥐 튀 꾸 두 누 푸 추 쏘 꼬 고 쪼 " +
    "먹 받 살 알 울 놀 들 풀 팔 걸 열 밀 말 죽 속 찍 막 묵 닦 깎 볶 섞 묶 믿 닫 얻 듣 걷 묻 싣 낫 짓 잇 붓 긋 젓 웃 씻 벗 빗 솟 좋 넣 놓 낳 닿 쌓 찧 많 않 끊 잃 앓 싫 옳 뚫 꿇 닮 삶 굶 옮 젊 읽 긁 늙 맑 밝 붉 묽 넓 짧 얇 밟 떫 있 없 같 맡 붙 뱉 흩 높 깊 짚 덮 갚 엎 싶 앉 얹 찾 맞 잊 젖 짖 꽂 늦 낮 잦 쫓 좇 맺 궂 갖 굳 곧 돋 뜯 뻗 쏟 " +
    "감 남 넘 담 숨 심 참 품 삼 검 입 잡 접 집 뽑 씹 업 좁 굽 눕 돕 줍 곱 춥 덥 맵 밉 쉽 길 멀 달 날 돌 갈 불 굴 끌 빨 쓸 털 깔 벌 얼 졸 절 신 놔 봬 뵈 뺏 볶 엮 꺾 겪 썩 식 익 적 작 족 높 싸 짜 쌓 쏟 썰 쑤 짖 쫄 쪄 쳐 져 펴 혀",
);
/** The ones written so often that a reading with one costs little (하, 되, 있, 없, 가, 오, 보, 주). */
const COMMON_STEM = syllables("하 되 있 없 같 좋 가 오 보 주 않 싶 받 먹 살 알 쓰 나 내 자 사 서 타 치 지 들 말 놀 울 웃 찾 맞 잊 믿 듣 묻 걷 앉 싫 많 크 넣 놓 뺏 때");
/** 하다, 되다 and the other verbs written on to a noun (사과했어요, 걱정돼요, 무시당했어요, 화났어요, 소리쳤어요). */
const LIGHT_STEMS = ["하", "되", "시키", "당하", "받", "드리", "스럽", "롭", "답"];
/** What makes an adverb of a noun or a root (확실|히, 걱정|스레). */
const MADE_ADVERB = /^(?:히|스레)/;
/** 않, 못, 아: what follows 치, the 하지 of 확실치 않아요 and 만만치 않은. */
const DENIED = syllables("않 못");
/** What a root takes. */
const ROOT_STEMS = ["하", "거리", "대", "스럽", "롭"];
/** 어질어질, 힐끔힐끔, 하나하나: two syllables said twice are one word, and it takes 하다 as a root does (조마조마했어요). */
const saidTwice = (word: string) => word.length === 4 && word[0] === word[2] && word[1] === word[3];
/** 오늘, 아까, 처음: when something was done. None takes 하다 (방금|한 말, 내일|할게요) nor a syllable that makes a noun of it (오늘|비가). */
const SAID_WHEN = set(
  "오늘 어제 그제 그저께 엊그제 내일 모레 글피 아까 방금 지금 이제 그날 이날 당일 전날 다음날 그때 이때 저번 이번 지난번 요번 다음 나중 처음 마지막 요즘 요새 최근 평소 평일 주말 아침 점심 저녁 새벽 오전 오후 한밤 " +
    "작년 올해 내년 재작년 지난달 이번달 다음달 지난주 이번주 다음주 언제 언제쯤 지금쯤 그때쯤 이때쯤 먼저 이따 이따가 내가 네가 니가 제가 누가 저희 우리 이거 그거 저거 이건 그건 저건 여기 거기 저기",
);
/** 점심값, 저녁때: the ones that are what is eaten too, and take 값 and 때. */
const MEAL = /^(?:아침|점심|저녁)$/;
/** 실, 비, 금, 자 …: a syllable that makes a noun of a noun (급식실, 지각비, 보증금, 판매자). */
const NOUN_SUFFIX = syllables("실 비 금 료 권 증 소 관 원 장 생 용 식 팀 반 집 방 점 값 자 대 일 날 때 쪽 측 순 별");
/**
 * 대학생용, 경비원실, 할머니집, 변호사비: the ones a longer word for who someone is takes, 비 only after what one is paid
 * for (사, 인). The others begin the next word there: 성범죄|자료를, 동아리|장소가, 동아리|장비가.
 */
const PERSON_SUFFIX = syllables("실 증 용 팀 집 방 때 쪽 측");
const takesSuffix = (word: string, suffix: string) =>
  word[word.length - 1] === suffix || (SAID_WHEN.has(word) && !MEAL.test(word)) || (word.length === 2 && isSeldom(word[0], word[1])) ? false : word.length >= 3 && ROLE_NOUNS.has(word) ? PERSON_SUFFIX.has(suffix) || (suffix === "비" && /[사인]$/.test(word)) : NOUN_SUFFIX.has(suffix);
/**
 * 지다 is written on to any verb or adjective in its 어 form (없어지다, 무서워지다, 불안해지다), and 하다 on to one that tells
 * how someone feels (무서워하다, 힘들어하다, 불안해하다): one word each, though few of them are in a dictionary. These are the
 * stems and the nouns with 하다 that tell it, besides the adjectives in ㅂ (괴롭다, 부끄럽다).
 */
const FELT = set("좋 싫 아프 슬프 기쁘 힘들 귀찮 언짢 졸리 배고프 못마땅하");
const FELT_NOUN = set(
  "불안 답답 미안 죄송 속상 억울 궁금 서운 섭섭 피곤 불편 불쾌 창피 우울 초조 어색 신기 뿌듯 행복 만족 황당 당황 심심 민망 난감 곤란 괘씸 의아 황송 " +
    "흡족 허전 허탈 씁쓸 찝찝 찜찜 든든 통쾌 유쾌 막막 먹먹 갑갑 비참 참담 불만 의아 허무 공허 애통 비통 침통 난처 어이없",
);
/** 눕, 줍, 굽, 깁, 돕: the verbs in ㅂ, which nobody feels. */
const DONE_B = /[눕줍굽깁돕]$/;
const isFelt = (stem: string) => FELT.has(stem) || (stem.length >= 3 && stem.endsWith("하") && FELT_NOUN.has(stem.slice(0, -1))) || (decompose(stem[stem.length - 1])?.final === "ㅂ" && !KEEPS_B.test(stem) && !DONE_B.test(stem));
/** 번, 달, 시간: what 한 counts. 아파한 달 is no word and 달 but 아파, 한 달 (not 적, 것, 때: 무서워한 적). */
const COUNTED_BY_ONE = syllables("번 명 개 살 쪽 달 시 주 층 차 회 권 장 대 병 잔 통 건 편 곡 평 칸 톤 끼 쌍 판 마 동 참 숨");
const ONE_COUNTED = syllables("번 명 개 달 장 잔 통 푼 끼 병 톨 주 시 살 대 권 쌍 곡 평 칸 톤");
const COUNTS = syllables("한 두 세 네 몇");
/** 할 수, 갈 때, 온 적, 하는 것: does what may only stand after a verb before a noun stand after a syllable such a verb ends in? */
const AFTER_WILL = syllables("수 줄 때 것 거 게 건 걸 뿐"), AFTER_DID = syllables("적 지 것 거 게 건 걸 데 채 척 후 뒤");
const dependent = (before: string | undefined, noun: string) => {
  const final = before && before >= "가" && before <= "힣" ? finalOf(before) : "";
  return (final === "ㄹ" && AFTER_WILL.has(noun)) || (final === "ㄴ" && AFTER_DID.has(noun));
};
/** 안, 못: written on to the verb they deny as often as apart (안갚았어, 못잤어요). */
const NEGATION = new Set(["안", "못"]);

// ---- names --------------------------------------------------------------------------------------------------------
/**
 * Given names of two syllables that people bear: the hand lists and the names of models/given-names.json that are
 * nothing else or are borne widely (not the "shared" ones a few people bear, like 가이 in 제가이민수를).
 */
const listedAs = (kind: string) =>
  Object.entries((givenNames as unknown as Record<string, Record<string, string> | undefined>)[kind] ?? {}).flatMap(([first, seconds]) => Array.from(seconds, (second) => first + second));
/**
 * 이돈, 가키, 은걸: the given names the dictionary has under two surnames at most, three in five of its names. Many are
 * a name of old or a new one (긍표, 해솔), and many a piece of a foreign name or a particle and a short word. Where the
 * first syllable of one may be the particle of the word before it (동생이|돈을, 엄마가|키를), the name is a dearer reading
 * than a name many bear.
 */
const FEW = new Set(listedAs("few"));
const GIVEN = new Set([...GIVEN_NAMES, ...WORD_LIKE_GIVEN_NAMES, ...listedAs("known"), ...FEW, ...listedAs("widely"), ...listedAs("wordlike")]);
/** Is the word a given name of two syllables that people bear, by the lists? */
export const isGivenName = (name: string) => GIVEN.has(name) && !isForgotten(name, "name");
/** Is the word a given name that few people bear? */
export const isBorneByFew = (name: string) => FEW.has(name);
/** 이, 은, 가, 는, 도: may `first` be a particle written after `before` (동생|이, 엄마|가, 친구|도)? */
export function particleAfter(before: string | undefined, first: string) {
  if (before === undefined) return false;
  const code = before.charCodeAt(0) - 0xac00;
  if (code < 0 || code >= 11172) return false;
  const closed = code % 28 !== 0;
  return first === "도" || ((first === "이" || first === "은") && closed) || ((first === "가" || first === "는") && !closed);
}
/** The particles of one syllable (이, 가, 을, 를, 도, 만, 에 …): may `first` be one written after `before`? */
function startsLikeParticle(before: string | undefined, first: string) {
  if (particleAfter(before, first)) return true;
  const code = (before ?? "").charCodeAt(0) - 0xac00;
  if (!(code >= 0 && code < 11172)) return false;
  const closed = code % 28 !== 0;
  return first === "만" || first === "에" || first === "의" || ((first === "을" || first === "과") && closed) || ((first === "를" || first === "와") && !closed) || (first === "로" && (!closed || code % 28 === 8));
}
/** 을수, 은집, 이돈: names whose first syllable is a particle and next to never that of a name, or whose second is a word of every day. */
const READ_AS_PARTICLE = syllables("을 는 과 와 에"), EVERY_DAY = syllables("집 돈 길 밥 술 말 방 차 일 문 몸 물 병 배 반 발 손 남 책 옷 칼");
const SHAPE = shapeModel as { bias: number; weights: Record<string, number> };
const shapes = new Map<string, number>();
/** How much two syllables look like a given name (the name-shape model of names.ts). */
function nameShape(word: string) {
  let shape = shapes.get(word);
  if (shape === undefined) {
    let z = SHAPE.bias;
    for (const feature of shapeFeatures(word)) z += SHAPE.weights[feature] ?? 0;
    if (shapes.size > 100_000) shapes.clear();
    shapes.set(word, (shape = 1 / (1 + Math.exp(-z))));
  }
  return shape;
}

// ---- particles ---------------------------------------------------------------------------------------------------
/**
 * Particles by what may follow them. s: a suffix before any particle (들, 님, 씨, 네, and the 이 people add to a name);
 * c: where, to whom, with what (에, 한테, 로, 와); x: one that others stack on (까지, 만, 부터); z: one that closes the
 * word (는, 도, 나, 라도); g: the particles of the subject, the object and the owner (가, 를, 의); q: the copula written
 * as a particle (이라고, 이며); y: 요.
 */
type JosaClass = "s" | "c" | "x" | "z" | "g" | "q" | "y";
const JOSA: Record<JosaClass, { closed: string; open: string; any: string }> = {
  s: { closed: "", open: "", any: "들 님 씨 네 쯤 씩 끼리 째" },
  c: {
    closed: "으로 으로서 으로써 으로부터 과 이랑 이서",
    open: "로 로서 로써 로부터 와 랑",
    any: "에 에서 에게 에게서 한테 한테서 께 께서 하고 보고 더러 처럼 보다 같이 만큼 대로 에다 에다가 서 에게로 한테로 에서부터",
  },
  x: { closed: "", open: "", any: "까지 부터 만 조차 마저 밖에 뿐 마다" },
  z: {
    closed: "은 이나 이라도 이든 이든지 이야 이야말로 이나마 은커녕 으론",
    open: "는 나 라도 든 든지 야 야말로 나마 는커녕 론",
    any: "도 커녕 치고 말고 엔 에선 께선 한텐 보단",
  },
  g: { closed: "이 을 아", open: "가 를 야", any: "의" },
  q: {
    closed: "이라고 이라는 이란 이라면 이라서 이며 이고 이요 이라 이니 이면",
    open: "라고 라는 란 라면 라서 며 고 라 니 면",
    any: "",
  },
  y: { closed: "", open: "", any: "요" },
};
/** What may be written after a particle of each class: 에서|는, 까지|만|은, 만|으로, 들|한테|도; never 한테|보고 or 이|가. */
const JOSA_NEXT: Record<JosaClass, string> = { s: "scxzgqy", c: "xzy", x: "xzgy", z: "y", g: "y", q: "xzy", y: "" };
/** 에서|의, 와|의, 만|으로, 까지|에: the few particles of another class that stand after c and x. */
const AFTER_CASE = new Set(["의"]), AFTER_STACK = new Set(["으로", "로", "에"]);
type Josa = { closed: boolean; open: boolean; kind: JosaClass };
const JOSA_OF = new Map<string, Josa[]>();
for (const kind of Object.keys(JOSA) as JosaClass[])
  for (const where of ["closed", "open", "any"] as const)
    for (const piece of JOSA[kind][where].split(" ").filter(Boolean)) {
      const list = JOSA_OF.get(piece) ?? [];
      list.push({ closed: where !== "open", open: where !== "closed", kind });
      JOSA_OF.set(piece, list);
    }
const JOSA_LENGTHS = [4, 3, 2, 1];
const LETTERS = /[A-Za-z]/, JAMO = /[ㄱ-ㅣ]/;
/** The final consonant each digit is read with (영, 일, 이, 삼, 사, 오, 육, 칠, 팔, 구): the particle after a number follows it (3으로, 7로, 6을, 2를). */
const DIGIT_FINALS = ["ㅇ", "ㄹ", "", "ㅁ", "", "", "ㄱ", "ㄹ", "ㄹ", ""];
const finalOf = (char: string) => (char >= "0" && char <= "9" ? DIGIT_FINALS[Number(char)] : decompose(char)?.final ?? "");
/**
 * How many particles `tail` is written in after a word ending in `before` (학교|에서|는 2, 사람|들|한테|도 3), or 0. With
 * `named`, the word is a name or a word no list has, and the 이 people add to a name counts (채율|이|가 2). With `either`,
 * either form of a particle fits: how a word in Latin letters is read is not written (DM으로, URL을, PC를), nor whether
 * the digit after them is read in English (MP3가, EV6를).
 */
function particles(tail: string, before: string, named = false, after: JosaClass | "" = "", depth = 0, either = LETTERS.test(before)): number {
  if (!tail || depth >= 4) return 0;
  const final = finalOf(before);
  for (const length of JOSA_LENGTHS) {
    if (length > tail.length) continue;
    const piece = tail.slice(0, length);
    const kinds = JOSA_OF.get(piece);
    const rest = tail.slice(length);
    // 연락이와요, 전화가와요: 와요 after a word is 오다 (연락이 와요), not 와 and 요.
    if (piece === "요" && (before === "와" || (after === "z" && before === "나"))) continue;
    if (kinds)
      for (const josa of kinds) {
        // 일이라면|도울게요: 면 takes 요 and 은.
        if (rest && piece.endsWith("면") && rest !== "요" && rest !== "은") continue;
        // 달마다|만 원씩: 마다 takes 는, 도 and 요.
        if (piece === "마다" && rest && !/^(?:는|도|요)/.test(rest)) continue;
        // 말에만|아무도: 아 calls who the word itself is.
        if (piece === "아" && (rest || depth > 0)) continue;
        const fits = either || (final === "" ? josa.open : josa.closed ? !(final === "ㄹ" && piece.startsWith("으로")) : final === "ㄹ" && piece[0] === "로" && josa.kind === "c");
        if (!fits) continue;
        if (after && !JOSA_NEXT[after].includes(josa.kind) && !(after === "c" && AFTER_CASE.has(piece)) && !(after === "x" && AFTER_STACK.has(piece))) continue;
        if (!rest) return 1;
        const more = particles(rest, piece[piece.length - 1], false, josa.kind, depth + 1);
        if (more) return more + 1;
      }
    // 채율이가, 예솔이한테: the 이 of a name, before any particle.
    if (named && depth === 0 && length === 1 && piece === "이" && final !== "" && rest) {
      const more = particles(rest, "이", false, "s", 1);
      if (more) return more + 1;
    }
  }
  return 0;
}

// ---- endings ------------------------------------------------------------------------------------------------------
/** 았, 었, 겠, 시: what stands between a stem and its ending. */
const PRE_ENDINGS = ["았었", "었었", "였었", "으셨", "으시", "았", "었", "였", "겠", "셨", "시"];
/** Particles written after an ending (는데|도, 어서|는, 기|가, 니까|요). */
const AFTER_ENDING = set("요 는 도 만 가 를 에 의 은 을 이 까지 부터 처럼 보다 라도 조차 마저 도요 는요 만요 에는 에도 에서 에서는 에서도 에서만 에서의 까지도 밖에 야 서 서는 서도 서요 로 으로 뿐 만큼 만큼은 만큼도 대로 대로만 마다 인데 이다 이라 이지 입니다 이에요 예요 이야");
/** What 어 and 아 take of those: 먹어도, 해서는, 가야, not 아를 and 어가, where 아 is the end of a name (서아를, 지아가). */
const AFTER_OPEN = /^(?:요|는|도|만|야|서|까지|부터|라도|조차)/;
/** 고서, 해서, 다면서, 라서, 며서: the endings 서 is written on to. After the others it starts a word (먹는데|서로, 하나|서도). */
const TAKES_SEO = /[고아어여라면며]$/;
/** 하는, 한, 할, 하던: what stands before a noun takes only what counts or measures after it (하는만큼, 할뿐, 하던대로). */
const ADNOMINAL = set("은 는 을 던"), AFTER_ADNOMINAL = set("만큼 대로 뿐 만큼은 만큼도 대로만 뿐더러");
const endings = new Map<string, number>();
/**
 * Is `tail` an ending, with 았 or 겠 before it and a particle after it or not (었|어요, 는데|도, 겠|습니다)? 0 when it is
 * not, 1 when it is one written often, 2 when it is a rare one.
 */
function ending(tail: string, pre = 2): number {
  if (!tail) return 0;
  const key = pre + tail;
  let known = endings.get(key);
  if (known !== undefined) return known;
  known = EOMI.get(tail) ?? 0;
  for (let cut = tail.length - 1; known !== 1 && cut >= 1; cut--) {
    const head = tail.slice(0, cut), after = tail.slice(cut);
    if (cut === 1 && (head === "어" || head === "아") && !AFTER_OPEN.test(after)) continue;
    // 주시면|도울게요, 가면|도착해요: 면 takes 요 and 은, and no other.
    if (head.endsWith("면") && after !== "요" && after !== "은") continue;
    // 신나를, 하나서: what is asked with 나 (했나, 왔나) takes no particle.
    if (head === "나" || (after[0] === "서" && !TAKES_SEO.test(head)) || (ADNOMINAL.has(head) && !AFTER_ADNOMINAL.has(after))) continue;
    // 왔다고|이하은이, 해서|이체했어요: 이, 은 and 을 stand after a final consonant (없음이, 먹음을), 가, 를 and 는 after a vowel.
    if ((after === "이" || after === "은" || after === "을") && finalOf(head[head.length - 1]) === "") continue;
    if ((after === "가" || after === "를" || after[0] === "는") && finalOf(head[head.length - 1]) !== "") continue;
    const tier = AFTER_ENDING.has(after) ? EOMI.get(head) ?? 0 : 0;
    if (tier && (!known || tier < known)) known = tier;
  }
  if (known !== 1 && pre > 0) {
    for (const piece of PRE_ENDINGS) {
      if (tail.length <= piece.length || !tail.startsWith(piece)) continue;
      const tier = ending(tail.slice(piece.length), pre - 1);
      if (tier && (!known || tier < known)) known = tier;
    }
    // 하신, 하실까요, 하십니다, 하심, 하셔서; 먹으신, 앉으실: 시 with the ㄴ, ㄹ, ㅂ, ㅁ or 어 of the ending drawn into it.
    const at = tail[0] === "으" ? 1 : 0;
    const fused = SI_FUSED[tail[at]];
    if (known !== 1 && fused) {
      const tier = verbTail(tail.slice(at + 1), fused);
      if (tier && (!known || tier < known)) known = tier;
    }
  }
  if (endings.size > 200_000) endings.clear();
  endings.set(key, known);
  return known;
}
/** What may follow a stem written with the ㄴ, ㄹ or ㅂ of its ending under its last syllable (간|다고, 갈|까요, 갑|니다). */
const AFTER_N = set("다 다고 다고요 다는 다는데 다면 다면서 다며 다니 다니까 다지만 다거나 다든지 다던데 단다 답니다 대 대요 대서 대도 데 데요 데도 데다 데다가 지 지만 지도 지는 지가 지를 지요 가 가요 걸 걸요 들");
const AFTER_L = set("까 까요 까봐 게 게요 께 께요 래 래요 지 지도 지는 지가 지를 수록 텐데 텐데요 테니 테니까 테고 테면 걸 걸요 거야 거예요 거면 거라고 거라 건데 겁니다 뿐 망정 지라도 지언정 라고 려고 려면 래도 라");
const AFTER_B = set("니다 니까 시다 니다만 시오 니까요");
/** How a stem is written: as it is, with 어/아 drawn into its last syllable, or with ㅆ, ㄴ, ㄹ, ㅂ, ㅁ under it. */
type Fusion = "" | "a" | "p" | "n" | "l" | "b" | "m";
/** 신, 실, 십, 심, 셔: the 시 of respect written as one syllable with what follows it. */
const SI_FUSED: Record<string, Fusion | undefined> = { 신: "n", 실: "l", 십: "b", 심: "m", 셔: "a" };
/**
 * Is `tail` what may be written after a stem in the form `fusion`: 0 when it is not, 1 when it is, 2 when only with a
 * rare ending. An empty tail is a word only where the form ends one (해, 간, 갈, 함).
 */
function verbTail(tail: string, fusion: Fusion): number {
  switch (fusion) {
    case "":
    case "p":
      return ending(tail);
    case "a": {
      if (!tail) return 1;
      const drawn = Math.min(ending("어" + tail, 0) || 3, ending("아" + tail, 0) || 3);
      if (drawn < 3) return drawn;
      return tail[0] === "야" && tail[1] === "겠" ? ending(tail.slice(1), 1) : 0;
    }
    case "n":
      return !tail || AFTER_N.has(tail) || (/^(?:다.|답니|대.)/.test(tail) && !/^(?:다가|다시피|다오|대두|대메)/.test(tail) && EOMI.get(tail) === 1) ? 1 : 0;
    case "l":
      return !tail || AFTER_L.has(tail) ? 1 : 0;
    case "b":
      return AFTER_B.has(tail) ? 1 : 0;
    case "m":
      // 일로|함께: what is done takes no particle of a person.
      return !tail || (!/^(?:께|한테|에게|더러|보고|아|야)/.test(tail) && particles(tail, "임") > 0) ? 1 : 0;
  }
}

// ---- stems --------------------------------------------------------------------------------------------------------
/**
 * 못받, 안좋, 안하: one of the dictionaries lists 안 or 못 written on to a verb as a verb of its own. It is the verb
 * denied (못|받았어요), but for the few that are words: 못하다, 못되다, 안되다, 안기다.
 */
const DENYING_WORDS = set("못나 못되 못박 못살 못쓰 못하 안기 안되 안치");
const denied = (stem: string) => stem.length === 2 && NEGATION.has(stem[0]) && ONE_STEM.has(stem[1]) && !DENYING_WORDS.has(stem);
/**
 * 해주, 해보, 해오: 하다 in its 어 form and a verb that helps it, which a dictionary lists as one verb. After a word the 해 is of
 * that word (확인해 주세요, 정리해 볼게요), and at the start of a run the two are read as one (해줘, 해볼게요).
 */
const HELPED = set("해주 해보 해봤 해오");
/** 아닌, 뿐이, 먹고, 푹쉬, 들고나: what the dictionaries list as stems and is a stem with its ending, a word and another, or no word. */
const NOT_STEMS = set(
  "겁니 놀구 돼써 되어 듣보 딱이 뭐라 본보 뿐이 사이 시새 아나 아냐 아닌 아이 안남 안좋 이겠 이니 인가 지린 지운 질린 치네 하므 하비 하옵 할기 푹쉬 푹하 무리 파지 먹고 못자 맴돈 신난 통기 허비 호비 기것 더없 좀하 나와 들고나 쳐주",
);
const isStem = (stem: string) =>
  stem.length === 1
    ? ONE_STEM.has(stem)
    : (stem.length === 2 ? WORDS.stems[stem[0]]?.includes(stem[1]) ?? false : (stem.length === 3 ? STEMS3 : stem.length === 4 ? STEMS4 : STEMS_LONG).has(stem)) && !NOT_STEMS.has(stem) && !denied(stem) && !isForgotten(stem, "stem");
/** 워, 웠, 운, 울, 움, 우, 와, 왔: what the ㅂ of a stem turns into before a vowel (고맙 → 고마워, 돕 → 도와). */
const B_FORMS: Record<string, Fusion> = { 워: "a", 와: "a", 웠: "p", 왔: "p", 운: "n", 울: "l", 움: "m", 우: "" };
/** 입, 잡, 뒤집, 손꼽, 수줍: the stems whose ㅂ stays before a vowel (입어요, 뒤집었어요). */
const KEEPS_B = /(?:[입잡접집씹뽑좁꼽업]|.줍)$/;
/**
 * How the ㅂ of `stem` is written with the syllable after it: 와 and 왔 only for 돕 and 곱 (도와, 고와), 워 and 웠 for the
 * others, and none for a stem that keeps it: 건물주인이왔어요 is 이 and 왔어요, no form of 입다.
 */
const bForm = (stem: string, next: string | undefined): Fusion | undefined =>
  next === undefined || KEEPS_B.test(stem) || ((next === "와" || next === "왔") && stem !== "돕" && stem !== "곱") ? undefined : B_FORMS[next];
const ABSORBING = new Set(["ㅏ", "ㅓ", "ㅐ", "ㅔ", "ㅕ"]);
const FUSED: Record<string, Fusion> = { ㅆ: "p", ㄴ: "n", ㄹ: "l", ㅂ: "b", ㅁ: "m" };
/**
 * The forms a stem of `size` syllables is written in from `from`: how many syllables, and how its last one is written.
 * The stem itself (기다리|고), with the vowel of the ending drawn in (기다려, 해) or a consonant under it (기다렸, 기다린,
 * 만든), 몰라 and 불렀 for 모르 and 부르, 고마워 and 무서운 for 고맙 and 무섭, 들어 for 듣, 지어 for 짓, 그래 and 그런 for 그렇.
 */
function stemForms(chars: readonly string[], from: number, size: number, known: (stem: string) => boolean = isStem): Array<[length: number, fusion: Fusion, stem: string]> {
  const forms: Array<[number, Fusion, string]> = [];
  if (from < 0 || from + size > chars.length) return forms;
  let head = "";
  for (let i = from; i < from + size - 1; i++) head += chars[i];
  const last = chars[from + size - 1];
  const jamo = decompose(last);
  if (!jamo) return forms;
  const add = (length: number, fusion: Fusion, stem: string) => {
    const same = forms.find(([l, f]) => l === length && f === fusion);
    if (!same) forms.push([length, fusion, stem]);
    // 나왔어요: of 나와다, which a dictionary has by mistake, and 나오다 the form is of the one written.
    else if (isSeldomStem(same[2]) && !isSeldomStem(stem)) same[2] = stem;
  };
  if (known(head + last)) {
    add(size, "", head + last);
    if (!jamo.final && ABSORBING.has(jamo.vowel) && last !== "하") add(size, "a", head + last);
  }
  for (const candidate of stemSyllables(last)) {
    if (candidate === last || !known(head + candidate)) continue;
    const stem = decompose(candidate)!;
    if (stem.vowel !== jamo.vowel) {
      // 어/아 drawn in (해, 줘, 써), with ㅆ under it or not; 가 never becomes 개.
      if (stem.vowel === "ㅏ" && stem.initial !== "ㅎ") continue;
      // 이가|빠져요: 이쁘다 is 이뻐, and only a stem with ㅏ or ㅗ before its ㅡ is written with ㅏ (바빠, 고파).
      if (stem.vowel === "ㅡ" && jamo.vowel === "ㅏ" && head && !"ㅏㅗㅑㅛ".includes(decompose(head[head.length - 1])?.vowel ?? "")) continue;
      if (jamo.final === "") add(size, "a", head + candidate);
      else if (jamo.final === "ㅆ") add(size, "p", head + candidate);
    } else if (FUSED[jamo.final]) add(size, FUSED[jamo.final], head + candidate);
  }
  // 내려놔, 털어놨어요: 놓아 and 놓았 drawn into one syllable. 계세요, 주무세요: the 시 of the stem with 어요.
  if ((last === "놔" || last === "놨") && size >= 2 && known(head + "놓")) add(size, last === "놔" ? "a" : "p", head + "놓");
  if (last === "세" && size >= 2 && chars[from + size] === "요" && known(head + "시")) add(size, "a", head + "시");
  // 만든, 만드는, 만듭니다: the ㄹ of a stem dropped, where a ㄴ, a ㅅ, a ㅂ or 오 follows it (몰라도|아는 is no 돌다).
  if ((jamo.final === "" ? /[나-닣사-싷오]/.test(chars[from + size] ?? "") : jamo.final === "ㄴ" || jamo.final === "ㅂ") && known(head + compose(jamo.initial, jamo.vowel, "ㄹ"))) add(size, jamo.final === "" ? "" : FUSED[jamo.final], head + compose(jamo.initial, jamo.vowel, "ㄹ"));
  // 몰라, 불렀어: 르 after a vowel turned into ㄹ + 라/러.
  if (size >= 2 && jamo.initial === "ㄹ" && (jamo.vowel === "ㅏ" || jamo.vowel === "ㅓ") && (jamo.final === "" || jamo.final === "ㅆ")) {
    const before = decompose(chars[from + size - 2]);
    if (before?.final === "ㄹ" && known(head.slice(0, -1) + compose(before.initial, before.vowel) + "르")) add(size, jamo.final ? "p" : "a", head.slice(0, -1) + compose(before.initial, before.vowel) + "르");
  }
  const next = chars[from + size];
  // 고마워, 무서운: the ㅂ of a stem turned into 우 or 오, one syllable more.
  const withB = head + compose(jamo.initial, jamo.vowel, "ㅂ");
  const bent = jamo.final === "" ? bForm(withB, next) : undefined;
  if (bent !== undefined && known(withB)) add(size + 1, bent, withB);
  // 들어, 걸어서 (듣, 걷); 지어, 나아서 (짓, 낫): before a vowel.
  if (next !== undefined && /[어아으은을었았음]/.test(next)) {
    if (jamo.final === "ㄹ" && known(head + compose(jamo.initial, jamo.vowel, "ㄷ"))) add(size, "", head + compose(jamo.initial, jamo.vowel, "ㄷ"));
    if (jamo.final === "" && known(head + compose(jamo.initial, jamo.vowel, "ㅅ"))) add(size, "", head + compose(jamo.initial, jamo.vowel, "ㅅ"));
  }
  // 그러면, 그런, 그럴, 그럼 (그렇); 그래, 그랬어 (ㅓ, ㅏ → ㅐ).
  if (size >= 2) {
    if ((jamo.final === "" || jamo.final === "ㄴ" || jamo.final === "ㄹ" || jamo.final === "ㅁ") && known(head + compose(jamo.initial, jamo.vowel, "ㅎ"))) add(size, jamo.final === "" ? "" : FUSED[jamo.final], head + compose(jamo.initial, jamo.vowel, "ㅎ"));
    if (jamo.vowel === "ㅐ" && (jamo.final === "" || jamo.final === "ㅆ") && (known(head + compose(jamo.initial, "ㅓ", "ㅎ")) || known(head + compose(jamo.initial, "ㅏ", "ㅎ")))) add(size, jamo.final ? "p" : "a", head + compose(jamo.initial, known(head + compose(jamo.initial, "ㅓ", "ㅎ")) ? "ㅓ" : "ㅏ", "ㅎ"));
  }
  return forms;
}

/**
 * The stem of another list that `word` is a form of, the longest first: 뿌리쳤어요 → 뿌리치, 찢어서 → 찢, 움직이는 → 움직이. With
 * how it is written, for telling a form whose vowel is drawn in (가, 사) from one with an ending of its own.
 */
export function stemAmong(word: string, known: (stem: string) => boolean): { stem: string; drawn: boolean; rare: boolean } | null {
  const chars = Array.from(word);
  for (let size = Math.min(chars.length, 8); size >= 1; size--) {
    const forms = stemForms(chars, 0, size, known), last = decompose(chars[size - 1]);
    // 거듦, 내밂, 떠밂: ㅁ written on to the ㄹ of a stem.
    const rolled = last?.final === "ㄻ" ? chars.slice(0, size - 1).join("") + compose(last.initial, last.vowel, "ㄹ") : "";
    if (rolled && known(rolled)) forms.push([size, "m", rolled]);
    for (const [length, fusion, stem] of forms) {
      const tail = chars.slice(length).join(""), fits = verbTail(tail, fusion);
      if (fits) return { stem, drawn: fusion === "a" && !tail, rare: fits === 2 };
    }
  }
  return null;
}

// ---- words --------------------------------------------------------------------------------------------------------
/** 준기형, 수빈언니, 정우매니저님: a title or a word for family written on to a name. */
const TITLE_AFTER = /^(?:형|쌤|선배|선생|언니|오빠|누나|매니저|팀장|차장|대리|주임|실장|점장|사장)님?/;
/** The syllables of the title written on to a name at `at` (형 1, 선배님 3), or 0. */
export const titleAt = (chars: readonly string[], at: number) => TITLE_AFTER.exec(chars.slice(at, at + 4).join(""))?.[0].length ?? 0;
const syllable = (char: string | undefined) => char !== undefined && char >= "가" && char <= "힣";
const digit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9";
/**
 * n: a noun; v: a verb or adjective; f: an adverb, pronoun or determiner; d: a number; p: a given name people bear;
 * g: two syllables that only look like a given name; u: a word no list has.
 */
export type WordKind = "n" | "v" | "f" | "d" | "u" | "p" | "g";
/**
 * A word of the lattice: from `from` to `to`, its head ending at `joint` (학교|에서, 밀쳤|어요). With `inner`, two
 * words read together, the second starting there (안|갚았어).
 */
export type LatticeWord = { from: number; to: number; joint: number; kind: WordKind; cost: number; inner?: number; stem?: string };

const WORD = 1; // every word
const COST = {
  // nouns, by how often they are written
  common: 0, listed: 0.8, long: 0.2, oneNoun: 0.8, seldom: 0.5, suffix: 0.4, seen: 0.2,
  // counters: alone, after a number word (한 명), and 수, 적, 것 after the ending they follow
  counter: 0.9, counterAfter: 0.2, dependent: 0.4,
  // adverbs, pronouns and determiners; 야 and 어 cried out inside a run; 빨리빨리; 확실히
  other: 0.2, oneFunction: 0.3, cry: 0.8, twice: 0.3, madeAdverb: 0.6,
  // stems, by how often they are written; 뻐근하다; 서 alone at the end of a run
  stem: 0.5, seldomStem: 0.3, oftenStem: 0.3, longStem: 0.2, oneStem: 0.7, commonStem: 0.3, lightStem: 0.1, root: 0.5, oneSeo: 0.6, negation: 0.2,
  number: 0.2, letters: 0.5,
  name: 0.6, nameRare: 0.9, nameFew: 1.2, nameLike: 1.6, nameMaybe: 2.2, nameSuffix: 0.3, title: 0.3,
  // A reading across the place where two words meet: a word that starts with what may be a particle of the word before it, and a
  // particle whose last syllable starts the word people mean (만|나서, 고|쳐서).
  drawn: 0.2, split: 0.3, splitNoun: 0.5, splitTouch: 0.6,
  // 확인한|번호: 한 before a counter counts one (전화 한 번), and is no form of 하다.
  counted: 1,
};
const TAIL = { particle: 0.05, ending: 0.1, rareEnding: 0.7, copula: 0.3, will: 0.2, light: 0.3, onward: 0.3 };
const endingCost = (tier: number) => (tier === 2 ? TAIL.rareEnding : TAIL.ending);
const UNKNOWN = { head: 1, syllable: 1 };
/** 하, 되, 있, 없, 같, 않: the stems written most of all. */
const LIGHTEST = syllables("하 되 있 없 같 않");
const MAX_TAIL = 7;
/**
 * How an ending starts where the copula before it is left out after a vowel: 친구다, 친구야, 친구예요, 친구라서, 친구고,
 * 친구지만, 친구면, 친구니까, 친구죠, 친구잖아, 친구거든, 친구냐, 친구네, and what was seen or heard (친구더라고요,
 * 친구던데, 친구래요), 친구며 and 친구든.
 */
const COPULA_LESS = new Set(Array.from("다야예였라고지면니죠잖거냐네더던래며든"));
const NUMERALS = new Set(Array.from("십백천만억조"));

const isTwo = (first: string, second: string) => (WORDS.two[first]?.includes(second) ?? false) && !isForgotten(first + second, "noun");
/** A word of two syllables that is a noun, an adverb or a pronoun: not the written form of a verb (가져, 갔다) nor an ending (는걸). */
const isTwoNoun = (first: string, second: string) => isTwo(first, second) && !(LISTS.notNouns[first]?.includes(second) ?? false);
/** Is the word, of two to four syllables, a noun the lists hold? */
export const isListedNoun = (word: string) => word.length >= 2 && word.length <= 4 && (word.length === 2 ? isTwoNoun(word[0], word[1]) : (word.length === 3 ? THREE : FOUR).has(word) && !isForgotten(word, "noun"));
/** 이발, 서장, 가집, 이문: a word the dictionary met less often than one it has no count for. */
const isSeldom = (first: string, second: string) => LISTS.seldom?.[first]?.includes(second) ?? false;
const isSeldomStem = (stem: string) => stem.length === 2 && (LISTS.seldomStems?.[stem[0]]?.includes(stem[1]) ?? false);
const isOftenStem = (stem: string) => stem.length === 2 && (LISTS.oftenStems?.[stem[0]]?.includes(stem[1]) ?? false);
const isOften = (first: string, second: string) => LISTS.often[first]?.includes(second) ?? false;
/** Is the word of two syllables one the lists hold as a noun but not as one written often? For the training script. */
export const isListedOnly = (word: string) => word.length === 2 && isTwoNoun(word[0], word[1]) && !isOften(word[0], word[1]);
/** What a stem of one syllable costs, by the stems its written form may stand for (해 → 하, 줘 → 주). */
function oneStemCost(written: string) {
  let cost = Infinity;
  for (const stem of [written, ...stemSyllables(written)]) {
    if (!ONE_STEM.has(stem)) continue;
    cost = Math.min(cost, LIGHTEST.has(stem) ? COST.lightStem : COMMON_STEM.has(stem) ? COST.commonStem : COST.oneStem);
  }
  return cost === Infinity ? COST.oneStem : cost;
}
/**
 * The copula written as `tail` after a word, as the tier of its ending, or 0: 이 and an ending (학생|이에요), its ㄴ, ㄹ,
 * ㅂ and ㅁ forms (학생|인, 학생|인데, 학생|일까, 학생|입니다, 학생|임), 이었 and 였, and after a word that ends in a vowel
 * (`open`) the ending alone (친구|예요, 친구|다).
 */
const copula = (tail: string, open: boolean, comes = false) =>
  (tail[0] === "인" && (tail.length === 1 || AFTER_N.has(tail.slice(1)))) || (tail[0] === "일" && (tail.length === 1 || AFTER_L.has(tail.slice(1)))) ||
  (tail[0] === "입" && AFTER_B.has(tail.slice(1))) || (tail[0] === "임" && (tail.length === 1 || particles(tail.slice(1), "임") > 0))
    ? 1
    : (tail[0] === "이" && tail.length > 1 && copulaEnding(tail.slice(1), comes)) || (tail.startsWith("이었") && ending(tail.slice(2))) ||
      (open && tail[0] === "였" && ending(tail.slice(1))) || (open && COPULA_LESS.has(tail[0]) ? copulaEnding(tail, comes) : 0) || (open && HONORED.has(tail) ? 1 : 0);
/** 학교에서였어요, 3월부터였어요, 저까지예요, 두 시쯤이었어요: the copula after a particle, and what ends the word then. */
const PARTICLE_THEN = /^(에서|부터|까지|한테|에게|만|뿐|쯤|보다|처럼|대로|마다)((?:이었|였).+|이에요|예요|이야|입니다|입니까|이고|이지|이지만|이죠|이라|이라고|이라서|이라는|인데|인데요|인지|인가|인가요|일까|일까요|이니까|이거든요|이잖아|이잖아요|임|인)$/;
const particlesAndCopula = (tail: string, before: string, named: boolean, either: boolean) => {
  const [, josa, rest] = PARTICLE_THEN.exec(tail) ?? [];
  if (!josa || (rest[0] === "이" && rest[1] === "었" && !ending(rest.slice(1))) || (rest[0] === "였" && !ending(rest.slice(1)))) return 0;
  return particles(josa, before, named, "", 0, either);
};
/** 누구세요, 어머니세요, 누구신지, 아버지십니다: the copula with 시 after a word that ends in a vowel, its 이 left out. */
const HONORED = set("세요 셔요 시죠 시지요 신가요 신데 신데요 신지 신지요 실까요 십니다 십니까 셨어요 셨는데 셨습니다 시네요 시군요 시고 시며 시라고 시래요");
/** 연락, 소식, 손님: what comes, and who does. 이 옵니다 after one is its particle and 오다. */
const COMES = set(
  "연락 소식 전화 문자 메시지 메세지 답장 답 카톡 톡 디엠 편지 우편 우편물 택배 알림 통지 통지서 통보 공문 고지서 독촉장 소환장 " +
    "사람 손님 친구 남편 아내 엄마 아빠 부모님 어머니 아버지 동생 언니 오빠 누나 형 아들 딸 경찰 형사 선생님 사장님 기사님 " +
    "버스 비 눈 잠 봄 여름 가을 겨울 날 때 시간 순간 기회 위기 감 느낌 신호 반응",
);
/**
 * How an ending after the 이 of the copula starts: 학생이고, 학생이었어요, 학생이지만, 학생이세요, 학생이잖아. The dictionary counted
 * among its rare endings many a verb with one (나고, 좋아, 없는, 오면, 지나, 하고: three in ten of them), and 소문이나서,
 * 기분이좋아서 and 시간이지나도 were read as one word each. Of those that start like an ending all the same (지나, 고파,
 * 자고) the copula takes none that is a verb with an ending written often.
 */
const COPULA_STARTS = syllables("거 건 걸 게 겠 고 곤 구 군 기 긴 길 까 냐 냔 네 느 는 니 다 단 답 대 댔 더 던 데 도 든 드 듯 라 란 랄 람 랍 랑 래 랬 러 려 련 렷 로 리 며 면 므 세 셔 셨 소 시 신 실 심 십 야 어 었 였 에 여 예 올 요 자 잖 죠 지 진 테");
const VERB_AFTER_COPULA = new Map<string, boolean>();
/** Is an ending the lists hold a verb with an ending: 나고, 지나, 고파, 자고? */
function writtenLikeVerb(tail: string) {
  let known = VERB_AFTER_COPULA.get(tail);
  if (known !== undefined) return known;
  known = false;
  const chars = Array.from(tail);
  for (let size = 1; !known && size <= Math.min(4, chars.length); size++)
    for (const [length, fusion, stem] of stemForms(chars, 0, size))
      if (length <= chars.length && (size > 1 || LIGHTEST.has(stem) || COMMON_STEM.has(stem)) && verbTail(tail.slice(length), fusion) === 1) known = true;
  if (VERB_AFTER_COPULA.size > 50_000) VERB_AFTER_COPULA.clear();
  VERB_AFTER_COPULA.set(tail, known);
  return known;
}
/**
 * The ending written after the 이 of the copula. One that starts with 오 or 옵 (사실이오니, 잘못이옵니다) only in the
 * humble forms of a petition, and not after what comes: 연락이 오면 and 소식이 옵니다 are its particle and 오다.
 */
const copulaEnding = (tail: string, comes: boolean) => {
  if (tail[0] === "오" || tail[0] === "옵") return comes || !/^(?:옵|오니)/.test(tail) ? 0 : ending(tail);
  if (!COPULA_STARTS.has(tail[0]) || (tail[0] === "자" && tail !== "자")) return 0;
  const tier = ending(tail);
  return tier === 2 && writtenLikeVerb(tail) && !/^(?:기라도|다가[는도]|니라)/.test(tail) ? 0 : tier;
};
/**
 * Does the word take 서 for 에서? A place does (학교서, 서울서), and of the pronouns and adverbs 여기, 어디 and 혼자. After the
 * others, after a name and after who someone is, 서 starts the next word (우리|서연이는, 친구|서연이가, 아무튼|서두르세요).
 */
const SEO = set("여기 거기 저기 요기 고기 조기 어디 혼자 이쪽 그쪽 저쪽 양쪽 한쪽");
const takesSeo = (word: string, kind: WordKind) => SEO.has(word) || (kind === "n" && !OTHERS.has(word) && !ROLE_NOUNS.has(word));
/** 나, 났, 지, 졌: what follows 만 in 만나다 and 만지다. 친구만났어요 is 친구 and 만났어요 before it is 친구만 and 났어요. */
const MEETS_OR_TOUCHES = syllables("나 났 난 날 남 납 지 졌 져 진 질 짐");
/** 놈, 년, 새끼, 인간, 사람, 친구: what is called with 아 besides the words of ROLE_NOUNS. */
const INSULTED = /(?:놈|년|인간|사람|양반|녀석|자식|새끼|병신|등신|바보|멍청이|또라이|아가|얘들|애들)$/;
/** 말, 소문, 목소리; 가방, 손: what is heard or carried. 말만 들었어요 and 가방만 들고 are no 만들다. */
const HEARD_OR_HELD = set("말 말로 소리 얘기 이야기 소문 욕 목소리 설명 노래 음악 칭찬 잔소리 소식 가방 짐 손 칼 우산 물건 돈");
/** 들, 든, 드, 듭: what follows 만 in 만들다 (사진 만들었어요). */
const MAKES = syllables("들 든 드 듭");
/** 가, 갔, 와, 왔, 오, 서, 섰, 누: what follows 나 in 나가다, 나오다, 나서다, 나누다. 돈이나갔어요 is 돈이 and 나갔어요 before it is 돈이나 and 갔어요. */
const GOES_OUT = syllables("가 갔 간 갈 감 갑 오 왔 와 온 올 옴 옵 서 섰 선 설 누 눠 눴");
/** 나, 났, 난: what follows a 가 that is a particle. 소리가|나요 is no 가나요. */
const COMES_UP = syllables("나 났 난 날 남 납");
/** 치, 쳤, 쳐: what follows 고 in 고치다. 니, 녔, 닌: what follows 다 in 다니다. */
const MENDS = syllables("치 쳤 쳐 친 칠 침 칩"), ATTENDS = syllables("니 녔 녀 닌 닐 님 닙");
/** 짜리, 가량, 끼리, 어치: written on to the word or the number before them (4시간짜리, 절반가량, 우리끼리, 만 원어치). */
const WRITTEN_ON = set("짜리 가량 끼리 어치");

/** The words that may start at `from`. */
function wordsFrom(chars: readonly string[], from: number, out: LatticeWord[]) {
  const n = chars.length;
  const text = (a: number, b: number) => {
    let s = "";
    for (let i = a; i < Math.min(b, n); i++) s += chars[i];
    return s;
  };
  const push = (to: number, joint: number, kind: WordKind, cost: number, inner?: number) => out.push(inner ? { from, to, joint, kind, cost: WORD + cost, inner } : { from, to, joint, kind, cost: WORD + cost });
  /**
   * A noun-like head ending at `joint`: alone, with particles, with the copula, or with 하다 or 되다 written on to it.
   * With `inner`, the head is two words read together, the second starting there (준기|형이). With `whole`, only the
   * readings that end the run.
   */
  const nounTails = (joint: number, kind: WordKind, cost: number, light: boolean, inner?: number, whole = false, suffixed = false) => {
    const add = whole ? (to: number, at: number, as: WordKind, price: number, second?: number) => void (to === n && push(to, at, as, price, second)) : push;
    add(joint, joint, kind, cost, inner);
    // 4시간짜리, 절반가량이, 우리끼리만: the word with one of these written on to it is a word still, and takes what a noun takes.
    if (!suffixed && joint + 2 <= n && WRITTEN_ON.has(text(joint, joint + 2))) nounTails(joint + 2, kind, cost + COST.suffix, false, inner, whole, true);
    const before = chars[joint - 1];
    const open = !syllable(before) || finalOf(before) === "";
    const named = kind === "p" || kind === "g" || kind === "u";
    const either = LETTERS.test(before) || (kind === "d" && digit(before) && LETTERS.test(chars[from - 1] ?? ""));
    const comes = kind === "p" || kind === "g" || COMES.has(text(from, joint));
    // 보검이가, 은광이를: a listed word of two syllables that someone is named as well, with the 이 of a name.
    const nameable = kind === "n" && !inner && joint - from === 2 && !open;
    const adverb = kind === "f" && ADVERBS.has(text(from, joint));
    for (let to = joint + 1; to <= Math.min(n, joint + MAX_TAIL); to++) {
      if (!syllable(chars[to - 1])) break;
      const tail = text(joint, to);
      let count = adverb && !AFTER_ADVERB.test(tail) ? 0 : particles(tail, before, named, "", 0, either), extra = 0;
      if (!count && nameable && (count = particles(tail, before, true))) extra = COST.nameSuffix;
      // 거짓말고치라고, 막말고함까지: where the run goes on, 말 is the end of 거짓말 before it is 말고 after 거짓.
      if (count && tail[0] === "말" && to < n && kind !== "p" && isListedNoun(text(from, joint + 1))) extra += COST.splitNoun;
      if (count && tail[0] === "서" && !takesSeo(text(from, joint), kind)) count = 0;
      // 계속|아파요, 오늘|아침: 아 calls a person (선생님아, 채율아), and is written on to no other word.
      if (count && tail === "아" && !named && !ROLE_NOUNS.has(text(from, joint)) && !INSULTED.test(text(from, joint))) count = 0;
      if (count && to < n && tail[tail.length - 1] === "만") {
        const touched = "지졌져진질짐".includes(chars[to]);
        // 눈물만 나요, 짜증만 났어요, 책임만 지고: where 눈물나다 and 책임지다 are verbs, so is what is written after 만.
        if (MEETS_OR_TOUCHES.has(chars[to])) extra += isStem(text(from, joint) + (touched ? "지" : "나")) ? 0 : touched ? COST.splitTouch : COST.split;
        else if (MAKES.has(chars[to]) && !HEARD_OR_HELD.has(text(from, joint))) extra += COST.splitTouch;
      }
      if (count && to < n && tail.endsWith("나") && GOES_OUT.has(chars[to])) extra += COST.split;
      // 중재를|요청해: 요 after a particle ends what is said (저를요?), and seldom has more written on to it.
      if (count && to < n && tail.length > 1 && tail.endsWith("요")) extra += COST.split;
      // 걸로|고쳐 주세요, 회사에|다니는, 언제|도착했는지: 고 before 치 is 고치다, 다 before 니 is 다니다 and 도 before 착 is 도착 before
      // they are a particle's.
      if (count && to < n && ((tail.endsWith("고") && MENDS.has(chars[to])) || (tail.endsWith("에다") && ATTENDS.has(chars[to])) || (tail.endsWith("도") && chars[to] === "착"))) extra += COST.split;
      if (count && /^이?나(?:요)?$/.test(tail) && isStem(text(from, joint) + "나") && (tail.endsWith("요") || to < n)) {
        if (tail.endsWith("요")) count = 0;
        else extra += COST.split;
      }
      if (count) add(to, joint, kind, cost + extra + TAIL.particle * count, inner);
      else if (!adverb && (count = particlesAndCopula(tail, before, named, either))) add(to, joint, kind, cost + TAIL.particle * count + TAIL.copula, inner);
      else if (!adverb || SAID_OF_THINGS.has(text(from, joint))) {
        // 안|주면, 안|내고: an ending on to 안주 and 안내 is that of 주다 and 내다, denied, and not the copula with its 이 left out.
        const tier = kind === "n" && joint - from === 2 && NEGATION.has(chars[from]) && ONE_STEM.has(before) && tail[0] !== "이" ? 0 : copula(tail, open, comes);
        // 비밀이|지켜지나요, 걸로|고쳐 주세요: 지 before 켜 is 지키다, and 고 before 쳐 고치다.
        if (tier && ((tail.endsWith("지") && chars[to] === "켜") || (tail.endsWith("고") && MENDS.has(chars[to] ?? "")))) extra += COST.split;
        if (tier) add(to, joint, kind, cost + extra + TAIL.copula + (tail.startsWith("이겠") ? TAIL.will : 0) + (tier === 2 ? TAIL.rareEnding : 0), inner);
      }
    }
    if (!light) return;
    for (const stem of LIGHT_STEMS) {
      for (const [length, fusion] of lightForms(chars, joint, stem)) {
        const at = joint + length;
        for (let to = at; to <= Math.min(n, at + MAX_TAIL); to++) {
          if (to > at && !syllable(chars[to - 1])) break;
          const tier = to > at && fusion === "" && neverBefore(stem, chars[at]) ? 0 : verbTail(text(at, to), fusion);
          const counts = stem === "하" && fusion === "n" && to === at && countedAt(to);
          if (tier) add(to, joint, kind, cost + TAIL.light + (counts ? COST.counted : 0) + (tier === 2 ? TAIL.rareEnding : 0));
        }
        // 불안해졌어요, 자유로워져서; 불안해해요, 부담스러워했어요.
        if (fusion === "a") writtenOn(at, stem === "스럽" || (stem === "하" && FELT_NOUN.has(text(from, joint))), (to, _, tier) => add(to, joint, kind, cost + TAIL.light + TAIL.onward + (tier === 2 ? TAIL.rareEnding : 0)));
      }
    }
  };
  /** 흐릿한데, 뻐근해서, 두근거렸어요; 어질어질했어요: a root, or a word said twice, that ends at `joint` and 하다 or its like. */
  const rootTails = (joint: number, stems: readonly string[], cost: number) => {
    for (const stem of stems)
      for (const [length, fusion] of lightForms(chars, joint, stem)) {
        const at = joint + length;
        // 없이|대신: 대신 is a word before it is 대다 with 신.
        if (stem === "대" && chars[at] === "신") continue;
        for (let to = at; to <= Math.min(n, at + MAX_TAIL); to++) {
          if (to > at && !syllable(chars[to - 1])) break;
          const tier = verbTail(text(at, to), fusion);
          if (tier) push(to, joint, "v", cost + endingCost(tier));
        }
        if (fusion === "a") writtenOn(at, true, (to, _, tier) => push(to, joint, "v", cost + TAIL.onward + endingCost(tier)));
      }
  };
  /** 친구한명이, 문자한통도: does a counter that 한 counts start at `at`, and no noun written often or longer than two syllables? */
  function countedAt(at: number) {
    if (!ONE_COUNTED.has(chars[at] ?? "") && !COUNTERS.has(text(at, at + 2))) return false;
    if (at + 2 <= n && syllable(chars[at + 1]) && isTwoNoun(chars[at], chars[at + 1]) && isOften(chars[at], chars[at + 1]) && !COUNTERS.has(text(at, at + 2))) return false;
    return !(at + 3 <= n && THREE.has(text(at, at + 3))) && !(at + 4 <= n && FOUR.has(text(at, at + 4)));
  }
  /** What 지다, and 하다 where the word before is one of feeling, is written as after an 어 form that ends at `at`. */
  function writtenOn(at: number, felt: boolean, each: (to: number, joint: number, tier: number) => void) {
    for (const stem of felt ? ["지", "하"] : ["지"])
      for (const [length, fusion] of lightForms(chars, at, stem)) {
        const joint = at + length;
        for (let to = joint; to <= Math.min(n, joint + MAX_TAIL); to++) {
          if (to > joint && !syllable(chars[to - 1])) break;
          if (stem === "하" && fusion === "n" && to === joint && (COUNTED_BY_ONE.has(chars[to] ?? "") || COUNTERS.has(text(to, to + 2)))) continue;
          const tier = verbTail(text(joint, to), fusion);
          if (tier) each(to, joint, tier);
        }
      }
  }
  /**
   * 압도적, 압도적으로, 압도적인, 압도적이었어요: 적 written on to a noun ends at `joint`, and the word takes 으로 or the
   * copula. Alone it is read where the run ends and before a noun the lists hold (정신적 피해, 경제적 이유), and 이 alone
   * is not read as its particle: in 당한 적이 있어요 and 사람 적은 곳 the 적 is a word of its own.
   */
  const adjectiveTails = (joint: number, cost: number) => {
    if (joint === n || nounAt(joint)) push(joint, joint, "n", cost);
    for (let to = joint + 1; to <= Math.min(n, joint + MAX_TAIL); to++) {
      if (!syllable(chars[to - 1])) break;
      const tail = text(joint, to);
      if (tail.startsWith("으로")) {
        if (particles(tail, "적")) push(to, joint, "n", cost + TAIL.particle);
      } else {
        const tier = copula(tail, false);
        if (tier) push(to, joint, "n", cost + TAIL.copula + (tier === 2 ? TAIL.rareEnding : 0));
      }
    }
  };
  /** Does a noun the lists hold, or a word the text taught (괴롭힘, 따돌림), of two to four syllables start at `at`? */
  const nounAt = (at: number) => {
    if (at + 2 > n || !syllable(chars[at]) || !syllable(chars[at + 1])) return false;
    if (isTwoNoun(chars[at], chars[at + 1])) return true;
    for (const size of [2, 3, 4]) {
      if (at + size > n) break;
      const word = text(at, at + size);
      if (isSeen(word) || (size > 2 && (size === 3 ? THREE : FOUR).has(word) && !isForgotten(word, "noun"))) return true;
    }
    return false;
  };
  /**
   * 사촌형제가, 건물주차장에서, 선임병장이: `word` for who someone is (사촌형, 건물주, 선임병), which no dictionary lists, then
   * syllables that are neither a particle nor the copula, where a noun stands before its last syllable and another starts
   * on it (형제, 주차장, 병장). They are those two nouns.
   */
  const lastStartsAnother = (word: string, to: number) => {
    if (to >= n || !isListedNoun(word.slice(0, -1)) || !nounAt(to - 1)) return false;
    const before = word[word.length - 1], open = finalOf(before) === "";
    for (let end = to + 1; end <= Math.min(n, to + MAX_TAIL) && syllable(chars[end - 1]); end++) if (particles(text(to, end), before) || copula(text(to, end), open)) return false;
    return true;
  };
  /** The verb and adjective words written from `at`. */
  const verbs = (at: number, each: (to: number, joint: number, cost: number, stem: string) => void) => {
    for (let size = 1; size <= 6 && at + size <= n; size++) {
      if (!syllable(chars[at + size - 1])) break;
      for (const [length, fusion, stem] of stemForms(chars, at, size)) {
        // 할 수|없어요: 수 after a verb is no part of 수없다.
        if (at > 0 && (HELPED.has(stem) || (stem === "수없" && dependent(chars[at - 1], "수")))) continue;
        const joint = at + length;
        const cost = size === 1 ? oneStemCost(chars[at]) : size === 2 ? (isOftenStem(stem) ? COST.oftenStem : COST.stem + (isSeldomStem(stem) ? COST.seldomStem : 0)) : COST.longStem;
        for (let to = joint; to <= Math.min(n, joint + MAX_TAIL); to++) {
          if (to > joint && !syllable(chars[to - 1])) break;
          const tier = to > joint && fusion === "" && neverBefore(stem, chars[joint]) ? 0 : verbTail(text(joint, to), fusion);
          // 사람이 없는 데서: a 서 the run ends on is the particle, not 서다.
          // 맞춰|만들어졌어요, 위해|만든: 만 and what follows it are 만들다, 만나다 or 만지다 before they are 만 and 들다.
          const makes = tier && to < n && to > joint && chars[to - 1] === "만" ? (MAKES.has(chars[to]) ? COST.splitTouch : MEETS_OR_TOUCHES.has(chars[to]) ? COST.split : 0) : 0;
          if (tier) each(to, joint, cost + makes + endingCost(tier) + (stem === "서" && to === n && to === at + 1 && at > 0 ? COST.oneSeo : 0), stem);
        }
        // 없어졌어요, 만들어진, 무서워져서; 무서워해요, 힘들어했어요. The 어 form is of two syllables or more: 가지, 서진 are
        // no 어 form of 가 and 서.
        const vowel = fusion === "a" ? (length >= 2 ? joint : 0) : fusion === "" && (chars[joint] === "어" || chars[joint] === "아") ? joint + 1 : 0;
        if (vowel && !(fusion === "a" && chars[joint - 1] === "하")) writtenOn(vowel, isFelt(stem), (to, end, tier) => each(to, end, cost + TAIL.onward + endingCost(tier), stem));
      }
    }
  };
  const first = chars[from];
  const drawn = from > 0 && startsLikeParticle(chars[from - 1], first);
  if (digit(first)) {
    // A number is one word from its first digit: nothing ends inside it, so no word starts there either.
    const before = chars[from - 1];
    if (digit(before) || ((before === "," || before === ".") && digit(chars[from - 2]))) return;
    let end = from;
    while (digit(chars[end]) || (end > from && (chars[end] === "," || chars[end] === ".") && digit(chars[end + 1]))) end++;
    while (NUMERALS.has(chars[end] ?? "")) end++;
    nounTails(end, "d", COST.number, false);
    for (const size of [1, 2, 3]) {
      if (end + size > n) break;
      const counter = text(end, end + size);
      if (size === 1 ? ONE_COUNTER.has(counter) : COUNTERS.has(counter)) nounTails(end + size, "d", COST.number, false);
    }
    return;
  }
  if (!syllable(first)) {
    // Latin letters are one word and take particles (SNS에다); jamo (ㅋㅋ, ㅠㅠ) and marks stand alone.
    const kind = LETTERS.test(first) ? LETTERS : JAMO.test(first) ? JAMO : undefined;
    // As with a number: a run of Latin letters or of jamo is one word from where it starts.
    if (kind && from > 0 && kind.test(chars[from - 1])) return;
    let end = from + 1;
    if (kind) while (end < n && kind.test(chars[end])) end++;
    if (kind === LETTERS) nounTails(end, "u", COST.letters, false);
    else push(end, end, "u", 0);
    return;
  }
  // 민수 씨가, 팀장 님이: the title of the word before, written apart from it.
  if (from === 0 && (first === "씨" || first === "님")) nounTails(1, "f", COST.oneFunction, false);
  // Nouns, and the adverbs, pronouns and determiners.
  // 못받았어요, 안됐어요: 못 and 안 before 받다 or 되다 deny it; the nail and the inside take no such verb.
  if (ONE_NOUN.has(first) || isSeen(first)) nounTails(from + 1, "n", COST.oneNoun, !NEGATION.has(first));
  if (ONE_COUNTER.has(first)) nounTails(from + 1, "n", from > 0 && COUNTS.has(chars[from - 1]) ? COST.counterAfter : dependent(chars[from - 1], first) ? COST.dependent : COST.counter, false);
  if (DRAWN_IN.has(first)) push(from + 1, from + 1, "f", COST.oneFunction);
  else if (DETERMINES.has(first)) push(from + 1, from + 1, "f", COST.oneFunction);
  else if (ONE_FUNCTION.has(first)) nounTails(from + 1, "f", COST.oneFunction + (from > 0 && INTERJECTIONS.has(first) ? COST.cry : 0), false);
  for (let size = 2; size <= 6 && from + size <= n; size++) {
    if (!syllable(chars[from + size - 1])) break;
    const word = text(from, from + size);
    if (size <= 5 && isSeen(word)) nounTails(from + size, "n", COST.seen, true);
    const listed = size === 2 ? isTwoNoun(first, chars[from + 1]) : (size === 3 ? THREE : size === 4 ? FOUR : LONG).has(word) && !isForgotten(word, "noun");
    const noun = listed && !DETERMINERS.has(word) && !ADVERBS.has(word);
    if (noun && !(ROLES_ONLY.has(word) && lastStartsAnother(word, from + size))) {
      // 사람이|제 가방을: 이제 where 이 may be a particle. 학교에서|류준이가: 서류 after 에. 문제가|발생했어요: 가발생 is no word, but one
      // of three syllables that starts like a particle and goes on as a word written often is seldom the word meant.
      const cost = size === 2
        ? (isOften(first, chars[from + 1]) ? COST.common : COST.listed) + (isSeldom(first, chars[from + 1]) ? COST.seldom : 0) + (drawn ? COST.drawn : 0) + (drawn && word === "이제" ? COST.split : 0) +
          (first === "서" && chars[from - 1] === "에" ? COST.splitNoun : 0)
        : COST.long + (drawn && size === 3 && isOften(chars[from + 1], chars[from + 2]) ? COST.splitNoun : 0);
      nounTails(from + size, "n", cost, !SAID_WHEN.has(word));
      if (takesSuffix(word, chars[from + size] ?? "")) nounTails(from + size + 1, "n", cost + COST.suffix, true);
      if (chars[from + size] === "적") adjectiveTails(from + size + 1, cost + COST.suffix);
    } else if (COUNTERS.has(word)) nounTails(from + size, "n", COST.long, false);
    if (DETERMINERS.has(word)) push(from + size, from + size, "f", COST.other + (drawn && size === 2 ? COST.drawn : 0));
    else if (OTHERS.has(word)) nounTails(from + size, "f", COST.other + (drawn && size === 2 ? COST.drawn : 0) + (drawn && word === "이제" ? COST.split : 0), false);
    // 분명하지만, 함께할게요, 딱딱거려요: of the adverbs, those that are roots or nouns too take 하다 all the same.
    const root = !noun && (ROOTS.has(word) || (listed && ADVERBS.has(word))), twice = !noun && saidTwice(word);
    if (root || twice) rootTails(from + size, !root ? ["하"] : listed ? [...ROOT_STEMS, "되"] : ROOT_STEMS, COST.root);
    // 확실치 않아요, 분명치 못해서, 원치 않는: 하지 written as 치 before the word that denies it.
    if ((root || (noun && size <= 3)) && chars[from + size] === "치" && DENIED.has(chars[from + size + 1] ?? "")) push(from + size + 1, from + size, "v", COST.root + TAIL.ending);
    if (twice && !OTHERS.has(word)) nounTails(from + size, "f", COST.twice, false);
    // 확실히, 답답히, 걱정스레: 히 or 스레 written on to a noun or a root makes an adverb of it.
    if ((root || (noun && size <= 3)) && MADE_ADVERB.test(text(from + size, from + size + 2))) {
      const to = from + size + (chars[from + size] === "히" ? 1 : 2);
      push(to, to, "f", COST.madeAdverb);
      for (const tail of ["요", "도", "는"]) if (chars[to] === tail) push(to + 1, to, "f", COST.madeAdverb + TAIL.particle);
    }
  }
  // Verbs and adjectives, and 안 or 못 written on to one.
  verbs(from, (to, joint, cost, stem) => out.push({ from, to, joint, kind: "v", cost: WORD + cost + (drawn && stem === "가" && to > joint && COMES_UP.has(chars[joint]) ? COST.drawn : 0), stem }));
  if (NEGATION.has(first)) verbs(from + 1, (to, joint, cost, stem) => out.push({ from, to, joint, kind: "v", cost: 2 * WORD - COST.negation + cost, inner: from + 1, stem }));
  // Names: a given name people bear, after a surname or not, and two syllables that look like one.
  const name = (at: number, extra: number) => {
    if (at + 2 > n || !syllable(chars[at]) || !syllable(chars[at + 1])) return;
    const given = chars[at] + chars[at + 1];
    // 그러지마, 남기지마: 지 and 마 of 말다, though the dictionary has someone called 지마.
    if (given === "지마") return;
    // 한그루양의, 김민수군이: 양 or 군 written on to a full name, the way the young are called.
    const young = extra > 0 && (chars[at + 2] === "양" || chars[at + 2] === "군");
    let cost: number, kind: WordKind = "p", whole = false;
    if (given[0] === "를") return;
    if (isGivenName(given)) cost = (FEW.has(given) || (extra === 0 && startsLikeParticle(chars[at - 1], chars[at]) && (READ_AS_PARTICLE.has(given[0]) || EVERY_DAY.has(given[1]))) ? (extra > 0 || startsLikeParticle(chars[at - 1], chars[at]) ? COST.nameFew : COST.nameRare) : COST.name) + extra;
    else {
      // A word the lists hold is no name by its looks. After a surname it may be one all the same, where nobody writes
      // the word often (이경영과) or 양 or 군 follows (한그루양의), and only as all there is to the run: in 임명동의안을
      // the 임 before 명동 is no surname.
      whole = isTwo(chars[at], chars[at + 1]);
      // 지우지|말고: 지 and 말고 or 마 of 말다 after a verb.
      if (chars[at + 1] === "지" && (chars[at + 2] === "말" || chars[at + 2] === "마")) return;
      if (whole && !(extra > 0 && (young || !isOften(chars[at], chars[at + 1])))) return;
      const shape = whole && young ? 0.5 : nameShape(given);
      if (shape < 0.5) return;
      cost = (shape >= 0.8 && !(whole && !young) ? COST.nameLike : COST.nameMaybe) + extra;
      kind = "g";
    }
    nounTails(at + 2, kind, cost, false, undefined, whole);
    // 준기형이, 수빈언니한테, 정우매니저님이: the title or the word for family written on to the name, a word of its own.
    const title = young ? 1 : titleAt(chars, at + 2);
    if (title) nounTails(at + 2 + title, kind, cost + COST.title, false, at + 2, whole);
  };
  name(from, 0);
  if (SURNAMES.has(first)) name(from + 1, 0.1);
  if (COMPOUND_SURNAMES.has(text(from, from + 2))) name(from + 2, 0.1);
  // A word no list has: alone, or with particles after it (로하|가, 채율|이|한테).
  for (let size = 1; size <= 4 && from + size <= n; size++) {
    if (!syllable(chars[from + size - 1])) break;
    const cost = UNKNOWN.head + UNKNOWN.syllable * size;
    push(from + size, from + size, "u", cost);
    if (size < 2) continue;
    const before = chars[from + size - 1];
    for (let to = from + size + 1; to <= Math.min(n, from + size + 4); to++) {
      if (!syllable(chars[to - 1])) break;
      const count = particles(text(from + size, to), before, true);
      if (count) push(to, from + size, "u", cost + TAIL.particle * count);
    }
  }
}
/** 들, 걸, 물, 실, 깨달: what a stem in ㄷ is before a vowel (듣다 → 들은, 묻다 → 물은, 깨닫다 → 깨달은), and so keeps the 으 of an ending. */
const FROM_D = /^(?:(?:엿|새겨|귀담아|알아|알어|흘려|주워|줏어|얻어|설|헛)?들|걸|물|되물|캐물|캐어물|실|깨달|일컬|길)$/;
/**
 * 제가|아는, 무도|답을: a stem in ㅏ, ㅓ or ㅕ draws the 아 or 어 of its ending in (가서, never 가아서), and one whose ㅂ turns
 * into 우 is not written as it is before a vowel (고마워, 고마운, never 고맙어). One in ㄹ drops it before a ㄴ or takes the ending
 * without its 으 (만든, 만들면, never 만들은).
 */
function neverBefore(stem: string, next: string) {
  const last = decompose(stem[stem.length - 1]);
  if (!last) return false;
  if (last.final === "") return "ㅏㅓㅕ".includes(last.vowel) && /[아어았었]/.test(next);
  // 말로만|들은: 만들다 takes no 은 (만든).
  if (last.final === "ㄹ") return !FROM_D.test(stem) && /[은을으음습]/.test(next);
  return last.final === "ㅂ" && !KEEPS_B.test(stem) && /[아어았었은을으음]/.test(next);
}
/** The forms of the stem `stem` (하, 되, 스럽 …) written from `from`, whatever the lists hold. */
function lightForms(chars: readonly string[], from: number, stem: string): Array<[number, Fusion]> {
  const size = stem.length;
  if (from + size > chars.length) return [];
  for (let i = 0; i < size - 1; i++) if (chars[from + i] !== stem[i]) return [];
  const want = decompose(stem[size - 1]), got = decompose(chars[from + size - 1]);
  if (!want || !got || want.initial !== got.initial) return [];
  const forms: Array<[number, Fusion]> = [];
  if (want.final) {
    if (got.final === want.final && got.vowel === want.vowel) forms.push([size, ""]);
    // 스러워, 스러운, 로워, 다운: the ㅂ of the stem turned into 우.
    const bent = want.final === "ㅂ" && got.final === "" && got.vowel === want.vowel ? bForm(stem, chars[from + size]) : undefined;
    if (bent !== undefined) forms.push([size + 1, bent]);
    return forms;
  }
  if (got.vowel === want.vowel) {
    if (got.final === "") {
      forms.push([size, ""]);
      if (ABSORBING.has(want.vowel)) forms.push([size, "a"]);
    } else if (FUSED[got.final]) forms.push([size, FUSED[got.final]]);
  } else if (stemSyllables(chars[from + size - 1]).includes(stem[size - 1]) && !(want.vowel === "ㅏ" && want.initial !== "ㅎ")) {
    if (got.final === "") forms.push([size, "a"]);
    else if (got.final === "ㅆ") forms.push([size, "p"]);
  }
  return forms;
}

// ---- the cheapest reading -----------------------------------------------------------------------------------------
/** What the lattice says of a run: for each place, how the cheapest reading passes it and what a word there costs. */
export type Lattice = {
  /** B: the cheapest reading starts a word here; J: its word has its head end here; H, T: inside the head, the tail. */
  pass: string[];
  /** The kinds of the words of the cheapest reading before and after a place where it starts a word (n1v: a noun with a tail, then a verb), else "". */
  kinds: string[];
  /** How dear those two words are, each 0 (a word written often), 1 or 2 (a word no list has, or a guess): "02". */
  dear: string[];
  /** The cheapest reading without a word starting here less the cheapest with one: above 0, the lattice wants a word. */
  margin: number[];
};
const lattices = new WeakMap<readonly string[], Lattice>();
/** The lattice of a run, built once. */
export function latticeOf(chars: readonly string[]): Lattice {
  let lattice = lattices.get(chars);
  if (!lattice) lattices.set(chars, (lattice = build(chars)));
  return lattice;
}
/**
 * How dear a word of a reading is beyond being a word: 0 for one written often with its particles or endings (학교에서,
 * 했어요), 1 for a word the lists hold but few write, a noun of one syllable or a rare ending, 2 for a word no list has
 * and for two syllables taken for a name by their looks.
 */
const dearOf = (word: LatticeWord) => {
  const cost = word.cost - (word.inner && word.kind === "v" ? 2 * WORD - COST.negation : WORD);
  return cost < 0.7 ? "0" : cost < 1.5 ? "1" : "2";
};
function build(chars: readonly string[]): Lattice {
  const n = chars.length;
  const all: LatticeWord[] = [];
  for (let from = 0; from < n; from++) wordsFrom(chars, from, all);
  const forward = new Float64Array(n + 1).fill(Infinity), backward = new Float64Array(n + 1).fill(Infinity);
  const via: Array<LatticeWord | undefined> = new Array(n + 1);
  forward[0] = 0;
  // Words are listed by where they start, so one pass forward settles every place.
  for (const word of all) {
    const cost = forward[word.from] + word.cost;
    if (cost < forward[word.to]) {
      forward[word.to] = cost;
      via[word.to] = word;
    }
  }
  backward[n] = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    const word = all[i];
    const cost = backward[word.to] + word.cost;
    if (cost < backward[word.from]) backward[word.from] = cost;
  }
  const without = new Float64Array(n + 1).fill(Infinity), withStart = new Float64Array(n + 1);
  for (let at = 0; at <= n; at++) withStart[at] = forward[at] + backward[at];
  for (const word of all) {
    if (word.to - word.from < 2) continue;
    const cost = forward[word.from] + word.cost + backward[word.to];
    for (let at = word.from + 1; at < word.to; at++) {
      if (at === word.inner) {
        if (cost < withStart[at]) withStart[at] = cost;
      } else if (cost < without[at]) without[at] = cost;
    }
  }
  const pass: string[] = new Array(n + 1).fill(""), kinds: string[] = new Array(n + 1).fill(""), dear: string[] = new Array(n + 1).fill(""), margin: number[] = new Array(n + 1).fill(0);
  const best: LatticeWord[] = [];
  for (let at = n; at > 0; ) {
    const word = via[at]!;
    best.unshift(word);
    at = word.from;
  }
  best.forEach((word, i) => {
    if (i > 0) {
      pass[word.from] = "B";
      const before = best[i - 1];
      kinds[word.from] = before.kind + (before.joint === before.to ? "0" : "1") + (word.inner && word.kind === "v" ? "f" : word.kind);
      dear[word.from] = dearOf(before) + dearOf(word);
    }
    for (let at = word.from + 1; at < word.to; at++) pass[at] = at === word.inner ? "B" : at === word.joint ? "J" : at < word.joint ? "H" : "T";
    if (word.inner) {
      kinds[word.inner] = word.kind === "v" ? "f0v" : word.kind + "0n";
      dear[word.inner] = dearOf(word) + dearOf(word);
    }
  });
  for (let at = 1; at < n; at++) margin[at] = Math.max(-9, Math.min(9, without[at] - withStart[at]));
  return { pass, kinds, dear, margin };
}
/** The cheapest reading of `chars` as one word: its head as the lists have it (the stem of a verb) and its kind. */
export function headOf(chars: readonly string[]): { head: string; kind: WordKind; joint: number } | undefined {
  const all: LatticeWord[] = [];
  wordsFrom(chars, 0, all);
  let best: LatticeWord | undefined;
  for (const word of all) if (word.to === chars.length && !word.inner && (!best || word.cost < best.cost)) best = word;
  return best && { head: best.stem ?? chars.slice(0, best.joint).join(""), kind: best.kind, joint: best.joint };
}
/** The words of the cheapest reading of a run, for looking at what the lattice does. */
export function cheapestReading(chars: readonly string[]): string[] {
  const { pass } = latticeOf(chars);
  const out: string[] = [];
  let word = "";
  chars.forEach((char, at) => {
    if (at > 0 && pass[at] === "B") {
      out.push(word);
      word = "";
    }
    word += (at > 0 && pass[at] === "J" ? "·" : "") + char;
  });
  out.push(word);
  return out;
}
