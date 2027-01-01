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
import { DEPARTMENT, personKind } from "./people";
import { GIVEN_NAMES, WORD_LIKE_GIVEN_NAMES, isCommonWord, isEverydayWord, isVerbalWord } from "./vocabulary";
import shapeModel from "./models/name-shape.json";
import givenNames from "./models/given-names.json";
import wordLists from "./models/words.json";
import { THINGS, idiomApart, idiomJoined } from "./things";

export { idiomApart, idiomJoined };

const SHAPE = shapeModel as { bias: number; weights: Record<string, number> };
type Pairs = Record<string, string>;
const LISTS = wordLists as unknown as { two: Pairs; three: string; four: string; stems: Pairs; stem: string; longStems: string; adverbs?: Pairs; adverbNames?: Pairs };
const NAMES = givenNames as unknown as { known: Pairs; few: Pairs; widely: Pairs; shared: Pairs; wordlike: Pairs };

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
/** 대충, 그래, 하긴, 종일: an adverb, an interjection, a conjunction or a determiner that no list of given names has. */
export const isAdverbWord = (word: string) => !!LISTS.adverbs && paired(LISTS.adverbs, word);
/** 한결, 상호, 초롱: a given name of the lists that the dictionaries also have as an adverb. Bare, it tells how as often as who. */
export const isAdverbName = (word: string) => !!LISTS.adverbNames && paired(LISTS.adverbNames, word);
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
export const conjugatesStem = (word: string, syllables = 1) => stemOf(word, syllables) !== null;
/** The stem `word` is a form of, the longest one the lists have: 지켰어요 → 지키, 올리고 → 올리. */
export function stemOf(word: string, syllables = 1): string | null {
  for (let length = Math.min(3, word.length); length >= syllables; length--)
    for (const last of stemSyllables(word[length - 1])) {
      const stem = word.slice(0, length - 1) + last;
      if (isVerbStem(stem) && matchVerb(word, stem)) return stem;
    }
  return null;
}

/** How much a two-syllable word looks like a given name, from 0 to 1. */
export function nameShape(word: string) {
  if (word.length !== 2 || !isHangul(word)) return 0;
  let z = SHAPE.bias;
  for (const feature of shapeFeatures(word)) z += SHAPE.weights[feature] ?? 0;
  return 1 / (1 + Math.exp(-z));
}

const POINTED_THING = /^[이그저내제네니](?:돈|키|폰|칸|코|집|방|차|땅|옷|글|말|짐|책|톡)$/;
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
/** 의원, 시모: what someone is called by, and as often what a surname goes with. */
const CALLED_BY_POST = /^(?:의원|시모|양부|시터|종부)$/;
/** 경관, 부인, 요원, 자식: a word for what someone is, and no one's name. */
const isForSomeone = (word: string) => personKind(word) === "person" && !CALLED_BY_POST.test(word);
export function wordClass(word: string, unlisted?: ReadonlySet<string>): WordClass {
  if (GIVEN_NAMES.has(word)) return "listed";
  if (WORD_LIKE_GIVEN_NAMES.has(word)) return "wordlike";
  if (isEverydayWord(word) || PRONOUNS.has(word) || ROLE_NOUNS.has(word)) return "everyday";
  if (isCommonWord(word) || isDictionaryWord(word)) return paired(NAMES.wordlike, word) && !unlisted?.has(word) ? "wordlike" : isForSomeone(word) ? "everyday" : "dictionary";
  // The evaluation reads its names as if no list had them.
  if (unlisted?.has(word)) return "unknown";
  // 이돈을, 제키가, 내폰은: this or my and a thing one has, written as one word, though a few people bear 이돈 and 제돈.
  if (POINTED_THING.test(word)) return "dictionary";
  // The names few bear are known ones all the same: who bears a name is for the sentence to show.
  if (paired(NAMES.known, word) || paired(NAMES.few, word)) return "known";
  if (paired(NAMES.widely, word)) return "widely";
  if (paired(NAMES.shared, word)) return "shared";
  return isForSomeone(word) ? "everyday" : "unknown";
}

/** After the linking 이 of a name. None of them can follow "noun + 이": 하늘이는 is a person, 하늘은 the sky. */
const AFTER_LINK = /^(?:가|는|를|도|만|까지|조차|마저|부터|밖에|보다|보단|처럼|만큼|는커녕|의|와|와의|랑|랑의|하고|하곤|한테|한텐|에게|에겐|께|께서|께선|더러|한테서|한테선|에게서|에게선|로부터)(?:는|도|만|까지|조차|마저|부터)?$/;
/** 상병(21), 이 병장은, 순경(32): ranks of the army and the police, which a surname or an age may go with as a name does. */
export const RANKS = new Set("이병 일병 상병 병장 하사 중사 상사 원사 준위 소위 중위 대위 소령 중령 대령 준장 소장 중장 대장 순경 경장 경사 경위 경감 경정 총경".split(" "));
/** Particles that only a living being takes. */
const ANIMATE = /^(?:한테|한텐|에게|에겐|께|께서|께선|더러|한테서|한테선|에게서|에게선)(?:는|도|만|까지|조차|마저|부터)?$/;
/** Particles that stand where 이/가 or 을/를 would: 채율이도, 루아만. */
export const AUXILIARY = /^(?:도|만|만은|까지|조차|마저|부터|(?:까지|조차|마저|부터)(?:도|는)|까지만|밖에|이라도|라도|이나마|나마|이야말로|야말로|는커녕|은커녕)$/;

/** Words that say who someone is to the speaker, right before the name: 친구 루아가, 같은 반 태이가. */
/** 걔, 얘, 쟤: one person pointed at, which may stand bare before the name it means (걔 로하가 진짜 이상해). */
export const POINTER = new Set(["걔", "얘", "쟤", "갸", "점마", "금마"]);
/** 애 아빠 로하가, 아이 엄마 해솔이: the child before the word for its parent, as one calls the other parent by the name. */
const CHILD_LEAD = new Set("애 아이 애기 아기 애들 아이들 딸 아들 큰애 작은애 첫째 둘째 막내".split(" "));
const PARENT_OF = new Set("엄마 아빠 어머니 아버지".split(" "));
/** 애 아빠, 아이 엄마: the bare word at `at` is the parent of the child named bare right before it. */
export const childsParent = (tokens: Eojeol[], at: number) =>
  !!tokens[at] && !tokens[at].josa && PARENT_OF.has(tokens[at].text) && !!tokens[at - 1] && !tokens[at - 1].josa && CHILD_LEAD.has(tokens[at - 1].text);
/** 사람 하나가, 남자애 하나가, 애들 하나가: words for people that 하나 after them counts. */
const COUNTED_PEOPLE = new Set("사람 남자 여자 애 애들 아이 아이들 분 놈 놈들 녀석 녀석들 년 남자애 여자애 남자아이 여자아이 어른 꼬마 청년 아저씨 아줌마".split(" "));
const RELATION_BEFORE = new Set(
  (
    "친구 절친 동생 남동생 여동생 형 누나 언니 오빠 후배 선배 동기 동료 동창 급우 짝꿍 짝 룸메이트 룸메 사촌 조카 아들 딸 남편 아내 남친 여친 남자친구 여자친구 애인 이웃 " +
    "반장 부반장 회장 팀원 조장 직원 알바생 알바 신입 인턴 막내 학생 제자 손님 옆자리 앞자리 뒷자리 옆집 윗집 아랫집 가해자 피해자 가해학생 피해학생 목격자 " +
    // 처남 진호가, 올케 보배가, 세입자 단비가: family by marriage, and who rents from or lives with someone.
    "처남 처제 올케 시누이 시누 형부 매형 제부 매제 시동생 형수 며느리 사위 새언니 세입자 집주인 하숙생 동거인 시조카 조카딸 " +
    // 동서 보람이가, 사돈 해솔이: more of the family by marriage, and the grandchildren.
    "동서 사돈 시숙 처형 매부 자형 제수 시아주버니 손자 손녀 손주 외손자 외손녀 외손주 친손주 조카며느리 조카사위 " +
    // 셋째 로하가, 큰딸 해솔이: where someone stands among brothers and sisters.
    "첫째 둘째 셋째 넷째 다섯째 맏이 장남 장녀 차남 차녀 막내딸 막내아들 큰딸 작은딸 큰아들 작은아들 큰형 작은형 큰언니 작은언니 " +
    "큰누나 작은누나 큰오빠 작은오빠 둘째언니 둘째형 둘째누나 둘째오빠 큰며느리 작은며느리 맏며느리 맏사위 큰사위 " +
    // 전남편 해솔이, 전 여친 로하가: whom someone was married to or went out with.
    "전남편 전처 전부인 전와이프 전남친 전여친 전애인 남사친 여사친 " +
    // 베프 로하가, 찐친 해솔이: a close friend, as young people say it.
    "베프 찐친 단짝 소꿉친구 불알친구 짝지 " +
    // 임대인 로하가, 방장 해솔이: who lets a house to the speaker or rents one, and who runs the group chat.
    "임대인 임차인 건물주 방장 부방장 " +
    // 요양보호사 로하가, 간병인 해솔이, 담임 라온이: who looks after someone or teaches them, as a report of care names them.
    "요양보호사 간병인 활동지원사 보호사 사회복지사 복지사 돌보미 아이돌보미 도우미 가사도우미 베이비시터 시터 보모 간호사 간호조무사 " +
    "물리치료사 치료사 상담사 담임 부담임 강사 코치 트레이너 " +
    // 부녀회 총무 로하가, 이장 해솔이: who keeps the books or heads a village.
    "총무 부녀회장 노인회장 이장"
  ).split(" "),
);
const GROUP_LEAD = new Set("같은 우리 저희 옆 다른 제".split(" "));
/**
 * 처형 방식이, 동서 갈등이, 제수 용품을: words for family by marriage that are also words of their own (처형 is an
 * execution, 동서 east and west), before which a word of the dictionary is what they make one with, not a name.
 */
const RELATION_HOMONYM = new Set("처형 동서 제수 자형 시숙".split(" "));
/** 무시하고 저 디자인을, 그 사람이랑 저 가게에 갔어요: 저 bare before a noun with its case is "that", not the speaker. */
const pointedThing = (word: Eojeol | undefined) =>
  !!word && /^(?:을|를|이|가|은|는|도|만|의|에|에서|으로|로|과|와|이랑|랑)$/.test(word.josa) && !/^(?:둘|셋|넷|다섯|단둘)$/.test(word.stem) && !FIRST_PERSON.has(word.stem);
const GROUP = new Set("반 팀 과 조 학교 학원 부서 동아리 회사 모임 기수 학년 동네 교회 팀원".split(" "));

/** Family alone: after a bare word that is also a word, only these make it a name (수영 엄마, not 수영 선생님 or 삼성 선배). */
const FAMILY_AFTER = new Set("엄마 아빠 어머니 아버지 어머님 아버님 부모님 부모 할머니 할아버지 형 누나 언니 오빠 동생 남동생 여동생 삼촌 이모 고모".split(" "));
/**
 * 보람 남편이, 하늘 아들이: a spouse or a child, after a name that is also an everyday word. Not after a word of the
 * dictionary, which tells what kind of spouse or whose child (7살 연하 남편, 박 시장 아들).
 */
const PARTNER_OR_CHILD = new Set("남편 아내 와이프 신랑 부인 아들 딸".split(" "));
/** Family, people and posts a named person has or holds: 채율이 엄마, 루아 친구, 채율 선배, 하린 쌤. */
const KIN_AFTER = new Set(
  (
    "엄마 아빠 어머니 아버지 어머님 아버님 부모님 부모 할머니 할아버지 형 누나 언니 오빠 동생 남동생 여동생 삼촌 이모 고모 숙모 사촌 조카 가족 " +
    "친구 남친 여친 남자친구 여자친구 애인 남편 아내 담임 담임선생님 담임쌤 선생님 쌤 보호자 학부모 선배 후배 " +
    // 해솔 샘이, 로하 학원쌤이, 채율 수학쌤한테: a teacher as chat writes it, of a subject or of an academy.
    "샘 담임샘 부담임 학원쌤 학원샘 과외쌤 과외샘 수학쌤 영어쌤 국어쌤 과학쌤 사회쌤 체육쌤 음악쌤 미술쌤 보건쌤 상담쌤 " +
    "학원선생님 과외선생님 수학선생님 영어선생님 국어선생님 과학선생님 체육선생님 보건선생님 상담선생님 " +
    // 다엘 형제가, 라희 집사님께서: what a church calls its people, after their name.
    "형제 자매 집사 권사 장로 목사 전도사 성도"
  ).split(" "),
);
/**
 * 수학쌤, 보건쌤, 성경쌤, 수석쌤: what a teacher teaches, looks after or is, written onto 쌤. Some are shaped much like a
 * name (보건, 경제, 진학), so a word of the dictionary before 쌤 is a guess at a name only when it is none of these.
 */
export const TAUGHT = new Set(
  (
    "국어 영어 수학 과학 사회 미술 음악 체육 화학 물리 생물 생명 지구 한문 도덕 기술 가정 기가 역사 윤리 지리 정보 코딩 " +
    "경제 정치 문학 작문 화법 독서 독해 문법 언어 회화 일어 중국 일본 한국 미국 영국 원어 외국 미적 확통 기하 수능 내신 " +
    "논술 토론 한자 주산 속셈 실험 진로 진학 입시 수행 통합 탐구 피아노 기타 드럼 보컬 성악 작곡 국악 서예 미용 요리 제빵 " +
    "바둑 체스 댄스 발레 연기 영상 사진 웹툰 만화 그림 수영 축구 농구 배구 야구 테니스 탁구 골프 스키 승마 헬스 요가 운동 " +
    "복싱 유도 검도 사감 보건 상담 행정 교무 특수 사서 영양 급식 돌봄 방송 생활 인성 영재 교생 부장 교감 원감 담임 학년 " +
    "학급 정식 신규 수석 교환 원장 실장 성경 주일 찬양 반주 교회 성당 유아 영아 아동 성인 노인 장애 재활 심리 감각 놀이 " +
    "인강 일타 과외 학원 학교 대학 대리 주임 보조 기간 연구 보결 영유 인솔 자율 현직 점수"
  ).split(" "),
);
/** What a household or a group is called after 네: 하율이네 집, 수정이네 가게, 채율이네 무리. */
const HOUSEHOLD = new Set(
  ("집 가족 식구 식구들 집안 부모님 엄마 아빠 어머니 아버지 할머니 할아버지 가게 회사 학교 반 동네 아파트 차 무리 패거리 일당 일행 애들 친구들 " +
    // 해솔네 팸이, 로하네 크루가: what a group of friends calls itself in chat.
    "팸 크루 패 패밀리 " +
    // 해솔이네 학원 앞에서, 라온이네 근처 놀이터에서, 한결이네 강아지가: where the household is, and its pets.
    "학원 근처 앞 옆 쪽 교회 식당 빌라 강아지 고양이 개 " +
    // 윗마을 로하네 소가, 해솔네 논에, 라온네 과수원: the beasts and the fields of a household in the country.
    "소 돼지 닭 염소 말 오리 논 밭 땅 과수원 비닐하우스 하우스 축사 외양간 마당 대문 담장 담벼락 " +
    // 해솔네 팀이, 로하네 부서에서, 라온네 시댁: the team or the office someone heads, and the in-laws' house.
    "팀 부서 파트 사무실 매장 공장 농장 모임 동아리 시댁 처가 친정 본가 큰집").split(" "),
);
/** 가면, 놀러, 갔어요: going to or coming from a place, which 해솔네 written bare before it is (시누이 해솔네 가면). */
const GOING = /^(?:가(?:요|면|서|는|자)?|갔\S*|갈|간|와(?:요|서)?|왔\S*|오면|오는|놀러|들러\S*|들렀\S*|자러|다녀\S*|찾아가\S*|찾아갔\S*|모여|모였\S*)$/;
/**
 * What a person has, and a company or a town hardly does: 채율이 휴대폰을, 로하 가방에, 해솔의 얼굴을, 태이 카톡을.
 * Before one of these a word is whose it is.
 */
const BELONGING = new Set(
  (
    "휴대폰 핸드폰 폰 스마트폰 휴대전화 가방 책가방 지갑 필통 사물함 책상 신발 실내화 운동화 옷 교복 체육복 패딩 점퍼 모자 안경 우산 " +
    "공책 교과서 일기장 노트북 태블릿 자전거 킥보드 도시락 소지품 숙제 " +
    "카톡 문자 메시지 메세지 번호 전화번호 연락처 계정 인스타 프사 프로필 사진 셀카 얘기 이야기 말 부탁 소문 " +
    // 해솔 건은, 로하 건으로: the matter that concerns someone, with a particle of its own (건 alone is 것은).
    "건 " +
    // 지후 의견은, 승우 입장도, 소은 썰, 민서 증언이, 현준 갑질: what someone says or holds, and how they treat others.
    "의견 입장 썰 증언 진술 주장 변명 핑계 해명 목격담 갑질 " +
    // 친구 결혼식 감, 로하 생파 가기로 함, 이모 칠순 잔치: the occasion that is someone's, which others go to.
    "결혼식 장례식 생일파티 생파 생일잔치 돌잔치 집들이 졸업식 입학식 송별회 환송회 환갑 칠순 팔순 빈소 발인 개업식 발표회 연주회 생신 " +
    // 대현 전역 2주 남았는데, 로하 휴가 때, 해솔 면회 감: when someone leaves the army, comes on leave or is visited.
    "전역 제대 입대 출소 면회 휴가 퇴사 입사 " +
    // 1203호 민혁 차량, 로하 오토바이, 가온 팀플: what someone drives, and the work that is theirs to do.
    "차량 자동차 승용차 오토바이 차번호 팀플 과제 조별과제 " +
    // 로하 무리가, 해솔 일당이: the group someone leads or goes about with.
    "무리 무리들 일당 패거리 일행 똘마니 " +
    // 로하 전화 옴, 해솔 답장 안 함, 로하 꼴도 보기 싫어, 채율 뒷담을, 로하 장난이 심해요, 해솔 근황: a call or a word
    // from someone, the sight of them, what they say of others or do to them in play, and how they are doing. Not 소식:
    // 생환 소식, 합격 소식 tell of what happened.
    "전화 연락 답장 디엠 꼴 뒷담 뒷담화 험담 잔소리 장난 근황 " +
    // 다희 부재중 일곱 통, 주원 보톡, 유빈 페메, 태준 음성메시지, 성현 발소리: a missed call, a call or note by an app, and
    // the sound someone makes coming.
    "톡 부재중 부재중전화 보톡 보이스톡 페톡 영통 영상통화 페메 음성메시지 음성메세지 쪽지 이메일 메일 발소리 웃음소리 초대 친추 " +
    "얼굴 머리 머리카락 뺨 어깨 팔 다리 손 손목 발 발목 생일 별명 이름 집 방 " +
    // 지호 스토리, 준우 상메, 현우 트위터 계정, 준서 계좌로: where someone posts, and what their money is kept in.
    "스토리 상메 상태메시지 부계 본계 부계정 블로그 트위터 인스타그램 페북 페이스북 틱톡 유튜브 게시물 게시글 댓글 피드 아이디 닉네임 " +
    "계좌 통장 체크카드 신용카드 모습 " +
    // 로하 게임아이디로, 채율 닉: the name someone plays or posts under. A game bare before it (해솔 롤 아이디가) is
    // mentions.ts messageKindAt's: 'X' 게임 alone is most often a game called X.
    "게임아이디 겜아이디 롤아이디 닉 " +
    // 윤재 목소리만, 은호 키가: the voice, the build and the look of someone. 로하 글씨예요, 해솔 필체랑: the hand they write.
    "목소리 표정 덩치 몸집 체격 성격 말투 눈빛 키 몸 목 눈 코 입 귀 글씨 필체 필적 손글씨 " +
    // 로하 인성 쓰레기임, 해솔 본색 드러남, 로하 실체 알고 나니, 라온 말버릇이: what someone is like inside, shown or hidden,
    // and the habits they have. 큰형 로하 몫이: the share that falls to someone. Not 정체, which is a jam on the road as well.
    "인성 인품 성품 됨됨이 실체 본색 민낯 본심 속마음 속내 본성 인격 행실 품행 말버릇 입버릇 버릇 습관 몫"
  ).split(" "),
);
/** 인성, 실체, 버릇: what someone is like inside or does by habit. Of a name and one of these, the second is no name of its own. */
export const INNER_TRAIT = new Set("인성 인품 성품 됨됨이 실체 본색 민낯 본심 속마음 속내 본성 인격 행실 품행 말버릇 입버릇 버릇 습관".split(" "));
/** 1203호 민혁 차량, 로하 차번호: the words for a vehicle that is someone's. */
const VEHICLES = new Set("차량 자동차 승용차 차번호".split(" "));
/**
 * 채율이 휴대폰을, 로하 손을, 소영 톡: a word for what a person has. Of one syllable only with its particle (손을, not 손), but for 폰, 썰, 톡 and 닉 (로하 닉 뭐였지).
 * 미란 명의로, 은영 소유로: in whose name a thing is held, or whose it is.
 */
export const isBelonging = (token: Eojeol | undefined) =>
  !!token && ((BELONGING.has(token.stem) && (token.stem.length > 1 || !!token.josa || /^(?:폰|썰|톡|닉)$/.test(token.stem))) || /^(?:명의|소유)(?:로|의|예요|였어요|이고|인데)?$/.test(token.text));
/** 생일날, 차례, 탓, 거, 작품: what is someone's, falls to them or is their doing, said with the copula (민수 차례였어요, 민수 거예요). */
const ONES_OWN = new Set("생일날 생신 차례 순서 잘못 탓 책임 몫 거 것 짓 편 쪽 담당 작품 소행 꼼수".split(" "));
/**
 * 생일날이었어요, 집이에요, 거예요: what a person has or what falls to them, and then the copula. After a bare name it is
 * the name's (민수 생일날이었어요), not something the name is (민수 범인이에요).
 */
export function belongingIs(text: string | undefined): boolean {
  return !!belongingThen(text);
}
/** 카드였어요, 가방임: the word for what a person has and the copula after it, or null. */
function belongingThen(text: string | undefined): { noun: string; rest: string } | null {
  if (!text) return null;
  for (let cut = Math.min(text.length - 1, 5); cut >= 1; cut--) {
    const noun = text.slice(0, cut), rest = text.slice(cut);
    // 가방임: 임 has no 이 of its own to drop after a closed syllable.
    if ((BELONGING.has(noun) || ONES_OWN.has(noun)) && COPULA.test(rest) && (!hasFinal(noun) || /^[이입인임]/.test(rest))) return { noun, rest };
  }
  return null;
}
/**
 * 결제한 카드가 채율 카드였어요: a word for what a person has, with the copula written on as one word (cut as 카드였어 +
 * 요), read as the noun and the copula.
 */
export function asBelonging(token: Eojeol | undefined): Eojeol | undefined {
  if (!token || isBelonging(token)) return token;
  const split = belongingThen(token.text);
  return split && BELONGING.has(split.noun) ? { ...token, stem: split.noun, josa: split.rest } : token;
}
/** Who a sentence can be about when it then gives a name: 범인은 서하였습니다, 이름이 하율이라고 했어요. */
const WHO = new Set(
  ("사람 애 분 친구 학생 아이 남자 여자 범인 주동자 가해자 피해자 목격자 상대 상대방 이름 본명 그 걔 쟤 얘 그분 이분 저분 그사람 그애 선배 후배 동생 언니 오빠 누나 형 반장 담임 " +
    // 간식 당번은 로하예요, 담당자는 해솔입니다: who is on duty or in charge.
    "당번 주번 당직 담당자 책임자 " +
    "주인 판매자 구매자 작성자 글쓴이 주범 공범 용의자 신고자 장본인 당사자 알바생 직원 동창 짝 짝꿍 " +
    // 개통자가 해솔이라서, 소유자가 로하로 나와요, 그 지인이 채율이라는: who holds a phone, a house or an account in
    // their name, and someone the speaker knows.
    "개통자 명의자 명의인 소유자 가입자 계약자 예약자 결제자 발신자 수신자 송금자 입금자 예금주 수취인 운전자 보호자 세입자 집주인 지인 " +
    // 방장이 해솔이고, 임대인이 로하라서: who runs the group chat, who lets the house or rents it.
    "방장 부방장 임대인 임차인 건물주 " +
    // 장남이 해솔이라서, 막내가 로하예요: which child someone is.
    "장남 장녀 차남 차녀 막내 첫째 둘째 셋째 맏이 맏딸 맏아들 외동 외동딸 외아들").split(" "),
);
/**
 * 왼쪽, 가운데, 맨 앞, 두 번째: which one of those shown in a picture, a video or a line, by where they stand. 똑단발, 안경,
 * 빨간 모자: or by how they look.
 */
const PICKED_OUT = new Set(
  ("왼쪽 오른쪽 왼편 오른편 가운데 중간 한가운데 맨앞 맨뒤 앞쪽 뒤쪽 앞줄 뒷줄 첫줄 윗줄 아랫줄 첫번째 두번째 세번째 네번째 다섯번째 끝번 " +
    "단발 똑단발 장발 금발 은발 백발 노랑머리 빨간머리 파란머리 갈색머리 파마머리 곱슬머리 긴머리 짧은머리 묶은머리 포니테일 삭발 " +
    "안경 안경잡이 뿔테 선글라스 모자 빨간모자 검은모자 마스크 후드 후드티 패딩 교복 정장 키다리 덩치").split(" "),
);
/**
 * Words for a person, which a clause can say someone is: 로하는 착한 애예요, 로하가 범인이에요, 로하는 우리 반 반장이에요.
 * Not 고양이, 가게, 이름 or 옆집: what the clause says the word is has to be a person, not a house or a shop next door.
 */
const PERSON_NOUN = new Set(
  [
    ...RELATION_BEFORE, ...KIN_AFTER,
    ..."애 아이 사람 녀석 놈 남자 여자 남자애 여자애 어른 범인 주범 공범 주동자 용의자 피의자 당사자 신고자 신고인 제보자 참고인 고소인 증인 상대 상대방 담임 선생님 쌤 교수 교수님 원장 원장님 사장 사장님 대표 팀장 팀장님 과장 부장 대리 주임 실장 매니저 점장 상사 부하".split(" "),
  ].filter((word) => !/집$/.test(word)),
);
/** 키, 덩치, 성격: what a person is like in body or temper. */
const BODY = new Set("키 덩치 몸집 체격 성격 말투 인상 외모 힘 눈빛 목소리".split(" "));
/** 크고, 세서, 까칠해요, 장난 아니에요: how it is. */
const BUILT = /^(?:크|커|컸|작|세|셌|쎄|좋|나쁘|나빠|착하|착해|못되|못됐|까칠|예쁘|예뻐|잘생|못생|무섭|무서|사납|거칠|급하|급해|이상하|이상해|험하|험해|더럽|드세|드셌|장난)/;
/** 예요, 이에요, 이야, 입니다, 였어요, 이래요, 인데요: the copula after a noun. */
// 애임, 반장임: the 임 a chat message ends the copula on, at the end of the word.
const COPULA = /^(?:이?(?:에요|예요|야|다|었|였|죠|래|거든|잖아|라고|라서|라니까|네요|군요|지만|고)|입니|이세|이시|인데|임$|이었음$|였음$)/;
/** 해솔이에요, 로하예요, 태이임: a word of two syllables and the copula after it, the 이 kept after a closed syllable; or null. */
function nameThenCopula(text: string): string | null {
  const word = text.replace(/[?!.~]+$/, "");
  const name = word.slice(0, 2), rest = word.slice(2);
  if (!/^[가-힣]{2}$/.test(name) || !rest || !COPULA.test(rest)) return null;
  if (/^(?:임|입니|이었음|였음)/.test(rest)) return /^였/.test(rest) === !hasFinal(name[1]) || /^(?:임|입니)/.test(rest) ? name : null;
  return hasFinal(name[1]) === rest.startsWith("이") ? name : null;
}
/** 아니에요, 아니야, 아닙니다: 로하는 제 친구가 아니에요. */
const NOT = /^(?:아니|아닙|아녜|아냐)/;
/** 애래, 걔야, 쟤임: a word for a person, or one that points at someone, and then the copula. */
function whoIs(text: string) {
  for (let cut = 1; cut < text.length; cut++) {
    const noun = text.slice(0, cut), rest = text.slice(cut);
    if ((PERSON_NOUN.has(noun) || WHO.has(noun)) && COPULA.test(rest) && (!hasFinal(noun) || /^[이입인임]/.test(rest))) return true;
  }
  return false;
}
/**
 * 관종, 사기꾼, 또라이, 양아치, 꼰대: what kind of person someone is, in the words people call one another. Things are not
 * called so (쓰레기, 별로 and 최악 are said of a film as well, and are not here).
 */
const PERSON_KIND = new Set(
  ("관종 관심종자 싸패 소패 사패 사이코 싸이코 사이코패스 싸이코패스 소시오패스 또라이 돌아이 똘아이 미친놈 미친년 찐따 양아치 일진 날라리 " +
    "꼰대 진상 빌런 금쪽이 이기주의자 위선자 사기꾼 변태 스토커 바람둥이 호구 겁쟁이 울보 거짓말쟁이 허언증 나르시시스트 가스라이터 배신자 " +
    "밀고자 고자질쟁이 문제아 왕따 은따 모범생 우등생 범죄자 상습범 악질 인간말종 쓰레기새끼 개새끼").split(" "),
);
/** 애예요, 친구예요, 반장이에요, 선배입니다, 범인이었어요, 관종임, 개양아치예요: a word for a person and then the copula. */
function isAPerson(text: string) {
  const word = /^개[가-힣]{3}/.test(text) ? text.slice(1) : text;
  for (let cut = Math.min(word.length - 1, 6); cut >= 1; cut--) {
    const noun = word.slice(0, cut), rest = word.slice(cut);
    if ((PERSON_NOUN.has(noun) || (PERSON_KIND.has(noun) && (word === text || !PERSON_NOUN.has(noun)))) && COPULA.test(rest) && (!hasFinal(noun) || /^[이입인임]/.test(rest)))
      return word === text || PERSON_KIND.has(noun);
  }
  return false;
}
/** liar, psycho, jerk, red flag: English words for what kind of person someone is, written in a Korean message. */
const PERSON_KIND_EN =
  /^(?:liar|psycho|psychopath|sociopath|creep|jerk|bully|narcissist|gaslighter|villain|loser|snitch|traitor|stalker|pervert|two-faced|rude|mean|selfish|manipulative|clingy|red ?flag)$/i;
/** 임, 였음, 이야, 예요, 함, 했음, 해요: the copula or 하다, written on an English word in a Korean message. */
const ON_ENGLISH = /^(?:임|이었음|였음|이야|야|예요|이에요|에요|였어요|이었어요|였어|이었어|이었다|였다|이다|임ㅋ+|함|했음|해|해요|했어|했어요|하다|한|인듯|인 듯)?[.!?~ㅋㅎ]*$/;
/** 로하 완전 red flag였음, 해솔 rude함: such an English word, over one or two tokens, with the copula or 하다 on it. */
function englishKindAt(tokens: Eojeol[], index: number): boolean {
  for (const span of [1, 2]) {
    const words = tokens.slice(index, index + span);
    if (words.length < span) return false;
    const joined = words.map((word) => word.text).join(" ");
    const parts = /^([A-Za-z][A-Za-z -]*[A-Za-z])([^A-Za-z]*)$/.exec(joined);
    if (parts && PERSON_KIND_EN.test(parts[1]) && ON_ENGLISH.test(parts[2]) && (span === 1 || /^[A-Za-z]+$/.test(words[0].text))) return true;
  }
  return false;
}

/** Things two people do with each other: 수안이랑 다퉜어요, 루아하고 사귀었어요. */
/** 로하는 그날 학교에 안 왔어요, 로하가 내일 온다고 했어요, 로하는 어디 갔어요: coming and going, as a person comes and goes. */
const MOTION =
  /^(?:들어|나|돌아|다녀|찾아|따라|놀러|데리러)?(?:왔|갔)(?:어요|어|다|습니다|대요?|냐|니|고|는데|지만|더라고?요?|어서|다고|다며|다면서|던데)?$|^(?:들어|나|돌아|다녀|놀러)?(?:온|간)(?:다|대요?|다고|다며|다면서|대서)$|^(?:들어|나|돌아|다녀|놀러|찾아|따라)?(?:감|옴)$/;
/** 몰려와서, 찾아와서, 돌아가서, 몰려옴, 몰려다녀요: coming or going in a crowd or to see someone, before what came of it. */
const CAME_OVER = /^(?:들어|나|돌아|다녀|찾아|따라|놀러|데리러|몰려)(?:와서|가서|오더니|가더니|와가지고|가지고)$|^몰려(?:왔|갔|옴|감|와|가|오|들|듦|다니|다녀)/;
/** 와, 가요, 올래, 오는데: coming or going, in the present, as chat asks or tells it. */
const COMING = /^(?:와|가|와요|가요|오냐|가냐|오니|가니|오나|가나|올래|갈래|올까|갈까|와야|가야|오는데|가는데|오지|가지|오는지|가는지)$/;
/** 안 와?, 왜 안 와?, 언제 와요?, 어디 가?: such a word right after how, when, where or whether, as it is asked of someone. */
const COMING_LEAD = /^(?:안|못|왜|언제|언제쯤|어디|어디로|아직|빨리|얼른|몇시에)$/;
const askedComing = (tokens: Eojeol[], at: number) => COMING.test(tokens[at].text) && COMING_LEAD.test(tokens[at - 1]?.text ?? "");
/** 어디야, 어디 있어, 어디 계세요: asking where someone is. */
const WHERE = /^(?:어디야|어디임|어디예요|어디에요|어디세요|어디냐|어디니|어디쯤이야|어디쯤이에요)$/;
/** 있었어요, 없었는데: being there, or not, on a day or at a place that was told. */
const WAS_THERE = /^(?:있었|없었)(?:어요|어|다|습니다|고|는데|지만|음|던|대요?|나요?|냐|니)?$/;
/** 그날, 그때, 그 자리에, 현장에: the day or the place where someone was or was not. */
const SCENE = /^(?:그날|그때|당시|그날은|그때는|당시에|당시엔|아까|어제|그날도|그때도)$/;
/**
 * 로하 어디야?, 로하는 어디 있어?, 그날 로하는 없었어요, 그 자리에 로하도 있었어요: where someone is, asked, or whether
 * they were there on the day or at the place told. Not 내 폰 어디 있어? or 그날 시간이 없었어요, which words say, not names.
 */
function whereabouts(tokens: Eojeol[], at: number): boolean {
  const token = tokens[at], previous = tokens[at - 1];
  if (WHERE.test(token.text)) return true;
  if (previous?.text === "어디" && /^(?:있어|있어요|있냐|있니|있음|있는지|있는데|계세요|계셔|계신지)$/.test(token.text)) return true;
  if (!WAS_THERE.test(token.text)) return false;
  for (let index = at - 1; index >= Math.max(0, at - 4); index--) {
    const word = tokens[index];
    if (SCENE.test(word.text) || (/^(?:에|에서|엔|에는)$/.test(word.josa) && /^(?:자리|현장|거기|그곳|장소|교실|운동장|복도|화장실|집|방|노래방|pc방|피시방|학원|놀이터)$/.test(word.stem)))
      return true;
  }
  return false;
}
/** 채율과 같이 집에 갔어요, 로하랑 함께 왔어요: along with someone. After 와/과, 같이 may also be "like" (작년과 같이). */
const ALONG = new Set(["같이", "함께", "다같이"]);
const WITH_SOMEONE = (
  "싸우 다투 사귀 헤어지 화해하 만나 놀 어울리 통화하 연락하 얘기하 이야기하 대화하 약속하 말다툼하 절교하 결혼하 이혼하 동거하 " +
  // 로하랑 마주쳤어요, 로하와 친해졌어요.
  "마주치 친하 친해지 데이트하 " +
  // 해솔이랑 합의했어요, 로하와 계약했는데: what two sides settle or sign between them.
  "합의하 계약하 거래하 협상하 상의하 의논하 타협하 " +
  // 남편이 로하랑 바람났어요, 해솔이랑 바람피웠대요, 로하랑 썸 타는 중: an affair or a romance, had with someone.
  "바람나 바람피우 바람피 썸타 연애하"
).split(" ");
/** 사귀다, 바람나다, 결혼하다: what only two people do with each other. */
/** 연하, 연상, 동갑: how old the other side of a couple is, said where a name would stand (연하랑 결혼했어요). */
const AGE_SIDE = new Set("연하 연상 동갑 띠동갑 동년배".split(" "));
const ROMANCE = "사귀 바람나 바람피우 바람피 썸타 연애하 데이트하 결혼하 이혼하 약혼하 재혼하 동거하".split(" ");
/** 로하랑 도장 찍었어요: a seal put to what two sides agreed on, 찍다 after 도장. */
const sealed = (tokens: Eojeol[], index: number) => /^찍(?:었|어|고|은|음|기로|자)/.test(tokens[index].text) && !!tokens[index - 1] && !tokens[index - 1].josa && tokens[index - 1].stem === "도장";
/**
 * 해솔이랑 바람 피웠대요, 로하랑 바람이 났어요, 로하랑 썸 타는 중: an affair or a fling written as two words, as often
 * as one (바람피웠대요, 썸타는). The noun stands right before its verb, or with a denial or an adverb or two between
 * (바람 안 피웠대요, 바람 절대 안 피웠대요). Not 바람 불었어요, 바람 쐬러 or 자전거 타는: the wind and a ride are no one's
 * doing with someone.
 */
const AFFAIR_APART: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/^바람$/, /^(?:피우|피워|피웠|피운|피울|피움|피는|피고|피다|피니|피냐|피지|핌$|핀$|핀다|핀대|폈|펴[서요도]?$|났|난$|난거|난게|난건|난다|난대|날$|남$|나[서고면요]?$|나는)/],
  [/^썸$/, /^(?:타[고서요냐니지]?$|타는|타다|타던|탔|탐$|탄$|탄다|탄대|탈$)/],
];
/** 안, 몰래, 계속: what may stand between the one it is had with, the noun of the idiom and its verb. */
const AFFAIR_ADVERB = /^(?:안|못|몰래|또|계속|자꾸|진짜|결국|절대)$/;
/** 바람피웠대요, 바람났어요, 썸타는: the same idioms written as one word. */
const AFFAIR_JOINED = "바람나 바람피우 바람피 썸타".split(" ");
/** Where the idiom starts whose verb is the word at `index`: at its noun, or at the verb itself where the two are one word; -1 if there is none. */
function affairStart(tokens: Eojeol[], index: number): number {
  if (AFFAIR_JOINED.some((stem) => matchVerb(tokens[index].text, stem))) return index;
  for (let k = index - 1; k >= 0 && index - k <= 3; k--) {
    const noun = tokens[k];
    const word = /^(?:을|를|이|가|도|은|는|만)$/.test(noun.josa) ? noun.stem : noun.text;
    if (AFFAIR_APART.some(([what, how]) => what.test(word) && how.test(tokens[index].text))) return k;
    if (noun.josa || !AFFAIR_ADVERB.test(noun.text)) break;
  }
  return -1;
}
/** How far on the idiom may be told: 로하랑 우리 팀 과장님이 작년 봄부터 회사에서 몰래 바람 피웠대요. */
const AFFAIR_REACH = 14;
/**
 * 로하랑 바람 피웠대요, 로하랑 그 사람이 작년부터 바람났어요, 로하랑 출장 가서 바람 피웠어요: the word at `at`, with 랑, 와 or
 * 하고, is the one an affair is had with, however the idiom is spaced: who has it, since when, where and what was done on
 * the way may stand between. Not in 민증이랑 등본 떼러 갔다가 남편이 바람피운 걸, where someone else comes in once the
 * things with 랑 were dealt with, nor in 등본이랑 사진 보고 바람 피운 걸 알았어요 (what was found out from them) and
 * 로하랑 히터 틀었는데 바람이 안 나서 (the wind, which 바람 and 나다 written apart are as often).
 */
function affairAfter(tokens: Eojeol[], closes: boolean[], at: number): boolean {
  for (let verb = at + 1; verb <= at + AFFAIR_REACH && verb < tokens.length; verb++) {
    const start = affairStart(tokens, verb);
    if (start <= at) continue;
    let done = false, who = false;
    for (let k = at + 1; k < start; k++) {
      if (/^(?:이|가|께서)$/.test(tokens[k].josa)) {
        if (done || who) return false;
        who = true;
      } else if (closes[k] || /^(?:보고|들고|갖고|가지고|보다가?)$/.test(tokens[k].text)) done = true;
    }
    const wind = start < verb && /^[나났난날남]/.test(tokens[verb].text);
    return !done || (!wind && !modifiesNext(tokens[verb].text));
  }
  return false;
}
/** 사귄대, 싸웠대, 헤어졌어: a word that tells what two people do with each other. */
export const doneWithSomeone = (text: string) => WITH_SOMEONE.some((stem) => matchVerb(text, stem));
/** 로하랑은 초등학교 때부터 친구예요, 채율이랑 사이가 안 좋아요: what two people are to each other, said of them both. */
const FRIENDS_WITH =
  /^(?:(?:친구|절친|베프|단짝|동창|동기|커플|연인|남매|자매|형제)(?:예요|이에요|야|이야|였어요|이었어요|였어|이었어|임|였음|이었음|인데|입니다|였는데|이었는데|사이)|사이(?:가|는|도|예요|였어요|였는데))$/;
/** 저를, 나한테, 저희에게는, 저보고: the speaker as the one something is done or said to. */
const ME = /^(?:저|나|우리|저희)(를|한테서?|에게서?|께|보고|더러)(?:는|도|만)?$/;
/** 어느 날, 다음 날, 그 날: before these 날 is a day, not "나를". */
const DAY_LEAD = new Set("어느 그 이 저 다음 그다음 다다음 첫 전 그전 지난 오는 같은 그런 어떤 한 매 며칠 몇 이튿 요전 훗".split(" "));
/** 기한 내, 3일 내, 이번 주 내: after a span 내 is "within", not "my". */
const SPAN_BEFORE = /(?:기한|기간|시간|시일|범위|한도|주일|개월|\d(?:일|주|달|년|분|초)|[주달년월]|며칠|이틀|사흘|하루)$/;
/** 알려 주세요, 연락 바랍니다: asked of the listener, so the one who would do it is not in the sentence. */
const REQUEST = /(?:주세요|주십시오|줘요?|주실래요|줄래요?|주시겠어요|주시길|주시기|바랍니다|바라요|부탁(?:드려요|드립니다|해요|합니다))$/;
/** Acts one person does to or with another, from the concept lexicon. */
const PERSON_ACT: ReadonlySet<Concept> = new Set<Concept>(["physical", "touch", "threat", "insult", "rumor", "exclude", "coerce", "take", "borrow", "repay", "contact", "speech"]);
/**
 * 결혼했대, 퇴사하면서, 또 결석함, 삐졌어, 째려봄: what only a person does, which a firm, a crowd, a thing or the weather never
 * does (they may apologize, insist, cry or block as well). A word of the dictionary that does it in its own clause may be a name.
 */
const HUMAN_VERB = (
  "결혼하 이혼하 재혼하 약혼하 파혼하 퇴사하 입사하 이직하 취직하 취업하 결석하 무단결석하 지각하 조퇴하 결근하 가출하 자퇴하 휴학하 복학하 " +
  "전학가 전학갔 전학오 전학왔 등교하 하교하 출근하 퇴근하 고자질하 이간질하 뒷담하 뒷담화하 험담하 거짓말하 삐지 삐졌 토라지 토라졌 " +
  "째려보 째려봤 노려보 노려봤 짜증내 짜증냈 화내 화냈 질투하 집착하 잔소리하 참견하 사귀 사겼 꼬시 꼬셨 반말하"
).split(" ");
/** 자리를 맡아 줬어요, 저를 태워다 줬어요, 대신 갚아 주셨어요: a favour done for someone. Not 비가 와 줬어요, 약이 도와줬어요, 앱이 알려 줬어요. */
const FAVOUR = "맡아 빌려 챙겨 데려다 데려가 태워 태워다 바꿔 사다 말려 일으켜 안아 달래 갚아 대신해 들어다 업어 끓여 골라 돌봐 가르쳐 알아봐 읽어 설명해 감싸 막아 거들어 건네 연락해 확인해 위로해 응원해 축하해 찾아다 씻겨 먹여 재워 부축해 대신내".split(" ");
const GAVE = /^(?:주(?:었|셨|시|고|는|면|기|지|려|길|더)|줘|줬|줌|준|줄|드렸|드려|드린|드림)/;
const favourAt = (tokens: Eojeol[], index: number) => (FAVOUR.includes(tokens[index].text) && GAVE.test(tokens[index + 1]?.text ?? "")) || FAVOUR.some((done) => tokens[index].text.startsWith(done) && GAVE.test(tokens[index].text.slice(done.length)));
/**
 * 보람 오늘 지각, 슬기 또 결석: of those, the noun that ends a chat message or a line of a record with its 하다 left out.
 * Not 결혼 or 이혼, which a noun before them makes a kind of (연애 결혼, 협의 이혼).
 */
const HUMAN_NOUN = new Set(
  "지각 결석 무단결석 조퇴 결근 무단결근 가출 자퇴 휴학 복학 전학 등교 하교 출근 퇴근 퇴사 입사 이직 땡땡이 고자질 이간질 뒷담 뒷담화 험담 거짓말".split(" "),
);
/**
 * 로하 접속 중, 해솔 통화 중이었음, 그 시간에 채율 운전 중이었는데: what someone is in the middle of, said with 중 after
 * the noun. Not 배송 중, 공사 중 or 점검 중, which a parcel, a road or a server is in.
 */
const ONGOING_STATE = new Set(
  "접속 통화 운전 샤워 출장 휴가 외출 잠수 잠적 탈주 야근 근무 알바 연애 식사 퇴근 출근 등교 하교 공부 게임 가출 외박 입원 복무 군복무 육아 휴직 육아휴직 병가".split(" "),
);
export const ongoingAt = (tokens: Eojeol[], index: number) =>
  !!tokens[index] && !tokens[index].josa && ONGOING_STATE.has(tokens[index].text) && /^중(?:$|이|인|임|일|에|[.!?~ㅋㅎ;])/.test(tokens[index + 1]?.text ?? "");
/** More that only a person does. */
const PERSON_VERB = (
  "불러 불렀 알 모르 몰라 몰랐 웃 울 말리 사과하 거짓말하 결근하 지각하 조퇴하 귀가하 등교하 하교하 출근하 퇴근하 도망가 도망치 따라오 따라가 찾아오 나가 떠나 기다리 속이 숨기 엎 쏟 어기 우기 따지 화내 짜증내 삐지 토라지 째려보 노려보 쳐다보 " +
  // 채율 오늘도 결석함, 로하가 가출했대요: missing school or home, as only a person does.
  "결석하 무단결석하 가출하 자퇴하 휴학하 전학가 전학오 땡땡이치 " +
  // 로하가 선생님한테 일렀어요, 고자질했어요, 뒷담을 했어요: telling on someone and talking behind their back; 로하가
  // 그랬어요: did or said so.
  "일렀 일러바치 고자질하 이간질하 험담하 뒷담하 뒷담화하 비웃 그랬 " +
  // 금순이 혼자 도맡아 하는데, 서율 3개월 일했는데: taking on the whole of the work, and working a job.
  "도맡 일하 일했 근무하 근무했 알바하 알바했 야근하 야근했 " +
  // 로하가 잘못했어요, 실수했어요, 반성하고 있어요.
  "잘못하 실수하 반성하 " +
  // 채율이 요즘 왜 저래, 로하가 또 저러네: how someone behaves.
  "저래 저러 저랬 저럼 " +
  // 하랑이 신고했어요, 로하가 저를 차단했어요: what is done about someone, done by a person.
  "신고하 고소하 고발하 차단하 스토킹하 미행하 배신하 용서하 설득하 혼내 꾸짖 위로하 도와주 데려가 데려오 말리 속이 감싸 편들 " +
  // 나루가 단톡에 나 초대해 놓고: asking someone in.
  "초대하 초대했 초대함 " +
  // 로하가 제 스토리를 캡처해서 돌렸대요, 사진을 퍼뜨렸어요, 저를 저격했어요: what is done with what someone posted.
  "캡처하 캡쳐하 유포하 퍼뜨리 퍼트리 뿌리 저격하 게시하 퍼나르 도용하 사칭하 태그하 박제하 합성하 " +
  // 로하가 게임에서 트롤해요, 해솔이 패작했어요: spoiling a game on purpose, as only a player does.
  "트롤하 트롤링하 패작하 탈주하 " +
  // 로하가 제 비밀번호를 알아내서, 찾아내서: finding out what someone hid.
  "알아내 알아냈 찾아내 찾아냈 " +
  // 로하가 저를 그 일에 끌어들였어요, 싸우라고 부추겼어요, 저를 감시했어요: drawing in, egging on and watching someone.
  "끌어들이 꼬드기 꼬시 부추기 선동하 감시하 부축하 업어주 " +
  // 로하 진짜 너무해, 로하가 착해요, 채율이는 친절해요: how someone treats others, said of a person. 해솔 진짜 웃김: funny,
  // or past belief.
  "너무하 착하 친절하 다정하 상냥하 무례하 뻔뻔하 못되 못됐 싸가지없 예의없 웃기 웃겨 웃겼 " +
  // 해솔이 결혼할 때, 로하가 이혼했대요: marrying and parting, as only people do. 로하가 수업 때 자꾸 떠들어요.
  "결혼하 이혼하 약혼하 재혼하 떠들 떠드 " +
  // 로하가 단톡에서 저를 강퇴시켰어요, 쫓아냈어요; 로하가 시키는 대로: putting someone out, and telling them what to do.
  "강퇴시키 강퇴하 쫓아내 쫓아냈 내쫓 시키 시켜 시켰 " +
  // 로하들이 나 둘러쌈, 해솔 무리가 저를 에워쌌어요: closing round someone, as a gang does.
  "둘러싸 둘러쌌 둘러쌈 에워싸 에워쌌 에워쌈 " +
  // 삼촌이 명절마다 잔소리해요, 반찬 투정해요, 징징대요: nagging and whining. 윗집이 밤마다 쿵쿵거려요: the noise
  // neighbours make.
  "잔소리하 투정하 징징대 징징거리 보채 쿵쿵거리 쿵쿵대 쿵쾅거리 쿵쾅대 " +
  // 로하만 혼났어요, 해솔이 벌받았대요, 로하가 다쳤어요: being scolded, punished or hurt, as only a person is.
  "혼나 혼났 혼날 야단맞 꾸중듣 꾸중들 벌받 벌서 벌섰 상처받 다치 다쳤 " +
  // 로하 잘 지내?, 해솔이랑 잘 지냈어요: how someone gets on.
  "지내 지냈 " +
  // 로하가 많이 힘들어해요, 해솔이 무서워했어요: how someone else feels, which 하다 on a word of feeling tells of a person.
  // Not 좋아하 or 싫어하: a firm or a cat likes and dislikes as well.
  "힘들어하 무서워하 두려워하 속상해하 서운해하 섭섭해하 억울해하 우울해하 괴로워하 슬퍼하 서러워하 기뻐하 즐거워하 행복해하 " +
  "부끄러워하 창피해하 민망해하 어색해하 귀찮아하 미안해하 고마워하 아파하 외로워하 불안해하 답답해하 아쉬워하 부러워하 그리워하 " +
  "당황하 긴장하 실망하 후회하 걱정하 고민하 " +
  // 선생님이 로하만 편애해요, 해솔이만 예뻐해요, 로하를 차별해요: favouring someone, or setting them apart.
  "편애하 예뻐하 귀여워하 차별하 구박하 갈구 갈궈 갈궜 " +
  // 팀장님이 로하만 칭찬해요, 해솔이만 미워해요, 로하가 칭찬받았어요: praising someone or holding them dear or in
  // contempt, and being praised.
  "칭찬하 칭찬받 칭찬듣 칭찬들 미워하 존경하 원망하 격려하 " +
  // 이든 은근 집착 심함, 로하가 저를 질투해요, 해솔이 자꾸 참견해요: holding on to, envying and meddling with someone.
  "집착하 질투하 참견하 간섭하 " +
  // 로하가 졸업했어요, 해솔이 퇴사했대요, 로하 단톡 탈퇴함: starting and leaving a school, a firm or a group.
  "졸업하 입학하 입사하 퇴사하 탈퇴하 " +
  // 로하 손절함, 로하 나 언팔함, 해솔이 친삭했어, 해솔이 우리 애 머리를 잡아당긴대요, 팔을 꼬집었어요: cutting someone off,
  // unfollowing or unfriending them, and pulling or pinching them.
  "손절하 언팔하 언팔로우하 친삭하 친구삭제하 블락하 잡아당기 꼬집 " +
  // 로하 숙제 안 함, 해솔 대답도 안 함, 로하 청소 안 하고 감: the work and the manners only a person has to see to.
  "숙제하 과제하 대답하 인사하 청소하 공부하 설거지하 빨래하 " +
  // 상현 이번에도 불참, 하은 등교 거부, 태현 술 강요, 현우 읽씹, 예진 망봄: staying away, refusing, pressing others,
  // leaving a message unanswered and keeping watch, as a record notes them.
  "불참하 거부하 강요하 외박하 잠적하 폭언하 막말하 반말하 욕설하 읽씹하 망보 " +
  // 로하 내 책 찢음, 해솔 필통 부숨, 로하 숙제 베낌: spoiling or copying what someone has.
  "찢 부수 부숴 부쉈 망가뜨리 망가트리 낙서하 훼손하 베끼 베껴 베꼈 지져 지졌 박살내 박살냈 " +
  // 로하는 사실을 인정했습니다, 해솔이 혐의를 부인하고 있어요, 로하가 학폭위에 회부됐어요: owning up to what one did or
  // denying it, as a report tells of the other side. A firm or a court does so too, but those are words.
  "인정하 부인하 시인하 자백하 번복하 진술하 해명하 변명하 발뺌하 잡아떼 회부되 회부됐"
).split(" ");
/**
 * 차단당함, 박제당했대, 신고당해서: what a person does to another (차단하다, 박제하다) undergone, with 당하다 on the noun, by the
 * one 이/가 marks. Not 해킹당했어요 or 도난당했어요: what is done to a thing or an account.
 */
const SUFFERED = /^([가-힣]{2,3})당(?:하|해|했|함|한|할|합)/;
export const suffered = (text: string) => {
  const noun = SUFFERED.exec(text)?.[1];
  return !!noun && (PERSON_VERB.includes(noun + "하") || VERB_ON_PERSON.includes(noun + "하"));
};
/** 땡땡이, 맞장구, 미착용: nouns of what someone did that a record writes alone, whose verb is not 하다 or is none. */
const RECORD_ACT = new Set("땡땡이 농땡이 맞장구 안읽씹 미착용 미제출 미납 미참석 무단외출 무단이탈 무단조퇴 무단결근 음주운전 무면허운전 허세 오지랖 생색".split(" "));
/** 결석, 지각, 탈퇴: the noun of what a person does, its 하다 left out. */
export const actNoun = (text: string) =>
  RECORD_ACT.has(text) || PERSON_VERB.some((stem) => stem.length > 2 && stem.endsWith("하") && text === stem.slice(0, -1));
/** 단톡방에, 인스타에, 스토리에: where people post. */
const POSTED_ON = new Set(
  "단톡 단톡방 톡방 카톡방 반톡 단체방 단체톡 단체톡방 채팅방 오픈채팅 오픈톡 인스타 인스타그램 스토리 피드 페북 페이스북 트위터 틱톡 유튜브 블로그 카페 커뮤니티 게시판 에타 에브리타임 디스코드 디코 밴드 카스 부계 본계 계정".split(" "),
);
/** 단톡방에 올렸어요, 인스타에 사진을 올렸대요: posted where people read it, as only a person does. Not 가격을 올렸어요. */
/** 아이디까지 바꾼, 프사 바꿈, 닉네임을 바꿨어요: changing what one goes by online, as only a person does. */
const ACCOUNT_THING = new Set("아이디 프사 프로필 닉네임 닉 상메 상태메시지 대화명 계정 방제 배사 비번 비밀번호 전화번호 폰번호".split(" "));
function changedAccount(tokens: Eojeol[], at: number): boolean {
  if (!/^바(?:꾸|꿔|꿨|꿈|꾼|꿀)/.test(tokens[at].text)) return false;
  for (let index = at - 1; index >= Math.max(0, at - 2); index--) if (ACCOUNT_THING.has(tokens[index].stem)) return true;
  return false;
}
function posted(tokens: Eojeol[], at: number): boolean {
  if (!/^올(?:리|려|렸|림|린|릴)/.test(tokens[at].text)) return false;
  for (let index = at - 1; index >= Math.max(0, at - 4); index--) if (POSTED_ON.has(tokens[index].stem) && /^에/.test(tokens[index].josa)) return true;
  return false;
}
/** Acts whose object is a person, not a thing: 유하를 말렸어요, 루아를 놀렸어요. Not 돈을 빼앗았어요 or 문자를 보냈어요. */
const ACT_ON_PERSON: ReadonlySet<Concept> = new Set<Concept>(["physical", "touch", "threat", "insult", "exclude"]);
const VERB_ON_PERSON = (
  "불러 불렀 말리 속이 기다리 따라가 따라오 따라다니 쫓아가 쫓아오 쫓아다니 찾아가 째려보 노려보 쳐다보 만나 괴롭히 달래 위로하 혼내 꾸짖 칭찬하 도와주 데려가 데려오 데리 설득하 초대하 미워하 " +
  // 로하를 차단했어요, 신고했어요, 고소했어요: what is done about someone who did harm. A thing is blocked or reported too
  // (번호를 차단했어요, 글을 신고했어요), but those are words; a word no list has that looks like a name is read as a guess.
  "차단하 신고하 고소하 고발하 감싸 무시하 스토킹하 미행하 배신하 편들 용서하 " +
  // 미르를 의심하는데, 가을이를 피해 다녀요, 로하를 따돌렸어요.
  "의심하 의심했 피하 피해 피했 따돌리 따돌렸 " +
  // 로하를 끌어들였어요, 부추겼어요, 감시했어요, 부축했어요.
  "끌어들이 꼬드기 꼬시 부추기 감시하 부축하 " +
  // 복도에서 로하를 마주쳤어요: running into someone. 눈이 마주쳤어요 is the eyes, as the subject.
  "마주치 " +
  // 선생님이 로하를 편애해요, 예뻐해요, 차별해요, 구박해요, 갈궈요: favouring someone, or picking on them.
  "편애하 예뻐하 귀여워하 차별하 구박하 갈구 갈궈 갈궜 야단치 " +
  // 로하를 원망해요, 질투해요, 존경해요, 깨웠어요, 격려했어요: what is felt for someone, or done to them.
  "원망하 질투하 존경하 깨우 깨워 깨웠 격려하 " +
  // 로하를 탈퇴시켰어요, 해솔이를 전학시켰대요, 왕따시켰어요: making someone leave, or be shut out.
  "탈퇴시키 강퇴시키 퇴학시키 전학시키 정학시키 자퇴시키 해고시키 퇴사시키 왕따시키 퇴장시키 퇴출시키 " +
  // 로하를 처벌해 주세요, 해솔이를 징계했대요, 로하를 분리해 주세요: what a school, a court or the police are asked to do
  // to someone who did harm. 음주운전을 처벌해요, 쓰레기를 분리해요: those are words.
  "처벌하 징계하 엄벌하 구속하 체포하 선처하 격리하 훈계하 분리하"
).split(" ");
/**
 * 나오라고 했어요, 그만하라고 소리쳤어요, 같이 가자고 했어요: an order or a suggestion, then said. It has no subject of its
 * own, so whoever 이/가 marks before it is the one who says it. Not 제보가 들어왔다고 했어요 or 범인이 민수라고 했어요,
 * where the subject may stand in what was said; nor 사기라고, 거지라고, where a noun takes the quoting copula.
 */
const ORDER = /^(.+?)(?:으?라고|자고)$/;
const SAYING_NEXT =
  /^(?:했|하더|하던|하셨|하시|하길래|하니까|하자|하면서|하며|해서|해요|한다|함|말했|말하|말씀|그랬|그러더|그러길래|그러면서|소리|외치|외쳤|물었|따졌|대답|답했|중얼|속삭|쏘아|협박|윽박|명령|지시|시켰|강요|졸라|졸랐|조르|조름|조른|보채|보챘|떼쓰|떼썼|우기|우겼|우겨|난리)/;
/** 같이 가자고 계속 졸라, 그만하라고 막 소리쳤어요: how often or how hard, between the order and its saying. */
const HOW_SAID = /^(?:계속|자꾸|막|또|맨날|계속해서|엄청|진짜|되게|매일|하루종일|매번|자꾸만|끝까지|며칠째)$/;
/**
 * 헤어지자니까, 그만하재요, 만나쟀어요, 나오라니까: an order or a suggestion and its saying in one word (헤어지자고 하니까,
 * 그만하자고 해요), with no subject of its own either.
 */
const ORDER_SAID = /^(.+?)(?:자니까|자니깐|자길래|자더니|자면서|자며|재요|재|쟀어요|쟀어|쟀대요|으?라니까|으?라니깐|으?라길래|으?라더니)$/;
/** 헤어지, 그만하, 나오: the stem an order or a suggestion is made of. */
const orderedVerb = (verb: string) =>
  (isVerbStem(verb) && !(verb.length === 2 && isDictionaryWord(verb))) || (verb.length > 1 && /[하달]$/.test(verb)) ||
  // 헤어지자고, 도망가자고: a stem of three syllables the lists of what people do have.
  (verb.length > 2 && (WITH_SOMEONE.includes(verb) || PERSON_VERB.includes(verb)));
/** 그만하재요, 헤어지자니까: the order and its saying in the one word. */
const orderSaid = (text: string) => {
  const verb = ORDER_SAID.exec(text.replace(/[?!.~]+$/, ""))?.[1];
  return !!verb && orderedVerb(verb);
};
function ordered(tokens: Eojeol[], index: number): boolean {
  const text = tokens[index].text.replace(/[?!.~]+$/, "");
  if (orderSaid(text)) return true;
  const verb = ORDER.exec(text)?.[1];
  const next = tokens[index + 1] && HOW_SAID.test(tokens[index + 1].text) ? tokens[index + 2] : tokens[index + 1];
  if (!verb || !next || !SAYING_NEXT.test(next.text)) return false;
  return orderedVerb(verb);
}
/** 못 봤다고 했어요, 온다고 그랬어요, 로하는 뭐래?: someone is quoted. */
const QUOTING = /(?:[다라냐]고|[가-힣]자고|[다라]며|[다라]면서|[다라]길래|[다라]더니|대요|뭐래요?|뭐라(?:는|던)데요?|[가-힣]달래요?|[가-힣]달랬어요?)[?!.~]*$/;
/**
 * 빌려달래요, 사 달랬어요, 보내 달라고 했어요: what someone asks to be done for them. Whoever 이/가 marks is the one who asks,
 * not someone in what is asked. Alone 달래요 is soothing (아이를 달래요), and 진달래요 is a flower: the request follows a verb
 * ending in 아/어.
 */
const ASKED = /^달(?:라고|라며|라면서|래요?|랬어요?|래서|랬대요?|랬다)[?!.~]*$/;
const askedFor = (token: Eojeol, previous: Eojeol | undefined) => {
  const attached = /([가-힣])(달[라래랬].*)$/.exec(token.text);
  const [verb, rest] = attached ? [attached[1], attached[2]] : previous && !previous.josa ? [previous.text[previous.text.length - 1], token.text] : ["", ""];
  if (!verb || !ASKED.test(rest)) return false;
  const last = decompose(verb);
  return !!last && !last.final && "ㅏㅓㅕㅐㅘㅝ".includes(last.vowel);
};
/**
 * 출근 안 함, 지각 했어요, 결근 안 했대요: a noun of what a person does and 하다 written apart, with 안 or 못 between or
 * not. The 하다 tells the act.
 */
const DOES_APART = /^(?:하|해|했|함|한|할|합)/;
/** 또, 계속, 좀: what may stand between the noun of an idiom and its verb (사고 또 침, 고집 계속 부림, 시치미 뚝 뗌, 편 좀 들어줘). */
const IDIOM_GAP = /^(?:또|또또|계속|자꾸|맨날|진짜|막|다시|그냥|아직도|아직|끝까지|일부러|결국|매번|자꾸만|계속해서|뚝|좀)$/;
/** 잠수 탐, 사고 또 침, 바람 안 피움, 고집 계속 부림: the noun of an idiom, past the adverbs and the denial before the verb. */
function idiomBefore(tokens: Eojeol[], at: number): boolean {
  for (let k = at - 1; k >= 0 && at - k <= 3; k--) {
    if (idiomApart(tokens[k].text, tokens[at].text)) return true;
    if (tokens[k].josa || !(IDIOM_GAP.test(tokens[k].text) || /^(?:안|못)$/.test(tokens[k].text))) break;
  }
  return false;
}
function doneApart(tokens: Eojeol[], at: number): boolean {
  if (idiomBefore(tokens, at)) return true;
  const going = goneFor(tokens[at].text);
  // 민수 하고 is "with 민수", but 청소 안 하고 the verb, denied.
  const denied = /^(?:안|못)$/.test(tokens[at - 1]?.text ?? "");
  if ((!DOES_APART.test(tokens[at].text) && !going) || (/^(?:하고|한테)/.test(tokens[at].text) && !denied)) return false;
  let before = at - 1;
  if (before >= 0 && /^(?:안|못)$/.test(tokens[before].text)) before--;
  // 설거지 또 안 함, 숙제 계속 안 해요: an adverb or two between the noun and its 하다 as well.
  for (let gap = 0; gap < 2 && before > 0 && !going && !tokens[before].josa && IDIOM_GAP.test(tokens[before].text); gap++) before--;
  const noun = tokens[before];
  if (!noun) return false;
  // 사과 안 함 (cut as 사 + 과), 사과를 안 했어, 지각도 안 해요: the noun of a verb with 하다, as written.
  const word = noun.text.replace(/(?<=[가-힣])(?:을|를|도|은|는|만)$/, "");
  if (going) return GONE_FOR.has(word);
  return PERSON_VERB.some((stem) => stem.endsWith("하") && stem.length > 1 && word === stem.slice(0, -1));
}
/** 전학 감, 군대 갔어, 유학 가요, 출장 옴: going off to another school, the army, abroad or on work, as only people do. */
const GONE_FOR = new Set("전학 유학 군대 입대 출장 연수 파견".split(" "));
/**
 * 감, 갔어, 가요, 가서, 옴, 왔어: going or coming, written apart from the noun of what for. 전학 오고 나서, 전학 간 뒤로,
 * 유학 가더니: and going on into what came after.
 */
const goneFor = (text: string) =>
  /^(?:감|갔|가요?$|가서|가려|간대|갈|와요?$|옴$|왔|와서|온대|가고$|오고$|간$|온$|가더니|오더니|가자마자|오자마자|간지|온지|가기$|오기$)/.test(text);
/** 착함, 너무해, 반성했어: a word that tells what only a person does, or how they treat others. */
export const doneByPerson = (text: string) => PERSON_VERB.some((stem) => matchVerb(text, stem));
/**
 * 해솔 반성 안 함, 태이 연락 됨?, 로하 폭행 당함: after a bare word that opens a message, a noun of what a person does
 * and its 하다, 되다 or 당하다 written apart, with 안 or 못 between or not. The noun makes no one word with the word
 * before it then: the two are who and what they did.
 */
export function actWrittenApart(tokens: Eojeol[], at: number): boolean {
  const noun = tokens[at];
  if (!noun) return false;
  // 로하 사고 또 침, 해솔 잠수 또 탐, 로하 고집 계속 부림: an adverb between the noun of an idiom and its verb.
  for (let k = at + 1; k <= at + 3 && tokens[k + 1] && IDIOM_GAP.test(tokens[k].text); k++) {
    const done = /^(?:안|못)$/.test(tokens[k + 1].text) ? tokens[k + 2]?.text ?? "" : tokens[k + 1].text;
    if (idiomApart(noun.text, done)) return true;
  }
  let verb = at + 1;
  // 해솔 설거지 또 안 함, 로하 숙제 계속 안 해: an adverb or two between the noun and its 하다.
  for (let gap = 0; gap < 2 && tokens[verb + 1] && !tokens[verb].josa && IDIOM_GAP.test(tokens[verb].text); gap++) verb++;
  if (/^(?:안|못)$/.test(tokens[verb]?.text ?? "")) verb++;
  const done = tokens[verb]?.text ?? "";
  // 로하 전학 감, 해솔 군대 갔어: going off for something, written apart. 로하 잠수 탐, 해솔 사고 침: a doing of a noun and
  // a verb other than 하다.
  if (goneFor(done) && GONE_FOR.has(noun.text.replace(/(?<=[가-힣])(?:도|은|는|만)$/, ""))) return true;
  if (idiomApart(noun.text, done)) return true;
  // 민수 하고 is "with 민수", but 청소 안 하고 the verb, denied.
  if (!/^(?:하|해|했|함|한|할|합|되|돼|됐|됨|된|될|당하|당해|당했|당함|당한)/.test(done) || (/^(?:하고|한테)/.test(done) && verb === at + 1)) return false;
  // 사과 안 함 is cut as 사 + 과: the noun as written, but for 도, 은, 는 or 만 on it.
  const word = noun.text.replace(/(?<=[가-힣])(?:도|은|는|만)$/, "");
  return (
    PERSON_VERB.some((stem) => stem.endsWith("하") && stem.length > 1 && word === stem.slice(0, -1)) ||
    [...conceptCounts([word], [word]).keys()].some((concept) => PERSON_ACT.has(concept))
  );
}
/** 사진을, 디엠으로, 욕을: what people send each other, or how. */
const MESSAGE = /^(?:사진|문자|메시지|메세지|카톡|톡|디엠|DM|dm|욕|협박|링크|쪽지|편지|영상|동영상|짤|음성|이모티콘|선물)(?:을|를|로|으로)?$/;
/** 지오가 디엠으로 이상한 사진을 보냈어요: something sent to someone as a message, a few words before 보내다. */
function messaged(tokens: Eojeol[], at: number): boolean {
  if (!/^보(?:내|냈|냄)/.test(tokens[at].text)) return false;
  for (let index = at - 1; index >= Math.max(0, at - 4); index--) if (MESSAGE.test(tokens[index].text)) return true;
  return false;
}
/** 하엘 선 넘었음, 로하가 선을 넘었어요: crossed the line, as a person does. */
const crossedLine = (tokens: Eojeol[], at: number) => /^넘(?:었|어|음|네|는|은)/.test(tokens[at].text) && /^선(?:을|도)?$/.test(tokens[at - 1]?.text ?? "");
/** 로하가 그랬대, 안 왔대요: what someone said they did, a past tense told on (-었대). */
/**
 * 로하가 그러는데 내일 시험이래, 채율이가 그러더라: 그러다 as "to say so", before what was said or after it. Not 그래서 or
 * 그러니까, which only join what follows, nor 그래, which answers.
 */
const SAID_SO = /^(?:그러(?:는데|던데|더라|더라고|더라구|길래|더니|면서|대|네)|그랬(?:는데|어|어요|대|대요|다|다고|잖아|잖아요|음))[?!.~]*$/;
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
type Candidate = { name: string; linked: boolean; worded: boolean; initials?: boolean; plural?: boolean; among?: boolean };

/** Syllables no given name ends with: what is left of an ending or a particle (했으나, 일들을, 말에는, 먹어도, 하다가). */
const NOT_A_NAME_END = new Set(Array.from("으고며면게네던요죠냐에을를들께엔겐걸건뿐씩쯤째껏어다"));
/** 한명, 두번, 몇개, 만명: a count written without its space. */
const COUNTED = /^[한두세네몇첫만천백십][명번개분잔줄달살시장대권벌쌍판끼곳회획씬짓몸표째]$/;
const CLUSTER = new Set(Array.from("ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ"));

/**
 * Can these two syllables be a given name at all? Not what is left of a verb or a count: 했으, 괜찮, 잡아, 몰라, 한명.
 * `linked`: the linking 이 follows (노을이, 가을이가), so a last 을 is the name's own and no object's particle.
 */
export function nameLike(name: string, linked = false) {
  const [first, second] = [decompose(name[0]), decompose(name[1])];
  if (!first || !second) return false;
  if (first.final === "ㅆ" || second.final === "ㅆ" || CLUSTER.has(first.final) || CLUSTER.has(second.final)) return false;
  // 바다: 다 after an open syllable that is no verb's stem is no ending (간다, 한다, 온다 are).
  const sea = name[1] === "다" && !first.final && !isVerbStem(name[0]);
  if ((NOT_A_NAME_END.has(name[1]) && !(linked && name[1] === "을") && !sea) || COUNTED.test(name)) return false;
  // 나랑, 나만, 제가: a pronoun and its particle.
  if (/^[나너저제내네니][랑도는만와를가의]$/.test(name)) return false;
  // 하든, 가든, 뭐든: after the stem of a verb or 뭐, 든 is what is left of the ending -든. 이든 and 해든 are names
  // (이든과, 해든이가): 이 is the copula's stem, and 해 is no stem.
  if (name[1] === "든" && name[0] !== "이" && (isVerbStem(name[0]) || name[0] === "뭐")) return false;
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
  // 라온들끼리만 따로 놀아, 로하이들끼리: a name, 들 and 끼리, those who go about with someone among themselves. 끼리 is
  // no particle the cutter knows (코끼리), so the word comes whole.
  const among = /^([가-힣]{2})(이?)들끼리$/.exec(stem);
  if (among && (!among[2] || hasFinal(among[1][1]))) {
    const name = among[1];
    const kind = wordClass(name, context.unlistedNames);
    if (!isCommonWord(name + among[2]) && !isDictionaryWord(name + among[2]) && !isPredicateStem(name) && /^(?:listed|known|widely|unknown)$/.test(kind) && nameLike(name, !!among[2]))
      return { name, linked: !!among[2], worded: false, plural: true, among: true };
    return null;
  }
  if (!isHangul(stem) || !josa) return null;
  // 이베이, 재평가: a particle that does not fit the syllable before it is no particle.
  if (hasFinal(stem) ? NEEDS_OPEN.test(josa) : NEEDS_FINAL.test(josa)) return null;
  if (isFullNameWord(stem)) return { name: stem, linked: false, worded: true };
  // 김하나 씨, 박유나가: a surname and a given name that ends in 나, written bare, are one name, not 김하 + 나 ("or").
  if (josa === "나" && stem.length === 2 && SURNAMES.has(stem[0]) && /^(?:listed|known|widely|wordlike|shared)$/.test(wordClass(stem[1] + "나", context.unlistedNames)))
    return null;
  // 호랑이, 고양이가, 움직이는: the whole word is a word.
  if (isCommonWord(token.text) || isDictionaryWord(token.text)) return null;
  // 이 병장은, 윤 일병이: a rank, which a surname may stand before, is no given name.
  if (RANKS.has(stem)) return null;
  let found: Candidate | null = null;
  if (stem.length === 3 && stem.endsWith("이") && hasFinal(stem[1]) && AFTER_LINK.test(josa)) {
    const name = stem.slice(0, 2);
    // 지은이가: the three syllables are a word (the one who wrote it), but the two before 이 are a name the hand list or the text has.
    const worded = isCommonWord(stem) || isDictionaryWord(stem);
    // 순옥이가, 동영이가: an entry of the dictionary nobody uses, cut from a name people bear or from what is shaped like
    // one. Not 호랑이, 공순이: words people use. Like 지은이 the sentence still has to tell what they do.
    const kind = worded && wordClass(name, context.unlistedNames);
    const bearable =
      !isCommonWord(stem) && !isEverydayWord(stem) && (kind === "known" || kind === "widely" || (kind === "unknown" && nameShape(name) >= NAME_THRESHOLDS.act));
    if (worded && !GIVEN_NAMES.has(name) && !(context.knownNames?.has(name) && !isCommonWord(name)) && !bearable) return null;
    found = { name, linked: true, worded };
  } else if (stem.length === 2) found = { name: stem, linked: false, worded: false };
  else if (PLURAL_JOSA.test(josa) && stem.endsWith("들") && (stem.length === 3 || (stem.length === 4 && stem[2] === "이" && hasFinal(stem[1])))) {
    // 로하들이 몰려와서, 해솔이들이랑: a name with 들, the person and those who go about with them. Not 사람들이 or
    // 원숭이들이: without 들 the word is a word. Only a word a list gives as a name, or none has at all.
    const one = stem.slice(0, -1), name = stem.slice(0, 2);
    const kind = wordClass(name, context.unlistedNames);
    // 맘충들이, 알바원들한테: without the linking 이, what ends as a word for a kind of person does is one, unless a hand
    // list has the name.
    const kindOfPerson = stem.length === 3 && kind !== "listed" && KIND_OF_PERSON_END.has(name[1]);
    if (!kindOfPerson && !isCommonWord(one) && !isDictionaryWord(one) && !isPredicateStem(name) && /^(?:listed|known|widely|unknown)$/.test(kind))
      found = { name, linked: stem.length === 4, worded: false, plural: true };
  }
  return found && nameLike(found.name, found.linked) ? found : null;
}
/** Last syllables of words for kinds of people: 원생, 회원, 기자, 군인, 의사, 교관, 승객, 사냥꾼, 맘충, 귀족, 반장, 미녀. */
const KIND_OF_PERSON_END = new Set(Array.from("생원자인사관객꾼충족장녀"));
/** 수니파, 시아파, 친박파: sides of a faith or a party, which no one in a class leads. */
const SECTS = new Set("수니 순니 시아 수피 친박 비박 친이 친노 비노 친문 비문 친명 비명 친윤 비윤 친한 비한".split(" "));
/** 무장단체, 극단주의, 정당: what follows the side of a faith or a party, not of someone in a class (수니파 무장단체). */
const SECT_OF = /^(?:무장|극단|원리주의|이슬람|무슬림|단체|정당|세력|반군|정권|의원|지도자|성직자|교도|신자|계열|국가|성향|정치인|민병|테러)/;
/** 파, 파가, 파로, 파랑: the side named after someone, with the particle it takes. Not 파는 or 파서: the verb 파다. */
const FACTION = /^파(?:가|도|랑|이랑|하고|와|로|를|의|만|끼리|임|야|예요|에요|였|인데|애들|들)?$/;
/** 채율이패, 로하패가, 해솔이패랑: the gang named after someone, with the particle it takes. Not 감사패 or 공로패: words. */
const GANG = /^(이?)패(?:가|도|랑|이랑|하고|와|를|의|만|끼리|는|한테|한테서|에게|임|야|예요|에요|였|인데|애들|들|들이|들한테)?$/;
/** 1위, 2등, 꼴찌: a place in a ranking, which a list of people may give before each of them. */
const RANK = /^(?:\d{1,2}(?:위|등)|일등|이등|삼등|꼴찌|꼴등)$/;
/** >, →, >>: what stands between the words of a list in order (로하 > 해솔 > 나머지). */
const ORDERED = /^\s*(?:>{1,2}|<{1,2}|→|->|=>|＞|》)\s*$/;
/** The particles a name with 들 takes in a sentence about what they did or what was done to them. */
const PLURAL_JOSA = /^(?:이|은|을|과|이랑|하고|한테|한테서|에게|에게서|도|만|까지|의|처럼|보다|이나|이랑은|이랑도|한테는|한테도|에게는|이고)$/;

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
  (
    "그래서 그러면 그러니까 그런데 그렇지만 그리고 그러다가 그러더니 그러면서 그러고 그러자 그래도 그러나 하지만 그렇다면 그러므로 따라서 혼자서 아니면 왜냐하면 " +
    // 슬기가 짜고 일을 떠넘겼어요: in collusion, said of how the deed after it was done.
    "짜고 짜서 짜가지고 짜갖고 " +
    // 필통을 내다 버렸어요, 갖다가 놨어요: carrying a thing out or over, done by the same hand as the deed right after it.
    "내다 내다가 갖다가 가져다가"
  ).split(" "),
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
  // 한결 나아짐, 요즘 좀 편해짐: becoming so, a chat message ends on.
  if (!josa && BECAME.test(text)) return true;
  // 친구하고, 학교에서는: with a case particle a word is an argument. 타다가 is a verb the tokenizer cuts as 타다 + 가; 바다가 is the sea.
  if (role && !looksVerbal(stem) && !(text.endsWith("다가") && !isCommonWord(stem) && !isDictionaryWord(stem))) return false;
  if (isVerbalWord(text)) return true;
  // 라인이 멈추자 내 팔을 꼬집었다: what came first, and another does what comes next. Not 여자, 의자 or 피해자.
  if (!josa && text.length > 2 && text.endsWith("자") && isVerbStem(text.slice(0, -1))) return true;
  return !josa && joinsClauses(text);
}
/** 나아짐, 편해짐, 심해짐, 멀어짐: -아지다 or -어지다 in the noun form a chat message ends on. */
const BECAME = /^[가-힣]+[아어여해워와져쳐켜펴혀뻐퍼떠써꺼버러라]짐$/;
/** 맞을 때마다, 없을 동안에, 화난 바람에: a time or a cause that the verb right before it describes. */
const WHEN_AFTER = /^(?:때|때마다|때는|때도|때에|때엔|때부터|때까지|때면|때만|적에|적엔|적마다|동안에|동안은|동안만|동안도|바람에|김에|탓에|덕분에|도중에|찰나에|무렵|무렵에|즈음|즈음에)$/;
/**
 * 현석이 시재가 안 맞을 때마다 나한테 떠넘겨: a verb before such a noun ends a clause of its own, whose subject need not
 * be the one who does what follows. Not 점심 때, 주말 때마다: a noun before 때.
 */
function beforeWhen(tokens: Eojeol[], index: number): boolean {
  const token = tokens[index], next = tokens[index + 1];
  if (!next || !(WHEN_AFTER.test(next.text) || (next.text === "동안" && !token.josa))) return false;
  if (!isHangul(token.stem) || PRONOUNS.has(token.stem) || FIRST_PERSON.has(token.stem)) return false;
  if (!token.josa)
    return isVerbalWord(token.text) || (decompose(token.text[token.text.length - 1])?.final === "ㄹ" && !isCommonWord(token.text) && !isDictionaryWord(token.text));
  return /^(?:을|은|는)$/.test(token.josa) && (token.stem.length === 1 || isVerbalWord(token.stem));
}
/** After these endings the one who acts usually stays the same: 달려와서 밀쳤어요, 웃으며 지나갔어요, 타다가 넘어졌어요. */
const SEQUEL = /(?:서|고|며|다가|더니)$/;
/** 튐, 날랐어, 사라짐, 증발함: going off with something, right after 들고 or 챙겨서 (a thing alone only disappears). */
export const RAN_OFF = /^(?:튀었|튀어|튀|튐|튄|날랐|날라|날름|사라지|사라졌|사라짐|사라진|증발|잠적|잠수)/;
/** 들고, 챙겨서, 가지고: carrying something along. */
export const CARRYING = /^(?:들고|챙겨서|챙겨|가지고|갖고)$/;
/** 패물함을 통째로 들고 갔다, 통장 챙겨서 나갔어요: taking something away with one. */
const TOOK_AWAY = /^(?:갔|가버|가져갔|나갔|나가버|도망|달아났|달아나|달아남)/;
/** 곗돈 들고 튐, 회비 챙겨서 사라짐, 패물함을 들고 갔다: what only a person does with what they carry off. */
const carriedOff = (tokens: Eojeol[], index: number) =>
  index > 0 && CARRYING.test(tokens[index - 1].text) && (RAN_OFF.test(tokens[index].text) || TOOK_AWAY.test(tokens[index].text));
/** 때린, 숨긴, 괴롭히던, 때리는: a verb in front of the noun it describes. */
const describes = (text: string) => /[는던]$/.test(text) || decompose(text[text.length - 1])?.final === "ㄴ";

type Act = { did: boolean; said: boolean; ordered: boolean; to: boolean; moved: boolean; human: boolean; humanNoun: boolean };
/** How the speaker stands in a clause as the one something is done to: 저를 · 저한테 · 제 (가방을). */
type Target = "object" | "dative" | "mine" | null;
type Facts = {
  /** Which words tell of something only a person does (`did`), of something said (`said`), or of something done to a person (`to`). */
  acts: Act[];
  /** The words that end a clause. */
  closes: boolean[];
  /** …of those, the ones that end a clause of when (맞을 때마다, 없을 동안). */
  when: boolean[];
  target: Target[];
  /** 저는, 제가, 저희한테: the speaker, as more than a bare word. */
  first: boolean[];
  /** For each place, the next word at or after it that tells of something two people do with each other. */
  nextTogether: Int32Array;
};
const FACTS = new WeakMap<Eojeol[], Facts>();
/** 웃음, 울음: a verb of one syllable that closes, and the 음 that makes a chat message of it. */
const CHAT_NOUN = /^[가-힣]음$/;
/** ㅋㅋ, ㅠㅠ, 😤: what may follow the last word of a message. */
const AFTER_LAST = /^(?:[ㄱ-ㅎㅏ-ㅣ]+|[\p{Extended_Pictographic}\u200d\ufe0f]+)$/u;
/** 시간, 일정, 자료: the time, the place or the papers of an act, said after the noun of the act (회의 시간, 면담 일정). */
/** 처분, 징계, 벌점: what a school, a firm or a court gives someone who did harm, which they then 받다. */
const SANCTIONED = new Set(
  "처분 징계 처벌 벌점 벌 경고 퇴학 정학 출석정지 강제전학 전학처분 사회봉사 교내봉사 특별교육 접근금지 서면사과 실형 집행유예 벌금 과태료 감봉 정직 견책 해고".split(" "),
);
/** 악플, 댓글: what only a person writes under what others post. */
const COMMENTS = new Set("악플 악성댓글 댓글 답글 덧글 비방글 비방댓글 저격글 폭로글 뒷담글 욕글 욕댓 욕댓글 선플".split(" "));
/**
 * 로하가 악플을 달았어요, 해솔이 제 글에 댓글을 썼어요, 이레 저격글 올림: commenting or posting a callout, as only a person
 * does. 라벨을 달았어요 is a thing.
 */
const commentedAt = (tokens: Eojeol[], index: number, hostile = false) =>
  /^(?:달|단|쓰|써|썼|쓴|쓸|씀|올리|올렸|올림|올린|올려|올릴)/.test(tokens[index].text) && (hostile ? HOSTILE_POSTS : COMMENTS).has(tokens[index - 1]?.stem ?? "") &&
  /^(?:을|를|도|만|)$/.test(tokens[index - 1]?.josa ?? "-");
/** 악플, 저격글, 비방글: of those, what is written against someone, as no firm or office posts (정부가 댓글을 달았어요). */
const HOSTILE_POSTS = new Set("악플 악성댓글 비방글 비방댓글 저격글 폭로글 뒷담글 욕글 욕댓 욕댓글".split(" "));
/**
 * 제 체육복을 쓰레기통에 버렸어요, 필통을 다 버렸어요: 버리다 as the verb itself, after what is thrown away. Not 찢어
 * 버렸어요 or 잊어버렸어요, where it only finishes another verb, nor 나 버림, leaving someone (LEFT_BEHIND). 쓰레기를 놔버렸어요,
 * 갖다 버렸어요, 내다 놔부렀당께, 갖다 놨어요: put out or set down somewhere, in the words of the provinces too.
 */
const THROWN =
  /^(?:(?:놔|내|내다|갖다|가져다)?(?:버리|버렸|버림|버려|버린|버릴)|(?:놔|내|내다|갖다|가져다|버려)?(?:부렀|뿌렀|부럿|뿌럿)|(?:갖다|가져다|내다)?(?:놓았|놓아|놓은|놓을|놓음|놨|놔두|놔둬|놔뒀|놔둔|놔둠|놔버|놔부))/;
/** 로하가 나 따라 하는 영상, 해솔이 제 말투 따라 했어요: someone mimicking the speaker, as only a person does. */
const mimicked = (tokens: Eojeol[], index: number) => {
  const text = tokens[index].text, previous = tokens[index - 1]?.text ?? "";
  return (
    (/^따라(?:하|해|했|함|한|할)/.test(text) && /^(?:나|저|날|절|나를|저를)$/.test(previous)) ||
    (text === "따라" && /^(?:하|해|했|함|한|할)/.test(tokens[index + 1]?.text ?? "") && /^(?:나|저|날|절|나를|저를)$/.test(previous))
  );
};
/**
 * 쓰레기를 갖다 버렸어요, 대문 앞에다 내다 놔부렀당께, 갖다 놨어: carrying something off to leave it, as people do. Not
 * 버렸어요 alone: 편견을 버려야겠다, 바다가 쓰레기를 버렸어요.
 */
const dumped = (tokens: Eojeol[], index: number) =>
  threwAway(tokens, index) &&
  (/^(?:놔|내다|갖다|가져다|부렀|뿌렀|부럿|뿌럿)/.test(tokens[index].text) || /^(?:내다|갖다|가져다|내다가|갖다가|가져다가)$/.test(tokens[index - 1]?.text ?? ""));
/** 이레가 빌려 간 돈, 해솔이 빌려 가서 안 돌려줘요: borrowing something and taking it off, as people do. */
const borrowedOff = (tokens: Eojeol[], index: number) =>
  /^빌려(?:가|갔|간|감|갈|가서|가고|가더니|가놓고|가 놓고)/.test(tokens[index].text) ||
  (tokens[index].text === "빌려" && /^(?:가|갔|간|감|갈|가서|가고|가더니|가놓고)/.test(tokens[index + 1]?.text ?? ""));
const threwAway = (tokens: Eojeol[], index: number) => {
  const previous = tokens[index - 1];
  return THROWN.test(tokens[index].text) && !!previous &&
    (!!previous.josa || /^(?:다|몰래|그냥|막|또|전부|몽땅|그대로|일부러|내다|갖다|가져다|내다가|갖다가|가져다가)$/.test(previous.text)) &&
    tokens.slice(Math.max(0, index - 3), index).some((before) => /^(?:을|를)$/.test(before.josa));
};
/** 반성문, 각서, 시말서, 사직서: what a person writes or hands in about themselves, as no firm or office does. */
const OWN_PAPERS = new Set("반성문 각서 시말서 자술서 진술서 사직서 사표 자소서 자기소개서 이력서 차용증 휴가계 결석계".split(" "));
/** 로하가 반성문을 제출했어요, 해솔이 각서를 썼어요, 이레가 사표를 냈어요. Not 회사가 서류를 제출했어요. */
const handedInPaper = (tokens: Eojeol[], index: number) =>
  /^(?:제출|작성|쓰|써|썼|쓴|쓸|씀|내|냈|낸|낼|냄)/.test(tokens[index].text) && OWN_PAPERS.has(tokens[index - 1]?.stem ?? "") &&
  /^(?:을|를|도|만|)$/.test(tokens[index - 1]?.josa ?? "-");
const ABOUT_AN_ACT = new Set("시간 날짜 일정 장소 시각 자료 내용 결과 주제 안건 공지 일자 요일 스케줄 기록 녹음 녹취".split(" "));
/** What a sentence says, word by word, whoever is asked about; read once for a sentence. */
/** 버리고, 버렸어, 차버림, 두고, 놔두고: leaving someone behind, or dumping them. */
const LEFT_BEHIND = /^(?:버리|버렸|버림|버려|버린|버릴|차버리|차버렸|차버림|차버려|차버린|두고|놔두고|놓고|떼어놓|떼놓|떼어놨|떼놨)/;
/** 나, 날, 저를, 우리를: the speaker, as the one left. */
const SPEAKER_LEFT = /^(?:나|날|저|절|나를|저를|우리를|저희를|우릴|저흴)$/;
/** 굴어, 굴었어요, 구는, 군다: 굴다, how someone behaves to others. Not 굴러, which rolls. */
const BEHAVES = /^(?:굴(?:어|었|고|더|면|지|길|잖|며|던|기|래|자|음|까|든|다가|면서|게)|구는|군다|구네|구냐|굽니다)/;
/** 짜증나게 굴어, 못살게 굴었어요, 함부로 구는, 그렇게 굴면: 굴다 after how, which only a person (or a pet) does. */
const behaved = (tokens: Eojeol[], index: number) =>
  BEHAVES.test(tokens[index].text) && /(?:게|없이|함부로|막)$/.test(tokens[index - 1]?.text ?? "") && !tokens[index - 1]?.josa;
/**
 * 느꼈대요, 느낀, 느껴서: someone feels. Not the word 느낌, or 느껴지는 and 느껴졌다, where what is felt is the subject
 * (여성미가 느껴지는).
 */
const FELT = /^(?:느끼(?:고|는|며|면|게|지|다|면서|던|니|나|네|더라|더니|세요|셨|시|기|잖)|느꼈|느낀|느낄|느껴(?:서|도|요|야)?$)/;
/** 생일을 맞았어요: the days that come round to a person. */
const BIRTHDAY = new Set("생일 생신 환갑 칠순 팔순 구순 회갑 고희 백일 성년".split(" "));
function sentenceFacts(tokens: Eojeol[]): Facts {
  const cached = FACTS.get(tokens);
  if (cached) return cached;
  const size = tokens.length;
  const acts = tokens.map((token, index) => ({
    did:
      PERSON_VERB.some((stem) => matchVerb(token.text, stem)) ||
      // 로하가 나 보고 웃음: the 음 a chat message ends on, after a verb of one syllable (웃음 is a word as well), with
      // only laughter or a picture after it.
      (CHAT_NOUN.test(token.text) && PERSON_VERB.includes(token.text[0]) && tokens.slice(index + 1).every((after) => AFTER_LAST.test(after.text))) ||
      // 회의 시간 바뀜, 면담 일정 잡힘: not the noun of an act that only names the time or the papers of one.
      // (회의 is cut as 회 + 의.)
      ([...conceptCounts([token.text], [token.stem]).keys()].some((concept) => PERSON_ACT.has(concept)) &&
        !(/^(?:의)?$/.test(token.josa) && ABOUT_AN_ACT.has(tokens[index + 1]?.stem ?? ""))) ||
      doneApart(tokens, index) ||
      askedFor(token, tokens[index - 1]) ||
      messaged(tokens, index) ||
      posted(tokens, index) ||
      changedAccount(tokens, index) ||
      crossedLine(tokens, index) ||
      suffered(token.text) ||
      carriedOff(tokens, index) ||
      behaved(tokens, index) ||
      // 로하가 수치심을 느꼈대요, 해솔이 위협을 느낀 것 같아요: feeling something, as a thing never does.
      FELT.test(token.text) ||
      mimicked(tokens, index) ||
      // 로하가 생일을 맞았어요, 해솔이 스무 살 생일을 맞은 날: a birthday comes round to a person.
      (/^맞(?:았|은|아|는|이|고|으|을|게|음)/.test(token.text) && BIRTHDAY.has(tokens[index - 1]?.stem ?? "") && /^(?:을|를)$/.test(tokens[index - 1]?.josa ?? "")) ||
      // 라온 오늘 결석, 해솔 또 지각: a chat message that ends on the noun of what someone did, its 하다 left out.
      // (강요 is cut as 강 + 요.)
      ((!token.josa || token.josa === "요") && actNoun(token.text) && tokens.slice(index + 1).every((after) => AFTER_LAST.test(after.text))) ||
      // 로하가 그러는데: who says so is the one 이/가 marks, with nothing quoted before it for a thing to be the subject of.
      SAID_SO.test(token.text) ||
      // 로하는 출석정지 처분을 받았어요, 해솔이 징계를 받았대요: punished, as a person is. 회사가 영업정지 처분을 받았어요:
      // a firm is too, but that is a word.
      (/^받(?:았|고|은|게|을|아|음|는|기)/.test(token.text) && SANCTIONED.has(tokens[index - 1]?.stem ?? "") && /^(?:을|를|)$/.test(tokens[index - 1]?.josa ?? "-")) ||
      // 로하가 악플을 달았어요, 해솔이 제 글에 댓글을 썼어요: commenting, as only a person does. 라벨을 달았어요 is a thing.
      commentedAt(tokens, index) ||
      threwAway(tokens, index) ||
      // 간식은 로하랑 해솔이 맡고, 청소는 라온이 맡았어요: taking a task on. Not 냄새를 맡았어요: smelling, as a dog does.
      (/^맡(?:았|고|기로|을|은|는|아|음|겠)/.test(token.text) && !/^(?:냄새|향|향기|내음|체취)$/.test(tokens[index - 1]?.stem ?? "")) ||
      // 로하가 먼저 시작했어요: who started it first, as one tells of a fight. Not 수업이 시작했어요.
      (/^시작(?:했|하|함|한|해|합|하더)/.test(token.text) && tokens[index - 1]?.text === "먼저") ||
      // 로하 지금 뭐 해?, 요즘 뭐 하고 지내?: what someone is doing, asked. Not 그래서 뭐 해: with no one before it to ask of.
      (/^(?:해|해요|하냐|하니|하나|함|하는데|하는지|하고|했어|했냐|했니|하셔|하세요)$/.test(token.text) && /^(?:뭐|뭘|머)$/.test(tokens[index - 1]?.text ?? "") && index > 1),
    said: QUOTING.test(token.text) || toldPast(token.text) || askedFor(token, tokens[index - 1]) || orderSaid(token.text),
    ordered: ordered(tokens, index),
    moved: MOTION.test(token.text) || CAME_OVER.test(token.text) || askedComing(tokens, index) || whereabouts(tokens, index),
    human:
      HUMAN_VERB.some((stem) => matchVerb(token.text, stem)) || favourAt(tokens, index) || idiomBefore(tokens, index) || idiomJoined(token.text) || commentedAt(tokens, index, true) ||
      handedInPaper(tokens, index) || ongoingAt(tokens, index) ||
      // 이레가 나 따라 하는 영상, 도하가 쓰레기를 갖다 버렸어요, 이레가 빌려 간 돈: mimicking the speaker, carrying off what
      // one throws out, borrowing and taking off, which no thing and no weather does.
      mimicked(tokens, index) || dumped(tokens, index) || borrowedOff(tokens, index) ||
      // 로하가 제 가방을 뒤졌어요, 해솔 내 사물함 뒤짐: going through what someone has. Not 경쟁사에 뒤지지 않는: falling
      // behind.
      (/^뒤(?:지|졌|짐|져|진|질)/.test(token.text) && !!tokens[index - 1] &&
        (/^[을를]$/.test(tokens[index - 1].josa) || (!tokens[index - 1].josa && (BELONGING.has(tokens[index - 1].text) || THINGS.has(tokens[index - 1].text))))) ||
      // 나래가 몰래 사진을 찍었어요: doing something on the sly, before what is done, as only a person does.
      (/^(?:몰래|몰래몰래)$/.test(token.text) && !!tokens[index + 1] && tokens.slice(index + 1, index + 4).some((after) => looksVerbal(after.text) || isVerbalWord(after.text))) ||
      // 온유가 퍼뜨린 소문: such a doing told of the noun after it.
      (modifiesNext(token.text) && !!tokens[index + 1] && idiomApart(tokens[index + 1].text, token.text)),
    humanNoun: (!token.josa || token.josa === "요") && HUMAN_NOUN.has(token.stem) && tokens.slice(index + 1).every((after) => AFTER_LAST.test(after.text)),
    to:
      VERB_ON_PERSON.some((stem) => matchVerb(token.text, stem)) || verbConcepts(token.text).some((concept) => ACT_ON_PERSON.has(concept)) ||
      // 로하 나 버림, 해솔이 날 버리고 갔어요: dumping or leaving the speaker behind. 쓰레기를 버렸어요 is a thing thrown away.
      (LEFT_BEHIND.test(token.text) && SPEAKER_LEFT.test(tokens[index - 1]?.text ?? "")),
  }));
  const when = tokens.map((_, index) => !acts[index].said && beforeWhen(tokens, index));
  const closes = tokens.map((token, index) => acts[index].said || closesClause(token) || when[index]);
  const target: Target[] = tokens.map((token, index) => {
    const { text } = token, next = tokens[index + 1], previous = tokens[index - 1];
    const me = ME.exec(text);
    if (me) return me[1] === "를" ? "object" : "dative";
    if (text === "제게" || text === "내게") return "dative";
    // 날 밀쳤어요, 절 불렀어요: only right before what is done to a person. 어느 날 소리가 들렸어요 tells of a day.
    if (text === "날" || text === "절") return next && (acts[index + 1].did || acts[index + 1].to) && !(previous && DAY_LEAD.has(previous.text)) ? "object" : null;
    // 하나 요즘 왜 나 피하지?, 로하가 저 때렸어요: 나 or 저 left bare after someone, right before what is done to a person.
    if ((text === "나" || text === "저") && index > 0 && next && acts[index + 1].to && !acts[index + 1].said) return "object";
    // 제 가방을, 내 도시락을: what is the speaker's. Not 제 3자, 기한 내 제출, 그 기간 내 들어오지 않았어요.
    if (text === "제" || text === "내")
      return next && !closes[index + 1] && !/^\d/.test(next.text) && !(text === "내" && previous && SPAN_BEFORE.test(previous.text)) ? "mine" : null;
    return null;
  });
  // 한 남성이 '내 마누라를 … 고발합니다'라고: between quotation marks 내 and 저 are whoever is quoted, not the one telling.
  const quoted = new Array<boolean>(size).fill(false);
  for (let index = 0; index < size; index++) {
    if (!tokens[index].opensQuote) continue;
    let close = index;
    while (close < size && !tokens[close].closesQuote) close++;
    if (close === size) continue;
    quoted.fill(true, index, close + 1);
    index = close;
  }
  for (let index = 0; index < size; index++) if (quoted[index]) target[index] = null;
  // 방송된 '우리 결혼했어요'에서: what only a person does, inside quotation marks (a title, or words someone said), is not
  // done by anyone in the sentence. The closing mark may sit inside a word, before its particle.
  for (let index = 0, inside = false; index < size; index++) {
    const token = tokens[index];
    if (token.opensQuote || /^["“'‘「『]/.test(token.text)) inside = true;
    if (inside) acts[index].human = acts[index].humanNoun = false;
    if (token.closesQuote || /["”'’」』]/.test(token.text.slice(1))) inside = false;
  }
  const first = tokens.map((token, index) => !quoted[index] && !!token.role && (FIRST_PERSON.has(token.stem) || FIRST_PERSON.has(token.text)));
  // An affair is looked for from the one it is had with (affairAfter).
  const nextTogether = new Int32Array(size + 1).fill(size);
  for (let index = size - 1; index >= 0; index--)
    nextTogether[index] =
      WITH_SOMEONE.some((stem) => !AFFAIR_JOINED.includes(stem) && matchVerb(tokens[index].text, stem)) || FRIENDS_WITH.test(tokens[index].text) || sealed(tokens, index) ? index : nextTogether[index + 1];
  const facts = { acts, closes, when, target, first, nextTogether };
  FACTS.set(tokens, facts);
  return facts;
}

/** 한번, 이번, 그런, 어떤: words that end as a verb before a noun does (in ㄴ), which are no verb. */
const NOT_ADNOMINAL = new Set("한번 두번 이번 저번 요번 지난번 그번 그런 이런 저런 요런 어떤 모든 온갖 웬 무슨 아무런 다른 딴".split(" "));
/** 퍼뜨린, 지른, 피우던, 치는: a verb in the form that tells of the noun after it. */
const modifiesNext = (text: string) => /(?:던|는)$/.test(text) || decompose(text[text.length - 1])?.final === "ㄴ";

/** 두 사람은, 그 커플은, 애들은: words for people, which as the topic may be the ones who do what follows. */
const peopleWord = (stem: string) =>
  PEOPLE.has(stem) || COUNTED_PEOPLE.has(stem) || ROLE_NOUNS.has(stem) || /(?:사람|사람들|커플|부부|둘|셋|넷|가족|부모|형제|자매|남매|친구들)$/.test(stem);
type Others = { someone: Uint8Array; subject: Uint8Array; someones: number; subjects: number };
/** 애들, 사람들, 친구들: people as a crowd, which no reading of names takes for someone, but who act as people do. */
const PEOPLE = new Set("애들 아이들 사람들 친구들 남들 학생들 선배들 후배들 언니들 오빠들 형들 누나들 동기들 선생님들 어른들 다들".split(" "));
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
    // 반 애들이 다 나래를 무시해요, 다들 미르를 의심하는데: people, though no one in particular.
    if ((tokens[index].role === "subject" && (person || facts.first[index] || PEOPLE.has(tokens[index].stem))) || (!tokens[index].josa && /^(?:다들|모두들?)$/.test(tokens[index].text)))
      subjects += subject[index] = 1;
  }
  const others = { someone, subject, someones, subjects };
  OTHERS.set(isPerson, { tokens, others });
  return others;
}

type Told = {
  /** Something only a person does, or something said, is told after the word. */
  did: boolean;
  said: boolean;
  /** An order or a suggestion is quoted and said after the word (나오라고 했어요). */
  ordered: boolean;
  /** …in the word's own clause. */
  didDirectly: boolean;
  /** …and it is something only a person does (밀쳤어요, 험담을 해요), not only something done to a person (괴롭혀요). */
  personDirectly: boolean;
  /** …and nothing but a person, not a firm or the weather, does it (결혼했대, 퇴사하면서, 시비 검). */
  humanDirectly: boolean;
  /** 보람 오늘 지각: the same, told by the noun alone at the end. */
  humanNounDirectly: boolean;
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
function toldAfter(tokens: Eojeol[], at: number, facts: Facts, isPerson: (index: number) => boolean, acting: boolean, topic = false): Told {
  const out: Told = {
    did: false, said: false, ordered: false, didDirectly: false, personDirectly: false, humanDirectly: false, humanNounDirectly: false, movedDirectly: false,
    toFirst: false, toSpeaker: false, toSpeakerDirectly: false,
  };
  const end = Math.min(tokens.length, at + 1 + REACH);
  // The clause being read: how many came before it, whether they only went on, and what it holds so far.
  let clause = 0, sequel = true, act = false, person = false, human = false, humanNoun = false, moved = false, rival = false, aim: Target = null, first = true;
  // 가상 부부로 출연 중인 김민수, 박지영 씨 커플은 결혼했어요: someone else between the word and what only a person does,
  // as the subject, the topic or bare, may be the one who does it. Not 해솔이랑, who does it with them.
  let between = false;
  const close = (closer: number) => {
    if (clause === 0) {
      out.didDirectly = act; out.personDirectly = person; out.humanDirectly = human && !rival && !between; out.humanNounDirectly = humanNoun && !rival && !between;
      out.movedDirectly = moved && !rival;
    }
    if (!aim) return;
    // 판돈이 없어지니까 로하가 나를 도둑으로 몰았어: a later clause with a subject of its own tells what that one did to the
    // speaker, not the word.
    if (rival && clause > 0) return;
    const asked = closer >= 0 && (REQUEST.test(tokens[closer].text) || (closer + 1 < tokens.length && REQUEST.test(tokens[closer + 1].text)));
    if (asked) return;
    out.toSpeaker = true;
    if ((clause === 0 || sequel) && (aim === "object" || (act && !rival))) out.toSpeakerDirectly = true;
  };
  for (let index = at + 1; index < end; index++) {
    const token = tokens[index], told = facts.acts[index];
    // 갖다가, 가져다가: cut like 갖다 + 가, yet a verb that goes on into the next, not a subject of its own.
    const subject = token.role === "subject" && !facts.closes[index] && !NOT_A_CLAUSE.has(token.text);
    if (acting && subject && (facts.first[index] || isPerson(index))) {
      // 로하는 제가 없을 때 제 가방을 뒤졌어요, 로하가 제가 없을 때: a clause of when with a subject of its own, inside the
      // word's.
      // 제가 자고 있을 때: through what goes on (-고, -서) to the verb before 때.
      let closer = index;
      while (closer < end && (!facts.closes[closer] || (!facts.when[closer] && SEQUEL.test(tokens[closer].text) && !facts.acts[closer].said))) closer++;
      if (closer >= end || !facts.when[closer]) break;
      index = closer + 1;
      continue;
    }
    if (isPerson(index) ? !token.josa || token.role === "subject" : token.role === "subject" && /^(?:은|는)$/.test(token.josa) && peopleWord(token.stem)) between = true;
    // 화가 나서, 연락이 왔어요: a subject of its own. What such a noun names is not the word's doing.
    if (subject && /^[이가]/.test(token.josa)) rival = true;
    else if (told.did || told.to || told.human) { act = true; if (told.did || told.human) person = true; if (told.human) human = true; }
    // 오늘 수영 결석 is missing a swim: right after the word, the noun may be of what it was.
    if (told.humanNoun && index > at + 1 && !(subject && /^[이가]/.test(token.josa))) humanNoun = true;
    if (told.moved) moved = true;
    if (told.did) out.did = true;
    if (told.said) out.said = true;
    // 올영이 훨씬 비싸긴 한데, 환불해 달라고 했을 땐: what is asked in a later clause that does not go on from the word's, or
    // that has a subject of its own, is someone else's asking.
    if (told.ordered && (clause === 0 || sequel) && !(rival && clause > 0)) out.ordered = true;
    if (first && (facts.closes[index] || told.to)) { out.toFirst = told.to; first = false; }
    aim ??= facts.target[index];
    if (!facts.closes[index]) continue;
    // 로하는 밥 먹을 때마다 저를 놀려요: the topic's clause goes on past a clause of when.
    if (topic && facts.when[index]) continue;
    close(index);
    sequel = sequel && !told.said && SEQUEL.test(token.text);
    clause++;
    act = person = human = humanNoun = moved = rival = between = false;
    aim = null;
  }
  close(-1);
  return out;
}

/**
 * 저를 밀쳤어요 로하가, 나한테 욕했어 해솔이가: the one who did it, said after the act that ends the message, as people
 * add who it was. Nobody else may be the subject of that act.
 */
function toldBefore(tokens: Eojeol[], at: number, facts: Facts): Told | null {
  const verb = at - 1;
  if (verb < 0 || !facts.closes[verb] || !tokens.slice(at + 1).every((after) => AFTER_LAST.test(after.text))) return null;
  const told = facts.acts[verb];
  if (!told.did && !told.to && !told.said) return null;
  let aim: Target = null;
  for (let index = verb - 1; index >= Math.max(0, verb - REACH) && !facts.closes[index]; index--) {
    if (tokens[index].role === "subject") return null;
    aim ??= facts.target[index];
  }
  const toSpeaker = aim === "object" || aim === "dative" || aim === "mine";
  return {
    did: told.did, said: told.said, ordered: told.ordered, didDirectly: told.did || told.to, personDirectly: told.did, humanDirectly: told.human, humanNounDirectly: false,
    movedDirectly: told.moved, toFirst: told.to, toSpeaker, toSpeakerDirectly: toSpeaker && (aim === "object" || told.did),
  };
}

/** 너, 니가, 당신: whom words are said to, which only words said straight to someone have. */
const SECOND_PERSON = new Set("너 니 네 당신 너네 니네 너희 느그 너희들".split(" "));
/**
 * 로하가 너 죽을래라고 했어요: words said straight to someone (너, 니가, 당신) between the word and the verb of saying, so
 * that what 이/가 marks is the one who said them, not someone they are about.
 */
function addressedBefore(tokens: Eojeol[], at: number, facts: Facts): boolean {
  for (let index = at + 1; index < Math.min(tokens.length, at + 1 + REACH); index++) {
    if (facts.acts[index].said) return false;
    if (SECOND_PERSON.has(tokens[index].stem) && (!tokens[index].josa || /^(?:가|는|를|도|한테|이랑|랑)$/.test(tokens[index].josa))) return true;
  }
  return false;
}

/**
 * 로하가 제가 늦는다고 해요, 채율이 걔가 먼저 때렸대요: what 이/가 marks, then the speaker or another person as the subject of
 * what is quoted after it, so that the first is the one who says so.
 */
function saysOfAnother(tokens: Eojeol[], at: number, facts: Facts): boolean {
  const next = tokens[at + 1];
  if (!/^(?:이|가|께서)$/.test(tokens[at].josa) || !next || next.role !== "subject" || !/^(?:이|가|께서)$/.test(next.josa)) return false;
  if (!FIRST_PERSON.has(next.stem) && !PRONOUNS.has(next.stem) && !ROLE_NOUNS.has(next.stem)) return false;
  for (let index = at + 2; index < Math.min(tokens.length, at + 2 + REACH); index++) {
    if (facts.acts[index].said) return true;
    if (facts.closes[index]) return false;
  }
  return false;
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

/** 누구예요, 누구야, 누군데, 누구였더라: asking who someone is. */
/** 뭐더라, 뭐였지, 뭐였더라: what one asks oneself, trying to recall a name. */
const NAME_RECALLED = /^뭐(?:더라|였더라|였지|지|였드라|드라|였나|더라고|였죠|죠)[?ㅋㅎ]*$/;
/** 애요, 사람이요 (cut as 사람이 + 요): the word for a person, with only the polite 요, as one asks back who is meant. */
function askedBack(token: Eojeol): boolean {
  if (token.josa !== "요" && token.josa !== "이요") return false;
  const stem = token.josa === "요" && token.stem.length >= 2 && token.stem.endsWith("이") && hasFinal(token.stem[token.stem.length - 2]) ? token.stem.slice(0, -1) : token.stem;
  return WHO.has(stem) || PERSON_NOUN.has(stem);
}
const ASKED_WHO = /^(?:누구(?:야|예요|에요|세요|셔|냐|니|임|지|지요|죠|더라|였지|였더라|였어|였어요|였냐|였는데|인데|인데요|인지|인가|인가요|일까|래|래요|라고|라는데|라던데)?|누군(?:데|데요|지|가|가요)?)$/;
/**
 * 로하는 착한 애예요, 로하가 범인이에요, 로하는 제가 좋아하는 애예요, 로하는 제 친구가 아니에요: the word's clause says it is
 * a person, within a few words and with nothing between but what describes that person. Not 로하는 동생이 반장이에요:
 * there someone else is the one said to be.
 */
/** 범인인 것 같아요, 범인일 거예요, 범인인 듯, 범인일걸, 범인 같아요: what only a person is, said with a hedge. */
function hedgedPerson(tokens: Eojeol[], index: number): boolean {
  const token = tokens[index], next = tokens[index + 1];
  if (token.josa) return false;
  const person = (noun: string) => PERSON_NOUN.has(noun) || PERSON_KIND.has(noun);
  const joined = /^([가-힣]+?)(?:인듯|인 듯|일듯|일걸|일걸요|일지도|일거야|일거예요|일 거예요|인가봐|인가봐요|인가 봐요|인거같아|인거같아요|인것같아요|인 것 같아요)$/.exec(token.text);
  if (joined && person(joined[1])) return true;
  if (!next) return false;
  const copula = /^([가-힣]+)(인|일)$/.exec(token.text);
  if (copula && person(copula[1]))
    return copula[2] === "인" ? /^(?:것|거|듯|모양)/.test(next.text) : /^(?:거|것|걸|지도|수도|듯)/.test(next.text);
  return person(token.text) && /^같(?:아|아요|음|은데|다|네|던데|더라|습니다)/.test(next.text);
}
function saidToBeAPerson(tokens: Eojeol[], at: number, facts: Facts): boolean {
  // 로하가 누구예요?, 해솔은 누군데: asked who it is, as is asked only of a person. Not 로하가 누구랑 싸웠어요: who else.
  if (tokens[at + 1] && ASKED_WHO.test(tokens[at + 1].text.replace(/[?!.~ㅋㅎㅠㅜ]+$/, ""))) return true;
  // 리안은 키도 크고, 로하는 성격이 까칠해요: how tall, built or tempered the word is, right after it.
  const [body, built] = [tokens[at + 1], tokens[at + 2]];
  if (body && built && BODY.has(body.stem) && /^(?:이|가|도|은|는|만)$/.test(body.josa) && !built.josa && BUILT.test(built.text)) return true;
  // A subject of its own (제가, 키가) belongs to a clause that describes the person, until that clause's verb (좋아하는, 큰).
  let inner = false;
  for (let index = at + 1; index < Math.min(tokens.length, at + 9); index++) {
    const token = tokens[index], next = tokens[index + 1];
    if (isAPerson(token.text) || englishKindAt(tokens, index) || hedgedPerson(tokens, index)) return !inner;
    // 로하는 같은 반이에요, 해솔은 옆 반이었어요: in the speaker's group or the one next to it. Not 윤사는 같은 반이에요,
    // where the class is that of a subject.
    if (GROUP_LEAD.has(token.text) && !!next && groupIs(next.text)) return !inner && !CLASSES.has(tokens[at].stem);
    // 로하는 오픈조예요, 해솔은 야간조라서: the shift someone works, as only a person does.
    if (onShift(token.text)) return !inner;
    // 해든이나마 아직 제 편이고요: on the speaker's side, as only a person is.
    if (/^(?:제|내|우리|저희)$/.test(token.text) && !!next && /^편(?:이[에었고다야라죠지네래]|입니|인데|임)/.test(next.text)) return !inner;
    if (PERSON_NOUN.has(token.stem) && /^[이가]$/.test(token.josa) && !!next && NOT.test(next.text)) return !inner;
    // 로하가 반장 됐어요, 로하가 반장이 됐대요: became what only a person is.
    if (PERSON_NOUN.has(token.stem) && (!token.josa || /^[이가]$/.test(token.josa)) && !!next && /^(?:됐|되었|됨|된대|된다|돼서|되어서)/.test(next.text)) return !inner;
    if (token.role === "subject" && /^[이가]$/.test(token.josa)) {
      inner = true;
      continue;
    }
    // 로하는 저랑 같은 반이고 반장이에요: what someone is, and then more of it.
    if (!token.josa && /[가-힣]이고$/.test(token.text) && hasFinal(token.text[token.text.length - 3] ?? "")) {
      inner = false;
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

/**
 * 주하를 주된 가해자로 지목했어요, 로하를 범인으로 몰았어요, 해솔을 친구로 생각했어요: the object taken for a person,
 * right after it or after one word that describes that person.
 */
/**
 * 로하를 시켜서 저를 때렸어요, 해솔 시켜서 제 가방을 뒤지게 했어요: the one made to do what follows, to the speaker or as
 * only a person does. Not 치킨을 시켜서 먹었어요: food ordered.
 */
function madeToDo(tokens: Eojeol[], at: number, facts: Facts): boolean {
  if (!/^(?:시켜서|시켜|시켜가지고|시켜갖고|시키고|시켜놓고|시켜 놓고)$/.test(tokens[at + 1]?.text ?? "")) return false;
  for (let index = at + 2; index < Math.min(tokens.length, at + 2 + REACH); index++) {
    if (facts.target[index] || facts.acts[index].human) return true;
    if (facts.closes[index]) return false;
  }
  return false;
}
/** 투명인간, 바보, 죄인: what someone is treated as (로하를 투명인간 취급해요, 해솔 투명인간 취급함), as only a person is. */
export const TREATED_AS = new Set(
  ("투명인간 인간 바보 죄인 도둑 도둑놈 거지 환자 어린애 애 애기 아기 노예 하녀 하인 머슴 종 식모 정신병자 미친놈 미친년 미친애 또라이 " +
    "범죄자 범인 죄수 왕따 찐따 이방인 외부인 남 손님 빚쟁이 사기꾼 거짓말쟁이 꼴통 벌레 버러지 쓰레기 투명").split(" "),
);
function takenAsAPerson(tokens: Eojeol[], at: number): boolean {
  // 로하를 투명인간 취급해요, 해솔을 다들 없는 사람 취급했어요: treated as what only a person is, the word bare before 취급,
  // past a word or two for who does it or how.
  for (let index = at + 1; index <= Math.min(tokens.length - 2, at + 3); index++) {
    const token = tokens[index];
    if (/^취급/.test(tokens[index + 1].text) && !token.josa && (TREATED_AS.has(token.text) || PERSON_NOUN.has(token.text) || (token.text === "사람" && index > at + 1)))
      return true;
    if (token.josa && !/^(?:들|도)$/.test(token.josa) && !(/^(?:은|는)$/.test(token.josa) && describes(token.text))) break;
  }
  for (let index = at + 1; index <= Math.min(tokens.length - 1, at + 2); index++) {
    const token = tokens[index];
    // 지목, 불렀어요: the verb after, bare or with the polite 요 the tokenizer cuts off as if it were a particle.
    if (PERSON_NOUN.has(token.stem) && /^(?:로|으로)$/.test(token.josa)) return !!tokens[index + 1] && /^요?$/.test(tokens[index + 1].josa);
    if (token.josa || !describes(token.text)) return false;
  }
  return false;
}

/** Opening quotation marks and the marks that close them. */
const QUOTE_PAIRS: Record<string, string> = { "“": "”", "‘": "’", '"': '"', "'": "'", "「": "」", "『": "』" };
/** 라고 했어요, 하고 소리쳤어요, 라며, 물었어요: what follows a quotation, as the words of whoever said them. */
const AFTER_QUOTE =
  /^\s*(?:이?라고|하고|하며|하면서|이?라며|이?라면서|하는|하던|하더니|하자|하길래|하니까|하더라|이?라는|소리|외치|외쳤|물었|물어|말했|말하|말씀|했|하셨|하시|욕|중얼|속삭|대답|답했|따졌|따지|쏘아|고\s|이러|이랬|이래|저러|저랬|저래|시전|드립|타령|거리|거림|우기|우겨|우김|으?로\s*(?:끝|마무리|일관|퉁|때우|때웠|넘기|넘김|넘겼|버티|버텼|버팀))/;
/**
 * 로하가 “꺼져!” 하고 소리쳤어요, 로하가 "너 죽을래?"라고 했어요: words in quotation marks right after the word and then
 * told as said are the word's own. Not 제보가 들어왔다고 했어요: no marks show who said what.
 */
export function speaksAfter(sentence: string, token: Eojeol, saying = false): boolean {
  const open = /^\s*(["“'‘「『])/.exec(sentence.slice(token.end));
  if (!open) return false;
  const from = token.end + open[0].length;
  const close = sentence.indexOf(QUOTE_PAIRS[open[1]], from);
  return close > from && (saying ? SAYING_AFTER : AFTER_QUOTE).test(sentence.slice(close + 1));
}
/** 갑자기, 또, 큰소리로: how something is said, between the one who says it and the words in quotation marks. */
const BEFORE_QUOTE = new Set(
  ("갑자기 또 다시 계속 자꾸 막 대뜸 대놓고 크게 작게 조용히 큰소리로 웃으면서 웃으며 비웃으면서 정색하면서 화내면서 소리치면서 째려보면서 진짜 정말 완전 엄청 계속해서 처음에 나중에 마지막에 " +
    // 로하 맨날 '몰라'로 끝냄, 해솔 매번 '장난인데' 시전: how often.
    "맨날 매번 항상 늘 매일 만날 툭하면 늘상 어김없이 끝까지 결국 끝내 다짜고짜 뻔뻔하게 당당하게").split(" "),
);
/**
 * The word after which the quotation of the word at `at` would open: the word itself, or up to two words on, when
 * those are only whom it is said to (저한테, 선생님께) or how (갑자기, 웃으면서).
 */
function quoteLead(tokens: Eojeol[], at: number): number {
  let lead = at;
  for (let index = at + 1; index <= at + 2 && index < tokens.length; index++) {
    const token = tokens[index];
    if (token.opensQuote || /["'“‘「『]/.test(token.text)) break;
    if (token.role === "dative" || (!token.josa && BEFORE_QUOTE.has(token.text))) lead = index;
    else break;
  }
  return lead;
}
/** 라고 하더라고요, 하고 소리쳤어요: a verb of saying after the quotation, not 라고 왔어요 or 라고 적혀 있었어요. */
const SAYING_AFTER =
  /^\s*(?:이?라고|하고|하며|하면서|고)?\s*(?:했|하더|하던|하셨|하시|하길래|하니까|하자|말했|말하|말씀|그랬|그러더|소리|외치|외쳤|물었|물어|따졌|따지|대답|답했|중얼|속삭|쏘아)/;

/** Everything the sentence and the lists say about the given name a token may carry. */
export type NameEvidence = {
  name: string;
  kind: WordClass;
  shape: number;
  /** 채율이가: the linking 이 before a particle. */
  linked: boolean;
  /** 로하들이, 해솔이들이랑: the name with 들, the person and those with them. */
  plural?: boolean;
  /** 지은이가, 홍길동이: as written, the word is also a word of the dictionary. */
  worded: boolean;
  /** JH가: two capitals. */
  initials: boolean;
  /** 보드, 테드: written as a foreign word is. */
  foreign: boolean;
  /** 루아한테: a particle only a living being takes. */
  animate: boolean;
  /** 로하로부터 협박을 당했어요: from someone, which a body or a firm also is (정부로부터). */
  from: boolean;
  /** 친구 루아가: a relationship word before it. */
  apposed: boolean;
  /** 걔 로하가 진짜 이상해, 얘 해솔이 맞지?: right after 걔, 얘 or 쟤 written bare, the one it points at. */
  pointed: boolean;
  /** 제 친구 유리가: …that is the speaker's. */
  owned: boolean;
  /** 수안이랑 다퉜어요: joined to an act two people do. */
  together: boolean;
  /** 남편이 이레랑 바람났어요: joined to dating, an affair or a marriage, which only a person is the other side of. */
  romance: boolean;
  /** 채율과 같이 집에 갔어요: along with someone, right before 같이 or 함께. */
  along: boolean;
  /** 채율이랑 한울이가, 저랑 채율은: joined to a person. */
  joined: boolean;
  /** 해솔이랑 로하가 서로 미뤄요: one of two who do something to each other. */
  mutual?: boolean;
  /** 해온과 저는, 해온이랑 제가: joined to the speaker, right after. */
  withSpeaker: boolean;
  /** 화정에서 운정까지, 집부터 학교까지: where a way ends, after where it starts. */
  route: boolean;
  /** 계산은 다 저한테 떠넘겼어요: a topic whose clause has no object of its own, so that it may be what is done. */
  topicObject: boolean;
  /** 하겸이랑 같은 반 되면, 로하와 같은 팀이에요: in the same class or team as the word. */
  sameGroup: boolean;
  /** 로하는 저랑 같은 반이에요: the word, as the topic, in the same class or team as someone. */
  sameGroupAsTopic: boolean;
  /** 저도 루아처럼 당할까 봐: likened to the speaker in what is done or suffered. */
  likened: boolean;
  /** 보람이 저보다 두 배를 받아 갔어요: measured against the speaker, right after, as only another person is. */
  measuredWithSpeaker: boolean;
  /** 하엘이 무서워요, 로하가 미워요: what the speaker feels about someone. */
  felt: boolean;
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
  /** …and nothing but a person would: 보라가 퇴사하면서, 우주가 먼저 시비 걸었어요, not 회사가 사과했어요 or 하늘이 울었어요. */
  humanActsDirectly: boolean;
  /** 보람 오늘 지각: the same, told by the noun of the act alone at the end of the message. */
  humanNounActsDirectly: boolean;
  /** 로하는 그날 학교에 안 왔어요: the one who comes or goes. */
  moves: boolean;
  /** 제가 유하를 말렸어요: the one the speaker or another person does to what is done to a person. */
  actedOn: boolean;
  /** 로하는 착한 애예요, 로하가 범인이에요: the clause says it is a person. */
  aPerson: boolean;
  /** 주안이 마감조인데, 가을은 주말 야간조예요: the shift it works, right after it. */
  shift: boolean;
  /** 로하가 “꺼져!” 하고 소리쳤어요: the words in quotation marks after it are its own. */
  speaks: boolean;
  /** The speaker or someone else is in the sentence. */
  cue: boolean;
  /** 말하는, 나오고: a verb stem before its ending. */
  verbal: boolean;
  /** The case or the text already gave this name: 김지원이 … 지원은 …. */
  expected: boolean;
  /** 바다한테서 부재중 전화가, 보배한테 오십만 원 보냈는데: whom a call or a message comes from, or money goes to. */
  contacted: boolean;
  /** 새봄께서 또 지각하셔서: the honorific subject, which a person takes. */
  honored: boolean;
  /** 보배가 "그 돈 내 거였잖아"라고 하더라고요: the subject right before words in quotation marks and a verb of saying. */
  quotes: boolean;
  /** 반 애들이 다 나래를 무시해요: the object of a verb said only of what is done to a person, by people. */
  actedOnByPerson: boolean;
  /** 을 or 를 after it. */
  asObject: boolean;
  /** 도하가 학원 끝나고 놀이터로 나오라고 했어요: the subject of an order or a suggestion that is said, its sayer. */
  ordered: boolean;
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
  // 그중 하나가, 둘 중 하나는, 애들 중에 하나가, 또 하나는: one of them, a count, not 하나 the name. 학생 하나가, 친구 하나가
  // 결혼했어요: one person of that kind, unless the text already gave 하나 as a name.
  if (
    name === "하나" && !!previous &&
    ((/중$/.test(previous.stem) && /^(?:|에|에서)$/.test(previous.josa)) || previous.text === "또" ||
      (!previous.josa.replace(/^나$/, "") && (COUNTED_PEOPLE.has(previous.text) || RELATION_BEFORE.has(previous.text) || /학생$/.test(previous.text)) && !context.knownNames?.has(name)))
  )
    return null;
  // 하나도 모르는 사람이에요, 하나도 안 아파, 하나도 기억이 안 나: not at all, not 하나 the name, unless the text gave it as one.
  if (
    name === "하나" && token.josa === "도" && !context.knownNames?.has(name) &&
    tokens.slice(at + 1, at + 4).some((after) => (!after.josa && /^(?:안|못)$/.test(after.text)) || /^(?:모르|몰라|몰랐|없|않|아니|아냐)/.test(after.text))
  )
    return null;
  // 남편이 소리를 질러 이웃이 신고했어요: what is shouted, before the only thing done to it, whatever is told next.
  if (token.role === "object" && !!next && idiomApart(name, next.text)) return null;
  const related =
    (!!previous && !previous.josa.replace(/^나$/, "") /* 누나 splits as 누 + 나 */ && RELATION_BEFORE.has(previous.text) &&
      // 셋째, 정부는: a comma between parts the points of what is said, not a child and their name.
      token.start - previous.end <= 1 &&
      !(RELATION_HOMONYM.has(previous.text) && (isCommonWord(name) || isDictionaryWord(name)))) ||
    childsParent(tokens, at - 1);
  const apposed = related || (!!previous && !previous.josa && !!before && GROUP.has(previous.text) && GROUP_LEAD.has(before.text));
  const role = token.role;
  const subject = role === "subject", auxiliary = AUXILIARY.test(token.josa);
  // 율하와 단우가 저를 놀렸어요: joined by 와 to the subject right after it, one of those who do it.
  // 로하와 그 친구들이 저를 둘러쌌어요: with 그 or 다른 before the subject.
  const coSubject =
    role === "comitative" && /^(?:와|과|랑|이랑|하고)$/.test(token.josa) &&
    (next?.role === "subject" || (!!next && !next.josa && /^(?:그|이|저|다른|그런)$/.test(next.text) && tokens[at + 2]?.role === "subject"));
  const meeting = facts.nextTogether[at + 1];
  // 로하랑 바람 피웠대요: the idiom counts for the one named with 랑 in its own clause, not for a word with 랑 some clauses back.
  const affairWith = role === "comitative" && affairAfter(tokens, facts.closes, at);
  // 라온들끼리: among themselves, a group of people as much as 랑 with them is.
  const together = (role === "comitative" && meeting < tokens.length && meeting <= at + REACH) || affairWith || !!found.among;
  const romance =
    (role === "comitative" && meeting < tokens.length && meeting <= at + REACH && ROMANCE.some((stem) => matchVerb(tokens[meeting].text, stem))) || affairWith;
  // 해솔이랑 로하가 서로 미뤄요, 로하와 해솔이 맨날 서로 욕해요: each other, of the one 이/가 marks and the one with it.
  const eachOther = (from: number) => tokens.slice(from, from + 2).some((word) => /^서로(?:서로)?$/.test(word.text));
  const mutual =
    (role === "subject" && /^[이가]$/.test(token.josa) && previous?.role === "comitative" && eachOther(at + 1)) ||
    (role === "comitative" && /^(?:와|과|랑|이랑|하고)$/.test(token.josa) && next?.role === "subject" && /^[이가]$/.test(next.josa) && eachOther(at + 2));
  const joined =
    (role === "comitative" && !!next && (isPerson(at + 1) || facts.first[at + 1])) ||
    // 아린이나 해린이한테: one or the other, and the other is a person.
    (/^(?:이나|나)$/.test(token.josa) && token.stem.length > 1 && !!next && isPerson(at + 1)) ||
    (!!previous && previous.role === "comitative" && (isPerson(at - 1) || facts.first[at - 1]) && !!role && CORE_ROLE.has(role));
  // What someone does is told after them: the verb closes the clause.
  const told =
    (subject && toldBefore(tokens, at, facts)) ||
    toldAfter(tokens, at, facts, isPerson, subject || auxiliary || role === "comitative", /^(?:은|는|도)$/.test(token.josa));
  const earlier = subject ? speakerBefore(tokens, at, facts) : { target: null, described: false };
  // 제보가 들어왔다고 했어요: what 이/가 marks before a quotation may be the subject of what was said, not the one who said it.
  const nominative = /^[이가]$/.test(token.josa);
  const others = othersIn(tokens, facts, isPerson);
  const kind = wordClass(name, context.unlistedNames);
  // 온유가 저한테 “너랑 안 놀아”라고 했어요: whom it is said to, or how, may stand before the words in quotation marks.
  const lead = tokens[quoteLead(tokens, at)];
  const speaks = (subject || auxiliary) && !!context.sentence && speaksAfter(context.sentence, lead);
  return {
    name, kind, shape: nameShape(name), linked, worded, initials, plural: !!found.plural, foreign: !initials && foreignLooking(name),
    along: role === "comitative" && alongLater(tokens, at, facts),
    animate: ANIMATE.test(token.josa), from: /^(?:로부터|으로부터)(?:는|도|만)?$/.test(token.josa), apposed,
    pointed: !!previous && !previous.josa && POINTER.has(previous.text), owned: related && !!before && (before.text === "제" || before.text === "내"), together, romance, joined, mutual,
    // 은결이랑 나 시급이 다름, 로하랑 나 싸웠어: 나 or 저 written bare right after, as people pair themselves with someone.
    withSpeaker:
      role === "comitative" && !!next &&
      (facts.first[at + 1] || (!next.josa && (next.text === "나" || (next.text === "저" && !pointedThing(tokens[at + 2]))) && !!tokens[at + 2])),
    route: /^까지/.test(token.josa) && !!previous && /^(?:에서|부터|에서부터)$/.test(previous.josa),
    topicObject: /^(?:은|는)$/.test(token.josa) && !objectAfter(tokens, at, facts),
    // 로하랑 같은 반이에요: in the same group as someone.
    sameGroup: role === "comitative" && next?.text === "같은" && groupOf(tokens[at + 2]),
    // 로하는 저랑 같은 반이에요: the same, said of the topic. Not 생윤은 저랑 같은 반이에요: the class of a subject.
    sameGroupAsTopic:
      (subject || auxiliary) && next?.role === "comitative" && (isPerson(at + 1) || facts.first[at + 1]) && tokens[at + 2]?.text === "같은" && groupOf(tokens[at + 3]) &&
      !CLASSES.has(token.stem),
    likened:
      (LIKENED.test(token.josa) && (told.did || told.didDirectly || HIT.test(next?.text ?? "")) && speakerNear(tokens, at, facts)) ||
      comparedToSomeone(tokens, at, isPerson, facts),
    measuredWithSpeaker:
      (subject || auxiliary) && !!next && /^(?:저|나|우리|저희)$/.test(next.stem) && LIKENED.test(next.josa) && !facts.closes[at] && !facts.closes[at + 1] &&
      !valuedOverSpeaker(tokens, at + 2, facts),
    // 로하만큼 해솔도 나빠요: measured against someone, with 도 or 는 as well.
    felt: ((nominative || ((subject || auxiliary) && LIKENED.test(previous?.josa ?? ""))) && feltAfter(tokens, at, facts)) || (role === "object" && seenThenFelt(tokens, at)),
    core: !!role && CORE_ROLE.has(role), auxiliary,
    // 로하조차 저를 안 믿어줘요, 해솔도 저를 의심해요: with 도, 조차 or 마저 too, where the speaker is the object right after.
    toSpeaker: (subject && (told.toSpeaker || !!earlier.target)) || (coSubject && told.toSpeaker) || (auxiliary && told.toSpeakerDirectly),
    toSpeakerDirectly: subject && (told.toSpeakerDirectly || earlier.described || earlier.target === "object" || (earlier.target === "dative" && told.didDirectly)),
    act: told.did || told.said,
    acts: ((subject || role === "comitative") && (told.did || (told.said && (!nominative || told.ordered || addressedBefore(tokens, at, facts))))) || speaks || (subject && saysOfAnother(tokens, at, facts)),
    actsDirectly: ((subject || auxiliary || role === "comitative") && told.didDirectly) || speaks,
    personActsDirectly: (subject || auxiliary || role === "comitative") && told.personDirectly,
    // With 이 or 가: not 정부는 … 담배를 피우지 않은 or 해명은 술 취해서, where the topic is what the clause is about.
    humanActsDirectly: nominative && told.humanDirectly,
    humanNounActsDirectly: nominative && told.humanNounDirectly,
    // 로하들이 모여 있어서, 해솔이들 진치고 있음: a crowd named after someone, gathered.
    moves: ((subject || auxiliary || coSubject) && told.movedDirectly) || (!!found.plural && (subject || auxiliary) && gatheredAfter(tokens, at, facts)),
    // 제가 유하를 말렸어요, and 유하를 말렸어요 with no subject at all: the speaker, left unsaid, is the one who does it.
    actedOn: ((role === "object" && told.toFirst) || (role === "dative" && told.didDirectly)) && (others.subjects - others.subject[at] > 0 || !tokens.some((other) => other.role === "subject")),
    aPerson: ((subject || auxiliary) && saidToBeAPerson(tokens, at, facts)) || ((role === "object" || !token.josa) && takenAsAPerson(tokens, at)) ||
      ((role === "object" || !token.josa) && madeToDo(tokens, at, facts)),
    shift: (subject || auxiliary) && onShiftAfter(tokens, at),
    speaks,
    cue: others.someones - others.someone[at] > 0,
    verbal:
      stemBeforeEnding(name, token.josa) || ((kind === "unknown" || kind === "shared") && nominalised(name)) ||
      // 명부를 비치하고: after an object, 하고 is the verb 하다, not "together with".
      (token.josa === "하고" && previous?.role === "object"),
    expected: !!context.knownNames?.has(name),
    contacted: contacted(tokens, at),
    honored: /^께서/.test(token.josa) && !BODIES.has(token.stem),
    quotes: speaks && !BODIES.has(token.stem) && speaksAfter(context.sentence!, lead, true),
    // Not 러시아 무관도 함께 불러 … 대응하라고 지시했다, 어떤 지원이라도 제공하라고: with 도 or 이라도 the word may be what the
    // order is about.
    ordered: subject && told.ordered && !BODIES.has(token.stem),
    asObject: role === "object",
    actedOnByPerson: role === "object" && personBefore(at, facts, others) && onPersonNext(tokens, at, facts),
  };
}

/** 모여 있어서, 쫙 깔려 있고, 진치고 있음, 우르르 몰려와: a crowd gathered somewhere, as people gather. */
const GATHERED_HERE = /^(?:모여|모였|모이더니|깔려|깔렸|깔림|진치|진쳤|진침|떼로|떼지어|우르르|몰려|뭉쳐|뭉쳤|둘러싸|둘러쌌|에워싸|에워쌌)/;
/** 복도에 로하들이 쫙 깔려 있어서: what the word with 들 does in its clause is to gather. */
function gatheredAfter(tokens: Eojeol[], at: number, facts: Facts): boolean {
  for (let index = at + 1; index < tokens.length && index <= at + REACH; index++) {
    if (GATHERED_HERE.test(tokens[index].text)) return true;
    if (facts.closes[index]) return false;
  }
  return false;
}
/** 반 애들이 다 나래를 무시해요: a person, or people, as the subject before the word, in its clause. */
function personBefore(at: number, facts: Facts, others: Others): boolean {
  for (let index = at - 1; index >= Math.max(0, at - REACH) && !facts.closes[index]; index--) if (others.subject[index]) return true;
  return false;
}
/**
 * The first thing told after the word is a verb said only of what is done to a person (무시해요, 의심하는데), not one
 * whose sense is read from what it is (소리를 치면서, 공을 때렸어요).
 */
function onPersonNext(tokens: Eojeol[], at: number, facts: Facts): boolean {
  for (let index = at + 1; index < Math.min(tokens.length, at + 1 + REACH); index++)
    if (facts.closes[index] || facts.acts[index].to) return VERB_ON_PERSON.some((stem) => matchVerb(tokens[index].text, stem));
  return false;
}

/** Bodies and crowds that take 에게 and 한테 as a person does: 정부에게서 연락이 왔다, 회사한테 돈을 보냈다. */
const BODIES = new Set(
  "정부 국가 국회 의회 기업 회사 업체 당국 언론 학교 법원 검찰 경찰 은행 병원 시청 구청 군청 정당 여당 야당 단체 협회 노조 본사 지사 학원 교회 성당 대학 재단 기관 국민 시민 주민 대중 여성 남성 노인 청년 세상 사회 시장 고객 상대 상대방 측 쪽".split(" "),
);
/** 한테서, 에게서: from whom. */
const FROM_SOMEONE = /^(?:한테서|에게서|한테선|에게선)(?:는|도|만)?$/;
/** 연락, 부재중 전화, 카톡: what comes to the speaker from someone. */
const CONTACT = /^(?:연락|전화|부재중|카톡|톡|문자|메시지|메세지|디엠|DM|dm|답장|쪽지|편지|선물|메일|이메일|협박|욕)/;
/** 보냈는데, 돈빌려준지, 갚았어요: money or a message handed over. 한테, not the written 에게: said of a person. */
const HANDED = /(?:보내|보냈|보냄|빌려|빌렸|갚았|갚아|송금|입금|건네|건넸)/;
/** 욕했어, 말했는데, 물어봤어, 사과했어요: what is said to someone, and 맞았어, 혼났어: what one gets from them. */
const SAID_TO = /^(?:욕했|욕하|욕함|욕한|말했|말함|얘기했|얘기함|물어봤|물어봄|물었|따졌|따짐|사과했|사과함|부탁했|부탁함|소리쳤|소리질|화냈|화냄|짜증냈|짜증냄|톡했|톡함|문자했|문자함|카톡했|카톡함|전화했|전화함|연락했|연락함|고백했|고백함|맞았|맞음|혼났|혼남|차였|차임|뺏겼|뺏김)/;
/**
 * 단비한테서 온 카톡, 선율에게서 마지막 연락이, 바다한테 돈빌려준지: a call or a message from the word, or money
 * handed to it, a few words on. A country or a firm takes 에게 in a report (정부에게 요구했다), not 한테서 with a call.
 */
function contacted(tokens: Eojeol[], at: number): boolean {
  const josa = tokens[at].josa;
  if (BODIES.has(tokens[at].stem)) return false;
  const from = FROM_SOMEONE.test(josa), to = /^한테(?:는|도|만)?$/.test(josa);
  if (!from && !to) return false;
  for (let index = at + 1; index < Math.min(tokens.length, at + 5); index++) {
    const word = tokens[index];
    if (from && CONTACT.test(word.stem)) return true;
    if (to && (HANDED.test(word.text) || SAID_TO.test(word.text))) return true;
  }
  return false;
}

/** 같은 반, 같은 팀: the groups one is in with another person. */
const SAME_GROUP = new Set("반 팀 조 학년 부서 동아리 과 기수 학번 무리 그룹 모임 방 라인 파트".split(" "));
/** 생윤, 확통, 미술: subjects taught at school, whose classes students share as they share a form. */
const CLASSES = new Set(
  ("국어 영어 수학 과학 사회 역사 도덕 기술 가정 기가 한문 정보 진로 보건 체육 음악 미술 문학 독서 화작 언매 확통 미적 기하 통사 통과 " +
    "한국사 세계사 동아시아사 생윤 윤사 사문 정법 한지 세지 경제 물리 화학 생명 지학 물화 생과 일어 중국어 일본어 제2외국어").split(" "),
);
/**
 * 오픈조예요, 마감조임, 야간조라서, 미들조고: the shift someone works, with the copula or bare in a roster line (로하
 * 오픈조, 해솔 마감조). Only a person works a shift.
 */
const SHIFT =
  /^(?:오픈|마감|미들|야간|주간|오전|오후|새벽|저녁|심야|평일|주말|대타)조(?:예요|이에요|에요|였어요|였어|였음|였고|였는데|였|이었|임|이고|고|인데|인|라서|이라서|라|이라|야|이야|입니다|이면|면|래|이래|죠|지|네)?[.!?~ㅋㅎ]*$/;
export const onShift = (text: string): boolean => SHIFT.test(text);
/** 주말, 평일, 요즘: when the shift is worked, between the word and the shift (가을은 주말 야간조예요). */
const WHEN_SHIFT = new Set("주말 평일 오늘 내일 요즘 맨날 매일 항상 늘 보통 원래 계속 또 이번주".split(" "));
/** 주안이 마감조인데, 가을은 주말 야간조예요: the shift right after the word, or after a word of when it is worked. */
function onShiftAfter(tokens: Eojeol[], at: number): boolean {
  const next = tokens[at + 1];
  if (!next) return false;
  if (onShift(next.text)) return true;
  return !next.josa && WHEN_SHIFT.has(next.text) && !!tokens[at + 2] && onShift(tokens[at + 2].text);
}
/** 반이에요, 팀이었어요, 학년임, 동아리예요: such a group and the copula, written on. */
function groupIs(text: string): boolean {
  for (const cut of [1, 2, 3]) {
    const noun = text.slice(0, cut), rest = text.slice(cut);
    if (SAME_GROUP.has(noun) && noun !== "그룹" && COPULA.test(rest) && (!hasFinal(noun) || /^[이입인임]/.test(rest))) return true;
  }
  return false;
}
/** 반, 반에서, 반이에요: the group itself, with a particle or the copula. */
const groupOf = (token: Eojeol | undefined) => !!token && (SAME_GROUP.has(token.stem) || groupIs(token.text));
/** 맞을까 봐, 맞았어요: being hit. Not 맞아요, "right". */
const HIT = /^(?:맞(?:을까|을지|을|았|고|는)|당할까|당할지|당할|당했|당하고|당하는|찍힐까|찍힐|찍혔|왕따당|따돌림당)/;
/** 생긴, 닮은: what someone looks like. */
const LOOKS_LIKE = /^(?:생긴|생겼|닮은|닮았|닮아)/;
/** 착한, 못된, 성실한: what someone is like to others, said of a person it describes (로하처럼 착한 애가). */
export const LIKE_IN_KIND = /^(?:착한|못된|나쁜|독한|순한|여린|약한|센|사나운|무서운|예의\s?바른|성실한|조용한|얌전한|활발한|친절한|다정한|못되게|착하게|잔인한|비열한|뻔뻔한|이기적인|싸가지\s?없는|철없는|눈치\s?없는)$/;
/** 애, 사람, 남자: a word for a person that what someone looks like is said of. */
const LOOKING_ONE = new Set("애 사람 남자 여자 남학생 여학생 아이 놈 녀석 분 학생 아저씨 아줌마 형 누나 언니 오빠 친구".split(" "));
/**
 * 준우보다 지완이가 더 심했어요, 선우처럼 생긴 애가: likened to someone else the sentence reads as a person, right after,
 * or said to look like the word, of a person.
 */
function comparedToSomeone(tokens: Eojeol[], at: number, isPerson: (index: number) => boolean, facts: Facts): boolean {
  const next = tokens[at + 1];
  if (!LIKENED.test(tokens[at].josa) || !next) return false;
  // 해솔만큼 저도 힘들었어요: the speaker, with 도 or 는, is likened to it as well as someone the clause has read.
  if ((isPerson(at + 1) || facts.first[at + 1] || FIRST_PERSON.has(next.stem)) && /^(?:이|가|은|는|도|만|께서)$/.test(next.josa) && !facts.closes[at]) return true;
  // 해솔이 로하보다 먼저 왔어요: someone read as a person right before, measured against it.
  const previous = tokens[at - 1];
  // 예전 팀장 해솔처럼, 전 담임 로하처럼: someone named after their post or who they are, written bare right before.
  if (
    previous && !previous.josa && (RELATION_BEFORE.has(previous.text) || POST_AFTER.has(previous.text)) && tokens[at].start - previous.end <= 1 &&
    !isDictionaryWord(tokens[at].stem)
  )
    return true;
  if (previous && isPerson(at - 1) && /^(?:이|가|은|는|도|만|께서)$/.test(previous.josa) && !facts.closes[at - 1] && !isDictionaryWord(tokens[at].stem)) return true;
  // 해솔 말투가 로하보다 험해요, 해솔이 키가 로하보다 커요, 라온 성격이 해솔보다 나아요: what someone has or is like,
  // measured against another's.
  const owner = tokens[at - 2];
  if (
    previous && owner && /^(?:이|가|은|는|도)$/.test(previous.josa) && MEASURED_TRAIT.has(previous.stem) &&
    isPerson(at - 2) && (!owner.josa || /^(?:의|이|가|은|는)$/.test(owner.josa)) && !facts.closes[at - 2] && !facts.closes[at - 1] && !isDictionaryWord(tokens[at].stem)
  )
    return true;
  // 로하처럼 착한 애가, 해솔만큼 못된 사람은: what a person is like, said of a person by the measure of the word.
  if (LIKE_IN_KIND.test(next.text) && !!tokens[at + 2] && LOOKING_ONE.has(tokens[at + 2].stem.replace(/들$/, ""))) return true;
  // 해솔보다 말 험한 사람은 못 봤어, 로하보다 나를 힘들게 한 사람은 없었어: measured against a person whom a clause right
  // after describes. Not 돈보다 중요한 사람: a word of the dictionary is what is measured, not someone.
  if (/^보다/.test(tokens[at].josa) && !isDictionaryWord(tokens[at].stem) && describedPersonAhead(tokens, at, facts)) return true;
  return LOOKS_LIKE.test(next.text) && !next.josa && !!tokens[at + 2] && LOOKING_ONE.has(tokens[at + 2].stem);
}
/** 말 험한 사람은, 나를 힘들게 한 사람이: a word for a person that a clause, within reach after `from`, describes. */
function describedPersonAhead(tokens: Eojeol[], from: number, facts: Facts): boolean {
  for (let index = from + 2; index < Math.min(tokens.length, from + 6); index++) {
    if (facts.closes[index - 1]) return false;
    const token = tokens[index], before = tokens[index - 1];
    if (!LOOKING_ONE.has(token.stem.replace(/들$/, "")) || !/^(?:은|는|이|가|도|)$/.test(token.josa)) continue;
    // 만든 사람: the tokenizer may cut 만든 as 만 + 든, and 갚은 as 갚 + 은.
    return (!before.josa || (/^(?:은|는|든)$/.test(before.josa) && before.text.length <= 3)) && isHangul(before.text) && describes(before.text);
  }
  return false;
}
/** 루아처럼, 루아만큼, 루아보다: likened to someone. */
const LIKENED = /^(?:처럼|만큼|보다)(?:은|는|도)?$/;
/**
 * 일이 저보다 중요했어요, 게임이 나보다 좋대: what is put before the speaker, as a thing or a cause is as often as a person.
 * The clause that goes on from `from` ends so.
 */
function valuedOverSpeaker(tokens: Eojeol[], from: number, facts: Facts): boolean {
  for (let index = from; index < Math.min(tokens.length, from + REACH); index++)
    if (facts.closes[index]) return /^(?:중요|소중|우선|좋|귀하|귀중|먼저|최고|최우선|더\s?중요)/.test(tokens[index].text);
  return false;
}
/**
 * 무서워요, 미워요, 보고 싶어요, 부러워: what the speaker feels about the one 이/가 marks, right before. Not 싫어요 or
 * 좋아요, which are as often said of a thing (시험이 싫어요).
 */
const FEELING =
  /^(?:무서워|무섭|무서웠|무서움|미워|밉|미웠|부러워|부럽|부러웠|부러움|그리워|그립|그리웠|불쌍해|불쌍하|불쌍했|불쌍함|얄미워|얄밉|얄미웠|얄미움|괘씸해|괘씸하|괘씸했|괘씸함|원망스러|원망스럽|원망스러웠)/;
/**
 * 짜증나, 극혐, 킹받네, 빡쳐, 정떨어져, 재수없어: how someone gets on the speaker's nerves, or gets angry themselves. Of a
 * word of the dictionary or an everyday word this says nothing (날씨 짜증나, 수학 극혐); it is read only for a word no
 * list has that looks like a name.
 */
const ANNOYED =
  /^(?:짜증(?:나|났|난|남|내|냄|스러|$)|극혐|꼴불견|꼴보기 ?싫|비호감|밉상|정떨어|정뚝떨|재수없|재수 ?없|어이없|역겨|징그러|징그럽|한심|노답|킹받|열받|빡치|빡쳐|빡쳤|빡침|거슬려|거슬리|거슬림|짜증스러)/;
/** 개짜증, 개무서움, 개웃김: 개 ("very", as people say it) on the word after it. */
const unprefixed = (text: string) => (/^개[가-힣]{2}/.test(text) ? text.slice(1) : text);
/** 하엘이 무서워요, 로하가 너무 미워요, 로하가 훨씬 더 무서웠어요: a feeling right after the word, or after up to two adverbs of how much. */
function feltAfter(tokens: Eojeol[], at: number, facts: Facts): boolean {
  let index = at + 1;
  // 해솔이 로하보다 더 나빠요: someone it is measured against, between.
  const measured = !!tokens[index] && LIKENED.test(tokens[index].josa);
  if (measured) index++;
  // 로하ㅋㅋ 진짜 어이없네, 해솔 ㄹㅇ 짜증나: laughter or a run of jamo between, too.
  let reach = at + (measured ? 3 : 2);
  while (index <= reach && tokens[index] && (DEGREE.has(tokens[index].text) || /^[ㄱ-ㅎㅏ-ㅣ]+$/.test(tokens[index].text))) {
    if (/^[ㄱ-ㅎㅏ-ㅣ]+$/.test(tokens[index].text)) reach++;
    index++;
  }
  const feeling = tokens[index];
  if (!feeling) return false;
  const text = unprefixed(feeling.text);
  // 어이 없네, 재수 없어: the same written apart.
  const apart = !feeling.josa && text.length <= 2 && !!tokens[index + 1] && ANNOYED.test(text + tokens[index + 1].text);
  if (apart) index++;
  return (FEELING.test(text) || TRAIT.test(text) || ANNOYED.test(text) || apart) && (index + 1 >= tokens.length || facts.closes[index] || !tokens[index + 1].role);
}
/**
 * 심해요, 나빠요, 못됐어요, 착해요, 독해요: what someone is like to others. Of a thing only words of the dictionary say
 * so (통증이 심해요, 날씨가 나빠요, 가격이 착해요). Not 심하게, how much something is done.
 */
const TRAIT =
  /^(?:심하(?!게)|심해|심했|심함|나쁘|나빠|나빴|나쁨|못되|못돼|못됐|못됨|착하(?!게)|착해|착했|착함|독하(?!게)|독해|독했|독함|(?:잔인|비열|치사|교활|무례|뻔뻔|야비)(?:하(?!게)|해|했|함)|사나워|사나웠|사나움|사납)/;
const DEGREE = new Set("너무 진짜 정말 좀 완전 엄청 제일 가장 많이 조금 되게 넘 개 존나 겁나 왜케 왜이렇게 아직도 여전히 또 더 훨씬 진짜로 정말로".split(" "));
/** 보면, 봐도, 보기만 해도, 봤는데, 마주치면: seeing someone, or meeting them, as what brings on a feeling. */
const SEEING = /^(?:보면|봐도|보니까|보니|보기만|봤는데|봤더니|보자마자|마주치면|마주쳤는데|만나면|만났는데)$/;
/** 볼 때, 봤을 때, 마주칠 때마다: the same, with 때 after it. 볼 alone is a cheek, or a ball. */
const SEEING_WHEN = /^(?:볼|봤을|마주칠|마주쳤을|만날|만났을)$/;
/**
 * 무서워요, 숨이 막혀요, 소름 돋아요, 심장이 뛰어요, 눈물이 나요, 토할 것 같아요: how the sight of someone takes the speaker.
 * A thing does it too (피를 보면 무서워요), but for words no list has that look like names, it is said of people.
 */
const TAKEN_BY =
  /(?:무서|무섭|미워|밉|소름|숨막|숨이? (?:[가-힣]{1,2} )?(?:막|안 ?쉬)|심장이? (?:[가-힣]{1,2} )?(?:뛰|두근|쿵|벌렁|내려앉)|가슴이? (?:[가-힣]{1,2} )?(?:뛰|두근|답답|철렁|쿵|벌렁|내려앉)|눈물이? (?:[가-힣]{1,2} )?(?:나|났)|화가? (?:[가-힣]{1,2} )?(?:나|났|치밀)|화나|화났|짜증|토할|구역질|떨려|떨렸|떨림|겁이? (?:[가-힣]{1,2} )?(?:나|났)|겁나|겁났|불안|긴장|피하게 ?돼|도망가고)/;
/**
 * 로하를 보면 숨이 턱 막혀요, 해솔이를 볼 때마다 무서워요: the one whose sight brings on what the speaker feels, a few
 * words on.
 */
function seenThenFelt(tokens: Eojeol[], at: number): boolean {
  const seeing = tokens[at + 1];
  if (!seeing) return false;
  const from =
    SEEING.test(seeing.text) ? at + 2
    : SEEING_WHEN.test(seeing.text) && /^때(?:마다|면|는|에)?$/.test(tokens[at + 2]?.text ?? "") ? at + 3
    : -1;
  if (from < 0) return false;
  const rest = tokens.slice(from, from + 4).map((token) => token.text).join(" ");
  return TAKEN_BY.test(rest);
}
/** 저도 루아처럼: the speaker as the subject of the word's clause, just before or after it. */
function speakerNear(tokens: Eojeol[], at: number, facts: Facts): boolean {
  for (let index = Math.max(0, at - 2); index < Math.min(tokens.length, at + 3); index++)
    if (index !== at && FIRST_PERSON.has(tokens[index].stem) && !facts.closes[index] && /^(?:도|는|은|가|이|만)$/.test(tokens[index].josa)) return true;
  return false;
}

/** 계산은 저를 … , 로하는 제 가방을 …: an object, or the speaker as one, in the word's own clause after it. */
function objectAfter(tokens: Eojeol[], at: number, facts: Facts): boolean {
  for (let index = at + 1; index < Math.min(tokens.length, at + 1 + REACH); index++) {
    if (tokens[index].role === "object" || facts.target[index] === "object") return true;
    if (facts.closes[index]) return false;
  }
  return false;
}

/** Is the evidence enough? */
export function decideGivenName(e: NameEvidence): GivenName | null {
  const T = NAME_THRESHOLDS;
  const { name, shape, kind } = e;
  const strong = (by: NameReason): GivenName => ({ name, strong: true, by });
  const weak = (by: NameReason): GivenName => ({ name, strong: false, by });
  // 화정에서 운정까지: a place.
  if (e.route) return null;
  // 원무과장님이: where they work.
  if (DEPARTMENT.test(name)) return null;
  // 로하들이 몰려와서, 해솔이들이랑: a name with 들 is a guess unless a list or the text gives it as a name. Kinds of
  // people are said so too (관종들이, 잼민들이), and the lists of what people are called have some of them, so of a word
  // no hand list has only one that looks like a name, or one the linking 이 marks, is read at all.
  // 민수들이 또 몰려옴, 지훈들한테: a name of the hand list with 들, where a person stands in the sentence.
  if (e.plural && kind === "listed" && !e.expected)
    return e.core || e.auxiliary || e.animate || e.together || e.joined || e.apposed || e.toSpeaker ? strong("list") : null;
  if (e.plural && kind !== "listed" && !e.expected) {
    if (!(kind === "unknown" && shape >= T.act) && !(e.linked && (kind === "known" || kind === "widely" || kind === "unknown"))) return null;
    const read = decideGivenName({ ...e, plural: false });
    return read && { ...read, strong: false };
  }
  const grammar: NameReason | null =
    e.animate ? "particle" : e.apposed ? "relation" : e.together || e.sameGroup ? "together" : e.joined ? "joined" : null;
  // 한결 왔어, 한결 나 밀침: a name of the hand list that is also an adverb, read bare before what the adverb would go
  // with, is someone where the sentence tells what they do or feel. 한결 나음, 한결 편해졌어요 tell how much.
  // 한결 나아짐 ㅠ 어제 죽 시켜 먹고 잠: what is done has to be in the word's own clause.
  if (kind === "listed" && isAdverbName(name)) return grammar || e.toSpeaker || e.actsDirectly || e.moves || e.felt ? strong("list") : null;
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
  if (kind === "dictionary" && !e.verbal && e.apposed && (e.core || e.auxiliary) && (e.personActsDirectly || (!e.auxiliary && (e.asObject ? e.actedOnByPerson : e.actedOn))) && shape >= T.evidence)
    return strong("relation");
  // Nor 동생 인형을 던졌어요, 언니 계정을 지웠어요: what is done to anything is no reason to take a thing for someone.
  // 동생 나리가 자꾸 내 옷 입고 나가: after such a word, a word of the dictionary that looks very much like a name and does
  // what a person does further on, as a guess.
  if (kind === "dictionary" && !e.verbal && e.apposed && !e.asObject && (e.core || e.auxiliary) && e.acts && shape >= T.dictionaryEvidence) return weak("relation");
  // 도하가 제 뒷담을 하고 다녀요, 다래가 저를 밀쳤어요: a word of the dictionary that looks like a name, doing to the speaker or to
  // what is theirs what only a person does, stays a guess. Not 통지가 저한테 왔어요, 부채가 저를 괴롭혔어요 or 사태가 저를 힘들게 했어요.
  // Nor 계산은 다 저한테 떠넘겼어요: a topic with no object of its own is as often what is done.
  // Nor 수학이 나를 때렸다, of a subject at school.
  if (kind === "dictionary" && !e.verbal && e.toSpeakerDirectly && e.personActsDirectly && !e.topicObject && shape >= T.act && !CLASSES.has(name)) return weak("speaker");
  // 해온과 저는 친구예요, 해온이랑 제가: with the speaker, a word of the dictionary that looks like a name, as a guess. Not
  // 장관에게, 임원과 직원: a particle or another person alone is as often a word for a person (장관, 배우, 대중).
  if (kind === "dictionary" && !e.verbal && e.withSpeaker && shape >= T.act) return weak("joined");
  // 이레가 저보다 먼저 들어왔어요: measured against the speaker in what they do, as a guess. Not 바다가 저보다 넓어요.
  if (kind === "dictionary" && !e.verbal && e.measuredWithSpeaker && (e.acts || e.moves || e.humanActsDirectly) && shape >= T.act) return weak("joined");
  // 선배가 온유를 밀쳤어요: what someone does to a person right after it, and to no thing the word could be, as a guess. Not 선배가 문짝을 때렸어요.
  if (kind === "dictionary" && !e.verbal && e.actedOnByPerson && shape >= T.dictionaryEvidence) return weak("act");
  // 이레랑 같은 팀이었어요: in the same group as someone, as a guess. Not 미술은 저랑 같은 반이에요: a class too.
  if (kind === "dictionary" && !e.verbal && e.sameGroup && shape >= T.act) return weak("together");
  // 남편이 이레랑 바람났어요, 소망이랑 사귄대요: the other side of a romance, as a guess. Not 모기랑 싸웠어요 or 회사랑 계약했어요:
  // a fight or a deal is had with a thing or a firm too. Nor 연하랑 결혼했어요 or 장남과 결혼했어요: who the other side was.
  if (kind === "dictionary" && !e.verbal && e.romance && shape >= T.act && !WHO.has(e.name) && !PERSON_NOUN.has(e.name) && !AGE_SIDE.has(e.name)) return weak("together");
  // 해봄이랑 마주쳤어: with someone, as a guess for a word of the dictionary that looks very much like a name. Not 고양이랑 놀았어.
  if (kind === "dictionary" && !e.verbal && e.together && shape >= T.dictionaryEvidence && !/^(?:연하|연상|동갑|또래|초면|남남)$/.test(name) && !ANIMAL.has(name) && !WHO.has(name) && !PERSON_NOUN.has(name)) return weak("together");
  // 바다한테서 부재중 전화가 와 있었음, 단비한테서 온 카톡: a call or a message from it, or money handed to it, as a guess.
  // 새봄께서 또 지각하셔서: the honorific subject.
  if (kind === "dictionary" && !e.verbal && (e.contacted || e.honored) && shape >= T.evidence && !ANIMAL.has(name)) return weak("particle");
  // 보배가 "그 돈 원래 내 거였잖아"라고 하더라고요: who says what is quoted, as a guess.
  if (kind === "dictionary" && !e.verbal && e.quotes && shape >= T.evidence) return weak("act");
  // 도하가 학원 끝나고 놀이터로 나오라고 했어요: who orders or suggests what is said, as a guess, for a word of the dictionary
  // that looks much like a name.
  if (kind === "dictionary" && !e.verbal && e.ordered && shape >= T.act) return weak("act");
  // 가을이 맨날 뒷북 침, 새봄이 또 결석했어요: what nothing but a person does, in its own clause, as a guess for a word of the
  // dictionary that looks like a name. Not 회사가 사과했어요, 하늘이 울었어요 (a word that looks little like a name).
  if (kind === "dictionary" && !e.verbal && e.humanActsDirectly && shape >= T.act) return weak("act");
  // 이레 오늘 지각, 소망 또 결석: the noun of what only a person does, ending the message, as for a word people use too.
  if (kind === "dictionary" && !e.verbal && e.humanNounActsDirectly && shape >= T.act) return weak("act");
  // 주안이 마감조인데, 가을은 주말 야간조예요: the shift someone works, as a guess for a word of the dictionary that looks like
  // a name. Only a person works a shift.
  if (kind === "dictionary" && !e.verbal && e.shift && shape >= T.act) return weak("is");
  if (kind === "everyday" || kind === "listed" || kind === "dictionary" || e.verbal) return null;
  // 테드한테 맞았어요, 미르랑 싸웠어요, 친구 테드가 저를 불렀어요: of a word written as a foreign word is, only what a thing
  // cannot take or do makes a person. Not 친구 보드를 빌렸어요, 보드가 부러졌어요. 테드가 저를 때렸어요 alone stays a guess.
  if (e.foreign) {
    const shown: NameReason | null =
      e.animate ? "particle" : e.together ? "together" : e.joined ? "joined" : e.apposed && (e.toSpeakerDirectly || e.actsDirectly) ? "relation" : null;
    // 테드는 그날 결근했어요 as a guess. Not 민수가 페트를 던졌어요: a thing is thrown too.
    // 다들 미르를 의심하는데: what is done only to a person, as a guess.
    return shown ? strong(shown) : e.toSpeakerDirectly ? weak("speaker") : e.actsDirectly || e.actedOnByPerson ? weak("act") : e.aPerson ? weak("is") : null;
  }
  if (kind === "known") return grammar ? strong(grammar) : e.core || e.auxiliary ? strong("list") : e.likened ? weak("act") : null;
  if (kind === "wordlike") {
    // 직원 지원을 받았어요, 이웃 사랑이: after a word for a person an everyday word is still a word, unless someone acts or the
    // person is the speaker's (제 친구 유리가).
    const shown = e.animate ? "particle" : e.together ? "together" : e.joined ? "joined" : e.apposed && (e.owned || toldDirectly || e.toSpeakerDirectly) ? "relation" : null;
    // 이슬이야말로 진짜 주동자예요: said to be a person, as a guess. 나래를 무시해요: what is done only to a person.
    return shown ? strong(shown) : e.toSpeakerDirectly ? strong("speaker") : (e.aPerson || e.actedOnByPerson) && shape >= T.act ? weak("is")
      // 유리가 나오라고 했어요, 지수가 저한테 “…”라고 했어요: who says what is quoted or ordered, as a guess.
      // 보람 오늘 지각: the noun of what only a person does, ending the message, as a guess for a name that is a word too.
      : (e.ordered || e.quotes || e.humanActsDirectly || e.humanNounActsDirectly) && shape >= T.act ? weak("act")
      // 셋째 경미가 패물함을 들고 갔다: after a word for who someone is, acting, as a word of the dictionary that looks as
      // much like a name is read.
      : e.apposed && (e.core || e.auxiliary) && e.acts && shape >= T.dictionaryEvidence ? weak("relation")
      // 보람이랑 나 같은 반임: with the speaker, as for a word of the dictionary. 슬기가 저보다 많이 받았어요: measured against
      // the speaker.
      : (e.withSpeaker || e.measuredWithSpeaker) && shape >= T.act ? weak("joined") : null;
  }
  if (kind === "widely") {
    if (grammar) return strong(grammar);
    if (e.toSpeaker) return strong("speaker");
    if (!e.core && !e.auxiliary) return e.likened ? weak("act") : null;
    // Many people bear it, and here someone does something: 현아가 먼저 전화했어요. Alone it stays a guess.
    return told || e.cue || e.aPerson ? strong("list") : e.core ? weak("list") : null;
  }
  // A name that is also an entry of the dictionary (의석, 상원), which has to act itself, or a word no list has.
  const shared = kind === "shared";
  if (grammar && (shared || shape >= T.evidence)) return strong(grammar);
  // 채율과 같이 집에 갔어요, 로하랑 함께 왔어요: along with someone, for a word no list has that looks like a name. Not 협진과
  // 함께 치료했다 or 살자와 같이 평점을 믿지 않는 영화, where 같이 is "like".
  if (!shared && e.along && shape >= T.act) return strong("together");
  // 해솔이랑 로하가 서로 미뤄요: one of two who do something to each other, as a guess; firms and countries do so too, but
  // those are words.
  if (!shared && e.mutual && shape >= T.act) return weak("together");
  // 로하는 저랑 같은 반이에요: in the same group as the speaker or someone, as a guess; a class of a school is said so too.
  if (e.sameGroupAsTopic && (shared || shape >= T.act)) return weak("together");
  // 로하랑 나 같은 반임, 로하랑 나 시급이 다름: with the speaker, as a guess, as a word of the dictionary is read so too.
  if (e.withSpeaker && (shared || shape >= T.act)) return weak("joined");
  // 로하는 그날 학교에 안 왔어요, 로하가 내일 온다고 했어요: the one who comes or goes, as a guess. Not 택배가 왔어요 or
  // 전기가 나갔어요, which no name reads.
  if (!shared && e.moves && shape >= T.act) return weak("act");
  // 저도 루아처럼 당할까 봐: likened to the speaker. 하엘이 무서워요: feared, hated or missed as only a person is, as a guess.
  if (!shared && (e.likened || e.felt || e.measuredWithSpeaker) && shape >= T.act) return weak("act");
  // 로하로부터 협박을 당했어요, 해솔로부터 연락이 왔어요: from someone, as a guess. A firm or a body is said so too
  // (정부로부터), but those are words.
  if (!shared && e.from && shape >= T.act) return weak("particle");
  // 걔 로하가 진짜 이상해, 얘 해솔이 맞지?: right after 걔, 얘 or 쟤 written bare, the one it points at, as a guess. Not 걔
  // 프사가 바뀜 or 걔 성격이: what is theirs is an everyday word, or looks little like a name.
  if (!shared && e.pointed && (e.core || e.auxiliary) && shape >= T.act) return weak("relation");
  // 로하는 착한 애예요, 로하가 범인이에요: said to be a person, as a guess; a pet is 착한 애 too. Not for a word of the
  // dictionary, which is so often a word for a person itself: 최고 부자는 … 회장이다, 회견을 한 여성은 … 사람이라고.
  if (e.aPerson && (shared || shape >= T.act)) return weak("is");
  // 수안이 저를 밀쳤어요. Not 다음 날 원청이 공문을 보냈어요: the speaker has to be the one it is done to.
  if (shared && e.toSpeakerDirectly) return strong("speaker");
  if (e.toSpeaker && (shared || shape >= T.evidence)) return weak("speaker");
  // 서하가 계속 전화를 해요, 루아도 같이 웃었어요, 노아는 못 봤다고 했어요: what only a person does or says.
  if (told && (shared || shape >= T.act)) return weak("act");
  // 로하가 몰래 사진을 찍었어요: what nothing but a person does, told in the word's own clause.
  if (!shared && (e.humanActsDirectly || e.personActsDirectly) && shape >= T.act) return weak("act");
  if (shared || !e.core) return null;
  if (e.cue && shape >= T.cue) return weak("cue");
  return shape >= T.plain ? weak("shape") : null;
}

/** The given name token `at` carries, if the sentence gives enough reason to read one. */
/** 개웃김, 개빡침, 개착함: 개 ("very", as people say it) on what is said of someone. Not 개발했어 or 개학함: words of their own. */
const VERY_ON =
  /^개(?=웃기|웃겨|웃김|웃겼|무섭|무서|짜증|싫|귀엽|귀여|예쁘|예뻐|잘생|못생|착하|착해|착함|나쁘|나빠|빡치|빡쳐|빡침|킹받|열받|어이없|이상하|이상해|이상함|멋있|멋지|한심|얄밉|얄미|불쌍|못되|못됐|싸가지|재수|극혐|소름|별로|성격)/;
export function readGivenName(tokens: Eojeol[], at: number, isPerson: (index: number) => boolean, context: NameContext = {}): GivenName | null {
  // 로하 개웃김, 해솔이 개빡쳐: read what is said of the word as if written without 개.
  if (tokens.some((token, index) => index > at && index <= at + 3 && VERY_ON.test(token.text)))
    tokens = tokens.map((token, index) => (index > at && index <= at + 3 && VERY_ON.test(token.text) ? { ...token, text: token.text.slice(1), stem: token.stem.slice(1) } : token));
  const evidence = givenNameEvidence(tokens, at, isPerson, context);
  return evidence ? decideGivenName(evidence) : null;
}

/** 지시함, 명령했어요: ordering, by one in a post. */
const ORDERS = /^(?:지시|명령)(?:하|해|했|함|한|할|합)/;
/** 엄마 또 뭐라 함, 팀장 뭐라고 그럼: finding fault with someone or scolding them, as chat says it. */
const FAULT_FOUND = /^뭐라(?:고)?(?:하|함|했|해|합|한|그러|그래|그랬|그럼)/;
/** 엄마 아빠 또 싸움, 형 여친이랑 헤어짐: what two people do with each other, one of whom the word is. */
const RECIPROCAL = "싸우 다투 사귀 헤어지 화해하 말다툼하 절교하 결혼하 이혼하 동거하".split(" ");
const faultFound = (tokens: Eojeol[], at: number) =>
  FAULT_FOUND.test(tokens[at].text) || (/^뭐라(?:고)?$/.test(tokens[at].text) && /^(?:하|함|했|해|합|한|그러|그래|그랬|그럼)/.test(tokens[at + 1]?.text ?? ""));
/** 월급, 보증금, 용돈: what someone is owed by one who pays it. */
const PAY = /^(?:월급|급여|임금|알바비|주급|일당|보증금|용돈|퇴직금|수당|월세|양육비|생활비|체불임금)$/;
/** 줌, 안 줬어, 돌려줌, 입금함: giving it, or not. */
const GIVE = /^(?:주|줘|줬|줌|준|줄|돌려주|돌려줘|돌려줬|돌려줌|돌려준|입금|지급|정산)/;
/**
 * 엄마 또 화냄, 팀장 오늘 또 야근 시킴, 형 내 방 맘대로 들어옴, 아빠 늦게 옴: read as if 이/가 followed the word at `at`,
 * whether its own clause tells what a person did, did to the speaker or where they went. A word for who someone is,
 * written bare, is the one who acts only with that (mentions.ts).
 */
export function actsAsSubject(tokens: Eojeol[], at: number, isPerson: (index: number) => boolean): boolean {
  const token = tokens[at];
  const as: Eojeol = { ...token, josa: hasFinal(token.stem) ? "이" : "가", role: "subject" };
  const changed = [...tokens.slice(0, at), as, ...tokens.slice(at + 1)];
  const facts = sentenceFacts(changed);
  const told = toldAfter(changed, at, facts, isPerson, true);
  // 누나 내 옷 또 입고 나감, 엄마 내 생일 까먹음: the speaker or what is theirs in the same clause, with no one else
  // there to do it. 아빠 술 마시고 늦게 옴: what they did or where they went in a clause that goes on from it (-고,
  // -서), which is still theirs.
  let aimed = false, sequel = false, paid = false;
  for (let index = at + 1; index < changed.length && index <= at + REACH; index++) {
    if (changed[index].role === "subject" && !facts.closes[index]) break;
    // 부장 주말에 업무 지시함: what one in a post orders, which news tells of anyone in power as well (so not PERSON_VERB).
    if (!sequel && (ORDERS.test(changed[index].text) || faultFound(changed, index) || RECIPROCAL.some((stem) => matchVerb(changed[index].text, stem)))) return true;
    // 사장 월급 두 달째 안 줌, 집주인 보증금 안 돌려줌: the pay or the deposit someone owes, given or not.
    if (!sequel && PAY.test(changed[index].stem)) paid = true;
    if (paid && GIVE.test(changed[index].text)) return true;
    if (facts.target[index] && !sequel) aimed = true;
    if (sequel && (facts.acts[index].did || facts.acts[index].moved)) return true;
    if (!facts.closes[index]) continue;
    if (facts.acts[index].said || !SEQUEL.test(changed[index].text)) break;
    sequel = true;
  }
  return (told.didDirectly && told.personDirectly) || told.toSpeakerDirectly || told.movedDirectly || aimed;
}

/**
 * The clause the word at `at` stands in: from after the verb that closes the one before it, up to its own verb.
 * `onPerson` says whether the clause tells of something done to a person. For reading who acts in which clause
 * (mentions.ts).
 */
/**
 * 돈만 받고 잠수탄 정훈 ㅋㅋ, 집앞까지 찾아온 재윤.., 나한테 보내준 시온.: a bare word right after a verb that tells of it,
 * at the end of the message or before laughter or a stop, is the one who did what the clause tells. Only where that verb
 * is what a person does to someone or says; not 어제 산 가방.., 따라온 고양이 ㅋㅋ, 보내준 캡처: a word of the lists.
 * 떨군 그 도윤: 그 may stand between. A word no list has is a guess by its shape.
 */
export function clauseHeadName(tokens: Eojeol[], at: number, sentence: string, context: NameContext = {}): GivenName | null {
  const token = tokens[at];
  // 귓속말하는 로하랑 해솔 ㅡㅡ: the first of the two the clause tells of, with 랑 before the second.
  if (/^(?:랑|이랑|하고|와|과)$/.test(token.josa)) {
    const first = token.stem;
    if (first.length !== 2 || !isHangul(first) || !tokens[at + 1] || !clauseHeadName(tokens, at + 1, sentence, context)) return null;
    const kind = wordClass(first, context.unlistedNames);
    if (kind === "everyday" || kind === "dictionary" || !nameLike(first)) return null;
    if (/^(?:listed|known|widely)$/.test(kind)) return { name: first, strong: !isDictionaryWord(first), by: "act" };
    return nameShape(first) >= NAME_THRESHOLDS.act ? { name: first, strong: false, by: "act" } : null;
  }
  // 채율이랑 태이 ㅡㅡ: the tokenizer may cut 태이 as 태 + 이.
  const word = token.josa === "이" && token.stem.length === 1 ? token.text : token.josa ? "" : token.text;
  if (!word || !isHangul(word) || word.length !== 2) return null;
  let verbAt = at - 1;
  // 사진 처음 받은 애 예서, 제일 먼저 온 사람 로하: a word for a person between, which the name then says who it is.
  const personBetween = !!tokens[verbAt] && !tokens[verbAt].josa && /^(?:애|사람|놈|녀석|새끼|년|분|남자|여자|남자애|여자애|친구)$/.test(tokens[verbAt].text) && verbAt > 0;
  if (personBetween) verbAt--;
  if (tokens[verbAt] && !tokens[verbAt].josa && /^(?:그|저)$/.test(tokens[verbAt].text)) verbAt--;
  // 귓속말하는 나연이랑 민서: the second of two the clause tells of, after the first with 랑.
  if (tokens[verbAt] && /^(?:랑|이랑|하고|와|과)$/.test(tokens[verbAt].josa) && tokens[verbAt].stem.length === 2 && isHangul(tokens[verbAt].stem)) verbAt--;
  const verb = tokens[verbAt];
  const facts = sentenceFacts(tokens);
  const told = (index: number) => {
    const act = facts.acts[index];
    return act.did || act.human || act.to || act.said;
  };
  // 잠수 탄: a verb of one syllable only as part of what people do, written apart. 귓속말하는: the tokenizer may cut 는.
  // 받은 애, 온 사람: before a word for a person, any verb that tells of them, a verb of one syllable or one the tokenizer
  // cut as 받 + 은.
  if (!verb || !modifiesNext(verb.text) || (verb.text.length < 2 && !facts.acts[verbAt].human && !personBetween)) return null;
  // 표정을 한번 보라, 이번 로하: 한번, 이번, 그런 end as a verb that tells of the next word does, but are not one.
  if (!verb.josa && NOT_ADNOMINAL.has(verb.text)) return null;
  if (verb.josa && !(/^(?:는|은)$/.test(verb.josa) && (verb.josa === "는" || personBetween) && (/하$/.test(verb.stem) || isVerbStem(verb.stem)))) return null;
  const next = tokens[at + 1];
  const gap = sentence.slice(token.end, next ? next.start : sentence.length);
  if (next && !(personBetween ? /[.…!?;,，]/ : /[.…!?;]/).test(gap) && !AFTER_LAST.test(next.text)) return null;
  // 어제 다녀온 성수, 나랑 같이 간 강릉: where one goes is a place.
  if (facts.acts[verbAt].moved && !told(verbAt) && !personBetween) return null;
  // 맨날 나랑 급식 같이 먹던, 나한테 보내준, 내 계정으로 랭겜 돌려서 티어 떨군: what a person does, or the speaker in the
  // clause, back to where the message before it ended.
  let evidence = told(verbAt) || personBetween;
  for (let index = verbAt - 1; !evidence && index >= Math.max(0, verbAt - 7); index--) {
    const before = tokens[index];
    if (AFTER_LAST.test(before.text) || /[.…!?]/.test(sentence.slice(before.end, tokens[index + 1].start))) break;
    if (!before.josa && /(?:음|함|됨|임|짐|요|다)$/.test(before.text) && isVerbalWord(before.text)) break;
    evidence = told(index) || facts.first[index] || !!facts.target[index];
  }
  if (!evidence) return null;
  const kind = wordClass(word, context.unlistedNames);
  if (kind === "everyday" || kind === "dictionary" || !nameLike(word)) return null;
  if (/^(?:listed|known|widely)$/.test(kind)) return { name: word, strong: !isDictionaryWord(word), by: "act" };
  return nameShape(word) >= NAME_THRESHOLDS.act ? { name: word, strong: false, by: "act" } : null;
}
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

/**
 * May a household be called after this name with 네 and what stands between (이 or nothing)? 루아네, 채율이네 and 채율네
 * (as written; 채율이네 as said). Not 로하이네, nor 괜찮네 or 부럽네: the stem of a verb and the ending -네.
 */
export const householdOf = (name: string, linking: string) =>
  linking === "이" ? hasFinal(name[name.length - 1]) : !hasFinal(name[name.length - 1]) || !isPredicateStem(name);
/** The two syllables in front of what marks a name: 채율이 → 채율, 채율의, 루아네, 채율이네, 채율네. */
function markedName(text: string): { name: string; marked: boolean } | null {
  if (/^[가-힣]{2}$/.test(text)) return { name: text, marked: false };
  if (/^[가-힣]{3}$/.test(text) && text.endsWith("이") && hasFinal(text[1])) return { name: text.slice(0, 2), marked: true };
  if (/^[가-힣]{3}$/.test(text) && text.endsWith("의")) return { name: text.slice(0, 2), marked: true };
  if (/^[가-힣]{3}$/.test(text) && text.endsWith("네") && householdOf(text.slice(0, 2), "")) return { name: text.slice(0, 2), marked: true };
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
/** 무리, 패거리, 일당, 일행, 크루, 팸: a gang or a party, after whose it is (로하 무리가, 채율이네 패거리가, 태이 크루가). */
export const GROUP_AFTER_NAME = new Set("무리 패거리 일당 일행 가족 일가 일가족 식구 크루 팸 패밀리".split(" "));
/** 가족, 일가: someone's family, before which even a word of the dictionary is the name (진수 일가와, 하늘 가족이). */
export const FAMILY_GROUP = new Set("가족 일가 일가족 식구".split(" "));
const POST_AFTER = new Set(
  (
    "팀장 과장 부장 차장 대리 주임 실장 사장 대표 매니저 점장 원장 코치 감독 교수 이사 본부장 센터장 지점장 소장 작가 피디 기자 강사 디자이너 프로 " +
    // 로하 학생이, 해솔 반장이, 채율 인턴이: who someone is at school or at work. A school, a firm or a town stands there
    // as often (한빛 학생, 토스 인턴), so a word no list has stays a guess here too.
    "학생 반장 부반장 회장 부회장 총무 조장 교사 선생 조교 교감 교장 관장 사범 교관 직원 사원 인턴 알바생 알바 선수 간호사 상담사 상무 전무 " +
    // 로하 선임이, 해솔 책임님이, 채율 주무관이: posts at a firm or an office.
    "선임 책임 수석 주무관 사무관 계장 파트장 그룹장 셀장 부팀장 연구원 이사장 국장 사무장 " +
    // 민수 아저씨가, 라온 아줌마가: a grown-up the speaker knows by name. Where they work or what they bring stands there as
    // often (경비 아저씨, 택배 아저씨), so a word no list has stays a guess.
    "아저씨 아줌마 아주머니"
  ).split(" "),
);
/** 민수 아저씨가, 라온 아줌마가: words for a grown-up that a name before them makes someone's own. */
export const NAMED_ELDER = new Set(["아저씨", "아줌마", "아주머니", "어르신", "노인"]);
/**
 * 로하 아들이, 해솔 동료가, 채율 룸메가: someone else the named person has: a child, family by marriage, a partner, a
 * mate at school, work or home, a close friend.
 */
const KIN_ALSO = new Set(
  (
    "아들 딸 와이프 신랑 배우자 며느리 사위 손자 손녀 외삼촌 외숙모 이모부 고모부 큰아버지 작은아버지 외할머니 외할아버지 시어머니 시아버지 " +
    "시누이 시누 올케 처남 처제 처형 매형 매제 형부 형수 제부 시동생 새언니 새엄마 새아빠 계부 계모 친오빠 친언니 친형 친누나 " +
    "사촌동생 사촌형 사촌언니 사촌오빠 사촌누나 전남친 전여친 전남편 전처 전부인 전와이프 전애인 약혼자 남사친 여사친 썸남 썸녀 " +
    "동기 동료 동창 급우 짝꿍 짝지 룸메이트 룸메 절친 베프 찐친 단짝 소꿉친구 불알친구"
  ).split(" "),
);
/**
 * 채율 부부가, 로하 내외가, 해솔 모녀가: the named person and their spouse, parent, child or sibling, as a pair. 로하 라인
 * 애들이: the clique someone leads; a brand has a 라인 too (데님 라인), so a word no list has is a guess there.
 */
export const PAIR_AFTER_NAME = new Set("부부 내외 커플 모녀 부녀 남매 라인".split(" "));

/** 로하 일당이에요, 해솔 일행이었고, 채율 무리임: a gang or a pair and then the copula. The word for the gang, or null. */
export function groupThenCopula(text: string): string | null {
  for (const noun of [...GROUP_AFTER_NAME, ...PAIR_AFTER_NAME]) {
    if (text.length <= noun.length || !text.startsWith(noun)) continue;
    const rest = text.slice(noun.length);
    if (COPULA.test(rest) && (!hasFinal(noun[noun.length - 1]) || /^[이입인임]/.test(rest))) return noun;
  }
  return null;
}

export function givenNameBefore(token: Eojeol, next: Eojeol | undefined, context: NameContext = {}): GivenName | null {
  if (!next) return null;
  // 로하 친구들이, 채율 선배들한테: more than one of them.
  const stem = next.stem.length > 2 && next.stem.endsWith("들") ? next.stem.slice(0, -1) : next.stem;
  // 채율 선배님이, 로하 언니가: the 님 people add to a title or a word for family.
  const title = stem.length > 1 && stem.endsWith("님") ? stem.slice(0, -1) : stem;
  if (KIN_AFTER.has(stem) || KIN_AFTER.has(title) || KIN_ALSO.has(stem))
    return nameBeforeNoun(
      token.text,
      "kin",
      context,
      FAMILY_AFTER.has(stem) || FAMILY_AFTER.has(title) || FAMILY_GROUP.has(stem) ? true : PARTNER_OR_CHILD.has(stem) ? "partner" : false,
      !token.josa,
    );
  // 로하 무리가, 채율이네 패거리가: the gang that goes with someone.
  if (GROUP_AFTER_NAME.has(stem) || (PAIR_AFTER_NAME.has(stem) && stem !== "라인")) return nameBeforeNoun(token.text, "kin", context, FAMILY_GROUP.has(stem), !token.josa);
  if (!POST_AFTER.has(title) && !(stem === "라인" && !token.josa)) return null;
  const read = nameBeforeNoun(token.text, "kin", context, false);
  if (!read) return null;
  const kind = wordClass(read.name, context.unlistedNames);
  return kind === "listed" || kind === "known" || kind === "widely" ? read : { ...read, strong: false };
}

/**
 * 로하의 행동은, 해솔이 언행이, 로하의 폭언 때문에: how someone behaved, or what is asked against them, after whose it
 * is. A firm or a school has 태도 and 행위 too, but those are words.
 */
/**
 * The deed after a name, as a noun with a particle of its own (로하의 행동은, 해솔이 언행이). Not 해솔이 사과 안 함 or 로하
 * 거짓말 잘함: bare, or as the object, the noun is what the one 이/가 marks did. After 의 any particle will do.
 */
export const isDeed = (token: Eojeol | undefined, genitive = false) =>
  !!token && DEEDS.has(token.stem) && (genitive || (!!token.josa && !/^[을를]$/.test(token.josa)));
const DEEDS = new Set(
  ("행동 행위 언행 행실 품행 태도 폭언 폭행 폭력 욕설 괴롭힘 협박 위협 거짓말 가해 가해행위 범행 행패 횡포 따돌림 학대 성희롱 성추행 스토킹 집착 " +
    "처벌 징계 엄벌 선처 처분 사과 반성 사과문 반성문 " +
    // 로하 고백 거절했더니, 해솔 저격글 아직 안 지움: what someone said to another or posted about them.
    "고백 저격 저격글 " +
    // 로하 가식 쩔어, 해솔 허세 장난 아님: how someone puts on a show or meddles.
    "가식 허세 내숭 오지랖 뒷담 뒷담화 이간질 갑질 텃세 생색 위선 " +
    // 채율 구속영장 기각됐대, 로하 사건은 검찰로 넘어갔대요: what the police and the courts do about someone.
    "사건 구속 구속영장 영장 재판 선고 판결 기소 송치 혐의").split(" "),
);
/** Of those, what the police and the courts do, which a word before it as often sorts (정식 재판, 형사 사건, 사기 혐의). */
const LEGAL_STEPS = new Set("사건 구속 구속영장 영장 재판 선고 판결 기소 송치 혐의".split(" "));
/**
 * The given name in "<name>이 휴대폰을", "<name>의 가방을", "<name> 얼굴을": whose phone, bag or face it is. Only a
 * word that is not otherwise a word: before such a noun a word of the dictionary is as often the one who acts (사진 속
 * 남성이 발을 올린) or what the thing is of (하나의 이야기, 사랑의 메시지). Bare (로하 가방을) the word is someone's
 * only as a guess, since a brand or a thing stands there too (리복 신발, 차명 휴대전화).
 */
export function givenNameOwning(token: Eojeol, next: Eojeol | undefined, context: NameContext = {}, bareDeed = false): GivenName | null {
  const deed = !isBelonging(next) && isDeed(next, token.josa === "의" || bareDeed);
  if ((!deed && !isBelonging(next)) || !isHangul(token.stem)) return null;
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
  // 로하 행동이: bare before what someone did, a word is as often what kind of doing it is (돌발 행동, 문제 행동), so a word
  // no list has is read only as a guess, and only when it looks much like a name.
  if (deed && !found.marked) {
    // 상호 폭행으로: an adverb, or one word with the deed (상호폭행).
    if (isAdverbName(found.name) || isDictionaryWord(found.name + next!.stem) || isCommonWord(found.name + next!.stem)) return null;
    // 정식 사과, 공개 사과를: bare before a bare deed, a word of the dictionary says what kind of deed it is.
    if (bareDeed && !isDeed(next, token.josa === "의") && (isDictionaryWord(found.name) || isCommonWord(found.name))) return null;
    // 정식 재판에, 형사 사건은: so before what the police and the courts do, whatever particle it has.
    if (LEGAL_STEPS.has(next!.stem) && (isDictionaryWord(found.name) || isCommonWord(found.name))) return null;
    if (kind !== "listed" && kind !== "known" && kind !== "widely" && !(kind === "unknown" && nameShape(found.name) >= NAME_THRESHOLDS.evidence)) return null;
    const read = nameBeforeNoun(text!, "owner", context, false);
    return read && kind === "unknown" ? { ...read, strong: false } : read;
  }
  if (kind !== "listed" && kind !== "known" && kind !== "widely" && kind !== "shared" && kind !== "unknown") return null;
  // 귀경 차량이, 사고 차량, 업무 차량: before a word for a vehicle, a word that is also an entry says what kind it is.
  if (VEHICLES.has(next!.stem) && !found.marked && (kind === "shared" || isDictionaryWord(found.name) || isCommonWord(found.name))) return null;
  // 알고 보니 계정을, 가니 문이: a stem and the ending -니, which no list calls a name.
  if (kind === "unknown" && !found.marked && conjugatedWithNi(found.name)) return null;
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
export function linkedGivenName(token: Eojeol, context: NameContext = {}, place = false, forced = false): GivenName | null {
  if (token.josa !== "이" || !hasFinal(token.stem) || token.stem.length !== 2) return null;
  const text = token.stem + token.josa;
  if (!markedName(text)?.marked) return null;
  // 채율이 옆에서, 채율이 대신: before a place or a stand-in the 이 may also be the subject's (남성이 옆에 앉았다), so
  // a word of the dictionary stays a word.
  const kind = wordClass(token.stem, context.unlistedNames);
  if (place && (kind === "dictionary" || kind === "wordlike")) return null;
  const read = nameBeforeNoun(text, "link", context, true);
  if (read || !forced) return read;
  // 가을이 때문에, 선율이 거예요, 구슬이 쪽에서: before what can only be someone's, the 이 is a spoken name's, never the
  // subject's (가을 때문에, not 가을이 때문에), so even a word of the dictionary that looks a little like a name is one,
  // as a guess.
  const name = token.stem;
  return (kind === "dictionary" || kind === "wordlike") && nameLike(name, true) && !isPredicateStem(name) && nameShape(name) >= NAME_THRESHOLDS.linkedDictionary
    ? { name, strong: false, by: "link" }
    : null;
}

/**
 * `family`: the noun is family, which a bare word that is also a word needs before it counts as a name. `bare`: the
 * word before it has no particle of its own (해온 언니, not 장 양은 아버지 or 그의 아버지).
 */
function nameBeforeNoun(text: string, by: NameReason, context: NameContext, family: boolean | "partner", bare = false): GivenName | null {
  const found = markedName(text);
  if (!found) return null;
  const { name, marked } = found;
  // 고양이 엄마, 우리네 집: the whole word is a word. 이병의 가족, 상사의 부모님: a rank or a word for who someone is.
  if ((marked && (isCommonWord(text) || isDictionaryWord(text))) || RANKS.has(name) || ROLE_NOUNS.has(name)) return null;
  if (!nameLike(name, marked && text.endsWith("이"))) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "everyday") return null;
  if (kind === "listed" || kind === "known" || kind === "widely") return { name, strong: true, by };
  if (kind === "wordlike") return marked || family ? { name, strong: true, by } : null;
  // 서하 휴대폰, 로아 가방: a name of the lists that is also a rare entry, bare, as a guess when it looks like a name.
  if (kind === "shared") return marked || family ? { name, strong: true, by } : nameShape(name) >= NAME_THRESHOLDS.beforeKin ? { name, strong: false, by } : null;
  const shape = nameShape(name);
  if (kind === "dictionary") {
    if (marked && shape >= NAME_THRESHOLDS.dictionaryEvidence) return { name, strong: true, by };
    // 해온 언니가, 이레 엄마가: before family, a word of the dictionary that looks like a name is one, as a guess. Not
    // 회사 언니, 동네 형: those are everyday words, read as such above.
    // Nor 투병 중인 아버지: a bound noun and the copula.
    // Nor 식사를 하고 계신 할머니, 오시는 할아버지: a verb before the noun, with the 시 said of whom one honours.
    const honouredVerb = (name[1] === "신" && isVerbStem(name[0])) || /[는던]$/.test(name);
    return family === true && bare && !marked && !/^[중편때전후]인$/.test(name) && !honouredVerb && !shortConnective(name) && shape >= NAME_THRESHOLDS.act
      ? { name, strong: false, by }
      : null;
  }
  if (nominalised(name) || shortConnective(name)) return null;
  // 채율 선배가, 해솔 후배가, 로하 친구가: a word no list has, before someone the named person has or is to another.
  return shape >= (marked ? NAME_THRESHOLDS.evidence : NAME_THRESHOLDS.beforeKin) ? { name, strong: true, by } : null;
}

/** 보니, 가니, 하니: the stem of a verb and the ending -니 (알고 보니), when no list has the word as a name. */
export const conjugatedWithNi = (word: string) => word.length === 2 && word[1] === "니" && isVerbStem(word[0]);

/**
 * 해서, 해선, 해도, 가선, 와도: a verb written short with -아서/-어서, -아선, -아도 or -아야 (숙제 안 해서 엄마한테 혼났어,
 * 거기 가선 엄마한테 말하지 마). Before a word for family it is what was done, not whose family it is.
 */
const shortConnective = (word: string) => word.length === 2 && "해가와봐줘써돼놔둬쳐져내".includes(word[0]) && "서선도야".includes(word[1]);

/** 정하다, 심하다, 모으다, 주다 and their like, whose 지다 a surname and the given names 해진, 아진, 어진 also spell. */
const BECOMING_ROOTS: Record<string, string> = { 해: "정전가심강편변진순탁독엄연천허구명선", 아: "나모", 어: "주이지부미" };
/**
 * 정해진, 심해진, 모아진, 주어진: what has come to be so, a word that also reads as a surname and a given name (정 + 해진).
 * Before the noun it tells of (정해진 금액을, 심해진 괴롭힘이에요) it is the verb.
 */
export const becameSo = (word: string) => word.length === 3 && word[2] === "진" && (BECOMING_ROOTS[word[1]] ?? "").includes(word[0]);

/** What a person's name is said to be: any word that can be a name, even of the dictionary, but no pronoun or verb. */
function namedAs(name: string, context: NameContext): boolean {
  if (!nameLike(name) || isPredicateStem(name) || NO_NAME.has(name) || NO_NAME.has(name[0])) return false;
  const kind = wordClass(name, context.unlistedNames);
  return kind === "listed" || kind === "known" || kind === "widely" || kind === "shared" || kind === "wordlike" || nameShape(name) >= 0.1;
}
/** 판매자가 알고 보니 동창 소망이었음: a word for who someone is to another, right before the name the copula gives. */
function relatedName(before: Eojeol | undefined, name: string, context: NameContext): boolean {
  if (!before || before.josa || !RELATION_BEFORE.has(before.text) || !nameLike(name) || isPredicateStem(name)) return false;
  const kind = wordClass(name, context.unlistedNames);
  return (kind === "dictionary" || kind === "wordlike") && nameShape(name) >= NAME_THRESHOLDS.called;
}

/** '단비야 돈 언제 줄 거야' 이렇게 보냈더니, '여름아 그만해'라고 했어요: the quotation the word opens is then sent or said. */
const SENT_AFTER =
  /^\s*(?:이?라고|하고|고)?\s*(?:이렇게|그렇게|요렇게|저렇게)?\s*(?:보냈|보내|했|하더|하니|하자|하길래|말했|말하|물었|소리|외쳤|외치|톡|카톡|문자|디엠|DM|답장|썼|남겼|쳤)/;
function quotedThenSent(sentence: string, token: Eojeol): boolean {
  const mark = /(["'“‘「『])\s*$/.exec(sentence.slice(0, token.start))?.[1];
  if (!mark) return false;
  const close = sentence.indexOf(QUOTE_PAIRS[mark], token.end);
  return close > 0 && SENT_AFTER.test(sentence.slice(close + 1));
}

/** May a word be taken for a given name when the sentence says outright that it is one? Not a word of the dictionary. */
function callable(name: string, context: NameContext, wordlike = false, copula = false): boolean {
  // 같은 학교 누리였어요: before the copula even the stem of a verb (누리다) is a noun, after a bare word. Not 요리를
  // 선보였다, where the object says the verb.
  if (!nameLike(name) || (isPredicateStem(name) && !copula)) return false;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "listed" || kind === "known" || kind === "widely" || kind === "shared") return true;
  if (kind === "wordlike") return wordlike;
  return kind === "unknown" && !nominalised(name) && nameShape(name) >= NAME_THRESHOLDS.called;
}

export type CalledName = GivenName & { start: number; end: number };

/** 강아지, 고양이, 햄스터: words for an animal, which a name after them belongs to (강아지 루이랑, 고양이 이름이). */
export const ANIMAL = new Set(
  "강아지 강쥐 댕댕이 멍멍이 고양이 냥이 야옹이 반려견 반려묘 반려동물 애완견 애완묘 애완동물 햄스터 토끼 앵무새 거북이 고슴도치 기니피그 페럿 도마뱀 금붕어 물고기 병아리".split(" "),
);
/** 가게는 이름이, 동아리 이름이: what has a name that is no person's. */
const NAMED_THING = new Set("가게 카페 식당 술집 빵집 학원 회사 매장 상점 브랜드 채널 계정 단톡방 톡방 그룹 동아리 학교 병원 약국 편의점 마트 앱 게임 노래 영화 책 드라마 팀 동네 아파트 건물 모임".split(" "));
/** 이름, 본명, 별명: what a person is called, said of someone: 여친 이름은 여름이에요, 그 사람 본명이 구슬이래요. */
const NAME_NOUN = new Set("이름 본명 실명 닉네임 별명 예명".split(" "));
/** What a name is said to be that is no name: 이름이 비밀이에요, 본명이 가명이었어요, 이름이 뭐였더라. */
const NO_NAME = new Set("비밀 가명 본명 실명 예명 별명 닉네임 영어 한글 한자 외자 뭐 무엇 기억 처음 특이 흔 같 똑같 가짜 진짜".split(" "));
/** Whose name it is, said before the word for it: 사람 이름이, 여친 이름은, 걔 본명이. Not 그 이름은 (that name). */
/** 얼굴, 표정, 눈빛: a face or a look someone wears (로하 웃는 얼굴). */
const FACE = new Set("얼굴 표정 눈빛 눈 눈초리 모습 뒷모습 웃음 미소".split(" "));
/** 자기 이름, 본인 이름: one's own name, said of someone else. */
const SELF = new Set(["자기", "본인", "지"]);
const NAME_OWNER = new Set([..."사람 애 분 아이 학생 남자 여자 걔 쟤 얘 그분 이분 저분 그사람 그애".split(" "), ...RELATION_BEFORE]);
/** 알고 보니, 돌아보니, 확인해 보니: what is found out, which the copula then names (돌아보니 나린이었어요). */
const FOUND_OUT = /(?:보니|보니까|보니깐|봤더니)$/;
/** 로하로 밝혀졌어요, 해솔로 확인됐어요, 채율로 추정돼요, 소유자가 로하로 나와요: who it turned out, is taken, or shows on a record to be. */
const FOUND_TO_BE = /^(?:밝혀|드러났|드러나|확인됐|확인되|확인돼|확인됨|지목됐|지목되|지목돼|특정됐|특정되|특정돼|추정되|추정돼|추정됨|보여요|보입니다|보였|나와|나왔|나오|나온|나옴|떠요|떴|뜨더|뜨네|뜸$)/;

// 채율이예요 and 채율이였어요 are 채율이 + 예요 and 였어요, as people write a name with the linking 이.
// 젤 심한 건 아인이고 그다음이 서우: 이고 joins what someone is said to be to what follows. 때린 건 로하고 해솔은 말리기만
// 함: after an open syllable, 고 alone.
// 가해자가 채율이라서, 범인이 로하면, 시킨 건 해솔인데, 보니까 태이더라: the copula with what follows from it, as a reason,
// a condition, a contrast or what one found.
const IS =
  /^(?:이었|이였|였|이에요|이예요|예요|이야|야|입니다|이래|래|이라고|라고|이라는|라는|이란|란|이죠|죠|이거든|거든|이잖아|잖아|이?임(?![가-힣])|이?요$|이고$|이고요$|이구요$|고$|고요$|구요$|이라서|라서|이니까|니까|이지만|지만|이더라|더라|이던데|던데|이라던데|라던데|이라더라|라더라|이면$|면$|이든$|든$|이든지$|든지$|인데|인데요$|인가$|인지$|일$|이다$)/;
/** 때린 건 채율이에요, 그런 게 민수였어요: the one something is said of, after a verb that describes it. */
const CLEFT = /^(?:건|게|거는|것은|거|것)$/;
/** 아님?, 맞지?, 인 듯: whether it is the one named just before. */
/** 같음, 같아요, 같은데: it seems to be (0점 준 거 혜원 같음). */
/** 바로, 역시, 분명: a word that stresses that it is that one (범인은 바로 로하). */
const STRESSING = /^(?:바로|역시|분명|분명히|결국|확실히|틀림없이|다름아닌|당연히|딱|아마|아마도)$/;
const SEEMS = /^(?:같음|같아|같아요|같은데|같다|같네|같던데|같애|같어|같습니다|같았어|같았음)[?？!~ㅋㅎ]*$/;
const WHETHER = /^(?:아님|아냐|아니야|아니에요|아닌가|아닐까|아닌가요|아닐까요|맞지|맞죠|맞음|맞아|맞을걸|일걸|일듯|일 듯)[?？!~ㅋㅎ]*$/;
/** 아니래, 아니었어요, 아닙니다: it was not the one named, as is said of whoever a sentence asks about (범인 로하 아니래). */
const DENIED =
  /^(?:아니래|아니래요|아니랍니다|아니었어|아니었어요|아니었음|아니었대|아니었대요|아니었다|아니었습니다|아닙니다|아니라던데|아니라더라|아니라는데|아니라고|아니더라|아니더라고|아니더라고요|아니던데|아니었네|아니네|아닌데|아닌데요|아닌듯|아닐걸|아닐걸요)[.!~ㅋㅎ]*$/;
const NAMING = /^(?:하|해|했|한다|합니다|부르|불러|불렀|불리|불린|소개|말했|말해|적혀|쓰여|알려|저장|등록)/;
/**
 * 그냥 해솔이라고 말함, 로하라고 대답했어요, 해솔이라고 그러더라: telling, answering or passing on a name, said after
 * the question who it was (누가 그랬냐고 하셔서).
 */
const ANSWERING = /^(?:말함|말하|말한|말씀|대답|답했|답함|답하|답한|답장|얘기|이야기|그랬|그러|함$|함[.!~ㅋㅎ])/;
/** 말투, 수법, 글씨체: how someone talks, writes or goes about things, by which one knows them (말투가 딱 로하임). */
const STYLE_NOUN = new Set("말투 말버릇 입버릇 화법 문체 글씨 글씨체 필체 수법 방식 스타일 목소리 웃음소리 걸음걸이 하는짓 버릇 습관 패턴 맞춤법 이모티콘 프사 닉네임 닉 아이디".split(" "));
/** 키, 말투, 성격, 인성: what someone has or is like, which one person's is measured against another's (해솔 말투가 로하보다). */
export const MEASURED_TRAIT = new Set([...BODY, ...STYLE_NOUN, ...INNER_TRAIT]);
/** 입버릇이에요, 말투임, 글씨체야: such a word and the copula, written as one. */
const STYLE_TAIL = /^(?:|이?(?:에요|예요|야|네|네요|다|었어요|였어요|었어|였어|잖아|죠|거든)|임|이었음|였음)$/;
const styleIs = (text: string) => [...STYLE_NOUN].find((noun) => text.startsWith(noun) && STYLE_TAIL.test(text.slice(noun.length)));
/** 글씨체, 스타일, 수법: a way a typeface, a place or a time has as well (명조 글씨체, 요즘 스타일). */
const STYLE_OF_ANYTHING = new Set("화법 문체 글씨체 수법 방식 스타일 패턴 이모티콘".split(" "));
/** 딱, 완전, 이거: what stands before whose way of talking or writing something is said to be (딱 채율 입버릇이에요). */
const JUST_LIKE = /^(?:딱|완전|그냥|진짜|영락없이|누가봐도|바로|이거|이건|그거|그건|저거|저건)$/;
/** 거예요, 거죠, 것입니다: the bound noun of what one holds to be so (범인이 로하라는 거예요). */
const THE_FACT = /^(?:(?:거|것)(?:예요|에요|죠|야|지|임|고|인데|이에요|이야|이죠|입니다|이다|이고|라|래|거든|잖아|도|을|를|은|는|만|이)?|건데|거라고|걸)$/;
/** The copula going on into what follows from it: 이라서, 이면, 이지만, 이더라, 인데, 인지, 일. */
const GOING_ON = /^(?:이?라서|이?니까|이?지만|이?더라|이?던데|이?라던데|이?라더라|이?면|이?든|이?든지|인데|인데요|인가|인지|일|고|고요|구요)$/;
/** 했어요, 하더라, 그러던데, 우기더라: saying so, after what was said. */
const SAID_IT = /^(?:했|하더|하던|하네|한대|함$|해요|하셨|하시|말했|말하|말씀|그러|그랬|카더|카던|우기|우겨|우김|주장|대답|답했|진술|증언)/;
/** 전화, 문자, 카톡, 부재중: calls and messages, which come from someone. */
const COMMS = new Set("전화 부재중 부재중전화 문자 카톡 메시지 메세지 디엠 연락 톡 발신 발신자 쪽지 메일 이메일 음성메시지 영통 페메 인스타디엠".split(" "));
/** 전부, 다, 모두: all of them. */
const ALL_OF_THEM = /^(?:전부|전부다|다|모두|죄다|싹|싹다|몽땅|하나같이)$/;
/** 또, 진짜, 역시: words that may stand between the one something is said of and what it is said to be. */
const ON_THE_WAY = /^(?:또|또또|진짜|정말|역시|결국|아마|바로|분명|원래|그냥|혹시|만약|만일|다시|또다시|이번에도|이번엔|이번에|맨날|항상|늘|계속|아직도|여전히|알고보니|사실|실은)$/;
/** 말로는, 듣기로는, 소문엔: where what one heard comes from. */
const HEARD_FROM = /^(?:말로는|말론|말로|듣기로는|듣기론|소문으로는|소문엔|소문으론|얘기로는|얘기론|애들\s*말로는)$/;
/** 맞아요?, 맞지?, 맞나요?: whether it is so, asked of the one just named. */
const CONFIRM = /^(?:맞아요|맞죠|맞지요|맞나요|맞냐|맞니|맞습니까|맞나|맞아|맞지|맞음|맞는지|맞으면|맞는데|맞대|맞대요)$/;
/** 3학년, 2반, 중2, 2010년생, 19학번, with the copula: a grade, a class or a year of birth, said of someone. */
const GRADE = /^(?:\d{1,2}학년|[초중고]\d|\d{1,2}반|\d{2,4}년생|\d{2}학번)((?:이)?(?:에요|예요|야|입니다|임|이고|인데|었어요|였어요|었음|였음|래요|래))?$/;
/** 분리해 주세요, 분리됐어요, 분리 조치: kept apart from someone, after the one it is from (로하와 분리). */
const SEPARATED = /^분리(?:해|하|했|함|한|할|합|시켜|시키|시켰|시킴|되|돼|됐|됨|된|될|조치|요청|$)/;
/** 대한, 대해서, 관한: what follows is about the word before 에. */
const ABOUT_ONE = /^(?:대한|대해|대해서|대해선|대하여|대해서는|관한|관해|관해서)$/;
/** 처벌, 징계, 고소, 원망: asked or felt against someone, after 에 대한 (로하에 대한 처벌). */
const AGAINST = new Set(
  ("처벌 징계 엄벌 선처 처분 고소 고발 신고 접근금지 분리 분리조치 형사처벌 법적조치 사과 배상 원망 미움 증오 배신감 분노 두려움 공포 적개심 " +
    // 해솔에 대한 선고를 미뤘대요, 로하에 대한 구속영장이: what the police and the courts do about someone.
    "선고 판결 재판 구속 구속영장 체포영장 영장 기소 수사 조사 송치 체포").split(" "),
);
/** 대화, 카톡, 통화, 관계, 다툼: what passes between two people, after the one it was with (로하와의 대화). */
const BETWEEN = new Set(
  ("대화 대화방 대화내용 카톡 카톡방 단톡 단톡방 톡방 문자 메시지 메세지 디엠 통화 통화내역 녹음 녹취 채팅 채팅방 " +
    "관계 사이 갈등 다툼 싸움 마찰 불화 트러블 문제 일 사건 약속 만남 연락 교제 연애 이별 합의 면담 대질 추억 사진").split(" "),
);
/** 야, 아, 저기, 있잖아: what someone says before calling another by name (야 로하야 그만해). */
const CALL_LEAD = /^(?:야|아|어|어이|저기|저기요|있잖아|얘|헐|자|아니|제발)$/;
/** 해솔이뿐이에요, 로하뿐이야, 해솔뿐임: a name, then 뿐 and the copula, written as one word. */
const ONLY_ONE = /^([가-힣]{2})(이)?뿐(?:이에요|이예요|이야|이었어요|이었어|이었음|이었다|이다|입니다|임|이고|인데|이지|이죠|이네|이네요|인가)?$/;

/** 너, 니가, 너도, 니네: the word for "you", or for "you all", as a word of its own. */
const YOU = /^(?:너|니|네|넌|닌|너는|니는|너가|니가|네가|너도|니도|너만|너한테|니한테|너랑|니랑|너네|니네|너희|니들|너희들|느그|너는요)$/;
/** A title after a handle tagged with @, and the particles that may follow in the same word, by the syllable before them. */
const TAG_TITLE = /^(?:님|씨|쌤)/;
const AFTER_OPEN = /^(?:는|가|를|야|랑|나|요|와)$/;
const AFTER_CLOSED = /^(?:은|이|을|아|이랑|이나|이요|과)$/;
const AFTER_EITHER = /^(?:도|만|한테|한텐|한테서|에게|에게서|의|께|께서|까지|부터|보다|처럼|도요|만요)$/;
/** The surnames most people have: only with one of these is @이서은 a full name rather than 이서 and a particle. */
export const FREQUENT_SURNAMES = new Set(Array.from("김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노"));

/**
 * The name in a word tagged with @ in a group chat: @로하, @로하님, @김로하, and with what follows it in the same word,
 * @해솔이, @로하님한테. The tokenizer cuts @세은 as @세 and 은, so the word is read whole, and a cut is taken only where the
 * particle fits the syllable before it (@하은이, not @김하 and 은). @서은아 calls 서은; @이서은 is 이 and 서은.
 */
function taggedHandle(text: string, context: NameContext): { name: string; strong: boolean } | null {
  const body = /^@([가-힣]{2,8})$/.exec(text)?.[1];
  if (!body) return null;
  const whole: string[] = [], cut: Array<{ handle: string; rest: string }> = [];
  for (let k = 2; k <= Math.min(4, body.length); k++) {
    const handle = body.slice(0, k);
    const title = TAG_TITLE.exec(body.slice(k))?.[0] ?? "";
    const rest = body.slice(k + title.length);
    if (!rest) whole.push(handle);
    else if (AFTER_EITHER.test(rest) || (hasFinal((title || handle).at(-1)!) ? AFTER_CLOSED : AFTER_OPEN).test(rest)) cut.push({ handle, rest });
  }
  const sure = (name: string) => /^(?:listed|known|widely|shared)$/.test(wordClass(name, context.unlistedNames));
  const full = whole.find((handle) => handle.length === 3 && SURNAMES.has(handle[0]));
  const called = cut.find(({ handle }) => handle.length === 2);
  const fullFirst =
    !!full && FREQUENT_SURNAMES.has(full[0]) && sure(full.slice(1)) && !(called && sure(called.handle) && /^[아야]$/.test(called.rest));
  const order = fullFirst ? [full!, ...whole.filter((handle) => handle !== full), ...cut.map(({ handle }) => handle)] : [...whole.filter((handle) => handle.length === 2), ...cut.map(({ handle }) => handle), ...whole.filter((handle) => handle.length > 2)];
  for (const handle of order) {
    const surnamed = handle.length === 3 && SURNAMES.has(handle[0]);
    const kind = handle.length === 2 ? wordClass(handle, context.unlistedNames) : surnamed ? "unknown" : "dictionary";
    if (PRONOUNS.has(handle) || ROLE_NOUNS.has(handle) || kind === "everyday" || kind === "dictionary") continue;
    if (!(handle.length === 2 ? nameLike(handle) : surnamed)) continue;
    return { name: handle, strong: kind !== "wordlike" };
  }
  return null;
}

/** 그만해, 고마워, 미안해, 왜 그래, 하지 마, 가자: a short clause said to someone in plain speech. */
const SAID_TO_YOU = /^(?:그만해|그만|고마워|미안해|미안|사랑해|축하해|힘내|잘자|잘가|안녕|반가워|보고싶어|괜찮아|진정해|조심해|잘했어|수고했어|그래|왜그래|하지마|마|가자|와|가|봐|줘|해|됐어|알았어|몰라|싫어|좋아|제발|부탁해)$/;
/**
 * Given names a sentence gives without making them do anything: someone is called (한울아, 이리 와 봐), said to be
 * someone (범인은 서하였습니다), named (이름이 하율이라고 했어요), or their household is meant (하율이네 집).
 */
export function calledNames(sentence: string, tokens: Eojeol[], context: NameContext = {}): CalledName[] {
  const out: CalledName[] = [];
  // 범인 로하 ㅋㅋㅋ, 걸려 있음 ㅋㅋㅋ 범인 해솔: laughter or a picture ends a chat message as a full stop would, so the
  // last message runs from after the laughter before it to before the laughter after it.
  let close = tokens.length - 1;
  while (close > 0 && AFTER_LAST.test(tokens[close].text)) close--;
  let open = close;
  while (open > 0 && !AFTER_LAST.test(tokens[open - 1].text)) open--;
  // 고양이를 키워요. 이름이, 카페에 갔는데, 이름이, 그 가게는 이름이: the name of the animal, the place or the shop the
  // words before it were about (true), or of a person (false): 언니가 하나 있었어요. 이름이, 걔는 이름이. Null where no
  // word before it says.
  const ownerBefore = (index: number): boolean | null => {
    for (let k = index - 1; k >= 0 && index - k <= 6; k--) {
      const word = tokens[k];
      if (!word.josa || !/^(?:이|가|은|는|을|를|에|에서|도)$/.test(word.josa)) continue;
      const stem = word.stem.endsWith("들") ? word.stem.slice(0, -1) : word.stem;
      // 하나 is cut as 하 + 나; 걔, 애, 저 are words for a person.
      if (stem.length < 2 && !WHO.has(stem) && !PRONOUNS.has(stem) && !FIRST_PERSON.has(stem)) continue;
      if (PERSON_NOUN.has(stem) || WHO.has(stem) || FIRST_PERSON.has(stem) || PRONOUNS.has(stem) || ROLE_NOUNS.has(stem)) return false;
      return ANIMAL.has(word.text) || ANIMAL.has(stem) || THINGS.has(stem) || NAMED_THING.has(stem) || /^(?:에|에서)$/.test(word.josa);
    }
    return null;
  };
  // 여친 이름은, 제 이름이, 이름이: a word for a name, of a person or of no one said. Not 카페 이름이, 강아지 이름이.
  const personsName = (index: number) => {
    if (!NAME_NOUN.has(tokens[index].stem)) return true;
    const owner = tokens[index - 1];
    if (!owner || (!!owner.josa && owner.josa !== "의") || !/^\s+$/.test(sentence.slice(owner.end, tokens[index].start))) return ownerBefore(index) !== true;
    return NAME_OWNER.has(owner.stem) || PERSON_NOUN.has(owner.stem) || WHO.has(owner.stem) || FIRST_PERSON.has(owner.stem);
  };
  const aboutSomeone = tokens.some((token, index) => {
    // 애들은 아린, 해온, 서율이에요: people, too. 장남이 해솔이라서: a word for who someone is. Not 카페 이름이 해든이에요:
    // the name of a shop or a pet.
    if (token.role && (WHO.has(token.stem) || (token.stem.endsWith("들") && WHO.has(token.stem.slice(0, -1)))) && personsName(index)) return true;
    // 제 남자친구는 해솔이에요: who someone is to another, as the topic or the subject, but for a house. Not 남편한테 그렇게
    // 당하고 사니: whom something is done to says nothing of who the last word is.
    if (/^[은는이가]$/.test(token.josa) && RELATION_BEFORE.has(token.stem) && !/집$/.test(token.stem)) return true;
    // 사진에서 왼쪽이 해솔, 그 옆에 똑단발이 채율이에요, 두 번째가 로하: which one of those shown, by where they stand or
    // how they look.
    const before = tokens[index - 1];
    if (/^[은는이가]$/.test(token.josa) && (PICKED_OUT.has(token.stem) || (!!before && !before.josa &&
      ((token.stem === "번째" && /^(?:[1-9]|첫|두|세|네|다섯|맨)$/.test(before.text)) || (/^(?:앞|뒤|끝|위|아래)$/.test(token.stem) && before.text === "맨")))))
      return true;
    // 제 돈 가져간 애 로하예요: a word for a person after what describes it, with its particle left out, before the last word.
    // 돈 안 갚은 사람 채율: the tokenizer may cut 갚은 as 갚 + 은. 단톡방 처음 만든 사람 태이: and 만든 as 만 + 든.
    if (
      !token.josa && WHO.has(token.text) && before && index === tokens.length - 2 &&
      (before.josa
        ? (/^[은는]$/.test(before.josa) && isVerbStem(before.stem)) || (before.josa === "든" && before.text.length === 2 && describes(before.text))
        : describes(before.text))
    )
      return true;
    // 주동자 로하: a word for who someone is, opening the sentence bare, before the last word. 범인 로하 ㅋㅋ: or the
    // last message of it.
    // 범인 로하 같아요: or the one it seems to be.
    if (
      !token.josa && WHO.has(token.text) && (index === 0 || index === open) &&
      (close === index + 1 || (close === index + 2 && (SEEMS.test(tokens[close].text) || DENIED.test(tokens[close].text) || (!tokens[close].josa && WHETHER.test(tokens[close].text)))))
    )
      return true;
    // 나 아니고 로하임, 제가 아니라 해솔이에요: the speaker says it was not them, but someone else.
    if (FIRST_PERSON.has(token.stem) && (!token.josa || /^[가이]$/.test(token.josa)) && /^아니(?:고|라|라고|래|래요|에요|야)?$/.test(tokens[index + 1]?.text ?? "")) return true;
    if (!CLEFT.test(token.text) || !before) return false;
    // 팔을 잡은 게 건우였어요: the tokenizer may cut 잡은 as 잡 + 은.
    // 댓글 쓴 거, 돈 판 거: a verb of one syllable in front of it too, when what is left without the ㄴ is a verb.
    // 처음 만든 게: the tokenizer may cut 만든 as 만 + 든.
    return !before.josa
      ? (before.text.length >= 2 && describes(before.text)) || (before.text.length === 1 && describes(before.text) && stemSyllables(before.text).some((stem) => isVerbStem(stem)))
      : (/^[은는]$/.test(before.josa) && isVerbStem(before.stem)) || (before.josa === "든" && before.text.length === 2 && describes(before.text));
  });
  // 집주인 아들이 로하라고, 옆집 남자, 해솔이라던데, 그거 만든 게 누구야, 로하잖아: a word for a person, set off by a comma,
  // or the question who it was, which a name after it may be said to be. Only after it: 카페 이름이 해든인데 사장이 … says
  // nothing of 해든.
  const personAt = tokens.findIndex(
    (token, index) =>
      (!!token.role && PERSON_NOUN.has(token.stem)) ||
      (!token.josa && (WHO.has(token.text) || PERSON_NOUN.has(token.text)) && /^\s*,/.test(sentence.slice(token.end))) ||
      // 마니또 누구였어ㅋㅋ 아 혹시 해솔?: laughter may be typed onto the question.
      (/^누(?:구|군)(?:야|냐|게|일까|였더라|더라|였지|지|겠어|겠냐|냐고|냐는|냐길래|냐니까|냐며|냐면서|냐기에|였어|였어요|였냐|였니|였음|예요|에요|임)?[ㅋㅎㅠㅜ]*$/.test(token.text) &&
        index < tokens.length - 1) ||
      // 누가 그랬냐면 해솔이요, 누가 때렸는지 알아? 로하야: who did it, asked of oneself and then answered. 누가 그랬냐고
      // 하셔서, 누가 그랬냐는 질문에, 누가 그랬냐고요? 로하요: or asked by someone else.
      (/(?:냐면|냐하면|는지|던지|냐고|냐는|냐길래|냐니까|냐며|냐면서|냐기에)요?$/.test(token.text) && index < tokens.length - 1 &&
        tokens.slice(Math.max(0, index - 3), index).some((before) => /^누(?:가|구|굴|군)/.test(before.text) && !/^누군가/.test(before.text))) ||
      // 때린 애요? 로하요, 돈 빌려 간 사람이요? 해솔이요: the word for whom one is asked about, asked back, then answered.
      (askedBack(token) && /^\s*\?/.test(sentence.slice(token.end)) && index < tokens.length - 1) ||
      // 크록스 신는 애 이름 뭐더라 아 로하, 그 애 이름이 뭐였지? 해솔: a person's name one tries to recall, then gives.
      (NAME_RECALLED.test(token.text) && index > 0 && index < tokens.length - 1 && NAME_NOUN.has(tokens[index - 1].stem) &&
        (!tokens[index - 1].josa || /^[이은]$/.test(tokens[index - 1].josa)) && !!tokens[index - 2] && !tokens[index - 2].josa &&
        (PERSON_NOUN.has(tokens[index - 2].stem) || WHO.has(tokens[index - 2].stem) || ROLE_NOUNS.has(tokens[index - 2].stem) || PRONOUNS.has(tokens[index - 2].stem))),
  );
  // 알고 보니 나린이었어요: found out to be someone, before the name is given.
  const foundOut = tokens.findIndex((token) => !token.josa && FOUND_OUT.test(token.text));
  // 여친 이름은 여름이에요: the word for a person's name, which the copula then gives.
  const naming = tokens.some((token, index) => {
    if (!token.role || !NAME_NOUN.has(token.stem)) return false;
    const before = tokens[index - 1];
    // 언니가 하나 있었어. 이름이 이레인데: the word for the name opening a sentence, of someone the one before gave. 언니가
    // 하나 있는데, 이름이 이레예요: after a comma, of the person the clause before gave. Not 고양이를 키워요. 이름이 나비예요.
    if (/^[이은]$/.test(token.josa) && index > 0 && /[.!?。…~]\s*$/.test(sentence.slice(tokens[index - 1].end, token.start))) return ownerBefore(index) !== true;
    if (/^[이은]$/.test(token.josa) && index === 0) return true;
    if (/^[이은]$/.test(token.josa) && index > 0 && /,\s*$/.test(sentence.slice(tokens[index - 1].end, token.start))) return ownerBefore(index) === false;
    // 걔는 이름이 로하야, 제 동생은 이름이 라온이에요: the person the clause is about, and then their name.
    if (/^[이은]$/.test(token.josa) && !!before && /^[은는]$/.test(before.josa) && /^\s+$/.test(sentence.slice(before.end, token.start)) && ownerBefore(index) === false)
      return true;
    // 반지 낀 남자고 이름은 해솔이에요, 옆 반 애인데 이름이 로하래요: the copula of the clause before says who it is, then their
    // name.
    if (/^[이은]$/.test(token.josa) && !!before && !before.josa && /^\s+$/.test(sentence.slice(before.end, token.start))) {
      const who = /^(.+?)(?:이고|고|인데|이며|며|이구|구)$/.exec(before.text)?.[1] ?? "";
      if (NAME_OWNER.has(who) || PERSON_NOUN.has(who) || ROLE_NOUNS.has(who)) return true;
    }
    return !!before && (!before.josa || before.josa === "의") && NAME_OWNER.has(before.stem);
  });
  const add = (token: Eojeol, name: string, by: NameReason, strong = true) => out.push({ name, strong, by, start: token.start, end: token.start + name.length });
  // Whether the token at i comes right after the word it is said of, with at most two words like 또 or 진짜 between: a word
  // for a person or the thing done (가해자가, 짝꿍이 또, 판 게), what one found or heard (보니까, 말로는), or a name before it
  // said the same way (로하든 채율이든).
  const saidOf = (i: number, tail: string) => {
    let j = i - 1;
    for (let skipped = 0; j >= 0 && skipped < 2 && !tokens[j].josa && ON_THE_WAY.test(tokens[j].text); skipped++) j--;
    const before = tokens[j];
    if (!before) return false;
    if (FOUND_OUT.test(before.text) || HEARD_FROM.test(before.text) || (before.text === "아무리" && /^이?지만$/.test(tail))) return true;
    if (before.text.endsWith(tail.replace(/^이(?=.)/, "")) && out.some((found) => found.start === before.start)) return true;
    if (CLEFT.test(before.text)) return true;
    // 범인이 아래층 사는 미영이면, 가해자가 옆 반 로하라서: past what describes the one named, a word of place or kind with no
    // particle or a verb that ends in 는, 던 or ㄴ (the tokenizer may cut 사는 as 사 + 는), up to three words.
    for (let k = j; k >= 0 && j - k <= 3; k--) {
      const word = tokens[k];
      const stem = word.stem.endsWith("들") ? word.stem.slice(0, -1) : word.stem;
      if (/^[은는이가도]$/.test(word.josa) && (WHO.has(stem) || PERSON_NOUN.has(stem) || RELATION_BEFORE.has(stem) || CLEFT.test(stem)) && personsName(k)) return true;
      if (/[.!?,…~]/.test(sentence.slice(word.end, tokens[k + 1].start))) return false;
      // 옆집에 사는, 학원에서 만난: where, too. Not a word for a person written bare (증인 서주면): that is said apart.
      const describing = word.josa
        ? (/^[은는]$/.test(word.josa) && isVerbStem(word.stem)) || /^(?:에|에서|의)$/.test(word.josa)
        : !WHO.has(word.text) && !PERSON_NOUN.has(word.text) &&
          (describes(word.text) || (!looksVerbal(word.text) && !/(?:고|서|면|데|지만|니까|며|요|다|죠|지|네|까)$/.test(word.text)));
      if (!describing) return false;
    }
    return false;
  };
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], next = tokens[i + 1];
    const text = token.text;
    // @로하, @해솔이, @로하님, @김로하, @세은: a member of a group chat, tagged by what they go by.
    if (text.startsWith("@")) {
      const tagged = taggedHandle(text, context);
      if (tagged) out.push({ name: tagged.name, strong: tagged.strong, by: "called", start: token.start + 1, end: token.start + 1 + tagged.name.length });
      continue;
    }
    // 소율 니 탓이잖아, 로하 너 진짜: a name opening what is said, then the word for "you": the one spoken to.
    if (
      !token.josa && /^[가-힣]{2}$/.test(text) && (i === 0 || token.opensQuote) && next && YOU.test(next.text) &&
      !PRONOUNS.has(text) && !ROLE_NOUNS.has(text) && callable(text, context)
    ) {
      const kind = wordClass(text, context.unlistedNames);
      add(token, text, "called", kind === "listed" || kind === "known" || kind === "widely");
      continue;
    }
    // 누가 숨겼냐고? 로하, 때린 애요? 해솔 ㅇㅇ, 누구였어 아 혹시 로하?: the bare name that answers who it was, asked just before,
    // and ends what is said (laughter or ㅇㅇ may follow). A guess unless a list has it.
    if (
      /^[가-힣]{2}$/.test(text) && !token.josa && personAt >= 0 && personAt < i &&
      (/\?/.test(sentence.slice(tokens[personAt].end, token.start)) || /^(?:혹시|아마|설마|아|아아|아맞다|맞다)$/.test(tokens[i - 1]?.text ?? "") || NAME_RECALLED.test(tokens[personAt].text)) &&
      tokens.slice(i + 1).every((after) => AFTER_LAST.test(after.text)) &&
      !PRONOUNS.has(text) && !ROLE_NOUNS.has(text) && !WHO.has(text) && !PERSON_NOUN.has(text) && !NO_ONE.has(text) && !whoIs(text) && callable(text, context, true)
    ) {
      const kind = wordClass(text, context.unlistedNames);
      add(token, text, "is", kind === "listed" || kind === "known" || kind === "widely");
      continue;
    }
    if (!/^[가-힣]{3,}$/.test(text)) continue;
    const name = text.slice(0, 2), rest = text.slice(2);
    const closed = hasFinal(name);
    // 한울아, 루아야: called by name, at the start of what is said or before a pause.
    if (rest === (closed ? "아" : "야")) {
      // 야 로하야 그만해, 아 해솔아 왜 그래: after a word that only calls out, it still opens what is said.
      const called = i > 0 && i <= 2 && tokens.slice(0, i).every((before) => !before.josa && CALL_LEAD.test(before.text));
      const opens = i === 0 || called || /["'“‘「『]\s*$/.test(sentence.slice(0, token.start));
      const pause = /^\s*[,!?~…]/.test(sentence.slice(token.end));
      // 그만해 로하야, 고마워 해솔아: calling someone by name last, right after a short clause said to them in plain speech.
      const before = tokens[i - 1];
      const closing =
        i === tokens.length - 1 && i <= 3 && !!before && !before.josa && SAID_TO_YOU.test(before.text) &&
        /^[\s.!?~ㅠㅜㅋㅎ]*$/.test(sentence.slice(token.end));
      if ((opens || pause || closing) && callable(name, context, true)) add(token, name, "called");
      // '단비야 돈 언제 줄 거야': calling someone, at the start of what is said, by a word of the dictionary too, as a guess.
      // Not '나비야 사랑해' 관계자는: the quoted words have to be sent or said.
      else if (
        opens && nameLike(name) && !isPredicateStem(name) && wordClass(name, context.unlistedNames) === "dictionary" && nameShape(name) >= NAME_THRESHOLDS.called &&
        quotedThenSent(sentence, token)
      )
        add(token, name, "called", false);
      // 범인은 로하야, 때린 애 태이야: last, after a word for who someone is, 야 is the copula, not a call. 누가 그랬냐면 로하야:
      // or after the question who it was.
      const answers = aboutSomeone || (personAt >= 0 && personAt < i);
      if (closed || opens || pause || !answers || !tokens.slice(i + 1).every((after) => AFTER_LAST.test(after.text))) continue;
    }
    // 하율이네 집, 루아네 가게, 해솔네 집.
    if (/^이?네$/.test(rest) && householdOf(name, rest.slice(0, -1)) && next && HOUSEHOLD.has(next.stem)) {
      const found = nameBeforeNoun(text, "household", context, true);
      if (found) add(token, found.name, "household");
      continue;
    }
    // 시누이 해솔네 가면, 주말에 로하네 놀러 갔어요: the household as a place, with 에 left out before going there.
    if (/^이?네$/.test(rest) && householdOf(name, rest.slice(0, -1)) && next && !next.josa && GOING.test(next.text)) {
      const found = nameBeforeNoun(text, "household", context, true);
      if (found) add(token, found.name, "household");
      continue;
    }
    // 쓰레기 내놓는 집은 옆집 해솔네예요: the household, with the copula, said to be the one.
    // Not 네요 or 네임: 보이네요, 의문이네요 end a verb or the copula, and 유저네임 is a word.
    const householdIs = /^(이?)네(?:예요|에요|야|입니다|였어|였어요|였음|였다|래|래요|였대|였대요)$/.exec(rest);
    if (householdIs && householdOf(name, householdIs[1]) && !next) {
      const found = nameBeforeNoun(name + householdIs[1] + "네", "household", context, true);
      if (found) add(token, found.name, "household");
      continue;
    }
    // 하랑이네가 이사 왔어요, 루아네는 이사 갔어요, 윗집 해솔네가 시끄러워요: the household itself, as the one who acts.
    const family = /^(이?)네(?:가|는|도|랑|하고|한테|를|에게|의|만|까지)$/.exec(rest);
    if (family && householdOf(name, family[1])) {
      const found = nameBeforeNoun(name + family[1] + "네", "household", context, true);
      if (found) add(token, found.name, "household");
      continue;
    }
    // 서진파 예나파로 갈림, 로하파 애들이: the side people in a class take after someone. A word of the dictionary is no
    // one there (온건파, 개혁파), and a word no list has is a guess.
    if (FACTION.test(rest) && nameLike(name) && !isPredicateStem(name) && !PRONOUNS.has(name) && !ROLE_NOUNS.has(name) && !SECTS.has(name) && !SECT_OF.test(next?.text ?? "")) {
      const kind = wordClass(name, context.unlistedNames);
      if (kind === "listed" || kind === "known" || kind === "widely") add(token, name, "together");
      else if ((kind === "unknown" && nameShape(name) >= NAME_THRESHOLDS.act) || kind === "shared") add(token, name, "together", false);
      continue;
    }
    // 채율이패 또 화장실 점령함, 로하패가 몰려옴: the gang named after someone, as with 파. A word of the dictionary is no
    // one there (감사패, 공로패), and a word no list has is a guess.
    const gang = GANG.exec(rest);
    if (gang && (gang[1] !== "이" || closed) && nameLike(name) && !isPredicateStem(name) && !PRONOUNS.has(name) && !ROLE_NOUNS.has(name) && !isCommonWord(text) && !isDictionaryWord(text)) {
      const kind = wordClass(name, context.unlistedNames);
      if (kind === "listed" || kind === "known" || kind === "widely") add(token, name, "together");
      else if ((kind === "unknown" && nameShape(name) >= NAME_THRESHOLDS.act) || kind === "shared") add(token, name, "together", false);
      continue;
    }
    // 하율이네서 잤어요, 루아네로 갔어요: the household itself, where someone stays or goes.
    const home = /^(이?)네(?:서|로|에서|에|에선|에서는|에서도)$/.exec(rest);
    if (home && householdOf(name, home[1])) {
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
    // 로하라나 뭐라나, 해솔이라던가 뭐라던가, 채율인가 뭔가: a name the speaker is not sure of, given all the same.
    const unsure = /^(이?)(?:라나|라던가|라든가|라던데|라든지)$|^(?:인가|인지)$/.exec(rest);
    if (unsure && (unsure[1] === undefined || (unsure[1] === "이") === closed) && next && /^(?:뭐|뭔가|뭔지|뭐시기|머라나|모라나)/.test(next.text) && callable(name, context, true)) {
      const kind = wordClass(name, context.unlistedNames);
      add(token, name, "named", kind === "listed" || kind === "known" || kind === "widely");
      continue;
    }
    // 범인은 로하로 밝혀졌어요, 때린 애는 해솔로 확인됐어요: found to be the one named, as with the copula. 로 after an open
    // syllable or ㄹ, 으로 after any other final.
    const lastFinal = decompose(name[1])?.final ?? "";
    if (
      ((rest === "로" && (!closed || lastFinal === "ㄹ")) || (rest === "으로" && closed && lastFinal !== "ㄹ")) && next && FOUND_TO_BE.test(next.text) &&
      ((personAt >= 0 && personAt < i) || saidOf(i, "")) && !NO_ONE.has(name) && !whoIs(name) && callable(name, context, true)
    ) {
      const kind = wordClass(name, context.unlistedNames);
      add(token, name, "is", kind === "listed" || kind === "known" || kind === "widely");
      continue;
    }
    // 가해자가 해솔이인데, 때린 애가 해솔이입니다: the 이 a spoken name takes, then the copula's 인데, 입니다 or 일.
    const spoken = closed && /^이(?=인|입|일)/.test(rest);
    // 해솔인 줄 알았어요: the copula's 인 before 줄, of what one took someone for. 계정 주인이 로하인 거 다 알아: or before
    // 거, 게 or 걸, of what is known to be so.
    const tookFor = /^인$/.test(spoken ? rest.slice(1) : rest) && /^(?:줄|거|것|게|걸|건)/.test(next?.text ?? "");
    const tail = tookFor ? "인" : IS.exec(spoken ? rest.slice(1) : rest)?.[0];
    // 해솔임 as well as 로하임: 임 has no 이 of its own to drop after an open syllable. 해솔인데, 로하인데: nor has 인.
    // 해솔입니다, 로하입니다: nor has 입니다.
    const either = /^[인일입]/.test(tail ?? "");
    // 누가 그랬냐면 해솔요, 범인은 해솔요: the polite 요 written straight after a closed syllable, as an answer is often typed,
    // only where the sentence asks or tells who it was.
    const answered = closed && tail === "요" && ((personAt >= 0 && personAt < i) || aboutSomeone) && i === tokens.length - 1;
    if (!tail || (!either && !answered && tail.startsWith("이") !== closed && !(closed && tail === "임"))) continue;
    // 만수일 줄은: 일 is the copula only before what it says may be (줄, 수, 리, 거).
    if (tail === "일" && !/^(?:줄|수|리|거|걸|지도|것)/.test(next?.text ?? "")) continue;
    // 나라고 소문났는데, 가자고 했어, 했다고: 고 after 라, 자, 다 or 냐 is the ending of what is said, not the copula. 남자고,
    // 애고: nor is a word for a person a name.
    // 이름 모르고, 동생 데리고, 아이를 키우고: nor is a verb's stem, which 고 joins to what follows far more often.
    if (
      /^(?:고|고요|구요)$/.test(tail) &&
      (/[라자다냐니]$/.test(name) || PERSON_NOUN.has(name) || WHO.has(name) || ROLE_NOUNS.has(name) || PRONOUNS.has(name) ||
        (isPredicateStem(name) && wordClass(name, context.unlistedNames) !== "listed"))
    )
      continue;
    // 보세요, 마세요, 애래요, 그렇대요: 요 after a verb or a hearsay ending, not after a name.
    if (/^이?요$/.test(tail) && (/[래대네데게지죠세셔때라어아해와워봐줘]$/.test(name) || isVerbalWord(text) || looksVerbal(name))) continue;
    // 이노래, 그사람이야: a word that points and the word it points at, written together.
    if (/^[이그저]$/.test(text[0]) && (isCommonWord(text.slice(1, 3)) || isDictionaryWord(text.slice(1, 3)))) continue;
    // 계정 주인 수아잖아: a word for who someone is, bare right before. 아무리 로하지만: however much it is them.
    const lead = tokens[i - 1];
    // 걔 말로는 해솔이라던데: what one heard of someone.
    const heard = /^이?라(?:던데|더라)$/.test(tail) && tokens.slice(0, i).some((before) => HEARD_FROM.test(before.text));
    // 말투가 딱 로하임, 수법이 완전 해솔이야: how one writes, talks or goes about it is just like someone's. 목소리는
    // 태이였어요: the voice was someone's, said right after it. 말투 보고 해솔인 줄 알았어요: taken for someone by it.
    // (웃음소리 may be cut as 웃음 + 소리, 영락없이 as 영락 + 없이 or 영락없 + 이.)
    const styleAt = tokens.findIndex(
      (before, k) => k < i && (STYLE_NOUN.has(before.stem) || (k > 0 && !tokens[k - 1].josa && STYLE_NOUN.has(tokens[k - 1].text + before.stem))),
    );
    const likeLead = !!lead && (/^(?:딱|완전|그냥|영락없이|누가봐도|진짜)$/.test(lead.text) || (lead.text === "없이" && tokens[i - 2]?.text === "영락"));
    const likeSomeone =
      styleAt >= 0 &&
      ((likeLead && /^[이가은는도]$/.test(tokens[styleAt].josa)) ||
        (styleAt === i - 1 && /^[은는이가]$/.test(tokens[styleAt].josa)) ||
        // 미안해 하는 목소리, 그거 태경이야: pointed back at with 그거 right before.
        (styleAt < i - 1 && !!lead && /^(?:그거|그게|그건|저거|저게|이거|이게)$/.test(lead.text)) ||
        tookFor);
    // 부재중 전화 전부 로하였어, 문자 다 해솔이었음: whom the calls or the messages were from, right after the word for
    // them or after 전부 or 다 with that word earlier in the sentence.
    const allLead = !!lead && !lead.josa && ALL_OF_THEM.test(lead.text);
    const sender =
      (!!lead && (!lead.josa || /^[은는이가도]$/.test(lead.josa)) && COMMS.has(lead.stem)) ||
      (allLead && tokens.slice(0, i - 1).some((before) => COMMS.has(before.stem) || (/^부재중/.test(before.text) && before.text.length <= 5)));
    const about =
      aboutSomeone || likeSomeone || sender || (personAt >= 0 && personAt < i) || (foundOut >= 0 && foundOut < i) || heard ||
      (!!lead && !lead.josa && (WHO.has(lead.text) || PERSON_NOUN.has(lead.text) || (lead.text === "아무리" && /^이?지만$/.test(rest))));
    // 짝꿍이 또 로하면, 가해자가 민혁이라서, 건 주원인데, 보니까 재윤이더라: the copula going on into a condition, a reason, a
    // contrast or what one found. Verbs end so too (오르면, 모르지만, 들어 보시면, 증인 서주면) and words do (설이면, 큰
    // 영광인지), so only right after the one it is said of, and never of a verb's stem.
    // A name of the hand list is one even where it is a verb's stem as well (아무리 상우지만).
    const going =
      !GOING_ON.test(tail) || ((wordClass(name, context.unlistedNames) === "listed" || (!isVerbStem(name) && !isPredicateStem(name))) && saidOf(i, tail));
    if (/^(?:이?라고)$/.test(tail)) {
      // 이름이 하율이라고 했어요, 다들 루아라고 불렀어요.
      if (rest === tail && next && (NAMING.test(next.text) || (about && ANSWERING.test(next.text))) && callable(name, context, about)) add(token, name, "named");
    } else if (/^(?:이?라는|이?란)$/.test(tail) && !THE_FACT.test(next?.text ?? "")) {
      // 연준이라는 애가: read where the person noun is, in mentions.ts. 범인이 로하라는 거예요: the copula said as what one
      // holds to be so, read as the copula below.
    } else if (naming && namedAs(name, context)) {
      // 여친 이름은 여름이에요, 그 사람 이름이 구슬이래요: given outright as the name, even a word of the dictionary is one.
      add(token, name, "named");
    } else if (
      closed && (tail.startsWith("이") || spoken) &&
      (isEverydayWord(name + "이") || ((isCommonWord(name + "이") || isDictionaryWord(name + "이")) && !/^(?:listed|known|widely)$/.test(wordClass(name, context.unlistedNames))))
    ) {
      // 범인은 원숭이였어요: the whole word before the copula is a word. 걔 공순이임: a word people use every day, though a list
      // has the name before its 이.
    } else if (about && going && !NO_ONE.has(name) && (callable(name, context, true, i > 0 && !tokens[i - 1].josa && !/[을를은는이가에의도]$/.test(tokens[i - 1].text)) || relatedName(tokens[i - 1], name, context))) {
      // 범인은 서하였습니다. But 상대는 원청이었어요, 그 사람은 재택이었어요: what someone is said to be is as often what they
      // are as what they are called, so a word that is also an entry of the dictionary, or that no list has, stays a guess.
      const kind = wordClass(name, context.unlistedNames);
      add(token, name, "is", kind === "listed" || kind === "known" || kind === "widely");
      // 애들은 아린, 해온, 서율이에요: the names listed before it with commas are said to be the same.
      for (let k = i - 1; k >= 0; k--) {
        const item = tokens[k];
        if (item.josa || !/^\s*[,、]\s*$|^[·ㆍ・/&+]$/.test(sentence.slice(item.end, tokens[k + 1].start)) || !/^[가-힣]{2}$/.test(item.text)) break;
        const itemKind = wordClass(item.text, context.unlistedNames);
        // In such a list a word of the dictionary that looks like a name is one too, as a guess (해온).
        const listedAlong = itemKind === "dictionary" && nameLike(item.text) && !isPredicateStem(item.text) && nameShape(item.text) >= NAME_THRESHOLDS.act;
        if (!callable(item.text, context) && !listedAlong) break;
        add(item, item.text, "is", itemKind === "listed" || itemKind === "known" || itemKind === "widely");
      }
    }
  }
  // 가져간 게 진짜 로하가 맞아요?, 범인이 해솔이 맞지?: whether it is the one named, who takes the 이 or 가 of 맞다. 범인은
  // 로하가 아니래, 때린 애는 해솔이 아니었어요 ㅋㅋ: or that it was not them, said last, before laughter or a picture.
  let lastAt = tokens.length - 1;
  while (lastAt > 2 && AFTER_LAST.test(tokens[lastAt].text)) lastAt--;
  // 범인은 로하가 아니라고 했어요, 해솔이 맞다고 하더라: what someone said it was or was not.
  if (lastAt >= 3 && SAID_IT.test(tokens[lastAt].text) && /^(?:아니라고|아니라구|아니라며|아니라면서|맞다고|맞다구|맞대|맞다며)$/.test(tokens[lastAt - 1].text)) lastAt--;
  const confirming = tokens[lastAt], confirmed = tokens[lastAt - 1];
  const denied = !!confirming && (NOT.test(confirming.text) || /^아님/.test(confirming.text)) && !/^(?:아니면|아니고서야|아니어도|아니더라도)$/.test(confirming.text);
  if (
    (aboutSomeone || (personAt >= 0 && personAt < lastAt - 1)) && confirming && confirmed && lastAt >= 2 && (CONFIRM.test(confirming.text) || denied) && /^[이가]$/.test(confirmed.josa) &&
    /^[가-힣]{2}$/.test(confirmed.stem) && (confirmed.josa === "이") === hasFinal(confirmed.stem) && !NO_ONE.has(confirmed.stem) &&
    !whoIs(confirmed.text) && callable(confirmed.stem, context, true) && !out.some((found) => found.start === confirmed.start)
  ) {
    const kind = wordClass(confirmed.stem, context.unlistedNames);
    add(confirmed, confirmed.stem, "is", kind === "listed" || kind === "known" || kind === "widely");
  }
  // 믿을 사람은 로하밖에 없어요, 제 편은 해솔이뿐이에요, 내 편은 로하 하나뿐이야: the only one a word for a person, or the
  // speaker's side, is said to be. Not 남은 건 라면밖에 없어요 or 제 편은 아무도 없어요.
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i], text = token.text.replace(/[?!.~ㅋㅎㅠㅜ]+$/, "");
    let named: Eojeol | null = null, name = "";
    if (token.josa === "밖에" && /^[가-힣]{2}$/.test(token.stem) && /^없/.test(tokens[i + 1]?.text ?? "")) [named, name] = [token, token.stem];
    else if (/^하나(?:밖에$|뿐)/.test(text) && !tokens[i - 1].josa && /^[가-힣]{2}$/.test(tokens[i - 1].text) && (!/밖에$/.test(text) || /^없/.test(tokens[i + 1]?.text ?? "")))
      [named, name] = [tokens[i - 1], tokens[i - 1].text];
    else {
      const only = ONLY_ONE.exec(text);
      if (only && (!only[2] || hasFinal(only[1]))) [named, name] = [token, only[1]];
    }
    if (!named || NO_ONE.has(name) || whoIs(name) || !callable(name, context, true) || out.some((found) => found.start === named.start)) continue;
    const at = tokens.indexOf(named);
    let topic = false;
    for (let j = at - 1; j >= Math.max(0, at - 4) && !topic; j--)
      topic = /^[은는]$/.test(tokens[j].josa) && (WHO.has(tokens[j].stem) || PERSON_NOUN.has(tokens[j].stem) || tokens[j].stem === "편" || tokens[j].stem.endsWith("사람"));
    if (!topic) continue;
    const kind = wordClass(name, context.unlistedNames);
    add(named, name, "is", kind === "listed" || kind === "known" || kind === "widely");
  }
  // 로하는 3학년 2반이에요, 해솔이는 중2예요, 채율은 2010년생이에요: the grade, the class or the year someone was born in,
  // which only a person is said to be. Not 이 책은 3학년 거예요: what a grade has.
  for (let i = 0; i + 1 < tokens.length; i++) {
    const token = tokens[i];
    if (!/^(?:은|는|이|가|도)$/.test(token.josa)) continue;
    const name = /^[가-힣]{2}$/.test(token.stem) ? token.stem : /^[가-힣]{2}이$/.test(token.stem) && hasFinal(token.stem[1]) ? token.stem.slice(0, 2) : "";
    if (!name) continue;
    let j = i + 1;
    while (j < tokens.length - 1 && j <= i + 2 && /^(?:지금|올해|현재|이제|벌써|아직|원래|우리|저희|같은|저랑|나랑)$/.test(tokens[j].text)) j++;
    let graded = false;
    for (let k = j; k < Math.min(tokens.length, j + 2) && !graded; k++) {
      const grade = GRADE.exec(tokens[k].text.replace(/[.!?~]+$/, ""));
      if (!grade) break;
      graded = !!grade[1] || k === tokens.length - 1;
    }
    if (!graded || NO_ONE.has(name) || whoIs(name) || !callable(name, context) || out.some((found) => found.start === token.start)) continue;
    const kind = wordClass(name, context.unlistedNames);
    add(token, name, "is", kind === "listed" || kind === "known" || kind === "widely");
  }
  // 로하 외 2명, 해솔 등 3명이: a name counted with others, as a report sets out who took part. 로하 아니면 누가 그랬겠어요:
  // a name set against who else could have. Not 주말 외 2일 or 사과 등 3개: the count is of people.
  for (let i = 0; i + 2 < tokens.length; i++) {
    const [token, joint, after] = [tokens[i], tokens[i + 1], tokens[i + 2]];
    // 로하를 포함한 3명이, 해솔을 비롯해 다섯 명이: with 을/를 before 포함하다 or 비롯하다, too.
    const including = /^(?:을|를)$/.test(token.josa) && /^[가-힣]{2}$/.test(token.stem) && /^(?:포함한|포함해서|포함하여|포함해|비롯한|비롯해|비롯해서|비롯하여)$/.test(joint.text);
    if ((token.josa && !including) || (!including && !/^[가-힣]{2}$/.test(token.text)) || joint.josa) continue;
    const counted =
      (including || /^(?:외|등|포함)$/.test(joint.text)) && /^(?:\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|여러|몇)$/.test(after.text.replace(/명.*$/, "")) &&
      /명/.test(after.text + (tokens[i + 3]?.text ?? ""));
    const who = !including && /^(?:아니면|아니고서야|말고)$/.test(joint.text) && /^(?:누가|누구|누군|누구겠|누구야)/.test(after.text);
    if (!(counted || who)) continue;
    const name = including ? token.stem : token.text;
    if (NO_ONE.has(name) || whoIs(name) || !callable(name, context) || out.some((found) => found.start === token.start)) continue;
    const kind = wordClass(name, context.unlistedNames);
    add(token, name, "list", kind === "listed" || kind === "known" || kind === "widely");
  }
  // 가해자는 총 3명(로하, 해솔, 채율)입니다, 친구들(로하, 해솔)이: the people a count or a word for people stands for, named
  // one by one in brackets after it. Not 과일 3개(사과, 배, 감) or 장소(교실, 복도): neither is a count of people.
  for (const group of sentence.matchAll(/\(([^()]{4,80})\)/g)) {
    const items = group[1].split(/\s*[,，、]\s*/).map((item) => item.trim());
    if (items.length < 2 || !items.every((item) => /^[가-힣]{2,3}$/.test(item))) continue;
    const before = sentence.slice(0, group.index).trimEnd();
    const lead = /([가-힣]+)$/.exec(before)?.[1] ?? "";
    const counted = /(?:\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*명$/.test(before);
    const stem = lead.length > 2 && lead.endsWith("들") ? lead.slice(0, -1) : lead;
    if (!counted && !(WHO.has(stem) || PERSON_NOUN.has(stem) || ROLE_NOUNS.has(stem) || peopleWord(stem))) continue;
    const named = items.filter((item) => item.length === 2 && !NO_ONE.has(item) && !whoIs(item) && callable(item, context));
    // Each of them has to look like a name; one that does not (사과, 배) says the brackets list no people.
    if (named.length !== items.length) continue;
    let from = group.index! + 1;
    for (const item of items) {
      const start = sentence.indexOf(item, from);
      from = start + item.length;
      if (out.some((found) => found.start === start)) continue;
      const kind = wordClass(item, context.unlistedNames);
      out.push({ name: item, strong: kind === "listed" || kind === "known" || kind === "widely", by: "list", start, end: start + item.length });
    }
  }
  // 1. 로하: 욕설과 폭행, ② 해솔 - 금품 갈취: the item of a numbered list, headed by a name before a colon or a dash, as a
  // record of who did what is set out. Not 1. 일시: 3월 2일 or 2. 장소: 교실: a word of the dictionary heads an item as often.
  if (
    tokens.length > 2 && (/^[①-⑳⑴-⒇]$/.test(tokens[0].text) || (/^\d{1,2}$/.test(tokens[0].text) && /^[.)]\s/.test(sentence.slice(tokens[0].end)))) &&
    !tokens[1].josa && /^[가-힣]{2}$/.test(tokens[1].text) && /^\s*(?:[:：]|\s[-–—]\s)/.test(sentence.slice(tokens[1].end))
  ) {
    const name = tokens[1].text;
    if (!NO_ONE.has(name) && !whoIs(name) && callable(name, context) && !out.some((found) => found.start === tokens[1].start)) {
      const kind = wordClass(name, context.unlistedNames);
      add(tokens[1], name, "list", kind === "listed" || kind === "known" || kind === "widely");
    }
  }
  // 로하와의 대화 내용, 해솔이랑의 카톡, 채율하고의 문자: what passed between the speaker and someone, as one names a
  // record of it. Not 학교와의 갈등 or 회사와의 대화: a word of the dictionary is a body as often.
  for (let i = 0; i + 1 < tokens.length; i++) {
    const token = tokens[i];
    const name = /^(?:와의|과의|랑의|이랑의|하고의)$/.test(token.josa) ? token.stem : token.josa === "의" && /^[가-힣]{2}하고$/.test(token.stem) ? token.stem.slice(0, 2) : "";
    // 로하랑의 대화예요: the noun may carry the copula.
    const next = tokens[i + 1], noun = next.text.replace(/(?:이에요|예요|이야|야|입니다|이다|임|이고|이었어요|였어요|인데)$/, "");
    if (!/^[가-힣]{2}$/.test(name) || !(BETWEEN.has(next.stem) || BETWEEN.has(noun)) || !/^\s+$/.test(sentence.slice(token.end, next.start))) continue;
    if (NO_ONE.has(name) || whoIs(name) || !callable(name, context) || out.some((found) => found.start === token.start)) continue;
    const kind = wordClass(name, context.unlistedNames);
    add(token, name, "together", kind === "listed" || kind === "known" || kind === "widely");
  }
  for (let i = 0; i + 1 < tokens.length; i++) {
    const token = tokens[i], next = tokens[i + 1];
    const name = token.stem;
    if (!/^[가-힣]{2}$/.test(name) || NO_ONE.has(name) || whoIs(name) || out.some((found) => found.start === token.start)) continue;
    const kind = wordClass(name, context.unlistedNames);
    const firm = kind === "listed" || kind === "known" || kind === "widely";
    // 로하와 분리해 주세요, 해솔이랑 분리됐어요, 로하와 분리 조치를: kept apart from someone, as a school orders after harm.
    // Not 라벨과 분리해서 버려요 or 음식물과 분리해요: a name that is a word as well, or a word, is a thing kept apart.
    if (/^(?:와|과|랑|이랑|하고)$/.test(token.josa) && SEPARATED.test(next.text) && (firm || (kind === "unknown" && callable(name, context) && nameShape(name) >= NAME_THRESHOLDS.act))) {
      add(token, name, "together", firm);
      continue;
    }
    // 로하를 상대로 소송을 하고 싶어요, 해솔을 상대로 고소장을 냈어요: whom a suit or a complaint is brought against.
    // Not 회사를 상대로: a firm is sued too, but that is a word.
    if (/^[을를]$/.test(token.josa) && /^상대로(?:는|도|만|요)?$/.test(next.text) && callable(name, context)) {
      add(token, name, "act", firm);
      continue;
    }
    // 로하에 대한 처벌을 원합니다, 해솔에 대해 징계를: what is asked against someone, the one the sentence speaks of.
    // Not 학교폭력에 대한 처벌, 사고에 대한 보상: those are words.
    if (token.josa !== "에" || !ABOUT_ONE.test(next.text)) continue;
    let noun = tokens[i + 2];
    // 로하에 대한 강력한 처벌, 해솔에 대한 엄중한 징계: how hard, between.
    if (noun && !noun.josa && /^[가-힣]{1,3}[한운]$/.test(noun.text) && tokens[i + 3]) noun = tokens[i + 3];
    if (noun && AGAINST.has(noun.stem) && callable(name, context)) add(token, name, "act", firm);
  }
  // 이름이 로하인 사람이, 닉네임 해솔인 애가: the name someone goes by, with the copula, before a word for a person.
  for (let i = 1; i + 1 < tokens.length; i++) {
    const token = tokens[i], owner = tokens[i - 1], next = tokens[i + 1];
    const name = /^([가-힣]{2})(?:이)?인$/.exec(token.text)?.[1];
    if (!name || !NAME_NOUN.has(owner.stem) || !/^(?:이|가|은|는|)$/.test(owner.josa) || out.some((found) => found.start === token.start)) continue;
    if (!(WHO.has(next.stem) || PERSON_NOUN.has(next.stem) || peopleWord(next.stem)) || NO_NAME.has(name) || !namedAs(name, context)) continue;
    const kind = wordClass(name, context.unlistedNames);
    add(token, name, "named", kind === "listed" || kind === "known" || kind === "widely" || kind === "shared");
  }
  // 범인은 단우: a name with no copula, said last of someone the sentence is about. 그거 쓴 거 로하 아님?: or before a
  // word that asks whether it is them.
  // The last word before laughter or a picture is the last of the message: 범인 해솔 ㅋㅋㅋ. 주동자는 혜린 ㅇㅇ 로그 있음, 0점 준
  // 거 혜원 같음 ㅋㅋ 티 너무 남: so is one before laughter or a stop with more said after it.
  const ends = [close];
  for (let c = close - 1; c >= 1; c--)
    if (
      !AFTER_LAST.test(tokens[c].text) &&
      (AFTER_LAST.test(tokens[c + 1].text) || /[.!?…]/.test(sentence.slice(tokens[c].end, tokens[c + 1].start)) || (c >= 2 && SEEMS.test(tokens[c].text)))
    )
      ends.push(c);
  for (const end of ends) {
    const ending = tokens.slice(0, end + 1);
    const tail = ending.at(-1)!;
    // 혜원 같음, 로하 같아요: the one it seems to be.
    const asked = ending.length > 2 && ((!tail.josa && WHETHER.test(tail.text)) || SEEMS.test(tail.text) || DENIED.test(tail.text));
    const last = asked ? ending.at(-2) : ending.at(-1);
    // 범인은 바로 로하, 주동자는 역시 해솔: a word that stresses it is that one, between the one the sentence is about and
    // the name. The tokenizer may cut 바로 as 바 + 로.
    const stressed = ending.length > (asked ? 3 : 2) && STRESSING.test(ending.at(asked ? -3 : -2)!.text);
    const lead = ending.at((asked ? -3 : -2) - (stressed ? 1 : 0));
    // 때린 애는 같은 반 로하, 범인은 동창 해솔: the group someone shares with another, or who they are to them, right before.
    const placed =
      !!lead && !lead.josa &&
      ((GROUP.has(lead.text) && GROUP_LEAD.has(ending.at(asked ? -4 : -3)?.text ?? "")) || (RELATION_BEFORE.has(lead.text) && !/집$/.test(lead.text)));
    // 그 사람 이름 단우, 여친 이름 해솔: the word for someone's name written bare, then the name itself.
    const owner = ending.at(asked ? -4 : -3);
    if (
      last && lead && !lead.josa && NAME_NOUN.has(lead.text) && !!owner && (!owner.josa || owner.josa === "의") && NAME_OWNER.has(owner.stem) &&
      !last.josa && /^[가-힣]{2}$/.test(last.text) && !NO_NAME.has(last.text) && callable(last.text, context, true) && !out.some((found) => found.start === last.start)
    )
      add(last, last.text, "named");
    // Not 그 계정 주인이 옆 반 애래: the last word is a word for a person, with the copula. 만든 사람 태이, 범인은 예은: a name
    // the tokenizer cut before an 이 or 은 no word without a final takes as its particle.
    const bareLast = !!last && (!last.josa || (/^[이은]$/.test(last.josa) && last.stem.length === 1 && !hasFinal(last.stem)));
    // Before more said after it, only right after the word for who someone is, as the topic or the subject, or bare where
    // the message starts.
    const startsAt = (index: number) => index === 0 || AFTER_LAST.test(tokens[index - 1].text);
    const about =
      end === close ? aboutSomeone :
      !!lead && ((/^(?:은|는|이|가)$/.test(lead.josa) && WHO.has(lead.stem)) || (!lead.josa && WHO.has(lead.text) && startsAt(ending.length - (asked ? 3 : 2))) || (asked && aboutSomeone));
    if (
      about && last && ending.length > 1 && bareLast && /^[가-힣]{2}$/.test(last.text) && !whoIs(last.text) &&
      (lead?.role === "subject" || asked || placed || (!lead?.josa && WHO.has(lead?.text ?? ""))) && callable(last.text, context) &&
      !out.some((found) => found.start === last.start)
    ) {
      const kind = wordClass(last.text, context.unlistedNames);
      add(last, last.text, "is", kind === "listed" || kind === "known" || kind === "widely");
    }
  }
  // 자꾸 만지는 사람 있어요, 주방 실장 해솔. 저 괴롭히는 애 있는데, 같은 반 로하: after a comma, the post or who someone is
  // and then their name, last, of a person the clause before the comma spoke of.
  {
    const last = tokens[close], lead = tokens[close - 1];
    if (
      close >= 2 && last && lead && !last.josa && !lead.josa && /^[가-힣]{2}$/.test(last.text) &&
      (POST_AFTER.has(lead.text) || RELATION_BEFORE.has(lead.text) || (GROUP.has(lead.text) && GROUP_LEAD.has(tokens[close - 2].text))) &&
      !whoIs(last.text) && callable(last.text, context) && !out.some((found) => found.start === last.start)
    ) {
      const comma = (index: number) => index >= 1 && /,\s*$/.test(sentence.slice(tokens[index - 1].end, tokens[index].start));
      let from = close - 1;
      while (from > close - 3 && from > 1 && !comma(from) && !tokens[from - 1].josa) from--;
      if (!comma(from)) from = -1;
      if (from > 0 && tokens.slice(0, from).some((before) => WHO.has(before.stem) || PERSON_NOUN.has(before.stem))) {
        const kind = wordClass(last.text, context.unlistedNames);
        add(last, last.text, "is", kind === "listed" || kind === "known" || kind === "widely");
      }
    }
  }
  // 그거 승찬 말고 태오, 나 아니고 해솔: the one meant instead of someone, said last after 말고, 아니고 or 아니라, as people
  // answer who it was. Not 커피 말고 녹차: what is set aside has to be someone too.
  const end = close;
  const instead = tokens[end], insteadOf = tokens[end - 2];
  // 로하 아니고 해솔이에요, 나 말고 태이임: the one meant may take the copula too.
  const meant = !instead ? null : !instead.josa && /^[가-힣]{2}$/.test(instead.text) ? instead.text : nameThenCopula(instead.text);
  if (
    end >= 2 && !!meant && /^(?:말고|말구|아니고|아니라)$/.test(tokens[end - 1].text) &&
    (!insteadOf.josa || /^[이가]$/.test(insteadOf.josa)) &&
    (FIRST_PERSON.has(insteadOf.stem) || PRONOUNS.has(insteadOf.stem) || callable(insteadOf.stem, context)) &&
    callable(meant, context) && !out.some((found) => found.start === instead.start)
  ) {
    const sure = (name: string) => /^(?:listed|known|widely)$/.test(wordClass(name, context.unlistedNames));
    // 로하가 아니라 해솔: the one set aside is someone as well.
    if (/^[가-힣]{2}$/.test(insteadOf.stem) && callable(insteadOf.stem, context) && !out.some((found) => found.start === insteadOf.start))
      add(insteadOf, insteadOf.stem, "is", sure(insteadOf.stem));
    add(instead, meant, "is", sure(meant));
  }
  // 딱 채율 입버릇이에요, 완전 로하 말투임, 이거 해솔 글씨체야: how someone talks or writes, said to be just theirs. Not
  // 딱 요즘 스타일이야: a word of the dictionary.
  for (let i = 1; i + 1 < tokens.length; i++) {
    const owner = tokens[i];
    const style = styleIs(tokens[i + 1].text);
    if (owner.josa || !/^[가-힣]{2}$/.test(owner.text) || !JUST_LIKE.test(tokens[i - 1].text) || tokens[i - 1].josa || !style) continue;
    if (!callable(owner.text, context) || out.some((found) => found.start === owner.start)) continue;
    const kind = wordClass(owner.text, context.unlistedNames), sure = /^(?:listed|known|widely)$/.test(kind);
    // 명조 글씨체: before such a word only a name of the lists, or a word no list has that looks like one.
    if (STYLE_OF_ANYTHING.has(style) && !sure && !(kind === "unknown" && nameShape(owner.text) >= NAME_THRESHOLDS.act)) continue;
    add(owner, owner.text, "is", sure);
  }
  // 1위 로하 2위 해솔, 1등은 채율 꼴찌는 태이: names ranked one after another. Two at least, and every ranked word one
  // that can be a name, or the speaker; a word no list has is a guess. Not 1위 강남 2위 홍대 or 1위 토스 2위 배민: words.
  const sureOf = (word: Eojeol) => /^(?:listed|known|widely)$/.test(wordClass(word.text, context.unlistedNames));
  const ranked: Eojeol[] = [];
  let unranked = false, speakerRanked = false;
  for (let i = 0; i + 1 < tokens.length && !unranked; i++) {
    if (!RANK.test(tokens[i].stem) || !/^(?:|은|는)$/.test(tokens[i].josa)) continue;
    // 꼴찌 태이: two syllables are the word, though the last may be cut as a particle (태 + 이).
    const item = tokens[i + 1];
    if (FIRST_PERSON.has(item.stem) || PRONOUNS.has(item.stem)) speakerRanked = true;
    else if (!/^[가-힣]{2}$/.test(item.text) || !callable(item.text, context)) unranked = true;
    else ranked.push(item);
  }
  if (!unranked && ranked.length + (speakerRanked ? 1 : 0) >= 2)
    for (const item of ranked) if (!out.some((found) => found.start === item.start)) add(item, item.text, "is", sureOf(item));
  // 로하 > 해솔 > 나머지: names in order, with > between them. Two at least; the last may be the rest of them.
  for (let i = 0; i + 1 < tokens.length; ) {
    let k = i;
    while (k + 1 < tokens.length && ORDERED.test(sentence.slice(tokens[k].end, tokens[k + 1].start))) k++;
    if (k > i) {
      const chain = tokens.slice(i, k + 1);
      const names = chain.filter((item) => !item.josa && /^[가-힣]{2}$/.test(item.text) && callable(item.text, context));
      const others = chain.filter((item, index) => !names.includes(item) && index < chain.length - 1 && !FIRST_PERSON.has(item.stem) && !PRONOUNS.has(item.stem));
      if (names.length >= 2 && !others.length) for (const item of names) if (!out.some((found) => found.start === item.start)) add(item, item.text, "is", sureOf(item));
    }
    i = k + 1;
  }
  // 발언 정리: 로하 - 일정 연기 제안 / 해솔 - 반대: who said or did what, each item of minutes a name, a dash and what is
  // noted of them, the items set apart by a slash, a colon or a new line. Two at least, and every such head a word that
  // can be a name; a word no list has is a guess. Not 1안 - 찬성 / 2안 - 반대 or 장소 - 회의실 / 시간 - 3시: words.
  const dashed: Eojeol[] = [];
  let undashed = false;
  for (let i = 0; i + 1 < tokens.length; i++) {
    const item = tokens[i];
    if (!/^\s+[-–—]\s+$/.test(sentence.slice(item.end, tokens[i + 1].start))) continue;
    // The tokenizer keeps a slash as a word of its own.
    if (i > 0 && !/[/:：\n]\s*$/.test(sentence.slice(tokens[i - 1].end - 1, item.start))) continue;
    if (item.josa || !/^[가-힣]{2}$/.test(item.text) || !callable(item.text, context)) undashed = true;
    else dashed.push(item);
  }
  if (!undashed && dashed.length >= 2)
    for (const item of dashed) if (!out.some((found) => found.start === item.start)) add(item, item.text, "is", sureOf(item));
  // 회비 안 낸 사람: 현주, 은미, 희정. 오늘 지각: 로하, 해솔. 결석자: 김로하. 회비 정산: 소연 냄, 동현 아직, 다혜 반만:
  // who is meant, set out after a colon, each item a name and at most two words more.
  for (let i = 0; i + 1 < tokens.length; i++) {
    const head = tokens[i];
    // 결과: is cut as 결 + 과, but before a colon a word is a heading, whatever it ends in.
    if (!/^\s*[:：]\s*$/.test(sentence.slice(head.end, tokens[i + 1].start))) continue;
    const firsts: Eojeol[] = [];
    for (let k = i + 1; k < tokens.length; ) {
      let end = k;
      while (end + 1 < tokens.length && !/[,，、/]/.test(sentence.slice(tokens[end].end, tokens[end + 1].start))) end++;
      if (end - k > 2) break;
      firsts.push(tokens[k]);
      k = end + 1;
    }
    const people = listsPeople(head.text);
    const sure = (word: Eojeol) => !word.josa && /^(?:listed|known|widely)$/.test(wordClass(word.text, context.unlistedNames)) && !isPredicateStem(word.text);
    // Under a head that says nothing of people (회비 정산:), only names of the lists, and two of them at least.
    if (!people && firsts.filter(sure).length < 2) continue;
    for (const item of firsts) {
      if (item.josa || out.some((found) => found.start === item.start)) break;
      const found = people ? listedPerson(item.text, context) : sure(item) ? { name: item.text, strong: true } : null;
      if (!found) break;
      add(item, found.name, "is", found.strong);
    }
  }
  // 멀리서도 솔하 티가 났어요: someone's tell, the 티 that shows who it is. 이레 웃는 얼굴, 로하 째려보는 눈빛: a face or a
  // look as someone wears it. A word of the dictionary there is a kind (부자 티, 아기 웃는 얼굴).
  for (let i = 0; i + 2 <= tokens.length - 1; i++) {
    const token = tokens[i], next = tokens[i + 1], after = tokens[i + 2];
    if (token.josa || !/^[가-힣]{2}$/.test(token.text) || ROLE_NOUNS.has(token.text) || PRONOUNS.has(token.text) || out.some((found) => found.start === token.start)) continue;
    const tell = next.stem === "티" && /^(?:|가|도|는)$/.test(next.josa) && /^(?:나|났|난|남|내)/.test(after.text);
    const wears = /[는은]$/.test(next.text) && next.text.length >= 2 && (isVerbalWord(next.text) || (/^[는은]$/.test(next.josa) && isVerbStem(next.stem)) || (!next.josa && isVerbStem(next.text.slice(0, -1)))) && FACE.has(after.stem);
    if (!(tell || wears) || !callable(token.text, context)) continue;
    const kind = wordClass(token.text, context.unlistedNames);
    add(token, token.text, "is", kind === "listed" || kind === "known" || kind === "widely");
  }
  // 자기 이름 라온이라 그랬어요, 그 사람 본명 해솔이래: the word for someone's name written bare after whose it is, then
  // the name with the 이라 of what was said.
  for (let i = 1; i + 1 < tokens.length; i++) {
    const noun = tokens[i], owner = tokens[i - 1], said = tokens[i + 1];
    if (noun.josa || !NAME_NOUN.has(noun.text) || !(NAME_OWNER.has(owner.stem) || SELF.has(owner.stem)) || (owner.josa && owner.josa !== "의")) continue;
    const quoted = /^([가-힣]{2})(이?)(?:라|라고|래|래요|란다|라던데|라더라|랬어|랬어요|랬음|라네|라는데|라길래|라며|라면서)$/.exec(said.text);
    if (!quoted || hasFinal(quoted[1][1]) !== !!quoted[2] || NO_NAME.has(quoted[1]) || !namedAs(quoted[1], context) || out.some((found) => found.start === said.start)) continue;
    const kind = wordClass(quoted[1], context.unlistedNames);
    add(said, quoted[1], "named", kind === "listed" || kind === "known" || kind === "widely" || kind === "shared" || kind === "unknown");
  }
  // 가해 학생 로하, 해솔 / 내용 식판 엎음, 피해자 해솔: who was on which side, set out after the word for it as on a form
  // with no colon. The names run to the end of the line, a slash or the next field.
  for (let i = 0; i + 1 < tokens.length; i++) {
    const head = tokens[i];
    const kind = tokens[i - 1];
    const party = !head.josa && (PARTY.has(head.text) || (head.text === "학생" && !!kind && !kind.josa && PARTY_KIND.has(kind.text)));
    if (!party || !/^[ \t]+$/.test(sentence.slice(head.end, tokens[i + 1].start))) continue;
    const items: Eojeol[] = [];
    let k = i + 1;
    for (; k < tokens.length; k++) {
      items.push(tokens[k]);
      if (k + 1 >= tokens.length || !/^\s*[,，、·]\s*$/.test(sentence.slice(tokens[k].end, tokens[k + 1].start))) break;
    }
    const rest = k + 1 < tokens.length ? sentence.slice(tokens[k].end, tokens[k + 1].start) : sentence.slice(tokens[k].end);
    const ends = k + 1 >= tokens.length ? /^[\s.!。]*$/.test(rest) : /[\/|│\n]/.test(rest) || /^[\/|│]+$/.test(tokens[k + 1].text) || FIELD.test(tokens[k + 1].text);
    if (!ends) continue;
    for (const item of items) {
      if (item.josa || out.some((found) => found.start === item.start)) break;
      const found = listedPerson(item.text, context);
      if (!found) break;
      add(item, found.name, "is", found.strong);
    }
  }
  return out;
}

/** 가해자, 피해자, 목격자: who someone was in what happened, as a form heads the names. */
const PARTY = new Set("가해자 피해자 목격자 신고자 제보자 행위자 관련자 가담자 주동자 상대방 가해학생 피해학생 목격학생 관련학생".split(" "));
/** 가해 학생, 피해 학생: the same, written as a word before 학생. */
const PARTY_KIND = new Set("가해 피해 목격 관련 신고".split(" "));
/** 내용, 장소, 일시: the next field of a form, which ends the names before it. */
const FIELD = /^(?:내용|장소|일시|날짜|시간|시각|장면|증거|요청|비고|사유|경위|조치|결과|연락처|피해\s?내용|피해내용|사건\s?개요)[:：]?$/;

/** 명단, 결석자, 당번: a word for who is in a list, which a colon then sets out. 지각, 결석: or what they did. */
const LIST_HEAD = new Set(
  ("명단 멤버 인원 대상 대상자 당번 담당 담당자 관련자 가담자 연루자 참석자 불참자 결석자 지각자 조퇴자 미납자 미제출자 제출자 " +
    "출석자 참가자 지원자 합격자 탈락자 당첨자 후보 후보자 조원 팀원 반원 부원 회원 신입 신입생 전학생 고발 대상 신고 대상 용의자들").split(" "),
);
const listsPeople = (word: string) =>
  WHO.has(word) || (word.endsWith("들") && WHO.has(word.slice(0, -1))) || LIST_HEAD.has(word) || ROLE_NOUNS.has(word) || actNoun(word);
/** 전원, 다섯 명, 없음: what stands in such a list that is no one by name. */
const NO_ONE = new Set("전원 모두 전부 다들 없음 없어요 없다 미정 미상 다수 소수 일부 각자 본인 다섯 여섯 일곱 여덟 아홉 하나 서넛 너덧 대부분 나머지".split(" "));

/** A person in a list a colon sets out: a given name, or a surname and a given name; a word that looks like a name, as a guess. */
function listedPerson(text: string, context: NameContext): { name: string; strong: boolean } | null {
  if (NO_ONE.has(text) || PRONOUNS.has(text) || ROLE_NOUNS.has(text) || FIRST_PERSON.has(text)) return null;
  const sure = (name: string) => /^(?:listed|known|widely)$/.test(wordClass(name, context.unlistedNames));
  if (text.length === 2) {
    if (callable(text, context)) return { name: text, strong: sure(text) };
    const kind = wordClass(text, context.unlistedNames);
    if ((kind === "dictionary" || kind === "wordlike") && nameLike(text) && !isPredicateStem(text) && !looksVerbal(text) && nameShape(text) >= NAME_THRESHOLDS.act)
      return { name: text, strong: false };
    return null;
  }
  if (text.length === 3 && SURNAMES.has(text[0]) && !isDictionaryWord(text) && !isCommonWord(text)) {
    const given = text.slice(1);
    if (callable(given, context)) return { name: text, strong: sure(given) || wordClass(given, context.unlistedNames) === "unknown" };
  }
  return null;
}

/**
 * The name in "<name>(이)라는 애가", "<name>(이)란 친구가": someone introduced by a given name. Even a word of
 * the dictionary is a name here when it looks like one (연준이라는 애가), but not what a person is (선배라는 사람이).
 */
export function introducedGivenName(name: string, context: NameContext = {}, plain = false): GivenName | null {
  if (name.length !== 2 || !nameLike(name)) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "everyday") return null;
  const shape = nameShape(name);
  // 단비라는 애가: before 애, 친구 or 동생, not 사람 or 분, what is introduced is a name, not what someone does for a living.
  const enough =
    kind === "dictionary" ? shape >= (plain ? NAME_THRESHOLDS.called : NAME_THRESHOLDS.dictionaryEvidence) : kind === "unknown" ? shape >= NAME_THRESHOLDS.evidence : true;
  return enough ? { name, strong: true, by: "introduced" } : null;
}
