/**
 * The nouns that mean someone, or an office that acts and is told things: 수간호사, 구매팀장, 손주, 관리사무소.
 *
 * The lists were picked from a public dictionary and written by field. A head word makes a person of whatever stands
 * before it (구매 + 팀장), and a word that means someone only at times (이사, 기사, 감사) is told apart, for the clause
 * around it to decide.
 */
import lists from "./models/person-words.json";

export type PersonKind = "person" | "office" | "maybe" | "maybe-office";
const set = (words: string) => new Set(words.split(" "));
const PERSON = set(lists.person), PERSON_HEADS = set(lists.personHeads), OFFICE = set(lists.office), OFFICE_HEADS = set(lists.officeHeads);
const MAYBE = set(lists.maybePerson), MAYBE_OFFICE = set(lists.maybeOffice);

const endsWithOneOf = (word: string, heads: Set<string>) => {
  for (let from = 1; from <= word.length - 2; from++) if (heads.has(word.slice(from))) return true;
  return false;
};
/** 원무, 총무, 시설: a part of a workplace, before a title (원무과장님), and no one's name. */
export const DEPARTMENT = /^(?:원무|총무|인사|행정|경리|회계|재무|교무|학생|생산|물류|시설|관리|영업|기획|홍보|구매|품질|법무|보안|전산|간호|진료|수술|외래|사업|개발|연구|마케팅|고객|민원|안전|환경|생활|운영|현장|공장|자재|배송|주방|병동)(?:과|부|팀|실)?$/;
function plainKind(word: string): PersonKind | null {
  if (PERSON.has(word) || PERSON_HEADS.has(word)) return "person";
  // pt쌤, PT샘: a teacher, by letters.
  if (/^(?:pt|gx|it|ai)(?:쌤|샘|선생|강사|트레이너)$/i.test(word)) return "person";
  if (OFFICE.has(word) || OFFICE_HEADS.has(word)) return "office";
  if (MAYBE.has(word)) return "maybe";
  if (MAYBE_OFFICE.has(word)) return "maybe-office";
  if (namesFirm(word)) return "office";
  if (!/^[가-힣]{3,}$/.test(word)) return null;
  return endsWithOneOf(word, PERSON_HEADS) ? "person" : endsWithOneOf(word, OFFICE_HEADS) ? "office" : null;
}
/** 한빛전자, 새길건설, 누리통운: a firm whose name ends in its trade. Not 교통카드 or 실손보험, things that end so too. */
const TRADE =
  /^[가-힣A-Za-z0-9]{2,}(?:전자|전기|물산|산업|산업개발|건설|종합건설|건축|토건|중공업|화학|제약|식품|유통|물류|통운|운수|상운|해운|항공|고속|통신|텔레콤|캐피탈|저축은행|증권|자산운용|신탁|손해보험|손보|생명|화재|홈쇼핑|여행사|모터스|자동차|정공|금속|철강|섬유|패션|미디어|엔터테인먼트|소프트|시스템즈|솔루션즈?|테크|테크놀로지|엔지니어링|인더스트리|컴퍼니|홀딩스|그룹|코퍼레이션|익스프레스|부동산중개|공인중개사사무소)$/;
/** 건강식품, 명의신탁, 중고자동차, 이동통신, 유전자: what is made, traded or studied, not who does it. */
const NOT_A_FIRM =
  /^(?:.*(?:유전자|운전자|주전자|발전기|계전기|위인전기|문화재|유형재화|의생명|이동통신|정보통신|무선통신|위성통신|데이터통신|초고속|교통수단)|(?:가공|강화|건강|건강보조|건조|냉동|냉장|기초|불량|유기농|기능성|수입|발효|즉석|영양|완전|반려|간편|국민|신선|축산|수산|농산|유제|보조|대체|편의)식품|(?:기간|도시|미래|바이오|사양|로봇|문화|관광|서비스|제조|기초|국가|방위|첨단|농수|부동|유통|전략|주력|연관|관련|콘텐츠|뷰티|게임|자동차|반도체|금융|정보|환경|에너지|물류|패션|외식|교육|실버|성장|연속|유치|주도)산업|[가-힣]{2}신탁|(?:견인|긴급|꼬마|중고|전기|수소|자율주행|승용|소형|대형|특수|화물|승합|경찰|군용|무보험|외제|수입|국산|자가용|비사업용|사업용|피해|가해|상대|사고|이륜|안전|증기)자동차|[가-힣]{2,3}섬유|(?:비철|귀|중|경|희귀)금속|(?:소셜|멀티|대중|뉴|디지털|인쇄|영상)미디어|(?:공채|보험|유가|금융|투자|채무|지분|수익|저당|대용)증권|(?:재|선|철근|미식|주택|신|증|개|불법|친환경|목조|고층|토목|공식)건축|(?:자가|가정|정|동|태양광)전기|(?:영|양자|중성|음이온|비교|반)전자|(?:뉴스|연구|스터디|걸|보이|아이돌|소|대|동호|연령|직업|취약)그룹|(?:온라인|다국적|외국계|중소|대형|협력|자회사|모|외주|하청)컴퍼니|(?:생화|의화|유기화|무기화|석유화|물리화)학)$/;
/** 쿠팡, 토스, 우체국: firms everyone has dealings with, by a name that tells no trade. */
const KNOWN_FIRM = set(
  "쿠팡 쿠팡이츠 배민 배달의민족 요기요 당근마켓 번개장터 중고나라 네이버 카카오 구글 토스 토스뱅크 카카오뱅크 케이뱅크 카카오페이 네이버페이 지마켓 옥션 십일번가 11번가 인터파크 위메프 티몬 무신사 야놀자 여기어때 에어비앤비 " +
  "삼성 롯데 신세계 포스코 국민은행 우리은행 하나은행 신한은행 기업은행 농협 수협 신협 새마을금고 우체국 현대카드 삼성카드 신한카드 국민카드 롯데카드 우리카드 하나카드 비씨카드 농협카드 삼성생명 삼성화재 현대해상 메리츠화재 한화생명 교보생명 " +
  "KT SKT SK LG LGU LG유플러스 유플러스 KB NH IBK CJ GS 이마트 홈플러스 롯데마트 다이소 올리브영 코스트코 하이마트 스타벅스 파리바게뜨 맥도날드 한전 한국전력 코레일 도로공사 LH SH",
);
/** Whether a word is a firm by its name alone: 한빛전자, 쿠팡. */
export const namesFirm = (word: string) => KNOWN_FIRM.has(word) || (TRADE.test(word) && !NOT_A_FIRM.test(word));
/** 주식회사, 법무법인: the form of a firm, before its name or after it. */
const FORM_OF_FIRM = /^(?:(?:주식|유한|합자|합명|유한책임)회사|(?:법무|노무|세무|회계|특허|의료|학교|재단|사단|사회복지|농업회사)법인|사회적협동조합)$/;
/** ㈜한빛, (주)한빛, 한빛(주), 한빛㈜: a firm by its name. The tokenizer leaves the bracket that opens or closes a word out of it. */
const FIRM = /^(?:㈜|\(?[주유]\))[가-힣A-Za-z0-9]{2,}$|^[가-힣A-Za-z0-9]{2,}(?:㈜|\([주유]\)?)$/;
/** 주식회사 한빛이, 한빛 주식회사에서, (주)한빛은: a firm named with its form ends at `at`; the index of its first word, or -1. */
export function firmAt(tokens: ReadonlyArray<{ text: string; stem: string; josa: string; start: number; end: number }>, at: number): number {
  const token = tokens[at], before = tokens[at - 1];
  if (FIRM.test(token.stem)) return at;
  if (!before || before.josa || token.start - before.end !== 1 || !/^[가-힣A-Za-z0-9○◯〇●△▲□■◇◆*]{2,}$/.test(token.stem)) return -1;
  if (FORM_OF_FIRM.test(before.text)) return FORM_OF_FIRM.test(token.stem) || personKind(token.stem) ? -1 : at - 1;
  return FORM_OF_FIRM.test(token.stem) && /^[가-힣A-Za-z0-9○◯〇●△▲□■◇◆*]{2,}$/.test(before.text) && !personKind(before.text) && !/^(?:어떤|어느|우리|무슨|모든|다른|같은|또|그|이|저|해당)$/.test(before.text) ? at - 1 : -1;
}
/** 육아기 단축근무 신청, 무선충전기, 월급 대부분을, 붙박이장, 공사장에서: words that only end as one for someone or a firm does (아기, 전기, 대부, 이장, 사장). */
const ENDS_ALIKE = /^(?:[육유영]아기|[배태맹]아기|(?:[가-힣]{2,})?공사장|연병장|감사장|인사장|사교장|문서장|주사위|왕지네|장지네|천남성|방아이|문자식|[가-힣]*충전기|대부분|붙박이장|취사장|엠알아이|티엠아이|인스턴트식품|기부서)$/;
/** Whether a word, 들, 님 or 분 after it left aside, means someone or an office. */
export function personKind(word: string): PersonKind | null {
  if (ENDS_ALIKE.test(word)) return null;
  const kind = plainKind(word);
  if (kind) return kind;
  // 딸들, 형들, 분들: one syllable that is counted as people.
  if (/^(?:딸|형|애|놈|분|년|쌤|샘|걔|쟤|얘)들$/.test(word)) return "person";
  const bare = /^(.{2,}?)(?:님|분)?(?:들|네)?$/.exec(word)?.[1];
  if (!bare || bare === word) return null;
  const found = plainKind(bare);
  // 이사님, 기사분, 감사님들: what is honoured or counted as people is someone.
  return found === "maybe" ? "person" : found;
}
