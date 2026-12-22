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
  nouns3: string; nouns4: string; long?: string; stems3: string; stems4: string;
  endings: string; rareEndings: string; often: Record<string, string>; others: string; notNouns: Record<string, string>;
};
const WORDS = words as unknown as Words, LISTS = spacingWords as unknown as Lists;

const pieces = (all: string, size: number) => {
  const set = new Set<string>();
  for (let i = 0; i + size <= all.length; i += size) set.add(all.slice(i, i + size));
  return set;
};
const THREE = new Set([...pieces(WORDS.three, 3), ...pieces(LISTS.nouns3, 3)]);
const FOUR = new Set([...pieces(WORDS.four, 4), ...pieces(LISTS.nouns4, 4)]);
/** Nouns and places of five and six syllables (아르바이트, 인도네시아). None in a spacing-words.json written before the list was. */
const LONG = new Set((LISTS.long ?? "").split(" ").filter(Boolean));
// 여자친구, 사촌동생, 담임선생님, 전남친: the words for who someone is that people write whole and no dictionary has as
// one word. Cut, the reading of who it was keeps only the last piece (여자 친구가 → 친구).
for (const word of ROLE_NOUNS) (word.length === 3 ? THREE : word.length === 4 ? FOUR : word.length <= 6 ? LONG : undefined)?.add(word);
const STEMS3 = new Set([...pieces(LISTS.stems3, 3), ...pieces(WORDS.longStems, 3)]);
const STEMS4 = pieces(LISTS.stems4, 4);
const OTHERS = new Set(LISTS.others.split(" "));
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
  "값 겁 곳 글 길 꽃 꿈 끝 날 남 낮 눈 돈 뒤 땀 땅 때 떡 뜻 말 맘 맛 몸 문 물 밑 밖 반 발 밤 밥 방 배 벌 벽 병 볼 봄 불 비 빚 빛 빵 뼈 뺨 살 상 색 선 속 손 술 숨 쌀 안 앞 애 약 옆 옷 일 입 잠 장 절 점 정 죄 줄 집 짐 짓 짝 차 책 춤 칼 코 키 턱 팀 팔 피 힘 형 딸 귀 목 등 국 돌 산 강 개 닭 소 새 쥐 곰 꿀 표 흙 밭 논 풀 잎 달 해 별 침 혀 털 몫 넋 덕 복 욕 화 열 폰 톡 썰 짱 꼴 판 편 칸 층 통 솜 솥 솔 숲 섬 샘 삽 삶 벗 뱀 밧 못 멋 맥 맘 떼 똥 땜 덫 덤 닻 늪 낯 낫 김 금 굴 굿 곁 겉 강 갓 간",
);
/** Pronouns, determiners, adverbs and interjections of one syllable (제, 새, 안, 또), and the short forms 난, 널, 걸. */
const ONE_FUNCTION = syllables(
  "나 너 저 제 내 네 니 그 이 걔 얘 쟤 뭐 뭘 뭔 누 난 넌 전 날 널 절 걸 게 건 거 새 한 두 세 첫 옛 온 각 딴 헌 맨 몇 웬 총 약 매 별 안 못 또 다 더 좀 잘 꼭 왜 참 막 딱 곧 늘 꽤 덜 푹 쭉 확 걍 쫌 꽉 갓 젤 탁 툭 콱 휙 싹 쏙 쓱 뚝 아 어 음 응 예 야 와 헐 흠 앗 엇",
);
/** Nouns that count or stand only after another word (번, 명, 원, 것, 수, 때). */
const ONE_COUNTER = syllables("것 수 줄 때 번 명 개 살 원 등 중 쪽 곳 분 척 듯 뿐 채 데 바 지 적 년 월 일 시 초 주 호 층 반 위 차 회 권 장 대 병 잔 통 건 달 해 배 벌 쌍 판 편 곡 평 칸 톤 끼 탕 군 측 놈 짝 푼 돈 줌 점 살 발 방 알 채 척 톨 모 닢 장");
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
/** 실, 비, 금, 자 …: a syllable that makes a noun of a noun (급식실, 지각비, 보증금, 판매자). */
const NOUN_SUFFIX = syllables("실 비 금 료 권 증 소 관 원 장 생 용 식 팀 반 집 방 점 값 자 대 일 날 때 쪽 측");
/** 안, 못: written on to the verb they deny as often as apart (안갚았어, 못잤어요). */
const NEGATION = new Set(["안", "못"]);

// ---- names --------------------------------------------------------------------------------------------------------
/**
 * Given names of two syllables that people bear: the hand lists and the names of models/given-names.json that are
 * nothing else or are borne widely (not the "shared" ones a few people bear, like 가이 in 제가이민수를).
 */
const GIVEN = new Set([
  ...GIVEN_NAMES,
  ...WORD_LIKE_GIVEN_NAMES,
  ...(["known", "widely", "wordlike"] as const).flatMap((kind) =>
    Object.entries((givenNames as unknown as Record<string, Record<string, string>>)[kind]).flatMap(([first, seconds]) => Array.from(seconds, (second) => first + second)),
  ),
]);
/** Is the word a given name of two syllables that people bear, by the lists? */
export const isGivenName = (name: string) => GIVEN.has(name) && !isForgotten(name, "name");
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
  g: { closed: "이 을 아 이여", open: "가 를 야 여", any: "의" },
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
 * `named`, the word is a name or a word no list has, and the 이 people add to a name counts (채율|이|가 2).
 */
function particles(tail: string, before: string, named = false, after: JosaClass | "" = "", depth = 0): number {
  if (!tail || depth >= 4) return 0;
  const final = finalOf(before);
  // DM으로, URL을, PC를: how a word in Latin letters is read is not written, so either form of a particle follows it.
  const either = LETTERS.test(before);
  for (const length of JOSA_LENGTHS) {
    if (length > tail.length) continue;
    const piece = tail.slice(0, length);
    const kinds = JOSA_OF.get(piece);
    const rest = tail.slice(length);
    // 연락이와요, 전화가와요: 와요 after a word is 오다 (연락이 와요), not 와 and 요.
    if (piece === "요" && before === "와") continue;
    if (kinds)
      for (const josa of kinds) {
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
const AFTER_ENDING = set("요 는 도 만 가 를 에 의 은 을 이 까지 부터 처럼 보다 라도 조차 마저 도요 는요 만요 에는 에도 에서 까지도 밖에 야 서 서는 서도 서요 로 으로 뿐 만큼 대로 마다 인데 이다 이라 이지 입니다 이에요 예요 이야");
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
    const tier = AFTER_ENDING.has(tail.slice(cut)) ? EOMI.get(tail.slice(0, cut)) ?? 0 : 0;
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
const AFTER_N = set("다 다고 다고요 다는 다는데 다면 다면서 다며 다니 다니까 다지만 다거나 다든지 다던데 단다 답니다 대 대요 대서 대도 데 데요 데도 데다 데다가 지 지도 지는 지가 지를 지요 가 가요 걸 걸요 들");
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
      return !tail || AFTER_N.has(tail) ? 1 : 0;
    case "l":
      return !tail || AFTER_L.has(tail) ? 1 : 0;
    case "b":
      return AFTER_B.has(tail) ? 1 : 0;
    case "m":
      return !tail || particles(tail, "임") > 0 ? 1 : 0;
  }
}

// ---- stems --------------------------------------------------------------------------------------------------------
/**
 * 못받, 안좋, 안하: one of the dictionaries lists 안 or 못 written on to a verb as a verb of its own. It is the verb
 * denied (못|받았어요), but for the few that are words: 못하다, 못되다, 안되다, 안기다.
 */
const DENYING_WORDS = set("못나 못되 못박 못살 못쓰 못하 안기 안되 안치");
const denied = (stem: string) => stem.length === 2 && NEGATION.has(stem[0]) && ONE_STEM.has(stem[1]) && !DENYING_WORDS.has(stem);
const isStem = (stem: string) =>
  stem.length === 1
    ? ONE_STEM.has(stem)
    : (stem.length === 2 ? WORDS.stems[stem[0]]?.includes(stem[1]) ?? false : stem.length === 3 ? STEMS3.has(stem) : stem.length === 4 && STEMS4.has(stem)) && !denied(stem) && !isForgotten(stem, "stem");
/** 워, 웠, 운, 울, 움, 우, 와, 왔: what the ㅂ of a stem turns into before a vowel (고맙 → 고마워, 돕 → 도와). */
const B_FORMS: Record<string, Fusion> = { 워: "a", 와: "a", 웠: "p", 왔: "p", 운: "n", 울: "l", 움: "m", 우: "" };
const ABSORBING = new Set(["ㅏ", "ㅓ", "ㅐ", "ㅔ", "ㅕ"]);
const FUSED: Record<string, Fusion> = { ㅆ: "p", ㄴ: "n", ㄹ: "l", ㅂ: "b", ㅁ: "m" };
/**
 * The forms a stem of `size` syllables is written in from `from`: how many syllables, and how its last one is written.
 * The stem itself (기다리|고), with the vowel of the ending drawn in (기다려, 해) or a consonant under it (기다렸, 기다린,
 * 만든), 몰라 and 불렀 for 모르 and 부르, 고마워 and 무서운 for 고맙 and 무섭, 들어 for 듣, 지어 for 짓, 그래 and 그런 for 그렇.
 */
function stemForms(chars: readonly string[], from: number, size: number): Array<[length: number, fusion: Fusion, stem: string]> {
  const forms: Array<[number, Fusion, string]> = [];
  if (from < 0 || from + size > chars.length) return forms;
  let head = "";
  for (let i = from; i < from + size - 1; i++) head += chars[i];
  const last = chars[from + size - 1];
  const jamo = decompose(last);
  if (!jamo) return forms;
  const add = (length: number, fusion: Fusion, stem: string) => {
    if (!forms.some(([l, f]) => l === length && f === fusion)) forms.push([length, fusion, stem]);
  };
  if (isStem(head + last)) {
    add(size, "", head + last);
    if (!jamo.final && ABSORBING.has(jamo.vowel)) add(size, "a", head + last);
  }
  for (const candidate of stemSyllables(last)) {
    if (candidate === last || !isStem(head + candidate)) continue;
    const stem = decompose(candidate)!;
    if (stem.vowel !== jamo.vowel) {
      // 어/아 drawn in (해, 줘, 써), with ㅆ under it or not; 가 never becomes 개.
      if (stem.vowel === "ㅏ" && stem.initial !== "ㅎ") continue;
      if (jamo.final === "") add(size, "a", head + candidate);
      else if (jamo.final === "ㅆ") add(size, "p", head + candidate);
    } else if (FUSED[jamo.final]) add(size, FUSED[jamo.final], head + candidate);
  }
  // 만든, 만드는, 만듭니다: the ㄹ of a stem dropped.
  if ((jamo.final === "" || jamo.final === "ㄴ" || jamo.final === "ㅂ") && isStem(head + compose(jamo.initial, jamo.vowel, "ㄹ"))) add(size, jamo.final === "" ? "" : FUSED[jamo.final], head + compose(jamo.initial, jamo.vowel, "ㄹ"));
  // 몰라, 불렀어: 르 after a vowel turned into ㄹ + 라/러.
  if (size >= 2 && jamo.initial === "ㄹ" && (jamo.vowel === "ㅏ" || jamo.vowel === "ㅓ") && (jamo.final === "" || jamo.final === "ㅆ")) {
    const before = decompose(chars[from + size - 2]);
    if (before?.final === "ㄹ" && isStem(head.slice(0, -1) + compose(before.initial, before.vowel) + "르")) add(size, jamo.final ? "p" : "a", head.slice(0, -1) + compose(before.initial, before.vowel) + "르");
  }
  const next = chars[from + size];
  // 고마워, 무서운: the ㅂ of a stem turned into 우 or 오, one syllable more.
  if (jamo.final === "" && next !== undefined && B_FORMS[next] !== undefined && isStem(head + compose(jamo.initial, jamo.vowel, "ㅂ"))) add(size + 1, B_FORMS[next], head + compose(jamo.initial, jamo.vowel, "ㅂ"));
  // 들어, 걸어서 (듣, 걷); 지어, 나아서 (짓, 낫): before a vowel.
  if (next !== undefined && /[어아으은을었았음]/.test(next)) {
    if (jamo.final === "ㄹ" && isStem(head + compose(jamo.initial, jamo.vowel, "ㄷ"))) add(size, "", head + compose(jamo.initial, jamo.vowel, "ㄷ"));
    if (jamo.final === "" && isStem(head + compose(jamo.initial, jamo.vowel, "ㅅ"))) add(size, "", head + compose(jamo.initial, jamo.vowel, "ㅅ"));
  }
  // 그러면, 그런, 그럴, 그럼 (그렇); 그래, 그랬어 (ㅓ, ㅏ → ㅐ).
  if (size >= 2) {
    if ((jamo.final === "" || jamo.final === "ㄴ" || jamo.final === "ㄹ" || jamo.final === "ㅁ") && isStem(head + compose(jamo.initial, jamo.vowel, "ㅎ"))) add(size, jamo.final === "" ? "" : FUSED[jamo.final], head + compose(jamo.initial, jamo.vowel, "ㅎ"));
    if (jamo.vowel === "ㅐ" && (jamo.final === "" || jamo.final === "ㅆ") && (isStem(head + compose(jamo.initial, "ㅓ", "ㅎ")) || isStem(head + compose(jamo.initial, "ㅏ", "ㅎ")))) add(size, jamo.final ? "p" : "a", head + compose(jamo.initial, isStem(head + compose(jamo.initial, "ㅓ", "ㅎ")) ? "ㅓ" : "ㅏ", "ㅎ"));
  }
  return forms;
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
  common: 0, listed: 0.8, long: 0.2, oneNoun: 0.8, counter: 0.9, other: 0.2, oneFunction: 0.3, stem: 0.5, longStem: 0.2, oneStem: 0.7, commonStem: 0.3, lightStem: 0.1, number: 0.2, letters: 0.5,
  name: 0.6, nameLike: 1.6, nameMaybe: 2.2, nameSuffix: 0.3, suffix: 0.4, negation: 0.2, title: 0.3, seen: 0.2,
};
const TAIL = { particle: 0.05, ending: 0.1, rareEnding: 0.7, copula: 0.3, light: 0.3 };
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
const copula = (tail: string, open: boolean) =>
  (tail[0] === "인" && (tail.length === 1 || AFTER_N.has(tail.slice(1)))) || (tail[0] === "일" && (tail.length === 1 || AFTER_L.has(tail.slice(1)))) ||
  (tail[0] === "입" && AFTER_B.has(tail.slice(1))) || (tail[0] === "임" && (tail.length === 1 || particles(tail.slice(1), "임") > 0))
    ? 1
    : (tail[0] === "이" && tail.length > 1 && copulaEnding(tail.slice(1))) || (tail.startsWith("이었") && ending(tail.slice(2))) ||
      (open && tail[0] === "였" && ending(tail.slice(1))) || (open && COPULA_LESS.has(tail[0]) ? ending(tail, 0) : 0);
/**
 * The ending written after the 이 of the copula. One that starts with 오 or 옵 (이오, 이옵니다) only where it is written
 * often: after a noun, 이 오면 and 이 옵니다 are its particle and 오다 (연락이 오면, 소식이 옵니다).
 */
const copulaEnding = (tail: string) => {
  const tier = ending(tail);
  return tail[0] === "오" || tail[0] === "옵" ? (tier === 1 ? 1 : 0) : tier;
};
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
    // 보검이가, 은광이를: a listed word of two syllables that someone is named as well, with the 이 of a name.
    const nameable = kind === "n" && !inner && joint - from === 2 && !open;
    for (let to = joint + 1; to <= Math.min(n, joint + MAX_TAIL); to++) {
      if (!syllable(chars[to - 1])) break;
      const tail = text(joint, to);
      let count = particles(tail, before, named), extra = 0;
      if (!count && nameable && (count = particles(tail, before, true))) extra = COST.nameSuffix;
      if (count) add(to, joint, kind, cost + extra + TAIL.particle * count, inner);
      else {
        const tier = copula(tail, open);
        if (tier) add(to, joint, kind, cost + TAIL.copula + (tier === 2 ? TAIL.rareEnding : 0), inner);
      }
    }
    if (!light) return;
    for (const stem of LIGHT_STEMS) {
      for (const [length, fusion] of lightForms(chars, joint, stem)) {
        const at = joint + length;
        for (let to = at; to <= Math.min(n, at + MAX_TAIL); to++) {
          if (to > at && !syllable(chars[to - 1])) break;
          const tier = verbTail(text(at, to), fusion);
          if (tier) add(to, joint, kind, cost + TAIL.light + (tier === 2 ? TAIL.rareEnding : 0));
        }
      }
    }
  };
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
  /** The verb and adjective words written from `at`. */
  const verbs = (at: number, each: (to: number, joint: number, cost: number, stem: string) => void) => {
    for (let size = 1; size <= 4 && at + size <= n; size++) {
      if (!syllable(chars[at + size - 1])) break;
      for (const [length, fusion, stem] of stemForms(chars, at, size)) {
        const joint = at + length;
        const cost = size === 1 ? oneStemCost(chars[at]) : size === 2 ? COST.stem : COST.longStem;
        for (let to = joint; to <= Math.min(n, joint + MAX_TAIL); to++) {
          if (to > joint && !syllable(chars[to - 1])) break;
          const tier = verbTail(text(joint, to), fusion);
          if (tier) each(to, joint, cost + endingCost(tier), stem);
        }
      }
    }
  };
  const first = chars[from];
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
  if (ONE_COUNTER.has(first)) nounTails(from + 1, "n", COST.counter, false);
  if (ONE_FUNCTION.has(first)) nounTails(from + 1, "f", COST.oneFunction, false);
  for (let size = 2; size <= 6 && from + size <= n; size++) {
    if (!syllable(chars[from + size - 1])) break;
    const word = text(from, from + size);
    if (size <= 5 && isSeen(word)) nounTails(from + size, "n", COST.seen, true);
    const noun = size === 2 ? isTwoNoun(first, chars[from + 1]) : (size === 3 ? THREE : size === 4 ? FOUR : LONG).has(word) && !isForgotten(word, "noun");
    if (noun) {
      const cost = size === 2 ? (isOften(first, chars[from + 1]) ? COST.common : COST.listed) : COST.long;
      nounTails(from + size, "n", cost, true);
      if (NOUN_SUFFIX.has(chars[from + size] ?? "")) nounTails(from + size + 1, "n", cost + COST.suffix, true);
      if (chars[from + size] === "적") adjectiveTails(from + size + 1, cost + COST.suffix);
    } else if (COUNTERS.has(word)) nounTails(from + size, "n", COST.long, false);
    if (OTHERS.has(word)) nounTails(from + size, "f", COST.other, false);
  }
  // Verbs and adjectives, and 안 or 못 written on to one.
  verbs(from, (to, joint, cost, stem) => out.push({ from, to, joint, kind: "v", cost: WORD + cost, stem }));
  if (NEGATION.has(first)) verbs(from + 1, (to, joint, cost, stem) => out.push({ from, to, joint, kind: "v", cost: 2 * WORD - COST.negation + cost, inner: from + 1, stem }));
  // Names: a given name people bear, after a surname or not, and two syllables that look like one.
  const name = (at: number, extra: number) => {
    if (at + 2 > n || !syllable(chars[at]) || !syllable(chars[at + 1])) return;
    const given = chars[at] + chars[at + 1];
    // 한그루양의, 김민수군이: 양 or 군 written on to a full name, the way the young are called.
    const young = extra > 0 && (chars[at + 2] === "양" || chars[at + 2] === "군");
    let cost: number, kind: WordKind = "p", whole = false;
    if (isGivenName(given)) cost = COST.name + extra;
    else {
      // A word the lists hold is no name by its looks. After a surname it may be one all the same, where nobody writes
      // the word often (이경영과) or 양 or 군 follows (한그루양의), and only as all there is to the run: in 임명동의안을
      // the 임 before 명동 is no surname.
      whole = isTwo(chars[at], chars[at + 1]);
      if (whole && !(extra > 0 && (young || !isOften(chars[at], chars[at + 1])))) return;
      const shape = whole && young ? 0.5 : nameShape(given);
      if (shape < 0.5) return;
      cost = (shape >= 0.8 ? COST.nameLike : COST.nameMaybe) + extra;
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
    const next = chars[from + size];
    if (want.final === "ㅂ" && got.final === "" && got.vowel === want.vowel && next !== undefined && B_FORMS[next] !== undefined) forms.push([size + 1, B_FORMS[next]]);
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
