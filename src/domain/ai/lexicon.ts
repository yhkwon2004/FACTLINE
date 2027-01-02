/**
 * Hand-written knowledge base of the engine.
 *
 * The classifiers have no pretrained embedding to lean on, so meaning that
 * must generalise across wording ("송금했다" ≈ "돈을 돌려주었다") is supplied here
 * as concept classes. Entries are dictionary stems; `matchStem` in hangul.ts
 * recognises their conjugated forms. The lists were written from general
 * knowledge of Korean dispute and counselling vocabulary, not fitted to the
 * evaluation split.
 */
import { decompose, hasTenseFinal, matchStem } from "./hangul";

export type Concept =
  | "money" | "repay" | "borrow" | "take" | "coerce"
  | "physical" | "injury" | "threat" | "insult" | "rumor"
  | "exclude" | "cyber" | "contact" | "speech"
  | "family" | "work" | "contract"
  | "emotion" | "counsel" | "daily"
  | "unknown" | "evidence" | "repeat" | "witness"
  | "question" | "correction" | "summary";

type Entry = {
  /** Nouns and fixed phrases, matched as substrings of an eojeol (or exactly, when one syllable). */
  n?: string;
  /** Verb and adjective stems, matched at the start of an eojeol in any conjugation. */
  v?: string;
  /** Longer words that only happen to contain one of the nouns (주차장 is a place, not a 차장); they do not count. */
  not?: string;
};

const words = (value?: string) => (value ? value.split(/\s+/).filter(Boolean) : []);

const SOURCE: Record<Concept, Entry> = {
  money: {
    n: "돈 송금 입금 이체 계좌 통장 대금 비용 현금 금액 환불 반환 변제 차용 대출 이자 보증금 월세 전세 계약금 잔금 수수료 정산 결제 카드값 외상 빚 채무 용돈 급여 월급 임금 수당 퇴직금 합의금 위약금 투자금 원금 대여 물품대금 중도금 관리비 회비 축의금 선금 미수금 체불 지급 지불 납부 영수증 만원 천원 억원 백만원",
    v: "송금하 입금하 이체하 지급하 지불하 결제하 환불하 부치 납부하 정산하 투자하 내 건네 쥐여주",
  },
  repay: {
    n: "상환 반납",
    v: "갚 돌려주 돌려받 되돌려주 변제하 반환하 물어주 배상하 보상하 상환하",
  },
  borrow: { v: "빌리 빌려주 빌려가 꾸 꿔주 대출받 차용하 융통하" },
  take: {
    n: "갈취 절도 강탈 도난",
    v: "빼앗 뺏 가져가 훔치 뜯 갈취하 강탈하 가로채 챙기 들고가 슬쩍하 탈취하",
  },
  coerce: {
    n: "강요 강제로 억지로 심부름 셔틀 강제 협박해서 시켜서 대신",
    v: "시키 강요하 강제하 요구하 내놓 사오 해오 가져오 떠넘기 부려먹",
  },
  physical: {
    n: "폭행 구타 주먹 뺨 따귀 발길질 멱살 폭력 몸싸움 손찌검 발로 팔꿈치 머리채 맞았 맞고 얻어맞",
    v: "때리 치 차 밀 밀치 밀어 비틀 잡아당기 당기 꼬집 할퀴 던지 조르 걷어차 가격하 폭행하 구타하 넘어뜨리 쓰러뜨리 붙잡 움켜쥐 찌르 휘두르 내리치 짓밟 밟 꺾 누르 깨물 패 두들기 후려치 잡아끌 끌고가 내던지 흔들",
  },
  injury: {
    n: "상해 상처 부상 진단서 진단 통증 멍 골절 타박상 치료비 입원 응급실 흉터 출혈",
    v: "다치 부러지 찢어지 붓 아프 쓰러지 기절하",
  },
  threat: {
    n: "협박 위협 보복 겁 살해 각오 신상 폭로 흉기 칼 가만두지 가만안두 죽여버 없애버 불지르",
    v: "죽이 협박하 위협하 해치 보복하 겁주 폭로하 을러대 으르 벼르 저주하 다치게",
  },
  insult: {
    n: "욕 욕설 모욕 비하 조롱 폭언 막말 험담 인신공격 성희롱 비난 비방 조리돌림 망신 쌍욕 반말 고함 소리를",
    v: "욕하 모욕하 비하하 조롱하 놀리 비난하 비방하 헐뜯 깎아내리 비웃 무시하 소리지르 윽박지르 면박주 흉보 깔보 얕보",
  },
  rumor: { n: "소문 루머 헛소문 뒷담화 유언비어 허위사실 거짓말", v: "퍼뜨리 퍼트리 소문내 떠벌리 지어내 꾸며내" },
  exclude: {
    n: "따돌림 왕따 은따 제외 배제 무시 소외 나만 혼자만 끼워 투명인간 외면",
    v: "따돌리 제외하 배제하 내보내 빼 피하 외면하 소외시키 끼워주 모른척하 쫓아내 내쫓 강퇴하",
  },
  cyber: {
    n: "단체방 단톡 단톡방 채팅방 게시판 게시글 사진 동영상 영상 온라인 인터넷 에스엔에스 인스타 페이스북 유튜브 댓글 계정 캡처 스크린샷 합성 유포 공유 허락 몰래 불법촬영 디엠 커뮤니티 익명 신상털 도용 사칭 프로필",
    v: "올리 게시하 공유하 유포하 캡처하 퍼나르 도용하 사칭하 촬영하 찍 태그하 박제하",
  },
  contact: {
    n: "전화 문자 메시지 연락 통화 카톡 카카오톡 메일 이메일 답장 메신저 음성메시지 부재중 수신 발신 톡",
    v: "전화하 연락하 통화하 문자하 답장하 차단하 수신하",
  },
  speech: {
    n: "대화 이야기 얘기 설명 통보 상의 논의 면담 회의 말",
    v: "말하 얘기하 이야기하 설명하 알리 전하 묻 물어보 대답하 답하 부르 통보하 상의하 논의하 주고받 털어놓 밝히 언급하 전달하 안내하",
  },
  family: {
    n: "배우자 부부 형제 자매 남매 아버지 어머니 아빠 엄마 부모 자녀 자식 아들 딸 언니 누나 오빠 형 동생 남편 아내 할머니 할아버지 삼촌 이모 고모 숙모 사촌 조카 손자 손녀 친척 가족 시어머니 시아버지 장인 장모 며느리 사위 결혼 이혼 혼인 입양 식구 친정 시댁 처가 외삼촌 친오빠 친언니 친형 친동생 친누나 큰아버지 작은아버지 쌍둥이 의붓",
    not: [
      // 상처가 연락처가: a noun ending in 처 with the subject particle, not 처가.
      "상처가 근처가 연락처가 출처가 대처가 조처가 거처가 사용처가 거래처가 은신처가 부처가 피난처가 도피처가 근무처가 구입처가 판매처가 제스처가 안식처가 공급처가 은닉처가 접수처가",
      // 알아내서 받아들이지: a verb with 내다 or 들다 after it, not 아내 or 아들.
      "알아내 찾아내 받아내 쫓아내 쫒아내 몰아내 뽑아내 깎아내 깍아내 잡아내 막아내 참아내 녹아내 닦아내 쏟아내",
      "받아들 알아들 빨아들 잡아들 녹아들 뽑아들 찾아들 잦아들 날아들 고아들 유아들 영아들",
      // 사장인데 직장인: a title or a place with 인, not 장인.
      "직장인 등장인 장인데 장인지 장인가 사장인 팀장인 부장인 과장인 차장인 원장인 회장인 점장인 반장인 입장인 주장인 통장인 현장인 공장인 시장인 문장인 고장인 대장인 심장인",
      "이모티 이모지 이모든 이모저모 이모양 이모습 개자식 후레자식 망할자식 손자국 손자병법 주사위 춤사위 사위원",
      "이웃사촌 공동생 미친척 영혼인 이혼나 이혼났 이혼내고 이혼내지 이혼내는 이혼내면 이혼냈 아이혼자 복부부분 정부부처 낡아빠 닳아빠 약아빠 사형제도 주식구매 주식구입 음식구 전자매 광고모",
    ].join(" "),
  },
  work: {
    n: "회사 직장 입사 퇴사 고용 채용 직원 동료 상사 부하 팀장 사장 대표 사업 업무 근무 거래처 가게 매장 운영 알바 아르바이트 근로 출근 퇴근 해고 동업 파트너 소속 부서 인턴 점장 매니저 사원 대리 과장 부장 차장 이사 고용주 근로자 사업주 원장 관리자 동기 선임 후임 수습 프리랜서 하청 원청",
    v: "일하 근무하 입사하 퇴사하 고용하 채용하 해고하 운영하 동업하 출근하 퇴근하 맡",
    not: [
      // Places that contain a title: 주차장 is not a 차장, 행사장 not a 사장.
      "주차장 세차장 폐차장 승차장 하차장 공사장 백사장 모래사장 행사장 검사장 지원청 법원청",
      // 거부하고 첨부하여 형부하고: a verb in 부하다, or a noun in 부 with 하고, not a 부하.
      "공부하 거부하 기부하 납부하 첨부하 당부하 교부하 송부하 배부하 아부하 해부하 풍부하 진부하 분부하 승부하 자부하 결부하 환부하 치부하 발부하 회부하 과부하 주부하 부부하 형부하 어부하 농부하",
      // 나가게 가게돼: 가다 with -게, not a shop.
      "나가게 아가게 어가게 려가게 라가게 러가게 져가게 망가게 못가게 안가게 잘가게 가게끔 가게되 가게돼 가게됐 가게된 가게될 가게됩",
      // 이사람 이사했: this person, or moving house, not a director.
      "이사람 이사하는 이사하기 이사하면 이사하려 이사하느라 이사해 이사했 이사갔 이사간 이사갈 이사왔 이사온 이사올 이사짐 이사날 이사업체 특이사항 사이사이 먹이사슬",
      // Breaking, appointing a lawyer, being buried, exaggerating, an agent: not a 부서, 선임, 매장, 과장, 대리.
      "부서지고 부서지는 부서지지 부서지기 부서지면 부서지게 부서지겠 부서지다 부서져 부서졌 부서진 부서질 부서뜨",
      "선임비 선임료 선임계 선임했 선임해 선임하여 선임할 선임된 선임되",
      "생매장 매장시키 매장시켜 매장시켰 매장당하 매장당했 매장당할 매장당해 매장해버 매장하겠 매장될",
      "과장된 과장해서 과장광고 과장되게 과장스럽 과장하지 과장하는 과장하여 과장하기",
      "법정대리 소송대리 대리인을 대리인이 대리인은 대리인의 대리인에 대리인과 대리인으로 대리권 대리운전 대리기사 대리모 대리석 대리만족",
      "고용량 경고용 광고용 참고용 신고용 부장관 가부장",
      "동기화 동기부여 제세동기 심장박동기 운동기 활동기 출동기 행동기 아동기 살해동기 살인동기",
      "비상사 불상사 세상사 일상사 상사병 상사화 낙상사 대표적 대표번호 대표전화 입주자대표 동대표 반대표",
      "조직원 감사원 기사원문 거래처럼 침입사건 산출근거 야채용 알바니아",
    ].join(" "),
  },
  contract: { n: "계약 계약서 약정 합의 합의서 각서 서명 날인 도장 조건 위약 해지 파기 갱신", v: "맺 체결하 약속하 합의하 서명하 계약하 해지하 파기하" },
  emotion: {
    n: "불안 우울 스트레스 눈물 걱정 공포 두려움 무기력 불면 악몽 트라우마 자책 죄책감 수치심 분노 짜증 긴장 초조 절망 외로움 상처받 마음 가슴 집중 식욕 잠 한숨",
    v: "불안하 두렵 두려워 무섭 무서워 우울하 힘들 괴롭 슬프 슬퍼 외롭 답답하 울 떨리 지치 속상하 서럽 억울하 화나 겁나 걱정하 어렵 어려워 괴로워 심하 막막하 멍하 죽고싶",
  },
  counsel: {
    n: "상담 상담실 상담사 상담센터 위클래스 보건실 정신과 심리 치료 도움 지원 보호 신고 선생님 담임 경찰 병원 센터 기관 변호사 노무사 상담소 쉼터",
    v: "상담하 상담받 방문하 찾아가 신고하 도움받 털어놓 진료받 치료받 의논하",
  },
  daily: {
    n: "도서관 점심 저녁 아침 축구 숙제 버스 지하철 수업 산책 메모 일정 공부 운동 영화 게임 여행 쇼핑 청소 식사 독서 학원 숙소 날씨 준비 과제 시험 휴식 낮잠 요리 장보기",
    v: "읽 먹 공부하 운동하 놀 쉬 자 일어나 씻 청소하 산책하 메모하 여행하 구경하 배우 걷 달리 타 마시 요리하 정리하",
  },
  unknown: {
    n: "불분명 미확인 모름 불확실 아마 추측 추정 의혹 글쎄",
    v: "모르 몰라 몰랐 기억나지 기억하지 확인되지 알수없 헷갈리 가물가물하 불확실하",
  },
  evidence: {
    n: "증거 자료 캡처 녹음 녹취 사진 영상 문서 계약서 영수증 내역 기록 파일 원본 사본 진단서 스크린샷 로그 이체내역 통화기록 메모장 첨부 서류 진술서 확인서 블랙박스 씨씨티비",
    v: "녹음하 캡처하 저장하 보관하 첨부하 제출하",
  },
  repeat: { n: "반복 계속 매번 자주 여러번 수차례 지속 매일 번번이 또다시 거듭 상습 몇번이나 늘 항상" },
  witness: { n: "목격 목격자 증인 제3자 동석 같이있던 지켜본 옆에있던 현장에", v: "목격하 지켜보 보았 봤" },
  question: {
    n: "누가 누구 언제 어디 어디서 얼마 얼마나 어떻게 왜 무엇 뭐 뭘 무슨 어떤 몇 어느 혹시 궁금 질문 맞나요 인가요 일까요 할까요 될까요 있나요 없나요 되나요 건가요 했나요 했죠 였죠 였지 뭐였 뭐지 인지요 나요 까요 습니까 줄래 주세요 알려",
    v: "알려주 정리해 요약해 설명해 가르쳐 찾아 보여 말해 확인해 추천해 도와",
  },
  correction: {
    n: "정정 수정 아니라 아니고 아니었 사실은 실제로는 다시말하면 잘못말 잘못적 착각 틀렸 오타 바로잡 고칠게 고쳐 취소 번복 헷갈렸 말실수 앞서말한 아까말한 방금말한 정확히는 알고보니",
    v: "정정하 수정하 바로잡 고치 착각하 번복하 취소하",
  },
  summary: { n: "요약 정리 간단히 한문장 한줄 순서대로 시간순 핵심 전체 지금까지 개요 브리핑", v: "요약하 정리하 간추리 훑" },
};

/**
 * Coarse groups above the concepts. A classifier can only weight a concept it
 * met during training; the group lets wording from an unseen sibling concept
 * (a rumour, when only insults were seen) still count as the same kind of act.
 */
export const CONCEPT_GROUP: Record<Concept, string | null> = {
  money: "property", repay: "property", borrow: "property", take: "property", coerce: "property",
  physical: "body", injury: "body",
  threat: "verbal", insult: "verbal", rumor: "verbal",
  exclude: "social", cyber: "social",
  contact: "communication", speech: "communication",
  family: "kinship", work: "occupation", contract: "occupation",
  emotion: "wellbeing", counsel: "wellbeing",
  daily: "routine", unknown: "uncertainty",
  evidence: "material", repeat: null, witness: "material",
  question: "inquiry", correction: "revision", summary: "inquiry",
};

type Compiled = { concept: Concept; nouns: string[]; verbs: string[]; not: RegExp | null };
/**
 * One pattern per entry for its `not` words, longest first. A not word right before 님 is a person
 * (백사장님 is Mr Baek the boss, 주차장님 Mr Ju the manager), so it is left in place.
 */
const notPattern = (value?: string) => {
  const list = [...new Set(words(value))].sort((a, b) => b.length - a.length);
  return list.length ? new RegExp(`(?:${list.join("|")})(?!님)`, "g") : null;
};
const COMPILED: Compiled[] = (Object.entries(SOURCE) as [Concept, Entry][]).map(
  ([concept, entry]) => ({ concept, nouns: words(entry.n), verbs: words(entry.v), not: notPattern(entry.not) }),
);

/** Syllables that can open a verbal ending after a stem. */
const ENDING_HEADS = new Set(
  Array.from("다요고며면서지죠네나니냐자게던든는은을기음어아여었았였겠시세셨습러려도더거으라래대데줘야"),
);
/** Endings that are unambiguous even on a one-syllable stem without a tense marker. */
const SAFE_SHORT_TAILS = /^(?:고|며|면|서|지|려|자|기|다(?:가|고|는|며|면)?$|다$)/;
/** Endings a closed one-syllable stem takes through a linking vowel (받았다, 받으면, 받아서). */
const CLOSED_SHORT_TAILS = /^(?:[았었]|으(?:면|니|려|며|러)|[아어](?:서|도|요|야)|습니|는(?:다|데)|던|더니)/;

/**
 * Conjugation-tolerant verb match. One-syllable stems collide with nouns
 * (차 "car", 치료, 주말), so they need a tense marker or an unambiguous ending.
 */
export function matchVerb(eojeol: string, stem: string) {
  const consumed = matchStem(eojeol, stem);
  if (!consumed) return false;
  const rest = eojeol.slice(consumed);
  const last = eojeol[consumed - 1];
  if (stem.length >= 2)
    return !rest || ENDING_HEADS.has(rest[0]) || hasTenseFinal(last);
  if (hasTenseFinal(last)) return !rest || ENDING_HEADS.has(rest[0]);
  const jamo = decompose(last);
  const stemJamo = decompose(stem);
  // A fused adnominal (찬, 칠) or a bare stem is as likely a noun as a verb.
  if (!jamo || !stemJamo || jamo.final !== stemJamo.final) return false;
  // After an open stem, 려 is this verb only as the intention ending (차려고, 차려면). Otherwise it is
  // 리+어 of another verb: 차려서 is 차리다 (to set up), 내려서 내리다 (to get off), 꾸려 꾸리다 (to run).
  if (stemJamo.final === "" && /^려(?![고면는다던니나])/.test(rest)) return false;
  if (SAFE_SHORT_TAILS.test(rest)) return true;
  return stemJamo.final !== "" && CLOSED_SHORT_TAILS.test(rest);
}

function matchNoun(stem: string, eojeol: string, noun: string) {
  if (noun.length === 1) return stem === noun || eojeol === noun;
  return eojeol.includes(noun);
}

/** Concept counts for a tokenised sentence. `stems[i]` is `eojeols[i]` without its particle. */
export function conceptCounts(eojeols: string[], stems: string[]) {
  const counts = new Map<Concept, number>();
  for (let i = 0; i < eojeols.length; i++) {
    const eojeol = eojeols[i];
    const stem = stems[i] ?? eojeol;
    for (const entry of COMPILED) {
      // Nouns are looked for in what is left of the word once a longer, unrelated word is taken out.
      const rest = entry.not ? eojeol.replace(entry.not, " ") : eojeol;
      const hit =
        entry.nouns.some((noun) => matchNoun(stem, rest, noun)) ||
        entry.verbs.some((verb) => matchVerb(eojeol, verb));
      if (hit) counts.set(entry.concept, (counts.get(entry.concept) ?? 0) + 1);
    }
  }
  return counts;
}

const KNOWN_NOUNS = new Set(COMPILED.flatMap((entry) => entry.nouns));
/** A word the lexicon lists as a noun, e.g. 배우자, 송금, 동료. */
export const isKnownNoun = (word: string) => KNOWN_NOUNS.has(word);

/** The longest lexicon stem an eojeol is a conjugated form of, or null. */
export function knownVerbStem(eojeol: string) {
  let best: string | null = null;
  for (const entry of COMPILED)
    for (const verb of entry.verbs)
      if ((!best || verb.length > best.length) && matchVerb(eojeol, verb)) best = verb;
  return best;
}

/** True when an eojeol is a conjugated form of any verb the lexicon knows. */
export const isKnownVerb = (eojeol: string) => knownVerbStem(eojeol) !== null;

// ---------------------------------------------------------------------------
// People, roles and organisations
// ---------------------------------------------------------------------------

export const SURNAMES = new Set(
  Array.from(
    "김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예경봉사부가복태목형두감",
  ),
);

/** Two-syllable surnames: 남궁민, 황보람, 제갈윤. */
export const COMPOUND_SURNAMES = new Set("남궁 황보 제갈 선우 독고 사공 서문 동방".split(" "));

/** Syllables common in Korean given names; used only for two-syllable bare names. */
export const NAME_SYLLABLES = new Set(
  Array.from(
    "민수지훈서연유진도윤하늘은준현우영호성재석경미정혜선희아예주승태동상기원철용건규나다라린솔빈슬람별결온율채소세시인일종창한형효환혁찬완범병봉순숙옥자춘필학명문복근광국길남대덕만균진욱엽혁산담단비송안양연열운웅익임장전제조중창천탁표해홍화후휘흠희강겸관교권금노루리림모보봄새설섭솜수식신실심애언엘여오요월위은",
  ),
);

/**
 * Pronouns and role nouns that name a participant without identifying them.
 * They become participants scoped to one source so that "엄마" in two files is
 * never merged into one person.
 */
export const PRONOUNS = new Set(
  "나 내 저 제 너 네 그 그녀 걔 쟤 얘 본인 우리 저희 상대 상대방 당신 자기 그분 이분 저분 그사람 그쪽 이쪽 그애 그놈 그년 그자 걔네 쟤네 얘네".split(" "),
);
export const FIRST_PERSON = new Set("나 내 저 제 우리 저희 본인".split(" "));

export const ROLE_NOUNS = new Set(
  (
    "엄마 아빠 어머니 아버지 어머님 아버님 부모님 할머니 할아버지 형 누나 언니 오빠 동생 남동생 여동생 아들 딸 남편 아내 와이프 신랑 배우자 삼촌 이모 고모 숙모 사촌 조카 장인 장모 시어머니 시아버지 며느리 사위 " +
    "아기 자식 자녀 막내 장남 장녀 차남 차녀 쌍둥이 손자 손녀 손주 부인 약혼자 약혼녀 처제 처남 형부 매형 매제 올케 시누이 시동생 형수 제수 동서 아주버님 " +
    "시아버님 시어머님 장모님 할머님 할아버님 새엄마 새아빠 계모 계부 의붓딸 의붓아들 큰아버지 큰어머니 큰엄마 큰아빠 작은아버지 작은어머니 작은엄마 작은아빠 " +
    "외삼촌 외숙모 이모부 고모부 외할머니 외할아버지 친할머니 친할아버지 친척 사촌동생 사촌형 사촌누나 사촌언니 사촌오빠 지인 제자 비서 부하 " +
    "친구 남자친구 여자친구 남친 여친 애인 전남친 전여친 전남편 전처 선배 후배 동기 동료 룸메이트 이웃 옆집 윗집 아랫집 아저씨 아줌마 아주머니 " +
    "선생님 선생 쌤 담임 담임선생님 교사 교수 교수님 교감 교장 강사 코치 감독 원장 원장님 조교 " +
    "팀장 팀장님 사장 사장님 대표 대표님 부장 부장님 과장 과장님 차장 대리 대리님 주임 사원 이사 이사님 상사 상무 전무 실장 실장님 점장 점장님 매니저 관리자 직원 알바생 인턴 선임 후임 사수 부사수 동업자 거래처 " +
    "집주인 세입자 임대인 임차인 건물주 중개인 중개사 판매자 구매자 손님 고객 업주 기사 기사님 택배기사 의사 간호사 요양보호사 간병인 사회복지사 변호사 경찰 경찰관 형사 검사 판사 상담사 노무사 " +
    "가해자 피해자 가해학생 피해학생 목격자 증인 상대측 채무자 채권자 피고 원고 피의자 고소인 피고소인 신고자 보호자 학부모 학생 일진 반장 회장 부회장 총무 관리인 경비원 경비"
  ).split(/\s+/),
);

/** Titles that follow a name or surname: "김 팀장", "박민수 대리", "이서연 씨". */
export const HONORIFICS = [
  "선생님", "교수님", "팀장님", "사장님", "대표님", "부장님", "과장님", "대리님", "실장님", "원장님", "점장님", "이사님", "기사님",
  "팀장", "사장", "대표", "부장", "과장", "차장", "대리", "주임", "실장", "원장", "점장", "이사", "상무", "전무", "교수", "선생", "변호사", "의사", "기자", "형사", "간호사",
  "씨", "님", "군", "양", "옹",
];

export const ORGANIZATION_SUFFIX =
  /(?:회사|학교|센터|법인|팀|기관|은행|병원|의원|학원|대학|대학교|초등학교|중학교|고등학교|유치원|어린이집|경찰서|지구대|파출소|법원|검찰청|구청|시청|주민센터|노동청|교육청|위원회|협회|재단|조합|공사|공단|마트|편의점|카페|식당|부동산|사무소|사무실|관리사무소|본사|지점|업체|상회|상사|주식회사)$/;

/** Words that take a subject or object particle but never name a participant. */
const STOP_SOURCE =
  "사건 자료 기록 대화 내용 정보 인물 이름 날짜 시간 오늘 어제 그제 내일 모레 이번 지난 다음 요즘 최근 당시 그때 이때 지금 아까 나중 이후 이전 처음 마지막 " +
  "문제 상황 이유 결과 원인 방법 경우 정도 부분 사실 사람 사람들 아이 아이들 애들 친구들 모두 서로 각자 누구 무엇 어디 여기 저기 거기 이것 그것 저것 이거 그거 저거 하나 둘이 여럿 일부 전부 전체 대부분 " +
  "마음 기분 생각 느낌 감정 몸 얼굴 머리 손 발 팔 다리 눈 귀 입 목 어깨 허리 가슴 등 손목 발목 무릎 " +
  "돈 금액 현금 계좌 통장 카드 지갑 가방 휴대폰 핸드폰 전화기 컴퓨터 노트북 차 자동차 물건 물품 옷 신발 운동화 책 숙제 사진 영상 동영상 문자 메시지 전화 연락 답장 통화 메일 편지 " +
  "약속 계약 합의 거래 송금 입금 이체 결제 환불 대금 비용 월급 급여 임금 보증금 월세 이자 빚 " +
  "소리 목소리 말 이야기 얘기 소문 욕 욕설 거짓말 사과 변명 대답 질문 요청 부탁 요구 제안 지시 명령 경고 협박 위협 폭행 폭력 괴롭힘 따돌림 " +
  "집 방 교실 복도 운동장 화장실 급식실 사무실 회의실 가게 매장 식당 카페 병원 학교 회사 학원 공원 길 거리 골목 주차장 현장 장소 근처 앞 뒤 옆 안 밖 위 아래 " +
  "아침 점심 저녁 밤 새벽 오전 오후 주말 평일 월요일 화요일 수요일 목요일 금요일 토요일 일요일 하루 며칠 한참 잠시 순간 " +
  "일 것 수 때 곳 점 쪽 번 건 줄 듯 뿐 만큼 대로 채 척 " +
  "날씨 분위기 상태 조건 기준 규정 규칙 법 법률 판례 신고 고소 고발 소송 재판 처벌 책임 손해 피해 보상 배상 증거 증인 진술 확인 조사 수사 상담 치료 진단 " +
  "회의 수업 시험 과제 업무 근무 출근 퇴근 야근 휴가 퇴사 입사 해고 승진 평가 실적 프로젝트 보고 보고서 서류 문서 계약서 영수증 " +
  "자기 자신 스스로 혼자 같이 함께 따로 직접 먼저 나중에 다시 계속 자주 가끔 항상 매번 정말 진짜 너무 매우 아주 조금 많이 거의 전혀 별로 그냥 일단 우선 결국 갑자기 " +
  "그래서 그리고 그런데 하지만 그러나 그러면 그래도 그러다 그러니까 왜냐하면 또한 또는 혹은 만약 비록 " +
  "이번주 지난주 다음주 이번달 지난달 다음달 올해 작년 내년 주변 주위 관계 사이 입장 의견 주장 태도 행동 행위 말투 표정 " +
  "유리 이상 이하 이내 이외 이미 이제 이후에 정리 정말로 한번 한편 한동안 한때 전달 전화번호 주소 주민번호 공개 공유 유포 게시 삭제 차단 " +
  "성적 성격 성별 고의 고통 고민 구체 권리 권유 노력 도움 도착 출발 방문 반복 반환 변제 서명 설명 소개 안내 연기 연장 위로 은혜 인사 인정 장난 조치 주의 지원 지적 진행 " +
  "피고 원고 가해 피해자들 학생들 직원들 사람이 누군가 아무 아무도 모든 여러 각 해당 본 이 그 저 " +
  "천원 만원 억원 원 개 명 번째 시 분 초 년 월 주 달";
export const STOP_WORDS = new Set(STOP_SOURCE.split(/\s+/).filter(Boolean));

export const LOCATION_SUFFIX =
  /([가-힣A-Za-z0-9]{0,12}(?:교실|복도|운동장|급식실|화장실|체육관|도서관|단체방|단톡방|대화방|채팅방|회사|사무실|회의실|카페|식당|집|학교|학원|공원|병원|가게|매장|편의점|주차장|지하철역|버스정류장|역|골목|현관|엘리베이터|계단|옥상|기숙사|숙소|차 안|차안|온라인|게시판))(?:에서|에서는|에서도|으로|에)(?:요|였어요|이었어요)?(?=[\s,.!?]|$)/;
