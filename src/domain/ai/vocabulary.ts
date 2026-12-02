/**
 * Everyday vocabulary used to tell common nouns from names and verbs from
 * nouns. The larger part is derived from the bundled legal corpus by
 * scripts/train-engine.ts; the rest is a hand list of colloquial words that
 * formal text does not contain.
 */
import { isKnownVerb, STOP_WORDS } from "./lexicon";
import { looksVerbal } from "./text";
import commonStems from "./models/common-stems.json";

const CORPUS = new Set<string>((commonStems as { stems: string }).stems.split(" "));

const EVERYDAY = new Set(
  (
    "문장 문단 단어 표현 원문 사고 경고 창고 참고 날씨 기분 연락 수정 정리 주인 연기 미소 준비 소리 가방 마음 생각 얼굴 핸드폰 유리 문자 이번 은행 선생 도움 민원 유포 시도 성인 인원 인상 상인 지인 인사 수용 용서 기자 신원 재원 원서 의원 문의 인주 아이 종이 " +
    "강아지 고양이 지하철 전화기 이상한 이상하 이상해 이야기 정말로 주차장 한동안 이메일 공무원 경찰관 장난감 유튜브 인스타 지난번 성희롱 마지막 한마디 조용히 일주일 이번달 이사람 우리집 이웃집 남학생 여학생 신입생 전학생 " +
    "하나 다시 우선 이유 자유 사유 유지 인지 주의 주문 소유 재산 소송 원인 의사 이사 이자 자기 자신 정신 신용 신상 서명 명의 동의 회의 합의 결의 인수 다음 나이 차이 사이 사진 진단 진술 진행 진정 기대 기도 기사 기소 기준 기한 기회 대기 대리 대비 대상 대신 대여 대우 대응 대조 대화 도주 동기 동료 동시 동안 동일 동정 만기 만일 명시 미리 미수 민사 보도 보상 보수 보유 보조 보호 비용 비율 사기 사상 사실 사용 사원 사인 사정 상기 상대 상세 상시 상의 상환 서로 서류 선고 선의 선정 성과 성명 성원 세대 소비 소수 소재 소환 수단 수당 수리 수사 수상 수습 수시 수준 승인 승소 시기 시민 시비 시설 시인 시정 시행 신규 신뢰 신문 신청 실수 실시 실제 실현 심리 심사 심의 안내 안전 양도 양수 언급 연대 연령 연수 연장 영리 영상 영수 영장 예고 예상 예시 예정 오인 완료 요구 요소 요인 요청 용도 용인 우대 우려 운영 원리 원상 원조 위기 위임 유의 유보 유사 유인 은닉 의도 의무 의미 의심 이내 이동 이상 이용 이의 이익 이전 이하 이해 이행 인가 인용 일단 일반 일시 일자 임대 임시 임의 자동 자료 자리 자문 자산 자수 자주 장기 장래 장소 재기 재심 재현 전기 전문 전보 전부 전세 전원 전용 전환 정도 정보 정상 정서 정식 정의 정지 제기 제시 제안 제한 조건 조기 조사 조성 조정 조치 조회 종류 종사 종전 주기 주도 주로 주민 주소 주요 주장 준수 중대 중요 지급 지도 지시 지연 지원 지정 지휘 진보 진상 진실 진의 채용 처리 천만 최근 최대 최소 최종 추가 추정 취소 태도 통보 통상 통지 해당 해소 해제 해지 행사 현상 현실 현장 현재 형사 형성 호소 확보 확인 확정 환수 환자 회수 회신 효과 후기 후보 후원 훈련 희망 " +
    "여기 저기 거기 어디 언제 누구 무엇 이것 그것 저것 모두 전부 서로 각자 아무 모든 여러 우리 저희 너희 그때 이때 그날 이날 그곳 이곳 그동안 그사이 그다음 그후 그전 " +
    "문제 상황 결과 방법 경우 부분 사람 친구 가족 학교 회사 사건 자료 기록 내용 정보 이름 날짜 시간 장소 금액 연락처 주변 관계 입장 의견 태도 행동 말투 표정 분위기 상태 느낌 감정 " +
    // Documents and belongings: handed over, kept or shown, and some begin with a surname syllable (성적표, 이력서, 진단서).
    "성적표 통지표 생활기록부 상장 표창장 졸업장 수료증 자격증 신분증 학생증 사원증 명함 이력서 자소서 계약서 합의서 각서 차용증 영수증 진단서 소견서 처방전 진술서 확인서 " +
    "고소장 고발장 탄원서 반성문 사유서 경위서 시말서 사직서 내용증명 통장 계좌 카드 현금 수표 지갑 휴대폰 노트북 태블릿 컴퓨터 열쇠 문서 파일 영상 녹음 녹취 캡처 카톡 메일 편지 쪽지 메모 " +
    "일기 과제 숙제 시험지 답안지 교과서 공책 필통 교복 급식 도시락 용돈 월급 급여 임금 보증금 전세금 월세 대금 물건 상품 선물 택배 소포 우편 차량 자전거 오토바이 안경 시계 반지 목걸이 옷 신발 우산"
  ).split(/\s+/),
);

/** A word used as an ordinary noun, adverb or pronoun rather than as a name. */
export function isCommonWord(word: string) {
  return STOP_WORDS.has(word) || EVERYDAY.has(word) || CORPUS.has(word);
}

/** Frequent given names that would otherwise be rejected as ordinary words. */
export const GIVEN_NAMES = new Set(
  (
    "민수 서연 지훈 유진 도윤 하늘 은지 준호 현우 지우 서준 민준 예준 시우 주원 하준 지호 준서 건우 우진 선우 서진 민재 현준 연우 정우 승우 승현 시윤 준혁 은우 지환 승민 지후 유준 서윤 서현 지유 채원 하은 지민 수아 지아 지윤 은서 다은 예은 수빈 소율 예린 소윤 수연 예원 시은 채은 유나 윤서 가은 민서 하린 지은 수민 혜진 영희 철수 영수 영호 정훈 성민 동현 상우 태현 민호 지영 미영 은정 현정 수진 미진 은영 혜원 소영 태민 성훈 재석 경민 미정 정아 선영 희정 영민 민규 동욱 세훈 석진 남준 태형 정국 윤기 호석 지수 준영 재원 성현 민지 수지 예지 은지 유정 민정 수현 지현 서영 주희 미선 경희 순자 영자 정숙 영숙 명수 종민 재민 태호 상현 병철 경수 준수 진우 민석 상민 종현 기현 재훈 동훈 성진 영진 현진 우성 준기 현수 태영 진영 서희 다혜 은혜 나연 다연 소연 채연 보미 예나 하나 유림 아영 가영 나영 다영 세영 은채 지안 서아 하윤 시아 아린 다인 유주 예서 서우 이준 도현 시현 은호 준우 이안 로운 지한 수호 하람 태윤 승준"
  ).split(/\s+/),
);

const CONNECTIVE =
  /(?:[다라자냐]고|달라고|[다라]며|으며|면서|으면|어서|아서|해서|지만|는데|은데|다가|려고|자마자|도록|으러|느라|더니|거나|든지|니까|으니|길래|다는|라는|[았었였]던|[가-힣]며|[가-힣]고)$/;

/**
 * Is this word a predicate? Combines the tense-marker heuristic, the verb
 * lexicon and connective or quotative endings, the last of which only count
 * when the word is not an ordinary noun that happens to end the same way.
 */
export function isVerbalWord(eojeol: string) {
  if (!eojeol || !/[가-힣]/.test(eojeol[0])) return false;
  if (looksVerbal(eojeol) || isKnownVerb(eojeol)) return true;
  return eojeol.length >= 3 && CONNECTIVE.test(eojeol) && !isCommonWord(eojeol);
}
