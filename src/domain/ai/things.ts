/**
 * Words for what people do things to, shared by the readers of names (names.ts, mentions.ts), of acts
 * (relations.ts, sixw.ts) and of their wording (labels.ts). Kept apart from the name lists and models, so that
 * wording an act loads nothing else.
 */

/** 가방, 돈, 숙제: things someone carries, owes or has to do, which a bare word before them may own as well. */
export const THINGS: ReadonlySet<string> = new Set(
  ("가방 책가방 지갑 필통 폰 휴대폰 핸드폰 스마트폰 신발 실내화 운동화 옷 교복 체육복 패딩 점퍼 모자 안경 우산 공책 교과서 책 " +
    "일기장 노트북 태블릿 자전거 킥보드 도시락 물건 소지품 이어폰 에어팟 충전기 연필 볼펜 지우개 돈 숙제 과제 " +
    // 은찬 공 던짐, 다솜 마이크 뺏음, 단비 텀블러 깨놓고, 연우 노트 찢어놨어요, 지율 문 잠금: what is at hand in a
    // class, a room or a home.
    "공 마이크 텀블러 물병 노트 필기 시험지 답안지 수행평가 반찬통 그릇 컵 게임기 리모컨 사물함 책상 의자 문 창문 열쇠 " +
    "카드 법인카드 차키 곗돈 회비 용돈 소파 액정 화면 케이스 " +
    // 수빈 영상 올림, 시윤 영상 찍음: what someone films, writes or posts.
    "영상 동영상 사진 글 댓글 게시물").split(" "),
);

/**
 * 잠수 탐, 사고 침, 바람 피움, 고집 부림, 떼 씀: what only a person does, a noun and a verb other than 하다 written apart
 * (잠수 타다 is going silent on everyone, 사고 치다 making trouble). Not 사고 났어, an accident, nor 바람 피해서.
 */
const IDIOMS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/^잠수$/, /^(?:타|탔|탐|탄|탈)/],
  [/^(?:사고|구라|뻥|땡땡이|농땡이|난리|생난리|깽판|헛소리|뒷북|뒤통수|맞장구)$/, /^(?:치|쳤|침|친|칠|쳐)/],
  [/^(?:바람|담배)$/, /^(?:피우|피워|피웠|피움|피운|피울|핌|핀|폈|피는|피던|피다가|피고)/],
  [/^(?:고집|진상|허세|꼬장|땡깡|생떼|억지|술주정|주정|행패|난동)$/, /^(?:부리|부려|부렸|부림|부린|피우|피워|피웠|피움|떨|떨었|떪|떤)/],
  [/^(?:떼|생떼)$/, /^(?:쓰|써|썼|씀|쓴)/],
  // 시치미 뗌, 망 봄, 단톡방 팜: feigning not to know, keeping watch for others, and opening a group chat (to leave
  // someone out of it).
  [/^시치미$/, /^(?:떼|뗐|뗌|뗀|뗄|떼고)/],
  [/^망$/, /^(?:보|봤|봄$|봐|본$|볼$)/],
  [/^(?:방|단톡방|톡방|단톡|카톡방)$/, /^(?:파|팠|팜$|판$|팔$)/],
  // 술 먹고, 술 마심: drinking, as only a person does. 눈치 줌, 면박 줌, 망신 줌: making someone feel small.
  [/^술$/, /^(?:먹|마시|마셔|마셨|마심|취하|취해|취했|취함)/],
  [/^(?:눈치|면박|핀잔|망신|창피|무안|겁)$/, /^(?:주|줘|줬|줌$|준$|줄$)/],
  // 액정 박살 냄: smashing a thing, not 박살 났어, which it went through.
  [/^박살$/, /^(?:내|냈|냄$|낸$|낼$)/],
  // 소리 지름, 고함 질렀어, 언성 높임: yelling at someone.
  [/^(?:소리|고함|괴성|언성)$/, /^(?:지르|질러|질렀|지름|지른|지를|높이|높여|높였|높임|높인)/],
  // 삥 뜯음: taking money from someone by force. Not 삥 뜯김, done to the speaker.
  [/^삥$/, /^(?:뜯어|뜯었|뜯음|뜯는|뜯던|뜯고|뜯으)/],
  // 시비 검, 트집 잡음: picking a fight and finding fault.
  [/^시비$/, /^(?:걸|걸어|걸었|검$|건$|걺)/],
  [/^트집$/, /^(?:잡|잡아|잡았|잡음|잡는)/],
  // 소문 퍼뜨림, 헛소문을 냈어요, 루머 돌림: spreading a rumour. Not 소문이 났어요, which spread by itself.
  [/^(?:소문|헛소문|뜬소문|뒷소문|악소문|루머|유언비어|지라시)$/, /^(?:퍼뜨리|퍼뜨려|퍼뜨렸|퍼뜨림|퍼뜨린|퍼트리|퍼트려|퍼트렸|퍼트림|퍼트린|내|냈|냄$|낸$|낼$|돌리|돌려|돌렸|돌림|돌린)/],
  // 등 돌림, 등을 돌렸어요: turning one's back on someone. Not 등이 아파요.
  [/^등$/, /^(?:돌리|돌렸|돌림|돌린|돌릴|돌려(?!받))/],
  // 연락 끊음, 인연을 끊었어요: cutting someone off. Not 연락이 끊겼어요, which happened to the speaker.
  [/^(?:연락|인연|연)$/, /^끊(?!기|겼|김|긴|길)/],
  // 해솔 편 들어요, 로하라도 내 편 들어줬으면, 동생 편만 들어: taking someone's side. Not 이 편 들어가요 or 다음 편 들어봐,
  // going in or listening to what comes next.
  [/^편$/, /^(?:들어(?!가|오|와|갔|왔|간|온|갈|올|봐|봤|본|볼|보|있)|들었|들고|들면|들지|들던|들기|들자|들까|들래|들게|드는|든다|든대|듦)/],
];
/** 잠수 탐, 담배 피움: the noun (without 을, 를, 도, 은, 는 or 만) and the verb of such a doing. */
export const idiomApart = (noun: string, done: string) => {
  const word = noun.replace(/(?<=[가-힣])(?:을|를|도|은|는|만)$/, "");
  return IDIOMS.some(([what, how]) => what.test(word) && how.test(done));
};
/**
 * 잠수탐, 사고침, 시비걺, 고집부림: the same written as one word, a noun of two syllables or more and its verb. Not 방파제
 * or 주정부: a noun of one syllable, or what does not go on as the verb, makes a word of its own.
 */
export const idiomJoined = (text: string) => {
  for (let cut = 2; cut <= Math.min(4, text.length - 1); cut++)
    if (IDIOMS.some(([what, how]) => what.test(text.slice(0, cut)) && how.test(text.slice(cut)))) return true;
  return false;
};

/** 두, 세, 열, 스무, 몇, 여러, 3: a number that counts the word after it. */
const COUNT = /^(?:\d+|한|두|세|석|네|넉|다섯|여섯|일곱|여덟|아홉|열|열한|열두|스무|몇|여러|수십|수백|한두|두세|서너)$/;
/** 번, 번째, 시간째, 달째, 통: what is counted, how often or how long. */
const COUNTER = /^(?:번|번째|차례|시간|시간째|분|분째|일|일째|주|주째|달|달째|개월|개월째|년|년째|해|회|회째|통|건)$/;
const COUNTED_TOGETHER = /^(?:\d+|한|두|세|네|몇|여러)(?:번|번째|차례|시간|시간째|일|일째|주|주째|달|달째|개월|개월째|년|년째|회|통|건)$/;
/**
 * 두 번, 세 시간째, 3번, 두번째, 전화 열 통: how often or how long, counted, which stands between who did something and
 * what they did as an adverb does (민수 두 시간째 잠수 탐). The number of words it takes at `at`, or 0.
 */
export function countedSpan(tokens: ReadonlyArray<{ text: string }>, at: number): number {
  const word = tokens[at]?.text ?? "";
  if (COUNTED_TOGETHER.test(word)) return 1;
  return COUNT.test(word) && COUNTER.test(tokens[at + 1]?.text ?? "") ? 2 : 0;
}
