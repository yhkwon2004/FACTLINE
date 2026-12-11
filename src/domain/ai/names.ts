/**
 * Reading a given name written without a surname or a title ("채율이가 저를 밀쳤어요").
 *
 * A two-syllable word is read as a person when three things agree: what the lists say about it (a given name
 * people are known to bear, an everyday word, a dictionary word, or nothing), how much it looks like a given
 * name (a small model trained on names and words, scripts/train-names.ts), and what the sentence does with it:
 * the linking 이 that only a spoken name takes (채율이가), a particle only a living being takes (루아한테), a
 * relationship word before it (친구 루아가), a family word after it (채율이 엄마), an act that takes two people
 * (수안이랑 다퉜어요). The less the word itself says, the more the sentence has to.
 */
import { decompose, hasFinal, isHangul, stemSyllables } from "./hangul";
import { FIRST_PERSON, PRONOUNS, ROLE_NOUNS, SURNAMES, conceptCounts, matchVerb, verbConcepts, type Concept } from "./lexicon";
import { shapeFeatures } from "./name-shape";
import { looksVerbal, type Eojeol } from "./text";
import { GIVEN_NAMES, WORD_LIKE_GIVEN_NAMES, isCommonWord, isEverydayWord, isVerbalWord } from "./vocabulary";
import shapeModel from "./models/name-shape.json";
import givenNames from "./models/given-names.json";
import wordLists from "./models/words.json";

const SHAPE = shapeModel as { bias: number; weights: Record<string, number> };
type Pairs = Record<string, string>;
const LISTS = wordLists as unknown as { two: Pairs; three: string; four: string; stems: Pairs; stem: string; longStems: string };
const NAMES = givenNames as unknown as { known: Pairs; widely: Pairs; shared: Pairs; wordlike: Pairs };

/** Two-syllable words are stored by their first syllable: { 가: "게격결…" }. */
const paired = (table: Pairs, word: string) => word.length === 2 && !!table[word[0]]?.includes(word[1]);
const chunks = (text: string, size: number) => {
  const out = new Set<string>();
  for (let i = 0; i < text.length; i += size) out.add(text.slice(i, i + size));
  return out;
};
const THREE = chunks(LISTS.three, 3), FOUR = chunks(LISTS.four, 4), LONG_STEMS = chunks(LISTS.longStems, 3);

/**
 * An ordinary word of the bundled dictionaries. Every two-syllable word is there; of the longer ones, only
 * those that could be cut into a name (국정원, 고양이, 우리나라).
 */
export const isDictionaryWord = (word: string) =>
  word.length === 2 ? paired(LISTS.two, word) : word.length === 3 ? THREE.has(word) : word.length === 4 && FOUR.has(word);
/**
 * The stem of a verb or an adjective: 나오(다), 준하(다), 미루(다). Of three syllables only those that could be cut
 * into a surname and a given name: 소리치(다), 가르치(다).
 */
export const isPredicateStem = (word: string) => (word.length === 3 ? LONG_STEMS.has(word) : paired(LISTS.stems, word));
/** The stem of a verb or an adjective of one to three syllables: 갚(다), 많(다), 나오(다), 소리치(다). */
export const isVerbStem = (word: string) => (word.length === 1 ? LISTS.stem.includes(word) : isPredicateStem(word));
/**
 * 갚았어요, 지켰어요, 보냈어요, 해서: a conjugated form of a verb or an adjective of the lists whose stem is at least
 * `syllables` long. An open one-syllable stem needs an ending that only a verb takes (가서, 갔어요, not 가요).
 */
export function conjugatesStem(word: string, syllables = 1) {
  for (let length = Math.min(3, word.length); length >= syllables; length--)
    for (const last of stemSyllables(word[length - 1])) {
      const stem = word.slice(0, length - 1) + last;
      if (isVerbStem(stem) && matchVerb(word, stem)) return true;
    }
  return false;
}

/** How much a two-syllable word looks like a given name, from 0 to 1. */
export function nameShape(word: string) {
  if (word.length !== 2 || !isHangul(word)) return 0;
  let z = SHAPE.bias;
  for (const feature of shapeFeatures(word)) z += SHAPE.weights[feature] ?? 0;
  return 1 / (1 + Math.exp(-z));
}

/**
 * What the lists say about a two-syllable word.
 * - listed: a given name of the hand list; a name wherever it stands.
 * - known: a given name people are listed with, and nothing else in the dictionaries.
 * - widely: such a name that is also a dictionary entry nobody counted, but that very many people bear (현아, 혜리).
 * - shared: such a name and entry that fewer people bear, or a place (의석, 상원, 수안).
 * - wordlike: a given name that is an everyday word (지원, 하늘, 영웅).
 * - everyday, dictionary: a word. unknown: in no list.
 */
export type WordClass = "listed" | "known" | "widely" | "shared" | "wordlike" | "everyday" | "dictionary" | "unknown";
export function wordClass(word: string, unlisted?: ReadonlySet<string>): WordClass {
  if (GIVEN_NAMES.has(word)) return "listed";
  if (WORD_LIKE_GIVEN_NAMES.has(word)) return "wordlike";
  if (isEverydayWord(word) || PRONOUNS.has(word) || ROLE_NOUNS.has(word)) return "everyday";
  if (isCommonWord(word) || isDictionaryWord(word)) return paired(NAMES.wordlike, word) && !unlisted?.has(word) ? "wordlike" : "dictionary";
  // The evaluation reads its names as if no list had them.
  if (unlisted?.has(word)) return "unknown";
  if (paired(NAMES.known, word)) return "known";
  if (paired(NAMES.widely, word)) return "widely";
  if (paired(NAMES.shared, word)) return "shared";
  return "unknown";
}

/** After the linking 이 of a name. None of them can follow "noun + 이": 하늘이는 is a person, 하늘은 the sky. */
const AFTER_LINK = /^(?:가|는|를|도|만|까지|조차|마저|부터|밖에|보다|처럼|의|와|랑|하고|한테|에게|께|께서|더러|한테서|에게서|로부터)(?:는|도|만|까지|조차|마저|부터)?$/;
/** Particles that only a living being takes. */
const ANIMATE = /^(?:한테|에게|께|께서|더러|한테서|에게서)(?:는|도|만|까지|조차|마저|부터)?$/;
/** Particles that stand where 이/가 or 을/를 would: 채율이도, 루아만. */
export const AUXILIARY = /^(?:도|만|까지|조차|마저|부터|밖에)$/;

/** Words that say who someone is to the speaker, right before the name: 친구 루아가, 같은 반 태이가. */
const RELATION_BEFORE = new Set(
  (
    "친구 절친 동생 남동생 여동생 형 누나 언니 오빠 후배 선배 동기 동료 동창 급우 짝꿍 짝 룸메이트 룸메 사촌 조카 아들 딸 남편 아내 남친 여친 남자친구 여자친구 애인 이웃 " +
    "반장 부반장 회장 팀원 조장 직원 알바생 알바 신입 인턴 막내 학생 제자 손님 옆자리 앞자리 뒷자리 옆집 윗집 아랫집 가해자 피해자 가해학생 피해학생 목격자"
  ).split(" "),
);
const GROUP_LEAD = new Set("같은 우리 저희 옆 다른 제".split(" "));
const GROUP = new Set("반 팀 과 조 학교 학원 부서 동아리 회사 모임 기수 학년 동네 교회 팀원".split(" "));

/** Family alone: after a bare word that is also a word, only these make it a name (수영 엄마, not 수영 선생님 or 삼성 선배). */
const FAMILY_AFTER = new Set("엄마 아빠 어머니 아버지 어머님 아버님 부모님 부모 할머니 할아버지 형 누나 언니 오빠 동생 남동생 여동생 삼촌 이모 고모".split(" "));
/** Family, people and posts a named person has or holds: 채율이 엄마, 루아 친구, 채율 선배, 하린 쌤. */
const KIN_AFTER = new Set(
  (
    "엄마 아빠 어머니 아버지 어머님 아버님 부모님 부모 할머니 할아버지 형 누나 언니 오빠 동생 남동생 여동생 삼촌 이모 고모 숙모 사촌 조카 가족 " +
    "친구 남친 여친 남자친구 여자친구 애인 남편 아내 담임 선생님 쌤 보호자 학부모 선배 후배"
  ).split(" "),
);
/** What a household or a group is called after 네: 하율이네 집, 수정이네 가게, 채율이네 무리. */
const HOUSEHOLD = new Set(
  "집 가족 식구 식구들 집안 부모님 엄마 아빠 어머니 아버지 할머니 할아버지 가게 회사 학교 반 동네 아파트 차 무리 패거리 일당 일행 애들 친구들".split(" "),
);
/**
 * What a person has, and a company or a town hardly does: 채율이 휴대폰을, 로하 가방에, 해솔의 얼굴을, 태이 카톡을.
 * Before one of these a word is whose it is.
 */
const BELONGING = new Set(
  (
    "휴대폰 핸드폰 폰 스마트폰 휴대전화 가방 책가방 지갑 필통 사물함 책상 신발 실내화 운동화 옷 교복 체육복 패딩 점퍼 모자 안경 우산 " +
    "공책 교과서 일기장 노트북 태블릿 자전거 킥보드 도시락 소지품 숙제 " +
    "카톡 문자 메시지 메세지 번호 전화번호 연락처 계정 인스타 프사 프로필 사진 셀카 얘기 이야기 말 부탁 소문 " +
    "얼굴 머리 머리카락 뺨 어깨 팔 다리 손 손목 발 발목 생일 별명 이름 집 방"
  ).split(" "),
);
/** 채율이 휴대폰을, 로하 손을: a word for what a person has. Of one syllable only with its particle (손을, not 손). */
export const isBelonging = (token: Eojeol | undefined) => !!token && BELONGING.has(token.stem) && (token.stem.length > 1 || !!token.josa);
/** Who a sentence can be about when it then gives a name: 범인은 서하였습니다, 이름이 하율이라고 했어요. */
const WHO = new Set(
  "사람 애 분 친구 학생 아이 남자 여자 범인 주동자 가해자 피해자 목격자 상대 상대방 이름 본명 그 걔 쟤 얘 그분 이분 저분 그사람 그애 선배 후배 동생 언니 오빠 누나 형 반장 담임".split(" "),
);
/**
 * Words for a person, which a clause can say someone is: 로하는 착한 애예요, 로하가 범인이에요, 로하는 우리 반 반장이에요.
 * Not 고양이, 가게, 이름 or 옆집: what the clause says the word is has to be a person, not a house or a shop next door.
 */
const PERSON_NOUN = new Set(
  [
    ...RELATION_BEFORE, ...KIN_AFTER,
    ..."애 아이 사람 녀석 놈 남자 여자 남자애 여자애 어른 범인 주범 공범 주동자 용의자 당사자 신고자 증인 상대 상대방 담임 선생님 쌤 교수 교수님 원장 원장님 사장 사장님 대표 팀장 팀장님 과장 부장 대리 주임 실장 매니저 점장 상사 부하".split(" "),
  ].filter((word) => !/집$/.test(word)),
);
/** 예요, 이에요, 이야, 입니다, 였어요, 이래요, 인데요: the copula after a noun. */
const COPULA = /^(?:이?(?:에요|예요|야|다|었|였|죠|래|거든|잖아|라고|라서|라니까|네요|군요|지만|고)|입니|이세|이시|인데)/;
/** 아니에요, 아니야, 아닙니다: 로하는 제 친구가 아니에요. */
const NOT = /^(?:아니|아닙|아녜|아냐)/;
/** 애예요, 친구예요, 반장이에요, 선배입니다, 범인이었어요: a word for a person and then the copula. */
function isAPerson(text: string) {
  for (let cut = Math.min(text.length - 1, 5); cut >= 1; cut--) {
    const noun = text.slice(0, cut), rest = text.slice(cut);
    if (PERSON_NOUN.has(noun) && COPULA.test(rest) && (!hasFinal(noun) || /^[이입인]/.test(rest))) return true;
  }
  return false;
}

/** Things two people do with each other: 수안이랑 다퉜어요, 루아하고 사귀었어요. */
/** 로하는 그날 학교에 안 왔어요, 로하가 내일 온다고 했어요, 로하는 어디 갔어요: coming and going, as a person comes and goes. */
const MOTION = /^(?:들어|나|돌아|다녀|찾아|따라|놀러|데리러)?(?:왔|갔)(?:어요|어|다|습니다|대요?|냐|니|고|는데|지만|더라고?요?|어서|다고|다며|다면서|던데)?$|^(?:들어|나|돌아|다녀|놀러)?(?:온|간)(?:다|대요?|다고|다며|다면서|대서)$/;
/** 채율과 같이 집에 갔어요, 로하랑 함께 왔어요: along with someone. After 와/과, 같이 may also be "like" (작년과 같이). */
const ALONG = new Set(["같이", "함께", "다같이"]);
const WITH_SOMEONE = (
  "싸우 다투 사귀 헤어지 화해하 만나 놀 어울리 통화하 연락하 얘기하 이야기하 대화하 약속하 말다툼하 절교하 결혼하 이혼하 동거하 " +
  // 로하랑 마주쳤어요, 로하와 친해졌어요.
  "마주치 친하 친해지 데이트하"
).split(" ");
/** 저를, 나한테, 저희에게는, 저보고: the speaker as the one something is done or said to. */
const ME = /^(?:저|나|우리|저희)(를|한테서?|에게서?|께|보고|더러)(?:는|도|만)?$/;
/** 어느 날, 다음 날, 그 날: before these 날 is a day, not "나를". */
const DAY_LEAD = new Set("어느 그 이 저 다음 그다음 다다음 첫 전 그전 지난 오는 같은 그런 어떤 한 매 며칠 몇 이튿 요전 훗".split(" "));
/** 기한 내, 3일 내, 이번 주 내: after a span 내 is "within", not "my". */
const SPAN_BEFORE = /(?:기한|기간|시간|시일|범위|한도|주일|개월|\d(?:일|주|달|년|분|초)|[주달년월]|며칠|이틀|사흘|하루)$/;
/** 알려 주세요, 연락 바랍니다: asked of the listener, so the one who would do it is not in the sentence. */
const REQUEST = /(?:주세요|주십시오|줘요?|주실래요|줄래요?|주시겠어요|주시길|주시기|바랍니다|바라요|부탁(?:드려요|드립니다|해요|합니다))$/;
/** Acts one person does to or with another, from the concept lexicon. */
const PERSON_ACT: ReadonlySet<Concept> = new Set<Concept>(["physical", "threat", "insult", "rumor", "exclude", "coerce", "take", "borrow", "repay", "contact", "speech"]);
/** More that only a person does. */
const PERSON_VERB = (
  "불러 불렀 알 모르 몰라 몰랐 웃 울 말리 사과하 거짓말하 결근하 지각하 조퇴하 귀가하 등교하 하교하 출근하 퇴근하 도망가 도망치 따라오 따라가 찾아오 나가 떠나 기다리 속이 숨기 엎 쏟 어기 우기 따지 화내 짜증내 삐지 토라지 째려보 노려보 쳐다보 " +
  // 로하가 선생님한테 일렀어요, 고자질했어요, 뒷담을 했어요: telling on someone and talking behind their back; 로하가
  // 그랬어요: did or said so.
  "일렀 일러바치 고자질하 이간질하 험담하 뒷담하 뒷담화하 비웃 그랬 " +
  // 로하가 잘못했어요, 실수했어요, 반성하고 있어요.
  "잘못하 실수하 반성하"
).split(" ");
/** Acts whose object is a person, not a thing: 유하를 말렸어요, 루아를 놀렸어요. Not 돈을 빼앗았어요 or 문자를 보냈어요. */
const ACT_ON_PERSON: ReadonlySet<Concept> = new Set<Concept>(["physical", "threat", "insult", "exclude"]);
const VERB_ON_PERSON = (
  "불러 불렀 말리 속이 기다리 따라가 따라오 따라다니 쫓아가 쫓아다니 찾아가 째려보 노려보 쳐다보 만나 괴롭히 달래 위로하 혼내 꾸짖 칭찬하 도와주 데려가 데려오 데리 설득하 초대하 미워하 " +
  // 로하를 차단했어요, 신고했어요, 고소했어요: what is done about someone who did harm. A thing is blocked or reported too
  // (번호를 차단했어요, 글을 신고했어요), but those are words; a word no list has that looks like a name is read as a guess.
  "차단하 신고하 고소하 고발하 감싸 무시하 스토킹하 미행하 배신하 편들 용서하"
).split(" ");
/** 못 봤다고 했어요, 온다고 그랬어요, 로하는 뭐래?: someone is quoted. */
const QUOTING = /(?:[다라자냐]고|[다라]며|[다라]면서|대요|뭐래요?|뭐라(?:는|던)데요?)[?!.~]*$/;
/** 로하가 그랬대, 안 왔대요: what someone said they did, a past tense told on (-었대). */
const toldPast = (text: string) => {
  const at = text.search(/대요?[?!.~]*$/);
  return at > 0 && decompose(text[at - 1])?.final === "ㅆ";
};

/**
 * How much the word has to look like a name before each kind of evidence is taken; chosen on the dev sentences
 * of ai/data/name-eval.json and on what a public corpus with marked names reads wrongly.
 */
export const NAME_THRESHOLDS = {
  /** 채율이가: the linking 이. An everyday word needs to look much more like a name than an unknown one. */
  linkedEveryday: 0.5, linkedDictionary: 0.3, linkedUnknown: 0.03,
  /** 루아한테, 친구 루아가, 루아랑 싸웠어요: a particle, a neighbour or an act that asks for a person. */
  evidence: 0.15,
  /** 연준이라는 애가, 준하의 친구가: a word of the dictionary, where the grammar leaves little else it could be. */
  dictionaryEvidence: 0.85,
  /** 서하가 계속 전화를 해요: the one who does what only a person does. */
  act: 0.5,
  /** A word no list has, with someone else in the sentence, and alone. */
  cue: 0.85, plain: 0.95,
  /** 해솔 엄마가, 채율 선배가: a bare word before family or someone the named person has. */
  beforeKin: 0.5,
  /** 한울아, / 범인은 서하였습니다 / 이름이 하율이라고 했어요: called, said to be, or given as a name. */
  called: 0.3,
};

/** What makes a word a name here. */
export type NameReason =
  | "link" | "particle" | "relation" | "together" | "joined" | "kin" | "list" | "known" | "speaker" | "act" | "cue" | "shape"
  | "called" | "is" | "named" | "introduced" | "household" | "compared" | "owner";
export type GivenName = {
  name: string;
  /** Read from a list, the grammar or the words around it, not from its shape. Such a name is safe to carry over to the rest of a text. */
  strong: boolean;
  by: NameReason;
};
export type NameContext = {
  /** Names the case or the text already gave: 김지원 earlier makes 지원 expected here. */
  knownNames?: ReadonlySet<string>;
  /** Names to read as if no list had them (scripts/check-names.ts). */
  unlistedNames?: ReadonlySet<string>;
  /** The sentence the tokens come from, for what its punctuation shows: 로하가 “꺼져!” 하고 소리쳤어요. */
  sentence?: string;
};

/** `worded`: the word as written is also a word of the dictionary (지은이, 홍길동). `initials`: two capitals (JH). */
type Candidate = { name: string; linked: boolean; worded: boolean; initials?: boolean };

/** Syllables no given name ends with: what is left of an ending or a particle (했으나, 일들을, 말에는, 먹어도, 하다가). */
const NOT_A_NAME_END = new Set(Array.from("으고며면게네던든요죠냐에을를들께엔겐걸건뿐씩쯤째껏어다"));
/** 한명, 두번, 몇개, 만명: a count written without its space. */
const COUNTED = /^[한두세네몇첫만천백십][명번개분잔줄달살시장대권벌쌍판끼곳회획씬짓몸표째]$/;
const CLUSTER = new Set(Array.from("ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ"));

/** Can these two syllables be a given name at all? Not what is left of a verb or a count: 했으, 괜찮, 잡아, 몰라, 한명. */
function nameLike(name: string) {
  const [first, second] = [decompose(name[0]), decompose(name[1])];
  if (!first || !second) return false;
  if (first.final === "ㅆ" || second.final === "ㅆ" || CLUSTER.has(first.final) || CLUSTER.has(second.final)) return false;
  if (NOT_A_NAME_END.has(name[1]) || COUNTED.test(name)) return false;
  // 잡아, 좋아, 많아: a closed stem with ㅏ or ㅗ before 아. 윤아, 민아, 루아 are names.
  if (name[1] === "아" && first.final && "ㅏㅗㅑ".includes(first.vowel)) return false;
  // 몰라, 불러, 달라: what a stem in 르 becomes. 볼수, 할수: "볼 수" written without its space.
  if ((name[1] === "라" || name[1] === "러" || name[1] === "수") && first.final === "ㄹ") return false;
  return true;
}
/**
 * 보드, 락스, 페트, 테드: a consonant before ㅡ with nothing under it is how a foreign word is written. Such a word is
 * a thing far more often than a person, and the lists of people have pieces of foreign names by the hundred.
 */
export const foreignLooking = (name: string) =>
  Array.from(name).some((syllable) => {
    const parts = decompose(syllable);
    return !!parts && parts.vowel === "ㅡ" && !parts.final && parts.initial !== "ㅇ";
  });
/** Two capitals people write for a thing, a post or a company. Any other pair may be someone's initials (JH, KM). */
const TWO_CAPITALS = new Set(
  "LG SK KT CJ GS KB NH LH BC HP CU GM PD TV PC AI IT HR PT PR QR AS CS MT OT DM ID PW IP OS UI UX VR AR BJ DJ MC VJ CF MV CD HD SD FM AM PM OK NO VS TF CT ER PX CC DC AD MD XL XS US UK EU UN LA NY KO GG IS CG MS SM YG NC FC SF FA PK TK DB AP".split(" "),
);
/** 먹지(는), 울기(도): a verb made to stand where a noun does. Asked only of a word no list calls a name outright. */
const nominalised = (name: string) => (name[1] === "지" || name[1] === "기") && LISTS.stem.includes(name[0]);

const NEEDS_FINAL = /^(?:은|이|을|과|으로)/, NEEDS_OPEN = /^(?:는|가|를|와|랑)/;

/** 홍길동, 배수진: a surname and a given name of the hand list that together are also a word of the dictionary. */
export const isFullNameWord = (word: string) =>
  word.length === 3 && SURNAMES.has(word[0]) && GIVEN_NAMES.has(word.slice(1)) && isDictionaryWord(word) && !isEverydayWord(word);

/** The name a token would carry: 채율이가 → 채율 (linked), 루아가 → 루아. */
function candidate(token: Eojeol, context: NameContext): Candidate | null {
  const { stem, josa } = token;
  // JH가, KM이: two capitals may be how someone's initials are written. The sentence has to say that they are.
  if (josa && /^[A-Z]{2}$/.test(stem)) return TWO_CAPITALS.has(stem) ? null : { name: stem, linked: false, worded: false, initials: true };
  if (!isHangul(stem) || !josa) return null;
  // 이베이, 재평가: a particle that does not fit the syllable before it is no particle.
  if (hasFinal(stem) ? NEEDS_OPEN.test(josa) : NEEDS_FINAL.test(josa)) return null;
  if (isFullNameWord(stem)) return { name: stem, linked: false, worded: true };
  // 호랑이, 고양이가, 움직이는: the whole word is a word.
  if (isCommonWord(token.text) || isDictionaryWord(token.text)) return null;
  let found: Candidate | null = null;
  if (stem.length === 3 && stem.endsWith("이") && hasFinal(stem[1]) && AFTER_LINK.test(josa)) {
    const name = stem.slice(0, 2);
    // 지은이가: the three syllables are a word (the one who wrote it), but the two before 이 are a name the hand list or the text has.
    const worded = isCommonWord(stem) || isDictionaryWord(stem);
    if (worded && !GIVEN_NAMES.has(name) && !(context.knownNames?.has(name) && !isCommonWord(name))) return null;
    found = { name, linked: true, worded };
  } else if (stem.length === 2) found = { name: stem, linked: false, worded: false };
  return found && nameLike(found.name) ? found : null;
}

/** 말하는, 나오고, 지나도: the stem of a verb before its ending, not a name before a particle. */
function stemBeforeEnding(name: string, josa: string) {
  if (!isPredicateStem(name)) return false;
  if (/^(?:는|은|고|나|며|면|지|니|게|던|든|자)$/.test(josa)) return true;
  // 지나도, 만나서, 떠나야, 가요: 아/어 is swallowed only by a stem that ends in ㅏ or ㅓ, and never by 하.
  if (/^(?:도|서|야|요)$/.test(josa)) {
    const last = decompose(name[1]);
    return !!last && !last.final && "ㅏㅓ".includes(last.vowel) && last.initial !== "ㅎ";
  }
  return false;
}

const CORE_ROLE = new Set(["subject", "object", "dative", "source", "comitative", "genitive"]);

/** How many words past a word the sentence is read for what is done there, so that a text without full stops still takes linear time. */
const REACH = 40;

/** 그래서, 따라서, 혼자서: they end like a verb before an ending that joins clauses, but close none. */
const NOT_A_CLAUSE = new Set(
  "그래서 그러면 그러니까 그런데 그렇지만 그리고 그러다가 그러더니 그러면서 그러고 그러자 그래도 그러나 하지만 그렇다면 그러므로 따라서 혼자서 아니면 왜냐하면".split(" "),
);
/** Vowels an open syllable has once 아/어 is folded into it: 깨져(서), 와(서), 나(서), 해(서). */
const FOLDED = "ㅏㅓㅕㅐㅔㅘㅝㅙㅞ";
/** 깨져서, 달려와서, 끝나면, 먹고: a verb before an ending that joins clauses, which carries no tense for the usual test to see. */
function joinsClauses(text: string) {
  if (text.length < 2 || !isHangul(text) || isCommonWord(text) || isDictionaryWord(text)) return false;
  const last = text[text.length - 1], before = decompose(text[text.length - 2]);
  if (!before) return false;
  if (last === "서") return !before.final && FOLDED.includes(before.vowel);
  return last === "면" || last === "며" || last === "고";
}
/** Does this word end a clause: a verb or an adjective, whatever its ending? */
function closesClause(token: Eojeol) {
  const { text, stem, josa, role } = token;
  if (NOT_A_CLAUSE.has(text)) return false;
  // 친구하고, 학교에서는: with a case particle a word is an argument. 타다가 is a verb the tokenizer cuts as 타다 + 가; 바다가 is the sea.
  if (role && !looksVerbal(stem) && !(text.endsWith("다가") && !isCommonWord(stem) && !isDictionaryWord(stem))) return false;
  if (isVerbalWord(text)) return true;
  return !josa && joinsClauses(text);
}
/** After these endings the one who acts usually stays the same: 달려와서 밀쳤어요, 웃으며 지나갔어요, 타다가 넘어졌어요. */
const SEQUEL = /(?:서|고|며|다가|더니)$/;
/** 때린, 숨긴, 괴롭히던, 때리는: a verb in front of the noun it describes. */
const describes = (text: string) => /[는던]$/.test(text) || decompose(text[text.length - 1])?.final === "ㄴ";

type Act = { did: boolean; said: boolean; to: boolean; moved: boolean };
/** How the speaker stands in a clause as the one something is done to: 저를 · 저한테 · 제 (가방을). */
type Target = "object" | "dative" | "mine" | null;
type Facts = {
  /** Which words tell of something only a person does (`did`), of something said (`said`), or of something done to a person (`to`). */
  acts: Act[];
  /** The words that end a clause. */
  closes: boolean[];
  target: Target[];
  /** 저는, 제가, 저희한테: the speaker, as more than a bare word. */
  first: boolean[];
  /** For each place, the next word at or after it that tells of something two people do with each other. */
  nextTogether: Int32Array;
};
const FACTS = new WeakMap<Eojeol[], Facts>();
/** What a sentence says, word by word, whoever is asked about; read once for a sentence. */
function sentenceFacts(tokens: Eojeol[]): Facts {
  const cached = FACTS.get(tokens);
  if (cached) return cached;
  const size = tokens.length;
  const acts = tokens.map((token) => ({
    did:
      PERSON_VERB.some((stem) => matchVerb(token.text, stem)) ||
      [...conceptCounts([token.text], [token.stem]).keys()].some((concept) => PERSON_ACT.has(concept)),
    said: QUOTING.test(token.text) || toldPast(token.text),
    moved: MOTION.test(token.text),
    to: VERB_ON_PERSON.some((stem) => matchVerb(token.text, stem)) || verbConcepts(token.text).some((concept) => ACT_ON_PERSON.has(concept)),
  }));
  const closes = tokens.map((token, index) => acts[index].said || closesClause(token));
  const target: Target[] = tokens.map((token, index) => {
    const { text } = token, next = tokens[index + 1], previous = tokens[index - 1];
    const me = ME.exec(text);
    if (me) return me[1] === "를" ? "object" : "dative";
    if (text === "제게" || text === "내게") return "dative";
    // 날 밀쳤어요, 절 불렀어요: only right before what is done to a person. 어느 날 소리가 들렸어요 tells of a day.
    if (text === "날" || text === "절") return next && (acts[index + 1].did || acts[index + 1].to) && !(previous && DAY_LEAD.has(previous.text)) ? "object" : null;
    // 제 가방을, 내 도시락을: what is the speaker's. Not 제 3자, 기한 내 제출, 그 기간 내 들어오지 않았어요.
    if (text === "제" || text === "내")
      return next && !closes[index + 1] && !/^\d/.test(next.text) && !(text === "내" && previous && SPAN_BEFORE.test(previous.text)) ? "mine" : null;
    return null;
  });
  const first = tokens.map((token) => !!token.role && (FIRST_PERSON.has(token.stem) || FIRST_PERSON.has(token.text)));
  const nextTogether = new Int32Array(size + 1).fill(size);
  for (let index = size - 1; index >= 0; index--)
    nextTogether[index] = WITH_SOMEONE.some((stem) => matchVerb(tokens[index].text, stem)) ? index : nextTogether[index + 1];
  const facts = { acts, closes, target, first, nextTogether };
  FACTS.set(tokens, facts);
  return facts;
}

type Others = { someone: Uint8Array; subject: Uint8Array; someones: number; subjects: number };
const OTHERS = new WeakMap<(index: number) => boolean, { tokens: Eojeol[]; others: Others }>();
/** Where the speaker and the people already read stand in the sentence; counted once for each reading of it (`isPerson`). */
function othersIn(tokens: Eojeol[], facts: Facts, isPerson: (index: number) => boolean): Others {
  const cached = OTHERS.get(isPerson);
  if (cached?.tokens === tokens) return cached.others;
  const someone = new Uint8Array(tokens.length), subject = new Uint8Array(tokens.length);
  let someones = 0, subjects = 0;
  for (let index = 0; index < tokens.length; index++) {
    const person = isPerson(index);
    if (person || facts.first[index] || facts.target[index]) someones += someone[index] = 1;
    if (tokens[index].role === "subject" && (person || facts.first[index])) subjects += subject[index] = 1;
  }
  const others = { someone, subject, someones, subjects };
  OTHERS.set(isPerson, { tokens, others });
  return others;
}

type Told = {
  /** Something only a person does, or something said, is told after the word. */
  did: boolean;
  said: boolean;
  /** …in the word's own clause. */
  didDirectly: boolean;
  /** …and it is something only a person does (밀쳤어요, 험담을 해요), not only something done to a person (괴롭혀요). */
  personDirectly: boolean;
  /** Coming or going is told in the word's own clause: 로하는 그날 안 왔어요. */
  movedDirectly: boolean;
  /** The first thing told after the word is something done to a person. */
  toFirst: boolean;
  /** The speaker is the one something is done to, after the word. */
  toSpeaker: boolean;
  /** …in the word's own clause or one that goes on from it, where nothing else could be the one who does it. */
  toSpeakerDirectly: boolean;
};
/**
 * What the sentence tells after the word at `at`. For a word that may be the one who acts (`acting`), only up to
 * where someone else takes over (하루는 민수가 저를 때렸어요).
 *
 * A clause ends at its verb. What a later clause tells is the word's doing only loosely: 유리가 깨져서 제 손을
 * 다쳤어요 is about glass, 지수가 달려와서 저를 밀쳤어요 about a person. It counts directly when the clauses between
 * only go on (-서, -고, -며, -다가) and either the speaker is the object there (저를), or a person's act is told
 * there with no subject of its own (저한테 욕을 했어요, not 저한테 연락이 왔어요).
 */
function toldAfter(tokens: Eojeol[], at: number, facts: Facts, isPerson: (index: number) => boolean, acting: boolean): Told {
  const out: Told = { did: false, said: false, didDirectly: false, personDirectly: false, movedDirectly: false, toFirst: false, toSpeaker: false, toSpeakerDirectly: false };
  const end = Math.min(tokens.length, at + 1 + REACH);
  // The clause being read: how many came before it, whether they only went on, and what it holds so far.
  let clause = 0, sequel = true, act = false, person = false, moved = false, rival = false, aim: Target = null, first = true;
  const close = (closer: number) => {
    if (clause === 0) { out.didDirectly = act; out.personDirectly = person; out.movedDirectly = moved && !rival; }
    if (!aim) return;
    const asked = closer >= 0 && (REQUEST.test(tokens[closer].text) || (closer + 1 < tokens.length && REQUEST.test(tokens[closer + 1].text)));
    if (asked) return;
    out.toSpeaker = true;
    if ((clause === 0 || sequel) && (aim === "object" || (act && !rival))) out.toSpeakerDirectly = true;
  };
  for (let index = at + 1; index < end; index++) {
    const token = tokens[index], told = facts.acts[index];
    const subject = token.role === "subject" && !facts.closes[index];
    if (acting && subject && (facts.first[index] || isPerson(index))) break;
    // 화가 나서, 연락이 왔어요: a subject of its own. What such a noun names is not the word's doing.
    if (subject && /^[이가]/.test(token.josa)) rival = true;
    else if (told.did || told.to) { act = true; if (told.did) person = true; }
    if (told.moved) moved = true;
    if (told.did) out.did = true;
    if (told.said) out.said = true;
    if (first && (facts.closes[index] || told.to)) { out.toFirst = told.to; first = false; }
    aim ??= facts.target[index];
    if (!facts.closes[index]) continue;
    close(index);
    sequel = sequel && !told.said && SEQUEL.test(token.text);
    clause++;
    act = person = moved = rival = false;
    aim = null;
  }
  close(-1);
  return out;
}

/** 저를 때린 지수가, 제 가방을 숨긴 지수가 · 저한테 지수가 욕을 했어요: the speaker stands before the word, as the one it is done to. */
function speakerBefore(tokens: Eojeol[], at: number, facts: Facts): { target: Target; described: boolean } {
  const previous = at - 1;
  if (previous >= 0 && (facts.acts[previous].did || facts.acts[previous].to) && describes(tokens[previous].text))
    for (let index = previous - 1; index >= Math.max(0, previous - 3) && !facts.closes[index]; index--)
      if (facts.target[index]) return { target: facts.target[index], described: true };
  for (let index = previous; index >= Math.max(0, at - REACH); index--) {
    if (facts.closes[index] || tokens[index].role === "subject") break;
    const target = facts.target[index];
    if (target === "object" || target === "dative") return { target, described: false };
  }
  return { target: null, described: false };
}

/**
 * 채율과 같이 집에 갔어요, 채율이랑 집에 같이 걸어갔어요: 같이 or 함께 right after the word, or a few words on in the
 * same clause with nobody and nothing else taken in between. Not 소금과 설탕을 같이 넣었어요: there both are what is put in.
 */
function alongLater(tokens: Eojeol[], at: number, facts: Facts): boolean {
  for (let index = at + 1; index < Math.min(tokens.length, at + 5); index++) {
    const token = tokens[index];
    if (ALONG.has(token.text)) return true;
    if (facts.closes[index] || (token.role && token.role !== "locative") || AUXILIARY.test(token.josa)) return false;
  }
  return false;
}

/**
 * 로하는 착한 애예요, 로하가 범인이에요, 로하는 제가 좋아하는 애예요, 로하는 제 친구가 아니에요: the word's clause says it is
 * a person, within a few words and with nothing between but what describes that person. Not 로하는 동생이 반장이에요:
 * there someone else is the one said to be.
 */
function saidToBeAPerson(tokens: Eojeol[], at: number, facts: Facts): boolean {
  // A subject of its own (제가, 키가) belongs to a clause that describes the person, until that clause's verb (좋아하는, 큰).
  let inner = false;
  for (let index = at + 1; index < Math.min(tokens.length, at + 9); index++) {
    const token = tokens[index], next = tokens[index + 1];
    if (isAPerson(token.text)) return !inner;
    if (PERSON_NOUN.has(token.stem) && /^[이가]$/.test(token.josa) && !!next && NOT.test(next.text)) return !inner;
    if (token.role === "subject" && /^[이가]$/.test(token.josa)) {
      inner = true;
      continue;
    }
    // 좋아하는 is cut as 좋아하 + 는 and read as a subject; it describes all the same.
    if (describes(token.text) && (facts.closes[index] || !token.josa || isVerbalWord(token.text))) {
      inner = false;
      continue;
    }
    if (facts.closes[index]) return false;
  }
  return false;
}

/** Opening quotation marks and the marks that close them. */
const QUOTE_PAIRS: Record<string, string> = { "“": "”", "‘": "’", '"': '"', "'": "'", "「": "」", "『": "』" };
/** 라고 했어요, 하고 소리쳤어요, 라며, 물었어요: what follows a quotation, as the words of whoever said them. */
const AFTER_QUOTE =
  /^\s*(?:이?라고|하고|하며|하면서|이?라며|이?라면서|하는|하던|하더니|하자|하길래|하니까|하더라|이?라는|소리|외치|외쳤|물었|물어|말했|말하|말씀|했|하셨|하시|욕|중얼|속삭|대답|답했|따졌|따지|쏘아|고\s)/;
/**
 * 로하가 “꺼져!” 하고 소리쳤어요, 로하가 "너 죽을래?"라고 했어요: words in quotation marks right after the word and then
 * told as said are the word's own. Not 제보가 들어왔다고 했어요: no marks show who said what.
 */
function speaksAfter(sentence: string, token: Eojeol): boolean {
  const open = /^\s*(["“'‘「『])/.exec(sentence.slice(token.end));
  if (!open) return false;
  const from = token.end + open[0].length;
  const close = sentence.indexOf(QUOTE_PAIRS[open[1]], from);
  return close > from && AFTER_QUOTE.test(sentence.slice(close + 1));
}

/** Everything the sentence and the lists say about the given name a token may carry. */
export type NameEvidence = {
  name: string;
  kind: WordClass;
  shape: number;
  /** 채율이가: the linking 이 before a particle. */
  linked: boolean;
  /** 지은이가, 홍길동이: as written, the word is also a word of the dictionary. */
  worded: boolean;
  /** JH가: two capitals. */
  initials: boolean;
  /** 보드, 테드: written as a foreign word is. */
  foreign: boolean;
  /** 루아한테: a particle only a living being takes. */
  animate: boolean;
  /** 친구 루아가: a relationship word before it. */
  apposed: boolean;
  /** 제 친구 유리가: …that is the speaker's. */
  owned: boolean;
  /** 수안이랑 다퉜어요: joined to an act two people do. */
  together: boolean;
  /** 채율과 같이 집에 갔어요: along with someone, right before 같이 or 함께. */
  along: boolean;
  /** 채율이랑 한울이가, 저랑 채율은: joined to a person. */
  joined: boolean;
  /** Subject, object, receiver, source, companion or owner. */
  core: boolean;
  /** 루아도, 노아만: a particle that hides the case. */
  auxiliary: boolean;
  /** 지수가 저를 밀쳤어요, 다예가 제 도시락을 엎었어요: the one who does something to the speaker or to what is theirs. */
  toSpeaker: boolean;
  /** …with nothing between that could make it someone else's doing: not 유리가 깨져서 제 손을 다쳤어요, 수정이 끝나면 저한테 알려 주세요. */
  toSpeakerDirectly: boolean;
  /** The sentence tells of something only a person does or says. */
  act: boolean;
  /** 서하가 계속 전화를 해요, 노아는 못 봤다고 했어요, 도겸과 함께 귀가했습니다: the one who does it, or does it along. */
  acts: boolean;
  /** …in the word's own clause: 지원은 그날 결근했어요, not 보람이 없다고 말했어요 or 지원이 끊겨서 연락했어요. */
  actsDirectly: boolean;
  /** …and only a person does it: 다래가 저를 밀쳤어요, not 부채가 저를 괴롭혔어요. */
  personActsDirectly: boolean;
  /** 로하는 그날 학교에 안 왔어요: the one who comes or goes. */
  moves: boolean;
  /** 제가 유하를 말렸어요: the one the speaker or another person does to what is done to a person. */
  actedOn: boolean;
  /** 로하는 착한 애예요, 로하가 범인이에요: the clause says it is a person. */
  aPerson: boolean;
  /** 로하가 “꺼져!” 하고 소리쳤어요: the words in quotation marks after it are its own. */
  speaks: boolean;
  /** The speaker or someone else is in the sentence. */
  cue: boolean;
  /** 말하는, 나오고: a verb stem before its ending. */
  verbal: boolean;
  /** The case or the text already gave this name: 김지원이 … 지원은 …. */
  expected: boolean;
};

/**
 * The evidence for a given name in token `at`, or null when the token cannot carry one. `isPerson` says whether
 * another token is already read as a person.
 */
export function givenNameEvidence(tokens: Eojeol[], at: number, isPerson: (index: number) => boolean, context: NameContext = {}): NameEvidence | null {
  const token = tokens[at];
  const found = candidate(token, context);
  if (!found) return null;
  const { name, linked, worded } = found;
  const initials = !!found.initials;
  const facts = sentenceFacts(tokens);
  const previous = tokens[at - 1], before = tokens[at - 2], next = tokens[at + 1];
  const related = !!previous && !previous.josa.replace(/^나$/, "") /* 누나 splits as 누 + 나 */ && RELATION_BEFORE.has(previous.text);
  const apposed = related || (!!previous && !previous.josa && !!before && GROUP.has(previous.text) && GROUP_LEAD.has(before.text));
  const role = token.role;
  const subject = role === "subject", auxiliary = AUXILIARY.test(token.josa);
  const meeting = facts.nextTogether[at + 1];
  const together = role === "comitative" && meeting < tokens.length && meeting <= at + REACH;
  const joined =
    (role === "comitative" && !!next && (isPerson(at + 1) || facts.first[at + 1])) ||
    (!!previous && previous.role === "comitative" && (isPerson(at - 1) || facts.first[at - 1]) && !!role && CORE_ROLE.has(role));
  // What someone does is told after them: the verb closes the clause.
  const told = toldAfter(tokens, at, facts, isPerson, subject || auxiliary || role === "comitative");
  const earlier = subject ? speakerBefore(tokens, at, facts) : { target: null, described: false };
  // 제보가 들어왔다고 했어요: what 이/가 marks before a quotation may be the subject of what was said, not the one who said it.
  const nominative = /^[이가]$/.test(token.josa);
  const others = othersIn(tokens, facts, isPerson);
  const kind = wordClass(name, context.unlistedNames);
  const speaks = (subject || auxiliary) && !!context.sentence && speaksAfter(context.sentence, token);
  return {
    name, kind, shape: nameShape(name), linked, worded, initials, foreign: !initials && foreignLooking(name),
    along: role === "comitative" && alongLater(tokens, at, facts),
    animate: ANIMATE.test(token.josa), apposed, owned: related && !!before && (before.text === "제" || before.text === "내"), together, joined,
    core: !!role && CORE_ROLE.has(role), auxiliary,
    toSpeaker: subject && (told.toSpeaker || !!earlier.target),
    toSpeakerDirectly: subject && (told.toSpeakerDirectly || earlier.described || earlier.target === "object" || (earlier.target === "dative" && told.didDirectly)),
    act: told.did || told.said,
    acts: ((subject || role === "comitative") && (told.did || (told.said && !nominative))) || speaks,
    actsDirectly: ((subject || auxiliary || role === "comitative") && told.didDirectly) || speaks,
    personActsDirectly: (subject || auxiliary || role === "comitative") && told.personDirectly,
    moves: (subject || auxiliary) && told.movedDirectly,
    // 제가 유하를 말렸어요, and 유하를 말렸어요 with no subject at all: the speaker, left unsaid, is the one who does it.
    actedOn: ((role === "object" && told.toFirst) || (role === "dative" && told.didDirectly)) && (others.subjects - others.subject[at] > 0 || !tokens.some((other) => other.role === "subject")),
    aPerson: (subject || auxiliary) && saidToBeAPerson(tokens, at, facts),
    speaks,
    cue: others.someones - others.someone[at] > 0,
    verbal:
      stemBeforeEnding(name, token.josa) || ((kind === "unknown" || kind === "shared") && nominalised(name)) ||
      // 명부를 비치하고: after an object, 하고 is the verb 하다, not "together with".
      (token.josa === "하고" && previous?.role === "object"),
    expected: !!context.knownNames?.has(name),
  };
}

/** Is the evidence enough? */
export function decideGivenName(e: NameEvidence): GivenName | null {
  const T = NAME_THRESHOLDS;
  const { name, kind, shape } = e;
  const strong = (by: NameReason): GivenName => ({ name, strong: true, by });
  const weak = (by: NameReason): GivenName => ({ name, strong: false, by });
  const grammar: NameReason | null = e.animate ? "particle" : e.apposed ? "relation" : e.together ? "together" : e.joined ? "joined" : null;
  const told = e.auxiliary ? e.act : e.acts || e.actedOn;
  // For a word that is also a word, what is told has to be the word's own doing.
  const toldDirectly = e.actsDirectly || (!e.auxiliary && e.actedOn);
  // 지은이가 저를 밀쳤어요, 홍길동이 저를 불렀어요: as written also a word, so someone has to act or be addressed as a person.
  if (e.worded) return grammar || e.toSpeakerDirectly || e.actsDirectly || (e.expected && (e.core || e.auxiliary)) ? strong(e.linked ? "link" : "known") : null;
  // JH가 저를 밀쳤어요, KM한테 맞았어요: initials say nothing themselves. IS가, NC는: most pairs of capitals are no one.
  if (e.initials) return grammar ? strong(grammar) : e.toSpeakerDirectly ? strong("speaker") : toldDirectly ? weak("act") : null;
  if (e.linked) {
    // 은결이한테, 은결이가 저를: the linking 이 and one more reason leave nothing else it could be.
    if (grammar || e.toSpeaker || e.expected) return strong("link");
    const enough = kind === "everyday" ? shape >= T.linkedEveryday : kind === "dictionary" ? shape >= T.linkedDictionary : kind === "unknown" ? shape >= T.linkedUnknown : true;
    return enough ? strong("link") : null;
  }
  // 김지원이 … 지원은 그날 결근했어요: a name the text already gave, though it is also a word. Here someone has to do or receive
  // something themselves: not 보람이 없다고 말했어요, 하루는 민수가 저를 때렸어요.
  if (e.expected && !e.verbal && (grammar || e.toSpeakerDirectly || toldDirectly)) return strong("known");
  // 준하라는 애가 … 준하가 약속을 안 지켰어요: a word of the dictionary people do not use every day, already given as a name.
  if (e.expected && !e.verbal && kind === "dictionary" && (e.core || e.auxiliary)) return strong("known");
  // 동료 은하가 회의록을 대신 썼어요, 같은 반 이나가 저를 놀렸어요: a word of the dictionary right after a word for who someone is
  // to another, that does what only a person does or has it done to them. Not 제 친구 부채를 대신 갚았어요, 후배 부채가 저를 힘들게
  // 했어요 or 동생 숙제가 많았어요: there the word is what the person has.
  if (kind === "dictionary" && !e.verbal && e.apposed && (e.core || e.auxiliary) && (e.personActsDirectly || (!e.auxiliary && e.actedOn)) && shape >= T.evidence)
    return strong("relation");
  // 도하가 제 뒷담을 하고 다녀요, 다래가 저를 밀쳤어요: a word of the dictionary that looks like a name, doing to the speaker or to
  // what is theirs what only a person does, stays a guess. Not 통지가 저한테 왔어요, 부채가 저를 괴롭혔어요 or 사태가 저를 힘들게 했어요.
  if (kind === "dictionary" && !e.verbal && e.toSpeakerDirectly && e.personActsDirectly && shape >= T.act) return weak("speaker");
  if (kind === "everyday" || kind === "listed" || kind === "dictionary" || e.verbal) return null;
  // 테드한테 맞았어요, 미르랑 싸웠어요, 친구 테드가 저를 불렀어요: of a word written as a foreign word is, only what a thing
  // cannot take or do makes a person. Not 친구 보드를 빌렸어요, 보드가 부러졌어요. 테드가 저를 때렸어요 alone stays a guess.
  if (e.foreign) {
    const shown: NameReason | null =
      e.animate ? "particle" : e.together ? "together" : e.joined ? "joined" : e.apposed && (e.toSpeakerDirectly || e.actsDirectly) ? "relation" : null;
    // 테드는 그날 결근했어요 as a guess. Not 민수가 페트를 던졌어요: a thing is thrown too.
    return shown ? strong(shown) : e.toSpeakerDirectly ? weak("speaker") : e.actsDirectly ? weak("act") : e.aPerson ? weak("is") : null;
  }
  if (kind === "known") return grammar ? strong(grammar) : e.core || e.auxiliary ? strong("list") : null;
  if (kind === "wordlike") {
    // 직원 지원을 받았어요, 이웃 사랑이: after a word for a person an everyday word is still a word, unless someone acts or the
    // person is the speaker's (제 친구 유리가).
    const shown = e.animate ? "particle" : e.together ? "together" : e.joined ? "joined" : e.apposed && (e.owned || toldDirectly || e.toSpeakerDirectly) ? "relation" : null;
    return shown ? strong(shown) : e.toSpeakerDirectly ? strong("speaker") : null;
  }
  if (kind === "widely") {
    if (grammar) return strong(grammar);
    if (e.toSpeaker) return strong("speaker");
    if (!e.core && !e.auxiliary) return null;
    // Many people bear it, and here someone does something: 현아가 먼저 전화했어요. Alone it stays a guess.
    return told || e.cue || e.aPerson ? strong("list") : e.core ? weak("list") : null;
  }
  // A name that is also an entry of the dictionary (의석, 상원), which has to act itself, or a word no list has.
  const shared = kind === "shared";
  if (grammar && (shared || shape >= T.evidence)) return strong(grammar);
  // 채율과 같이 집에 갔어요, 로하랑 함께 왔어요: along with someone, for a word no list has that looks like a name. Not 협진과
  // 함께 치료했다 or 살자와 같이 평점을 믿지 않는 영화, where 같이 is "like".
  if (!shared && e.along && shape >= T.act) return strong("together");
  // 로하는 그날 학교에 안 왔어요, 로하가 내일 온다고 했어요: the one who comes or goes, as a guess. Not 택배가 왔어요 or
  // 전기가 나갔어요, which no name reads.
  if (!shared && e.moves && shape >= T.act) return weak("act");
  // 로하는 착한 애예요, 로하가 범인이에요: said to be a person, as a guess; a pet is 착한 애 too. Not for a word of the
  // dictionary, which is so often a word for a person itself: 최고 부자는 … 회장이다, 회견을 한 여성은 … 사람이라고.
  if (e.aPerson && (shared || shape >= T.act)) return weak("is");
  // 수안이 저를 밀쳤어요. Not 다음 날 원청이 공문을 보냈어요: the speaker has to be the one it is done to.
  if (shared && e.toSpeakerDirectly) return strong("speaker");
  if (e.toSpeaker && (shared || shape >= T.linkedUnknown)) return weak("speaker");
  // 서하가 계속 전화를 해요, 루아도 같이 웃었어요, 노아는 못 봤다고 했어요: what only a person does or says.
  if (told && (shared || shape >= T.act)) return weak("act");
  if (shared || !e.core) return null;
  if (e.cue && shape >= T.cue) return weak("cue");
  return shape >= T.plain ? weak("shape") : null;
}

/** The given name token `at` carries, if the sentence gives enough reason to read one. */
export function readGivenName(tokens: Eojeol[], at: number, isPerson: (index: number) => boolean, context: NameContext = {}): GivenName | null {
  const evidence = givenNameEvidence(tokens, at, isPerson, context);
  return evidence ? decideGivenName(evidence) : null;
}

/**
 * The clause the word at `at` stands in: from after the verb that closes the one before it, up to its own verb.
 * `onPerson` says whether the clause tells of something done to a person. For reading who acts in which clause
 * (mentions.ts).
 */
export function clauseAround(tokens: Eojeol[], at: number): { start: number; end: number; onPerson: boolean } {
  const { closes, acts } = sentenceFacts(tokens);
  let start = at, end = at;
  while (start > 0 && at - start < REACH && !closes[start - 1]) start--;
  while (end < tokens.length - 1 && end - at < REACH && !closes[end]) end++;
  let onPerson = false;
  for (let index = start; index <= end; index++) if (acts[index].to) onPerson = true;
  return { start, end, onPerson };
}

/** 친구, 동생, 선배: a word that says who someone is to another, right before their name. */
export const isRelationWord = (word: string) => RELATION_BEFORE.has(word);

/**
 * The given name of a full name whose syllables are not the usual ones: 김태이, 박한울, 이수안. Only a name people
 * are listed with: after a surname-like syllable a word no list has is far more often part of a longer word
 * (노르웨이, 기억나), and a word of the dictionary is one written without its space (전국민).
 * `shared` is true for a name that is also an entry of the dictionary nobody counted (구진, 명회, 한울).
 */
export function givenNameAfterSurname(name: string): { shared: boolean } | null {
  if (name.length !== 2 || !nameLike(name) || isPredicateStem(name)) return null;
  const kind = wordClass(name);
  return kind === "known" || kind === "widely" || kind === "shared" ? { shared: kind === "shared" } : null;
}

/** The two syllables in front of what marks a name: 채율이 → 채율, 채율의, 루아네, 채율이네. */
function markedName(text: string): { name: string; marked: boolean } | null {
  if (/^[가-힣]{2}$/.test(text)) return { name: text, marked: false };
  if (/^[가-힣]{3}$/.test(text) && text.endsWith("이") && hasFinal(text[1])) return { name: text.slice(0, 2), marked: true };
  if (/^[가-힣]{3}$/.test(text) && text.endsWith("의")) return { name: text.slice(0, 2), marked: true };
  if (/^[가-힣]{3}$/.test(text) && text.endsWith("네") && !hasFinal(text[1])) return { name: text.slice(0, 2), marked: true };
  if (/^[가-힣]{4}$/.test(text) && text.endsWith("이네") && hasFinal(text[1])) return { name: text.slice(0, 2), marked: true };
  return null;
}

/**
 * The given name in "<name> 엄마가", "<name>이 엄마가", "<name>네 엄마가", "<name>의 엄마가", when the next word
 * is family or someone the named person has. The name token itself carries no role of its own here.
 */
/**
 * Posts a named person holds at work or school: 라온 팀장님, 아린 주임님, 정우 매니저님. A team or a firm stands there
 * as often (영업 팀장, 토스 매니저), so before one of these a word no list has is read only as a guess.
 */
const POST_AFTER = new Set(
  "팀장 과장 부장 차장 대리 주임 실장 사장 대표 매니저 점장 원장 코치 감독 교수 이사 본부장 센터장 지점장 소장 작가 피디 기자 강사 디자이너 프로".split(" "),
);

export function givenNameBefore(token: Eojeol, next: Eojeol | undefined, context: NameContext = {}): GivenName | null {
  if (!next) return null;
  // 채율 선배님이, 로하 언니가: the 님 people add to a title or a word for family.
  const title = next.stem.length > 1 && next.stem.endsWith("님") ? next.stem.slice(0, -1) : next.stem;
  if (KIN_AFTER.has(next.stem) || KIN_AFTER.has(title)) return nameBeforeNoun(token.text, "kin", context, FAMILY_AFTER.has(next.stem) || FAMILY_AFTER.has(title));
  if (!POST_AFTER.has(title)) return null;
  const read = nameBeforeNoun(token.text, "kin", context, false);
  if (!read) return null;
  const kind = wordClass(read.name, context.unlistedNames);
  return kind === "listed" || kind === "known" || kind === "widely" ? read : { ...read, strong: false };
}

/**
 * The given name in "<name>이 휴대폰을", "<name>의 가방을", "<name> 얼굴을": whose phone, bag or face it is. Only a
 * word that is not otherwise a word: before such a noun a word of the dictionary is as often the one who acts (사진 속
 * 남성이 발을 올린) or what the thing is of (하나의 이야기, 사랑의 메시지). Bare (로하 가방을) the word is someone's
 * only as a guess, since a brand or a thing stands there too (리복 신발, 차명 휴대전화).
 */
export function givenNameOwning(token: Eojeol, next: Eojeol | undefined, context: NameContext = {}): GivenName | null {
  if (!isBelonging(next) || !isHangul(token.stem)) return null;
  const { stem, josa } = token;
  // 채율이 휴대폰, 태이 휴대폰 (cut as 태 + 이), 채율의 휴대폰, 로하 휴대폰. Not 로하가 휴대폰을: with 가 the word is the
  // one who acts, and reads as such.
  const text =
    !josa ? stem
    : josa === "이" && stem.length === 1 && !hasFinal(stem) ? stem + josa
    : (josa === "이" && hasFinal(stem)) || josa === "의" ? (stem.length === 2 ? stem + josa : null)
    : null;
  const found = text ? markedName(text) : null;
  if (!found || foreignLooking(found.name)) return null;
  const kind = wordClass(found.name, context.unlistedNames);
  if (kind !== "listed" && kind !== "known" && kind !== "widely" && kind !== "unknown") return null;
  const read = nameBeforeNoun(text!, "owner", context, false);
  // 성우 얼굴을, 유진 머리를: a name of the lists that is also a word stays a guess when bare.
  if (!read || found.marked || (kind !== "unknown" && !isDictionaryWord(found.name) && !isCommonWord(found.name))) return read;
  return { ...read, strong: false };
}

/**
 * The given name in "<name>이 때문에", "<name>이 말로는", "<name>이 편만": before a word that says whose doing, word or
 * side it is, 이 can only be the linking 이 a spoken name takes (채율이), never the subject's. Not before 아닌 or 같은:
 * 연민이 아닌, 이름이 같은 are the subject's 이.
 */
export function linkedGivenName(token: Eojeol, context: NameContext = {}, place = false): GivenName | null {
  if (token.josa !== "이" || !hasFinal(token.stem) || token.stem.length !== 2) return null;
  const text = token.stem + token.josa;
  if (!markedName(text)?.marked) return null;
  // 채율이 옆에서, 채율이 대신: before a place or a stand-in the 이 may also be the subject's (남성이 옆에 앉았다), so
  // a word of the dictionary stays a word.
  const kind = wordClass(token.stem, context.unlistedNames);
  if (place && (kind === "dictionary" || kind === "wordlike")) return null;
  return nameBeforeNoun(text, "link", context, true);
}

/** `family`: the noun is family, which a bare word that is also a word needs before it counts as a name. */
function nameBeforeNoun(text: string, by: NameReason, context: NameContext, family: boolean): GivenName | null {
  const found = markedName(text);
  if (!found) return null;
  const { name, marked } = found;
  // 고양이 엄마, 우리네 집: the whole word is a word.
  if (marked && (isCommonWord(text) || isDictionaryWord(text))) return null;
  if (!nameLike(name)) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "everyday") return null;
  if (kind === "listed" || kind === "known" || kind === "widely") return { name, strong: true, by };
  if (kind === "wordlike" || kind === "shared") return marked || family ? { name, strong: true, by } : null;
  const shape = nameShape(name);
  if (kind === "dictionary") return marked && shape >= NAME_THRESHOLDS.dictionaryEvidence ? { name, strong: true, by } : null;
  if (nominalised(name)) return null;
  // 채율 선배가, 해솔 후배가, 로하 친구가: a word no list has, before someone the named person has or is to another.
  return shape >= (marked ? NAME_THRESHOLDS.evidence : NAME_THRESHOLDS.beforeKin) ? { name, strong: true, by } : null;
}

/** May a word be taken for a given name when the sentence says outright that it is one? Not a word of the dictionary. */
function callable(name: string, context: NameContext, wordlike = false): boolean {
  if (!nameLike(name) || isPredicateStem(name)) return false;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "listed" || kind === "known" || kind === "widely" || kind === "shared") return true;
  if (kind === "wordlike") return wordlike;
  return kind === "unknown" && !nominalised(name) && nameShape(name) >= NAME_THRESHOLDS.called;
}

export type CalledName = GivenName & { start: number; end: number };

// 채율이예요 and 채율이였어요 are 채율이 + 예요 and 였어요, as people write a name with the linking 이.
const IS = /^(?:이었|이였|였|이에요|이예요|예요|이야|야|입니다|이래|래|이라고|라고|이라는|라는|이란|란|이죠|죠|이거든|거든|이잖아|잖아)/;
/** 때린 건 채율이에요, 그런 게 민수였어요: the one something is said of, after a verb that describes it. */
const CLEFT = /^(?:건|게|거는|것은|거|것)$/;
const NAMING = /^(?:하|해|했|한다|합니다|부르|불러|불렀|불리|불린|소개|말했|말해|적혀|쓰여|알려)/;

/**
 * Given names a sentence gives without making them do anything: someone is called (한울아, 이리 와 봐), said to be
 * someone (범인은 서하였습니다), named (이름이 하율이라고 했어요), or their household is meant (하율이네 집).
 */
export function calledNames(sentence: string, tokens: Eojeol[], context: NameContext = {}): CalledName[] {
  const out: CalledName[] = [];
  const about = tokens.some((token, index) => {
    if (token.role && WHO.has(token.stem)) return true;
    const before = tokens[index - 1];
    return CLEFT.test(token.text) && !!before && !before.josa && before.text.length >= 2 && describes(before.text);
  });
  const add = (token: Eojeol, name: string, by: NameReason, strong = true) => out.push({ name, strong, by, start: token.start, end: token.start + name.length });
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], next = tokens[i + 1];
    const text = token.text;
    if (!/^[가-힣]{3,}$/.test(text)) continue;
    const name = text.slice(0, 2), rest = text.slice(2);
    const closed = hasFinal(name);
    // 한울아, 루아야: called by name, at the start of what is said or before a pause.
    if (rest === (closed ? "아" : "야")) {
      const opens = i === 0 || /["'“‘「『]\s*$/.test(sentence.slice(0, token.start));
      const pause = /^\s*[,!?~…]/.test(sentence.slice(token.end));
      if ((opens || pause) && callable(name, context, true)) add(token, name, "called");
      continue;
    }
    // 하율이네 집, 루아네 가게.
    if (rest === (closed ? "이네" : "네") && next && HOUSEHOLD.has(next.stem)) {
      const found = nameBeforeNoun(text, "household", context, true);
      if (found) add(token, found.name, "household");
      continue;
    }
    // 하율이네서 잤어요, 루아네로 갔어요: the household itself, where someone stays or goes.
    const home = /^(이?)네(?:서|로|에서|에|에선|에서는|에서도)$/.exec(rest);
    if (home && (home[1] === "이") === closed) {
      const found = nameBeforeNoun(name + home[1] + "네", "household", context, true);
      if (found) add(token, found.name, "household");
      continue;
    }
    // 채율이보다 늦게 왔어요, 채율이처럼: someone others are measured against, with the 이 only a spoken name takes.
    if (closed && /^이(?:보다|보단|처럼|만큼|같이)$/.test(rest)) {
      const found = nameBeforeNoun(name + "이", "compared", context, false);
      if (found) add(token, found.name, "compared");
      continue;
    }
    const tail = IS.exec(rest)?.[0];
    if (!tail || tail.startsWith("이") !== closed) continue;
    if (/^(?:이?라고)$/.test(tail)) {
      // 이름이 하율이라고 했어요, 다들 루아라고 불렀어요.
      if (rest === tail && next && NAMING.test(next.text) && callable(name, context, about)) add(token, name, "named");
    } else if (/^(?:이?라는|이?란)$/.test(tail)) {
      // 연준이라는 애가: read where the person noun is, in mentions.ts.
    } else if (about && callable(name, context)) {
      // 범인은 서하였습니다. But 상대는 원청이었어요, 그 사람은 재택이었어요: what someone is said to be is as often what they
      // are as what they are called, so a word that is also an entry of the dictionary, or that no list has, stays a guess.
      const kind = wordClass(name, context.unlistedNames);
      add(token, name, "is", kind === "listed" || kind === "known" || kind === "widely");
    }
  }
  return out;
}

/**
 * The name in "<name>(이)라는 애가", "<name>(이)란 친구가": someone introduced by a given name. Even a word of
 * the dictionary is a name here when it looks like one (연준이라는 애가), but not what a person is (선배라는 사람이).
 */
export function introducedGivenName(name: string, context: NameContext = {}): GivenName | null {
  if (name.length !== 2 || !nameLike(name)) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "everyday") return null;
  const shape = nameShape(name);
  const enough = kind === "dictionary" ? shape >= NAME_THRESHOLDS.dictionaryEvidence : kind === "unknown" ? shape >= NAME_THRESHOLDS.evidence : true;
  return enough ? { name, strong: true, by: "introduced" } : null;
}
