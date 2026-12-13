/**
 * Words for what people do things to, shared by the readers of names (names.ts, mentions.ts), of acts
 * (relations.ts, sixw.ts) and of their wording (labels.ts). Kept apart from the name lists and models, so that
 * wording an act loads nothing else.
 */

/** 가방, 돈, 숙제: things someone carries, owes or has to do, which a bare word before them may own as well. */
export const THINGS: ReadonlySet<string> = new Set(
  ("가방 책가방 지갑 필통 폰 휴대폰 핸드폰 스마트폰 신발 실내화 운동화 옷 교복 체육복 패딩 점퍼 모자 안경 우산 공책 교과서 책 " +
    "일기장 노트북 태블릿 자전거 킥보드 도시락 물건 소지품 이어폰 에어팟 충전기 연필 볼펜 지우개 돈 숙제 과제").split(" "),
);

/**
 * 잠수 탐, 사고 침, 바람 피움, 고집 부림, 떼 씀: what only a person does, a noun and a verb other than 하다 written apart
 * (잠수 타다 is going silent on everyone, 사고 치다 making trouble). Not 사고 났어, an accident, nor 바람 피해서.
 */
const IDIOMS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/^잠수$/, /^(?:타|탔|탐|탄|탈)/],
  [/^(?:사고|구라|뻥|땡땡이|농땡이|난리|생난리|깽판|헛소리|뒷북)$/, /^(?:치|쳤|침|친|칠|쳐)/],
  [/^(?:바람|담배)$/, /^(?:피우|피워|피웠|피움|피운|피울|핌|핀|폈|피는|피던|피다가|피고)/],
  [/^(?:고집|진상|허세|꼬장|땡깡|생떼|억지)$/, /^(?:부리|부려|부렸|부림|부린|피우|피워|피웠|피움|떨|떨었|떪|떤)/],
  [/^떼$/, /^(?:쓰|써|썼|씀|쓴)/],
  // 소리 지름, 고함 질렀어, 언성 높임: yelling at someone.
  [/^(?:소리|고함|괴성|언성)$/, /^(?:지르|질러|질렀|지름|지른|지를|높이|높여|높였|높임|높인)/],
  // 삥 뜯음: taking money from someone by force. Not 삥 뜯김, done to the speaker.
  [/^삥$/, /^(?:뜯어|뜯었|뜯음|뜯는|뜯던|뜯고|뜯으)/],
  // 시비 검, 트집 잡음: picking a fight and finding fault.
  [/^시비$/, /^(?:걸|걸어|걸었|검$|건$|걺)/],
  [/^트집$/, /^(?:잡|잡아|잡았|잡음|잡는)/],
];
/** 잠수 탐, 담배 피움: the noun (without 을, 를, 도, 은, 는 or 만) and the verb of such a doing. */
export const idiomApart = (noun: string, done: string) => {
  const word = noun.replace(/(?<=[가-힣])(?:을|를|도|은|는|만)$/, "");
  return IDIOMS.some(([what, how]) => what.test(word) && how.test(done));
};

/** 두, 세, 열, 스무, 몇, 여러, 3: a number that counts the word after it. */
const COUNT = /^(?:\d+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|열한|열두|스무|몇|여러|수십|수백|한두|두세|서너)$/;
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
