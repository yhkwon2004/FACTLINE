/**
 * Where something happened, as a sentence says it: "지하철에서", "우리 집 앞에서", "회사 근처 식당에서". A place
 * already told is not asked for again, so the words people of every age use for one are listed here once, for
 * what a statement says and for what answers "어디에서".
 */
import { isPersonWord } from "./mentions";

/** Words for a place that stand alone or close a longer name ("수학학원", "강남역", "3층회의실"). */
export const PLACES =
  "근처|건너편|맞은편|입구|정문|후문|골목길?|주차장|놀이터|벤치|화장실|샤워실|복도|계단|옥상|현관|마당|거실|주방|부엌|베란다|엘리베이터|승강장|정류장|터미널|휴게소|공항" +
  "|사무실|회의실|휴게실|탈의실|작업실|창고|공장|작업장|공사장|현장|물류센터|농장|본사|매장|가게|식당|술집|포차|주점|카페|커피숍|편의점|마트|슈퍼|백화점|쇼핑몰|상가|미용실|빵집|세탁소|주유소" +
  "|병원|병실|응급실|진료실|대기실|요양원|치과|약국|보건소|학교|학원|대학|캠퍼스|교실|강의실|교무실|교장실|상담실|보건실|음악실|미술실|과학실|연습실|동아리방|강당|체육관|운동장|급식실|매점|도서관|독서실" +
  "|기숙사|숙소|생활관|유치원|어린이집|회사|직장|일터|군대|부대|훈련소|아파트|빌라|주택|오피스텔|고시원|원룸|경비실|관리사무소|건물|공원|산책로|시장|교회|성당|은행|우체국|구청|시청|법원|경찰서|파출소|지구대" +
  "|주민센터|동사무소|복지관|경로당|노인정|마을회관|쉼터|호텔|모텔|여관|펜션|목욕탕|사우나|찜질방|노래방|피시방|PC방|만화방|오락실|당구장|헬스장|수영장|영화관|극장|클럽|지하철|전철|버스|택시|기차|KTX|SRT|비행기" +
  "|사거리|삼거리|횡단보도|육교|도로|길가|길거리|길바닥|동네|안방|옆방|큰방|작은방|자취방";
/** Said online, which is a place here although the words name a means. */
const SITES =
  "단톡방?|단체방|대화방|채팅방|채팅|카카오톡|카톡|메신저|인스타그램|인스타|페이스북|페북|트위터|틱톡|유튜브|디스코드|텔레그램|디엠|DM|밴드|에브리타임|에타|커뮤니티|게시판|당근마켓|중고나라|번개장터|온라인|SNS|게임";
/** The plainest words for a place, which tell one with "에" and "으로" too ("학교에 갔는데", "집으로 찾아왔어요"). */
const PLAIN =
  "교실|복도|운동장|급식실|화장실|체육관|도서관|회사|사무실|회의실|카페|식당|학교|학원|공원|병원|가게|매장|편의점|주차장|버스정류장|골목|현관|엘리베이터|계단|옥상|기숙사|숙소";
const PROVINCE = "서울|부산|대구|인천|광주|대전|울산|세종|제주|경기도|강원도|충청도|전라도|경상도";
/** One-syllable words for a place, which count only as words of their own: "가방" and "자동차" hold them too. */
const SHORT = `(?<![가-힣])(?:집|방|길|차|산|밭|논|문(?=\\s*(?:앞|옆|뒤))|${PROVINCE})`;
const STATION = "(?<![번통무병현면지구영])역", HOUSE = "(?<=[가-힣A-Za-z0-9])(?<![고모수편])집";
const PART = "(?:앞|뒤|옆|안|밖|근처|부근|입구|건너편|맞은편|지하|\\d{1,2}\\s*(?:층|호선)|\\d{1,2}\\s*번\\s*출구)";

const ONE = `(?:[가-힣A-Za-z0-9]{0,12}(?:${PLACES}|${STATION}|${HOUSE})|${SHORT}|${SITES})(?:\\s*${PART})*`;
const PHRASE = `(?:(?<![가-힣])(?:우리|저희|제|내)\\s+)?(?:(?:지하\\s*)?\\d{1,2}\\s*층\\s+)?(?:${ONE}\\s+){0,2}`;
const ENDS = "(?:요|였어요|이었어요)?(?=[\\s,.!?~…]|$)";
/** "에서" marks where something was done. */
const DONE_AT = new RegExp(`(${PHRASE}${ONE})에서(?:는|도|만)?${ENDS}`, "gi");
const GONE_TO = new RegExp(
  `(${PHRASE}(?:[가-힣A-Za-z0-9]{0,12}(?:${PLAIN}|${STATION}|${HOUSE})|(?<![가-힣])(?:집|차\\s?안)|${SITES}|${ONE}(?<=앞|뒤|옆|근처|부근)))(?:에(?:다가?)?|으로)${ENDS}`, "gi",
);
/** "전화로 욕을 했어요", "카톡으로 협박했어요": done over the phone or online, which is all there is to say of where. */
const DONE_BY = /(?<![가-힣])(카카오톡|카톡|전화|문자|이메일|메일|메신저|인스타|디엠|DM|채팅|톡|SNS)(?:으로|로)(?=\s)/i;

/** The place tells of someone or something, not of what happened: "학교에서 만난 친구가", "옆집에 사는 남자가". */
const OF_SOMEONE =
  /^\s+(?:(?:처음|같이|함께|우연히)\s+)*(?:만난|만났던|만나던|알게\s*된|알던|사귄|사귀던|일하는|일하던|일한|근무하는|근무하던|다니는|다니던|사는|살던|온|나온|전학\s*온|이사\s*온|소개\s*받은|산|구한|구매한|빌린|받은|가져온|데려온|파는|팔던)\s+(?!중|동안|도중|때|길)/;
/** Left behind when it happened: "학교에서 돌아오는 길에", "버스에서 내려서", "회사에서 나오다가". */
const LEFT =
  /^\s+(?:(?:[가-힣]{1,6}(?:으로|로|에)\s+)?(?:돌아)?(?:오|가)(?:는|다가|던)|나(?:오|가)(?:는|다가|던|고|자마자|려고)|나와(?:서)?\s|내려서|내리고|내린|나선|출발|(?:퇴근|하교|귀가)하)/;
/** A message or a call came from there: "학교에서 연락이 왔어요". */
const CAME_FROM = /^\s+(?:\S+\s+)?(?:전화|연락|문자|편지|서류|우편|고지서|통지서|소장|메일|카톡|메시지)(?:가|이|을|를)?\s*(?:왔|와|날아|받|보냈|보내)/;

/** The place a sentence tells for what happened, in its own words; null when it tells none. */
export function placeIn(sentence: string): string | null {
  for (const pattern of [DONE_AT, GONE_TO])
    for (const found of sentence.matchAll(pattern)) {
      const rest = sentence.slice(found.index + found[0].length), place = found[1].trim();
      if (OF_SOMEONE.test(rest) || LEFT.test(rest) || CAME_FROM.test(rest)) continue;
      // "친구 집에서", "팀장 차에서": whose it is belongs to the place.
      const owner = /^(?:집|방|차|사무실)/.test(place) ? /(?:^|\s)([가-힣A-Za-z]{1,8})\s+$/.exec(sentence.slice(0, found.index))?.[1] : undefined;
      return owner && isPersonWord(owner.replace(/네$/, "")) ? `${owner} ${place}` : place;
    }
  return DONE_BY.exec(sentence)?.[1] ?? null;
}
