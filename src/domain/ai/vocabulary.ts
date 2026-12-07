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

/**
 * More everyday nouns that a name test would otherwise let through: parts of the body, and words of two or three
 * syllables built from syllables that also occur in names (심장, 일정, 소식, 명세서).
 */
const EVERYDAY_MORE = new Set(
  (
    "머리 머리채 머리카락 얼굴 이마 눈 코 입 귀 목 목덜미 뒷목 어깨 팔 팔꿈치 팔뚝 손 손목 손등 손가락 손바닥 가슴 가슴팍 배 등 허리 엉덩이 다리 무릎 정강이 종아리 허벅지 발 발목 발가락 " +
    "뺨 볼 턱 입술 이빨 앞니 갈비뼈 옆구리 뒤통수 정수리 멱살 고막 코뼈 인대 심장 피부 상처 흉터 피멍 화상 골절 자국 손자국 기운 식은땀 눈물 한숨 악몽 " +
    "소식 모임 일정 영화 운동 요리 별명 정시 도장 일지 상관 명세서 고지서 신청서 신고서 안내서 보고서 설명서 청구서 견적서 주문서 경비실 인터넷 백화점 " +
    "아침 점심 저녁 새벽 오전 오후 주말 평일 휴일 연휴 방학 학기 수업 시험 성적 발표 회식 출근 퇴근 야근 휴가 연차 병가 휴직 퇴사 입사 면접 해고 사직 근무 업무 결재 승인 지시 " +
    "송금 이체 입금 출금 결제 환불 대출 원금 보증 보험 보상 합의금 위자료 치료비 병원비 수리비 관리비 생활비 교육비 교통비 회비 벌금 수당 상여금 퇴직금 " +
    "교실 복도 운동장 급식실 화장실 체육관 도서관 사무실 회의실 휴게실 주방 옥상 계단 현관 골목 정류장 버스 택시 편의점 마트 식당 카페 병원 약국 우체국 경찰서 법원 구청 " +
    "불안 우울 공포 분노 수치심 죄책감 스트레스 긴장 걱정 고민 전화 통화 메시지 단톡방 단체방 채팅 댓글 게시글 게시판 공지 답장 소문 험담 욕설 폭언 협박 모욕 조롱 비난 " +
    "정도 정상 정지 정확 정식 정문 정면 이상 이후 이전 이내 이외 이제 이미 이틀 이동 이용 이익 이해 이불 박수 박스 최근 최고 최대 최소 최초 최종 조금 조건 조사 조심 조용 조치 조절 조언 " +
    "장난 장면 장점 장사 장비 임시 임신 임무 한번 한참 한쪽 한편 한계 오늘 오해 오류 신고 신청 신경 신발 신분 신뢰 신호 권리 권한 황당 안내 안전 안정 안녕 전부 전체 전혀 전날 전달 홍보 " +
    "고통 고생 고장 고소 고발 문의 문앞 양쪽 양심 손해 배달 배신 허락 유출 남자 남녀 심리 심정 심각 노력 노래 하루 하나 성격 성별 차별 주소 주장 우연 구입 구매 구속 민폐 진짜 진실 진행 진료 " +
    "지금 지난 지각 지역 지적 원래 원칙 방문 방해 공간 공개 공유 현장 현재 현실 함께 변경 변화 변명 염려 여름 여자 여행 추가 추측 추석 도착 도망 소개 선택 설명 설득 길이 연말 연초 " +
    "위험 위치 위로 위반 표시 명령 명단 기억 기간 기회 기준 기대 반대 반응 반복 왕따 금지 육체 인사 인정 제발 제출 제안 제외 모습 탁자 국가 어제 편의 용기 용서 예약 예정 예상 경험 봉투 " +
    "사실 사과 사용 사정 부탁 부모 부담 부상 가게 가격 가능 복수 목소리 목적 목표 형태 형편 두통 감사 감기 보다 만나 일하 " +
    // Loanwords, short forms, brands and slang no dictionary lists, some of which a list of people does (애니, 삼성, 남주).
    "애니 웹툰 알람 좀비 멜로 단톡 갠톡 반톡 톡방 디엠 페메 인강 학폭 일진 배민 쿠팡 당근 토스 삼성 애플 구글 네이버 카카오 남주 여주 케미 현타 멘붕 멘탈 인싸 아싸 꼰대 갑질 " +
    "셀카 프사 짤방 움짤 악플 맞팔 언팔 읽씹 잠수 강퇴 소확행 인스 페북 유튭 틱톡 넷플 디코 배그 피방 코노 헬스 필라 알바 편순 편돌 맥날 스벅 다이소 이정 요즘 저번 이따 아까 " +
    "얘들 걔들 쟤들 니들 너네 걔네 쟤네 얘네 누가 뭐가 어디 언제 왜케 진심 레알 실화 대박 헐 급식 수행 내신 수능 모고 야자 석식 조퇴 결석 벌점 상점 선도 생기부 담탱 학주 반티 " +
    // Words a list of people has under one or two surnames, read as people in a public corpus (scripts/audit-names.ts).
    "제보 버그 링거 로프 마진 만찬 운석 서한 상정 페이 대마 극중 루키 필모 일드 사드 헌재 창비 소니 두산 한은 한미"
  ).split(/\s+/),
);

/** A word of the hand lists: one that people use every day, whatever it looks like. */
export function isEverydayWord(word: string) {
  return STOP_WORDS.has(word) || EVERYDAY.has(word) || EVERYDAY_MORE.has(word);
}

/** A word used as an ordinary noun, adverb or pronoun rather than as a name. */
export function isCommonWord(word: string) {
  return isEverydayWord(word) || CORPUS.has(word);
}

/** Frequent given names. A given name on its own (no surname, no honorific) counts as a person only if it is here. */
export const GIVEN_NAMES = new Set(
  (
    "민수 서연 지훈 유진 도윤 은지 준호 현우 지우 서준 민준 예준 시우 주원 하준 지호 준서 건우 우진 선우 서진 민재 현준 연우 정우 승우 승현 시윤 준혁 은우 지환 승민 지후 유준 서윤 서현 지유 채원 하은 지민 수아 지아 지윤 은서 다은 예은 수빈 소율 예린 소윤 수연 예원 시은 채은 유나 윤서 가은 민서 하린 지은 수민 혜진 영희 철수 영수 영호 정훈 성민 동현 상우 태현 민호 지영 미영 은정 현정 수진 미진 은영 혜원 소영 태민 성훈 재석 경민 미정 정아 선영 희정 영민 민규 동욱 세훈 석진 남준 태형 정국 윤기 호석 준영 재원 성현 민지 수지 예지 유정 민정 수현 지현 서영 주희 미선 경희 순자 영자 정숙 영숙 명수 종민 재민 태호 상현 병철 경수 준수 진우 민석 상민 종현 기현 재훈 동훈 성진 영진 현진 우성 준기 현수 태영 진영 서희 다혜 나연 다연 소연 채연 보미 예나 유림 아영 가영 나영 다영 세영 은채 지안 서아 하윤 시아 아린 다인 유주 예서 서우 이준 도현 시현 은호 준우 이안 로운 지한 수호 하람 태윤 승준 민성 재윤 지성 은찬 윤우 시후 재현 한결 성준 민혁 재영 동건 태준 민찬 승호 재준 윤호 시원 정민 지완 현서 우빈 하진 도훈 유찬 은성 예성 태오 서율 지율 강민 건희 민기 성빈 준희 경준 동하 준성 재희 영준 태경 승원 민건 상윤 지혁 형준 동윤 우현 영훈 정현 재혁 성우 동민 상훈 성호 진호 영철 동수 상철 정호 광수 성수 영식 종수 정식 영길 병수 기철 창호 용수 재호 성철 종호 영환 동철 경환 상호 인호 준석 민철 태식 영남 정남 기영 인수 재성 대현 대호 종훈 승훈 기훈 성재 영재 현철 태수 경태 정태 성태 용준 용호 경호 진혁 세준 세현 원준 원석 현석 민욱 재욱 상욱 진욱 동원 주환 승환 정환 창민 창현 창훈 창수 석현 석훈 석민 인성 은석 형석 영석 주혁 동혁 상혁 준표 명훈 명진 종석 종혁 재경 영빈 원빈 현빈 수혁 지섭 민섭 준섭 동진 상진 우석 우영 우람 민우 서동현 승윤 도준 현민 준범 시환 건호 태성 은혁 재우 성원 도영 상준 경훈 태훈 병훈 정수 인철 봉수 만수 덕수 길동 윤아 나은 아인 소은 예진 아윤 시연 연서 주아 채윤 나윤 민아 다현 채아 세아 가윤 하연 은비 혜린 보민 소민 세은 유빈 지효 채린 다윤 소현 은유 다온 승아 이서 라희 가현 태희 은진 미나 한나 은아 진아 정은 혜인 혜수 혜정 혜영 은숙 미숙 경숙 정희 영순 순희 말순 옥순 춘자 명숙 현숙 인숙 미경 은경 현주 은주 경아 선아 윤정 수경 지연 미연 소희 가희 다희 세희 채영 소정 유경 민경 은별 샛별 다솜 예슬 다솔 은솔 해인 세인 유라 미라 세라 수희 진희 명희 성희 연희 윤희 숙희 수미 은미 영미 선미 정미 혜미 보영 민영 선희 선주 선화 명화 순화 은희 태은 고은 은재 시온 아라 새롬 초롱 가람"
  ).split(/\s+/),
);

/**
 * Given names that are also ordinary words (지원, 수정, 유리, 하나, 하늘, 지수). On their own they are read as the word;
 * after a surname (김지원, 이수정), before an honorific, with the linking 이 (하늘이가) or where the sentence shows a
 * person (지수가 저를 밀쳤어요) they are a name.
 */
export const WORD_LIKE_GIVEN_NAMES = new Set(
  "지원 수정 유리 보라 미래 지혜 주연 영주 민주 소라 나라 하나 사랑 우주 다운 정원 보람 한빛 누리 나래 슬기 아름 이슬 보름 소리 정화 자영 미주 경미 한별 한솔 인재 영광 하늘 수영 지수 은혜".split(" "),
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
