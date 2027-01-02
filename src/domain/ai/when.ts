/**
 * When something happened, in the user's own words, for a time that names no day: "작년 여름", "방학 때",
 * "결혼하고 얼마 안 돼서". The assistant says that a season or a weekday is enough, so the words go onto the
 * record as they stand and no date is made up from them. Words that count from the day they are written
 * ("지난주", "몇 달 전") are kept with that day, or they would mean something else when read later.
 */
import { DAY_WORD, dayText, looksAhead } from "./dates";

const COUNT = "(?:\\d{1,3}|몇|반|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열(?:한|두)?|두세|서너|너덧|스무)";
const YEAR = "(?:(?:19|20)\\d{2}년(?:도)?|재작년|작년|지난해|올해|금년)";
const MONTH = "(?:(?:1[0-2]|[1-9])월(?!\\s*\\d)(?:\\s*(?:초|중순|말))?)";
const SEASON = "(?:(?:초|늦|한)?(?:봄|여름|가을|겨울)(?:\\s*방학)?)";
const FEAST =
  "(?:설날|설\\s*연휴|구정|신정|추석|한가위|명절|연휴|장마(?:철)?|휴가철|농번기|김장철|환절기|크리스마스(?:\\s*이브)?|성탄절|연말|연초|새해(?:\\s*첫날)?|개학|방학|학기\\s*(?:초|말)|어린이날|어버이날)";
const WHICH = "(?:지지난|지난|저번|이번)";
const STAGE =
  "(?:(?:유치원|초등학교|중학교|고등학교|대학교?|군대)(?:에?\\s*다닐)?(?:\\s*\\d\\s*학년)?|[초중고]\\d|\\d{1,2}\\s*(?:학년|살))\\s*(?:때|시절)";
const AGO = `(?:${COUNT}\\s*(?:년|해|달|개월|주|시간)\\s*(?:쯤\\s*)?전|며칠\\s*전|얼마\\s*전|오래\\s*전)`;
/** Words that mean a certain time only on the day they are written: "작년", "지난주", "5월쯤", "월요일", "크리스마스 때". */
const FROM_TODAY = new RegExp(
  `재작년|작년|지난|저번|이번|올해|금년|${AGO}|이맘때|예전|옛날|요즘|요새|최근|한참|오래|^얼마|년\\s*째|(?:달|개월|주|일)\\s*째|${MONTH}|(?<![가-힣])${SEASON}|${FEAST}|[월화수목금토일]요일|\\d{1,2}일(?!\\s*(?:동안|내내))`,
);
/** A year given in full, or a time of one's life, says which one by itself. */
const STANDS_ALONE = /(?:19|20)\d{2}|(?:초등|중|고등|대)학교|유치원|군대|학년|\d\s*살|[초중고]\d/;

/** The words as they go onto the record, with the day they were written where they count from it. */
const counted = (words: string, written?: string | null) => (written && dayText(written) ? `${words} (${dayText(written)} 기준)` : words);
const kept = (words: string, written?: string | null) => (FROM_TODAY.test(words) && !STANDS_ALONE.test(words) ? counted(words, written) : words);

/** A time told along with what happened ("작년 여름에 맞았어요", "몇 달 전부터 …"), not a word beside a noun ("지난달 월급을"). */
const TOLD_WHEN = new RegExp(
  `(?<![가-힣\\d.])((?:(?:${YEAR}\\s*)?(?:${MONTH}|${SEASON}|${FEAST})|${YEAR}(?:\\s*(?:초|말|이맘때))?` +
    `|${WHICH}\\s*(?:달|주말?|학기|${SEASON}|${FEAST})(?:\\s*(?:초|말|중순))?|${AGO}|예전|옛날|최근|${STAGE})(?:\\s*(?:쯤|경|무렵|즈음|때))*)`,
  "g",
);
const CLOCK_ALONE = /(?<![가-힣\d])((?:(?:오전|오후|아침|낮|점심|저녁|밤|새벽)\s*)?(?:\d{1,2}|열\s*한|열\s*두|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*시(?!간|작|[가-힣]*까지)(?:\s*(?:\d{1,2}\s*분|반))?(?:\s*(?:쯤|경|무렵|즈음))?)(?=\s*(?:에|,|이었|였|부터|[.!?]|$)|(?<=쯤|경|무렵|즈음)\s)/;

/** The time a statement gives for what it tells, when it gives no day; null when it gives none. */
export function toldWhen(quote: string, written?: string | null): string | null {
  const clock = CLOCK_ALONE.exec(quote)?.[1];
  for (const found of quote.matchAll(TOLD_WHEN)) {
    const rest = quote.slice(found.index + found[0].length);
    const since = /^\s*부터/.test(rest);
    const sets = since || (!!clock && rest.trimStart().startsWith(clock)) || /(?:쯤|경|무렵|즈음|때|전|시절|예전|옛날|최근)$/.test(found[1]) || /^\s*(?:에(?:는|도|만|서)?(?![가-힣])|,|이었|였|[.!?]|$)/.test(rest);
    // "3월에 갚겠다고 했어요" and "이번 달까지" name a day to come, not when it was said.
    if (!sets || /^\s*(?:까지|안에|내로|이전)/.test(rest) || looksAhead(quote.slice(0, found.index), rest)) continue;
    return kept(found[1].trim() + (since ? "부터" : "") + (clock && !found[1].includes(clock) ? " " + clock : ""), written);
  }
  return clock ?? null;
}

const BASE = / \([^()]*기준\)$/;
/** The words alone, for a label with little room. */
export const wordsOf = (timeText: string) => timeText.replace(BASE, "");
/** The day such words count from ("2026-12-28"); null for words that count from no day. */
export function writtenOn(timeText: string | null | undefined) {
  const day = /\((\d{4})년 (\d{1,2})월 (\d{1,2})일 기준\)$/.exec(timeText ?? "");
  return day ? `${day[1]}-${day[2].padStart(2, "0")}-${day[3].padStart(2, "0")}` : null;
}
/**
 * What is still worth asking of a time told in words: which part of it ("작년", "고등학교 때"), which day of the week
 * ("지난주") or all of it ("예전에", "저녁 7시쯤", nothing). A season, a month or "두 달 전" is as much as the question
 * about when asks for, so null.
 */
export function leftToAsk(timeText: string | null | undefined): "part" | "weekday" | "all" | null {
  const words = roughly(timeText);
  if (!words || /^(?:예전|옛날|최근|얼마\s*전|오래\s*전)$/.test(words) || HOUR_ALONE.test(words)) return "all";
  if (new RegExp(`^(?:${YEAR}|${STAGE}|${COUNT}\\s*(?:년|해)\\s*전)$`).test(words)) return "part";
  return new RegExp(`^(?:(?:지지난|지난|저번|이번)\\s*주|${COUNT}\\s*주\\s*전|며칠\\s*전)$`).test(words) ? "weekday" : null;
}
/** Such words without the day they count from and without a closing "쯤". */
export const roughly = (timeText: string | null | undefined) => wordsOf(timeText ?? "").replace(/\s*(?:쯤|경|무렵|즈음)$/, "");
/** The parts such a time is put together from, the widest first. */
const PARTS = [YEAR, STAGE, `${WHICH}\\s*(?:해|달|주)`, `(?:${MONTH}|${SEASON}|${FEAST}|이맘때)`, "(?:[월화수목금토일]요일|주말|평일)", "(?:(?:오전|오후|아침|낮|점심|저녁|밤|새벽)(?:\\s*\\d{1,2}\\s*시)?|\\d{1,2}\\s*시)"];
/**
 * "작년" told with the statement and "여름이요" in answer to when: both are the user's words and both are kept.
 * A part told anew takes the place of the same part ("작년 여름", then "재작년이었어요"). Other words stand by
 * themselves, or after what was told when they answer a question about it ("작년", then "퇴근할 때쯤이요").
 */
export function togetherWhen(told: string | null | undefined, answer: string, answers = false) {
  const [before, now] = [wordsOf(told ?? ""), wordsOf(answer)];
  const part = PARTS.findIndex((p) => new RegExp(`^${p}(?:\\s*(?:쯤|경|무렵|즈음|때))*$`).test(now));
  if (!before || now.includes(before)) return answer;
  // "작년" told in December and "여름이요" in January: the words count from the day the wider part was told.
  const wider = PARTS.some((p, i) => (part < 0 || i < part) && new RegExp(p).test(before));
  const [then, today] = [BASE.exec(told!)?.[0], BASE.exec(answer)?.[0]];
  const base = (wider ? then ?? today : today ?? then) ?? "";
  if (part < 0) {
    // "작년" and then "퇴근할 때쯤이요": what was going on then goes after the year, in the place of what stood there.
    const lead = answers && !PARTS.some((p) => new RegExp(p).test(now)) ? TIME_LEAD.exec(before)?.[0].trim() : null;
    return lead ? `${lead} ${now}${base}` : answer;
  }
  const same = new RegExp(PARTS[part]);
  if (same.test(before)) return before.replace(same, now) + base;
  return (PARTS.some((p, i) => i > part && new RegExp(p).test(before)) ? `${now} ${before}` : `${before} ${now}`) + base;
}
/** The year, the month or the week a statement tells, for a day that is named afterwards ("재작년에 …", then "12월 3일이요"). */
export const anchorOf = (told: string | null | undefined) => new RegExp(`${YEAR}|${WHICH}\\s*(?:달|주)`).exec(wordsOf(told ?? ""))?.[0];

/** How a short answer is closed: "학교였어요", "어젯밤이요", "집이여ㅠㅠ", "작년인 것 같아요", "학교 앞이었던 걸로 기억해요". */
const MARKS = /[.!?~…,\sㄱ-ㅎㅏ-ㅣ]+$/;
const ABOUT =
  /(?:\s*(?:이었던|였던|인|일)|\s(?:그랬던|있었던|일어났던|생겼던))\s*(?:(?:것|거)\s*같(?:아요?|습니다|네요|은데요?|음)|(?:걸로|것으로|거로)\s*(?:기억(?:해요?|합니다|나요?|함)|알고\s*있(?:어요?|습니다|음))|(?:듯(?:해요?|합니다|요)?|거\s*같음))$|(?:이었|였)나(?:\s*(?:봐요?|싶어요?))?$|(?<!걸|것|거)(?:으로|로)\s*(?:기억(?:해요?|합니다|함)|알고\s*있(?:어요?|습니다|음))$/;
const COPULA =
  /(?:(?:이었|였)(?:어요?|습니다|지요?|죠|네요?|음|다|는데요?|구요|고요)|이에요|예요|에요|입니다|이(?:죠|지요?|네요|구요|고요|야|여|다)|이?요|죠)$/;
/** "학교임", "학교여", "학교야": told from a name that ends the same way ("모임", "부여") by what stands before. */
const CHATTY = /(?<=[가-힣A-Za-z0-9]{2}|^[집길역차밖산방강앞뒤옆안])(?<!모|게|책|부|대|급|기|참|투)(?:임|여|야)$/;
export function bareAnswer(text: string) {
  const plain = text.replace(MARKS, "").replace(ABOUT, "");
  const closed = plain.replace(COPULA, "");
  return (closed !== plain ? closed : plain.replace(CHATTY, "")).trim();
}

/** "회사 말고 학교에서요", "집이 아니라 회사였어요": what follows takes the place of what is turned down. */
export const INSTEAD = /^(.{1,24}?)(?:이|가|은|는)?\s*(?:아니라|아니고|아니구|말고|말구)[,.\s]+(?=\S)/;
/** "집이 아니에요", "학교 말고요", "어제는 아님": turned down, with nothing put in its place. */
export const TURNED_DOWN = /(?:(?:이|가|은|는)?\s*(?:아니(?:에요|예요|야|었어요?|고요?|구요|죠|지요?)|아닙니다|아녜요|아님)|\s(?:말고|말구|빼고)요?)[.!?~…\sㄱ-ㅎㅏ-ㅣ]*$/;

/** What closes a time told as what was going on then: "퇴근할 때", "아이 낳고 나서", "수업 끝나고", "이사하자마자". */
const DURING =
  "[가-힣\\d]\\s*(?:때|무렵|즈음|쯤|직후|직전|이후|당시|시절|동안|내내|기간)(?:에|에는|부터|마다)?|[가-힣]고\\s*나서|[가-힣](?:다가|자마자)" +
  "|(?:기|은|는|년|달|주|일|간)\\s*전(?:에|쯤)?|[은한된난간온본]\\s*(?:뒤|후|다음)(?:에|로|쯤)?" +
  "|(?:끝나|마치|먹|마시|자|나가|들어가|들어오|나오|낳|태어나|돌아가시|헤어지|그만두|이사\\s*(?:오|가)|(?:퇴근|출근|하교|등교|이사|결혼|이혼|입사|퇴사|입학|졸업|전학|제대)하)(?:고|면서)" +
  "|(?:입사|퇴사|입학|졸업|결혼|이혼|이사|전학|출산|임신|개업|계약|제대|퇴근|출근|하교|등교|수업|회식)\\s*(?:후|뒤|전|날)(?:에|쯤)?" +
  "|(?:결혼|신혼|입사|임신|연애|동거|사업|학기)\\s*(?:초기?|초반|중반|후반|말기?)|(?:쉬는|점심|저녁|식사|수업|자습|조회|종례|청소|체육|근무|회의|퇴근|출근|하교|등교|야자)\\s*시간|\\d\\s*교시|방과\\s*후" +
  "|(?:수업|근무|회의|식사|시험|공사|운동|운전|통화|출장|여행|이동|작업|면담|회식|훈련|실습|경기|연습|조회)\\s*(?:중|도중)" +
  "|(?:갔다|다녀)\\s*와서|(?:퇴근|출근|하교|등교)하는\\s*길|[퇴출]근길|[하등][교굣]길|야자|자율\\s*학습|야간\\s*근무";
const CLOSES_TIME = new RegExp(`(?:${DURING})(?:부터)?(?:\\s*(?:쭉|계속))?$`);
/** Words that say when, wherever they stand in an answer to "언제쯤이었나요?". */
const SAYS_WHEN = new RegExp(
  `(?:19|20)\\d{2}(?!\\d)|\\d{1,3}\\s*(?:년|월|일|주|개월|달|시|학년|살)|${YEAR}|(?<![가-힣])${SEASON}|(?<![가-힣])(?:설(?![가-힣])|${FEAST})` +
    `|${WHICH}\\s*(?:달|주|학기|해|번)|${AGO}|${COUNT}\\s*(?:년|해|달|개월|주|시)(?=$|[\\s쯤부경반])|며칠|몇\\s*(?:년|해|달|개월|주|일)` +
    "|(?<![가-힣])(?:하루|이틀|사흘|나흘|열흘|보름)|얼마\\s*(?:전|안)|한참|오래|예전|옛날|최근|요즘|요새|평소|아침|점심|저녁|(?<![가-힣])(?:한)?밤|새벽|(?<![가-힣])(?:한|대)?낮|오전|오후" +
    "|주말|평일|휴일|[월화수목금토일]요일|매일|매주|매달|날마다|자주|항상|맨날|가끔|종종|수시로|계속|꾸준히",
);
/** "그때요", "그날": points back at the matter itself and says nothing new. */
const POINTS_BACK = /^(?:그|이)\s*(?:때|날|무렵|즈음|당시)(?:쯤)?$|^당시$/;
/** Said about the answer instead of giving one ("아까 말했잖아요", "언젠지 모르겠어요"). */
const ABOUT_ANSWERING = /말했|말씀|얘기|이야기|모르|몰라|글쎄|기억|생각|언젠|언제|아니(?!면)|없|[말말씀답]할/;
/** A sentence of its own ("주말에 보여요", "저녁에 적을게요"), and something done to something ("술을 마시고"). */
const TELLS_ON = /(?:(?<![새올그난번음])해|[어아와워겨려여네]|[습합입]니다|는데|거든|잖아)요?$|(?:[었았했됐갔왔봤줬렸졌겼났셨쳤켰]|겠)[가-힣]*$|[할볼갈올줄릴낼적을]\s*[게께]$/;
const LONG_AGO = new RegExp(
  "^(?:(?:벌써|이미|꽤|좀|아주|이제|한|약|거의|대략|대충)\\s*)*" +
    `(?:한참|오래|꽤|얼마|좀|조금|며칠|하루|이틀|사흘|나흘|열흘|보름|일주일|반년|(?:${COUNT}|\\d+)\\s*(?:년|해|달|개월|주일?|일))(?:\\s*반)?` +
    "(?:은|는|도|이|가|이?나|쯤)?(?:\\s*(?:정도|쯤|가까이))?\\s*(?:안\\s*)?(?:(?:됐|되었|지났|넘었)(?:어요?|습니다|음|네요|죠|다|는데요?)?|(?:다\\s*)?(?:돼|되어)\\s*가(?:요|네요|는데요?)?|(?:된|지난|넘은)\\s*(?:것|거)\\s*같(?:아요?|습니다|네요|은데요?|음))$",
);
/** The matter itself named after its time: "작년 일", "며칠 전 거", "작년 여름에 있었던 일". */
const MATTER = /(?:(?<=[전때쯤경년해달주월봄]|여름|가을|겨울|방학|무렵|즈음)|에)\s+(?:(?:있었던|생긴|벌어진|일어난|겪은|당한|그런|그랬던)\s*)?(?:일|거|것|얘기|이야기)$/;
/** Something or someone of that time, not a time: "작년 봄에 산 거", "작년에 알게 된 사람". */
const OF_THAT_TIME = /[가-힣]\s+(?:거|것|사람|분|애|친구|물건|일|얘기|이야기)$/;
/** Tells of something from back then and not of when it happened ("작년 봄에 산 거예요"). */
export const ofThatTime = (text: string) => OF_THAT_TIME.test(bareAnswer(text).replace(MATTER, ""));

const HOUR = "(?:\\d{1,2}|열\\s*한|열\\s*두|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*시(?!간|작)(?:\\s*(?:\\d{1,2}\\s*분|반))?";
const PART_OF_DAY = `(?:(?:늦은\\s*|이른\\s*|한)?(?:오전|오후|아침|점심|저녁|밤|새벽|낮)(?:\\s*늦게)?(?:\\s*${HOUR})?|${HOUR})`;
const TIME_WORD =
  `(?:${DAY_WORD}|${YEAR}|${STAGE}|${WHICH}\\s*(?:해|달|주말?|학기)|${MONTH}|${SEASON}|${FEAST}|이맘때|[월화수목금토일]요일|주말|평일|${AGO}|예전|옛날|최근|${PART_OF_DAY})` +
  "(?:\\s*(?:초|말|중순|때|쯤|경|무렵|즈음|사이))*(?:부터|에는|에|은|는)?(?=$|[\\s,.])";
/** The time words a message begins with: "어제 저녁에" of "어제 저녁에 회사에서요". */
export const TIME_LEAD = new RegExp(`^(?:${TIME_WORD}[\\s,.]*)+`);
/** Only a part of the day or an hour, with no day of its own ("저녁 7시쯤", "새벽"). */
export const HOUR_ALONE = new RegExp(`^${PART_OF_DAY}(?:\\s*(?:쯤|경|무렵|즈음|때))*$`);
/** A part of a day told by what was going on in it: "점심시간", "퇴근할 때", "학원 끝나고". It names no other day. */
export const WITHIN_DAY = /(?:시간|교시|방과\s*후|[퇴출]근길|[하등][교굣]길|(?:퇴근|출근|하교|등교)(?:할\s*때|하고|하는\s*길|\s*(?:직)?[전후])|끝나고|먹(?:고|을\s*때)|(?:수업|근무|회의|식사|회식)\s*(?:중|때))$/;
/** Nothing but a time, with its ending already taken off: "어제 저녁", "작년 여름쯤", "수업 끝나고". */
export function onlyWhen(words: string) {
  if (!words || POINTS_BACK.test(words)) return false;
  // "집에 가다가" and "퇴근길" say where as much as when, and "김민수가 술을 마시고 나서" begins a sentence.
  return TIME_LEAD.exec(words)?.[0].length === words.length
    || (CLOSES_TIME.test(words) && words.split(/\s+/).length <= 4 && !/길$|다가$|[가-힣](?:[이가을를은]|(?<!쉬)는)\s/.test(words) && !ABOUT_ANSWERING.test(words));
}

/** A short answer to "언제쯤이었나요?" that names a time and no day, as the words that go onto the record; null when it is none. */
export function answeredWhen(text: string, written?: string | null): string | null {
  const plain = text.replace(MARKS, "");
  if (LONG_AGO.test(plain)) return counted(plain, written);
  // "자주 그래요": how often, and not a sentence about it.
  const words = bareAnswer(text.replace(/\s그(?:래|랬어)요?[.!~\s]*$/, "").replace(/^그때(?:가|는)?\s+(?=\S)/, "")).replace(MATTER, "").replace(/(?<=[가-힣\d])에$/, "");
  if (!words || OF_THAT_TIME.test(words) || words.length > 30 || words.split(/\s+/).length > 7 || POINTS_BACK.test(words) || ABOUT_ANSWERING.test(words)) return null;
  return CLOSES_TIME.test(words) || (SAYS_WHEN.test(words) && !TELLS_ON.test(words) && !/[을를]\s/.test(words)) ? kept(words, written) : null;
}
