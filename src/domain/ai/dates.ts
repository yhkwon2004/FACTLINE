/**
 * Conservative Korean date and time parsing.
 *
 * A date is only produced when the wording anchors it: an explicit calendar
 * date, a month and day with a year taken from context, or an expression
 * relative to the date the user supplied. A bare clock time never becomes a
 * date. Inferred years stay marked as approximate.
 */
import type { Candidate } from "../../infrastructure/ai/local-worker";

export type DateSource =
  | "explicit"
  | "year-from-context"
  | "year-from-reference"
  | "relative-to-user-date"
  | "unspecified";

export type ParsedDate = {
  datetime: string | null;
  isApproximateTime: boolean;
  dateSource: DateSource;
  approximateTimeText: string | null;
  year?: number;
};

const HOURS: Record<string, number> = {
  한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10, 열한: 11, 열두: 12,
};
const CLOCK =
  /(?:(오전|오후|아침|낮|점심|저녁|밤|새벽)\s*|(?<![가-힣0-9])|(?<!\d)(?=\d))(\d{1,2}|열\s*한|열\s*두|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*(?::\s*(\d{2})|시(?!간|작)(?:\s*(?:(\d{1,2})\s*분|(반)))?)/;
const FULL = /((?:19|20)\d{2})[년./-]\s*(\d{1,2})[월./-]\s*(\d{1,2})일?/;
const PARTIAL = /(?<!\d)(\d{1,2})월\s*(\d{1,2})일/;
const YEAR_WORD = /(재작년|작년|지난해|올해|금년|내년)\s*(\d{1,2})월\s*(\d{1,2})일/;
const MONTH_WORD = /(지난|저번|이번|다음)\s*달\s*(\d{1,2})일/;
const RELATIVE_DAY = /그끄저께|그저께|엊그제|그제|어젯밤|엊저녁|간밤|지난\s?밤|어제|오늘|내일|모레|글피/;
/** What closes "3일 전": a particle or nothing. "3일 전화를 안 받았어요" and "3일 전부터" are not a day. */
const DAY_CLOSES = "(?=$|[^가-힣]|에(?![가-힣])|에[는도만]|쯤|이(?:에|었|요|고|라)|요|인)";
const DAYS_AGO = new RegExp(`(\\d{1,3})\\s*(일|주|주일)\\s*(전|뒤|후)${DAY_CLOSES}`);
/** Days counted in native words ("사흘 전", "일주일 전"), as many older speakers count them. */
const COUNTED_DAYS: Record<string, number> = {
  이틀: 2, 사흘: 3, 나흘: 4, 닷새: 5, 엿새: 6, 이레: 7, 여드레: 8, 아흐레: 9, 열흘: 10, 보름: 15,
  일주일: 7, 이주일: 14, 한주: 7, 두주: 14, 세주: 21, 네주: 28, 한주일: 7, 두주일: 14, 세주일: 21, 네주일: 28,
};
const COUNTED_AGO = new RegExp(`(?<![가-힣])(이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘|보름|[일이]주일|[한두세네]\\s*주(?:일)?)\\s*전${DAY_CLOSES}`);
/** "생일 3일 전", "사건 이틀 전": counted back from that day, not from the day it is told. */
const FROM_ANOTHER_DAY =
  /(?:생일|시험|설날?|추석|명절|결혼식?|장례식?|재판|선고|기일|퇴사|입사|이사|사건|사고|출산|면접|마감|만기|수능|개학|방학|크리스마스|행사|여행|수술|졸업식?|입학식?|휴가|월급날|급여일|계약일?|그(?:날|때|일|로부터)?)\s*$/;
const WEEKDAY = /(지지난|지난|저번|이번|다음)\s*주\s*([월화수목금토일])요일/;

const DAY_OFFSETS: Record<string, number> = {
  그끄저께: -3, 그저께: -2, 엊그제: -2, 그제: -2, 어젯밤: -1, 엊저녁: -1, 간밤: -1, 지난밤: -1, 어제: -1, 오늘: 0, 내일: 1, 모레: 2, 글피: 3,
};
const YEAR_OFFSETS: Record<string, number> = { 재작년: -2, 작년: -1, 지난해: -1, 올해: 0, 금년: 0, 내년: 1 };
const WEEK_OFFSETS: Record<string, number> = { 지지난: -14, 지난: -7, 저번: -7, 이번: 0, 다음: 7 };
const MONTH_OFFSETS: Record<string, number> = { 지난: -1, 저번: -1, 이번: 0, 다음: 1 };

type Day = { year: number; month: number; day: number };

/** A day as it may be written in an answer or a correction, for patterns that look for one. */
export const DAY_WORD =
  "(?:(?:(?:19|20)\\d{2}년\\s*)?\\d{1,2}월\\s*\\d{1,2}일|(?:19|20)\\d{2}[./-]\\s*\\d{1,2}[./-]\\s*\\d{1,2}일?|(?:재작년|작년|지난해|올해|금년)\\s*\\d{1,2}월\\s*\\d{1,2}일" +
  "|(?:지난|저번|이번)\\s*달\\s*\\d{1,2}일|\\d{1,2}일|그끄저께|그저께|엊그제|그제|어젯밤|엊저녁|간밤|지난\\s?밤|어제|오늘|(?:지지난|지난|저번|이번)\\s*주\\s*[월화수목금토일]요일" +
  "|\\d{1,3}\\s*(?:일|주|주일)\\s*전|(?:이틀|사흘|나흘|닷새|엿새|열흘|보름|[일이]주일)\\s*전)";

/**
 * Stored times are written at +09:00 and are read back at that same fixed offset. The Asia/Seoul zone
 * was +08:30 until 1961 and ran an hour ahead in the summers of 1987 and 1988, which moved the day
 * or the hour of a record from those years.
 */
export const RECORD_ZONE = "Etc/GMT-9";
/** The calendar day in Korea of a stored time, however it was written ("…+09:00" or "…Z"). */
export function calendarDay(datetime: string | null | undefined): string | null {
  if (!datetime) return null;
  const at = new Date(datetime).getTime();
  return Number.isNaN(at) ? null : new Date(at + 9 * 3600000).toISOString().slice(0, 10);
}
/** A stored time as the clock time it was written with ("2026-12-30T20:00"), for a date-and-time field. */
export function clockTime(datetime: string | null | undefined) {
  const at = datetime ? new Date(datetime).getTime() : NaN;
  return Number.isNaN(at) ? "" : new Date(at + 9 * 3600000).toISOString().slice(0, 16);
}
/** What a date-and-time field holds ("2026-12-30T20:00"), as a stored time. Not moved by the device's time zone. */
export function fromClockTime(value: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?/.exec(value.trim());
  const at = m ? Date.parse(m[1] + (m[2] ?? ":00") + "+09:00") : NaN;
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}
/** "2026년 11월 12일" for a stored time or a plain day ("2026-11-12"), on the day it was written with. */
export function dayText(value: string | null | undefined) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value ?? "") ? value! : calendarDay(value);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day ?? "");
  return m ? `${+m[1]}년 ${+m[2]}월 ${+m[3]}일` : "";
}

/** "오후 7시 30분" of a stored time; "" when it names a day alone. */
export function hourText(datetime: string | null | undefined) {
  const [hour, minute] = clockTime(datetime).slice(11).split(":").map(Number);
  return hour || minute ? `${hour < 12 ? "오전" : "오후"} ${hour % 12 || 12}시${minute ? ` ${minute}분` : ""}` : "";
}

/** A day set right says nothing of the hour: the one that was told stays ("어제 저녁 7시", "아니요, 그저께였어요"). */
export const keepingHour = (day: string, told: string | null | undefined) =>
  !hourText(day) && hourText(told) ? `${calendarDay(day)}T${clockTime(told).slice(11)}:00+09:00` : day;

/** Times and days as they are shown, on the clock the records are written with. */
const clockLabel = new Intl.DateTimeFormat("ko-KR", { timeZone: RECORD_ZONE, month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
const dayLabel = new Intl.DateTimeFormat("ko-KR", { timeZone: RECORD_ZONE, year: "numeric", month: "long", day: "numeric" });

/** "3시", "8시 반": told without its half of the day. It is stored as it is said, and the label says that the half is open. */
const halfOpen = (words: string | null) => {
  const clock = words ? CLOCK.exec(words) : null, hour = clock && !clock[1] ? clock[2].replace(/\s+/g, "") : "";
  return !!hour && (HOURS[hour] ?? +hour) < 12;
};

/** When a sentence says something happened, in a few words: "2026년 12월 31일", "12월 31일 오후 7:00쯤", "시점 미확인". */
export function timeLabel(candidate: Pick<Candidate, "datetime" | "isApproximateTime" | "approximateTimeText" | "dateSource">) {
  if (!candidate.datetime) return candidate.approximateTimeText ? candidate.approximateTimeText + " (날짜 미확인)" : "시점 미확인";
  const date = new Date(candidate.datetime);
  const midnight = /T00:00:00/.test(candidate.datetime);
  const label = midnight ? dayLabel.format(date) : clockLabel.format(date);
  const open = [candidate.dateSource?.startsWith("year-from") ? "연도" : "", !midnight && halfOpen(candidate.approximateTimeText) ? "오전·오후" : ""].filter(Boolean);
  return label + (candidate.isApproximateTime && !midnight ? "쯤" : "") + (open.length ? ` (${open.join(", ")} 확인 필요)` : "");
}

/** The final consonant of a syllable as its index (ㄴ 4, ㄹ 8, ㅆ 20), or -1. */
const jong = (ch = "") => {
  const code = ch.charCodeAt(0) - 0xac00;
  return code >= 0 && code <= 11171 ? code % 28 : -1;
};
/** "줬", "했", "었": a stem in the past tense. "있어요" and "-겠-" are not. */
const isPast = (ch = "") => jong(ch) === 20 && !"있겠밌".includes(ch);
/** What closes a predicate after its tense: "줬|어요", "했|는데", "이었|지만", "갔|다". "갔|다 오라고" joins the going to a coming back still ahead. */
const CLOSES = /^었?(?:어|습니다|다(?!\s*(?:오|올|온|와|왔|가|갈|간|갔))|죠|지요|네요|거든요|는데|지만|으나|더라|던데|으니|고요?(?![가-힣]))/;
/** Where the first predicate told in the past tense stands ("줬어요", "했는데"), or -1. */
function pastAt(text: string, from = 0) {
  for (let i = from; i < text.length; i++) if (isPast(text[i]) && CLOSES.test(text.slice(i + 1))) return i;
  return -1;
}
/** Where a clause in the present tense turns ("마감인데", "내야 하는데", "있지만"), or -1. */
function presentTurn(text: string) {
  for (let i = 1; i < text.length; i++) {
    if (text[i] === "데" && jong(text[i - 1]) === 4 && !isPast(text[i - 2]) && text.slice(i - 2, i) !== "가운") return i;
    if (text.startsWith("지만", i) && !isPast(text[i - 1])) return i;
  }
  return -1;
}
/** Where a promise, an order or a plan for the day is told, or a day something was set for; or -1. */
const DECIDES = "(?:했|하였|하고|하자|정했|약속|결정|합의|마음)";
function pledgeAt(text: string) {
  const fixed = new RegExp(`겠(?:다|대|답|습|어)|기로\\s*${DECIDES}|잡혔|잡혀|정해졌|정해져|미뤄|연기|변경|바뀌|옮겨|랬`).exec(text);
  let at = fixed ? fixed.index : -1;
  // "준다고", "갚으라고", "만나자고" (not "줬다고", which tells of the past), and "갚을 거라고".
  for (const m of text.matchAll(/([가-힣])(?:(?:다|라|자)(?:고|며|면서)(?![가-힣])|댔)|([가-힣])\s*(?:거|것)(?:라고|래요?)/g)) {
    const said = m[1] ? !isPast(m[1]) : jong(m[2]) === 8;
    if (said && (at < 0 || m.index < at)) at = m.index;
  }
  return at;
}
/**
 * Does what follows the date tell of the day as gone by? A plain past does ("3월 10일까지 월급을 안
 * 줬어요", "3월 10일이 마감이었는데"). After a promise, an order, a plan or a day that was set, only
 * what came of it does ("만나기로 했는데 안 나왔어요"); "갚으라고 했어요" still looks ahead. A clause in
 * the present tense before the first past keeps the day open ("마감인데 아직 못 냈어요").
 */
function goneBy(rest: string) {
  const past = pastAt(rest);
  if (past < 0) return false;
  const turn = presentTurn(rest);
  if (turn >= 0 && turn < past) return false;
  const pledge = pledgeAt(rest.slice(0, past + 1));
  if (pledge < 0) return true;
  for (const then of rest.slice(pledge).matchAll(/는데|지만|으나|더니/g)) {
    const at = pledge + then.index;
    if ((then[0] === "더니" || isPast(rest[at - 1])) && pastAt(rest, at + then[0].length) >= 0) return true;
  }
  return false;
}

/**
 * Does the wording around a date without a year look ahead to it: a deadline ("3월 10일까지"), a day
 * something is set for ("다음 재판은 4월 2일로", "3월 10일에 기일이 잡혔어요"), something someone
 * said they would do that day ("12월 24일에 찾아오겠다고", "3월 10일에 갚을 거라고")? A sentence that
 * tells of the day in the past does not, whatever words it holds.
 */
export function looksAhead(before: string, rest: string) {
  // "오는 3월 10일에" names the coming one outright.
  if (/(?<![가-힣])(?:돌아)?오는\s+$/.test(before)) return true;
  if (goneBy(rest)) return false;
  // "다음 재판은 4월 2일로": not "그 다음 날인 3월 10일에", which tells on.
  if (/(?<!그\s?)다음(?!\s*날|에|부터)[^.!?]{0,10}$/.test(before)) return true;
  if (/^\s*(?:까지|이전|전까지|안에|안으로|내로)/.test(rest)) return true;
  // A day something was set for or moved to.
  if (/^\s*(?:으로|로)\s*(?:잡혔|잡혀|정해졌|정해져|미뤄|연기|변경|바뀌|옮겨)/.test(rest)) return true;
  if (/(?:기일|일정|약속|재판|조사|상담|면담|조정|심리|변론|예약)(?:이|가|은|는|도)?\s*(?:잡혔|잡혀|정해졌|정해져|있어요|있습니다|있대요|있는데|있어서|있다고|있거든요)/.test(rest)) return true;
  if (/기일|기한|마감|만기|예정/.test(rest)) return true;
  // What someone said they would do: "찾아오겠다고", "만나기로 했어요", and a verb in ㄹ before 거 or
  // a closing 게 ("갚을 거라고", "갈게요"; not "알게 됐어요"). With its own subject between ("3월 10일에
  // 김민수가 …겠다고 했어요") the day is when it was said, and that is told of the past.
  const vow = new RegExp(`겠다(?:고|며|면서|는)|겠대|겠답|기로\\s*${DECIDES}`).exec(rest);
  const will = /([가-힣])\s*(?:(?:거|것)(?:라고|래요?|예요|에요|이에요|입니다)|게요?(?=[~\s]*$|\s*(?:라고|하고)))/.exec(rest);
  const said = vow ?? (will && jong(will[1]) === 8 ? will : null);
  return !!said && !/(?<![가-힣])(?!제가|내가|저희가|우리가)[가-힣A-Za-z]{2,10}(?:이|가|께서)\s/.test(rest.slice(0, said.index));
}

function validDay(year: number, month: number, day: number): Day | null {
  const value = new Date(Date.UTC(year, month - 1, day));
  return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === day
    ? { year, month, day }
    : null;
}

function parseIsoDay(value?: string | null): Day | null | undefined {
  if (!value) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? validDay(+match[1], +match[2], +match[3]) : null;
}

function shift(day: Day, days: number): Day {
  const value = new Date(Date.UTC(day.year, day.month - 1, day.day + days));
  return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate() };
}

/** Monday-based weekday index, matching the order of 월화수목금토일. */
const weekday = (day: Day) => (new Date(Date.UTC(day.year, day.month - 1, day.day)).getUTCDay() + 6) % 7;

const pad = (value: number) => String(value).padStart(2, "0");

/**
 * "3일 전", "이틀 전", "일주일 전": the days counted from the day it is told. Counted from another day
 * ("생일 3일 전"), or onward in a story ("3일 뒤에 다시 찾아왔어요"), they name no day by themselves.
 */
function countedBack(text: string) {
  const digits = DAYS_AGO.exec(text);
  const words = digits ? null : COUNTED_AGO.exec(text);
  const found = digits ?? words;
  if (!found || FROM_ANOTHER_DAY.test(text.slice(0, found.index))) return null;
  const back = !digits || digits[3] === "전";
  if (!back && goneBy(text.slice(found.index + found[0].length).split(/[.!?\n]/)[0])) return null;
  const count = digits ? +digits[1] * (digits[2] === "일" ? 1 : 7) : COUNTED_DAYS[words![1].replace(/\s/g, "")];
  return { days: back ? -count : count, raw: found[0] };
}

export function parseDate(text: string, reference?: string | null, contextYear?: number | null): ParsedDate {
  const clock = CLOCK.exec(text);
  const result: ParsedDate = {
    datetime: null,
    isApproximateTime: true,
    dateSource: "unspecified",
    approximateTimeText: clock ? clock[0] : null,
  };
  const ref = parseIsoDay(reference);
  if (ref === null) return result;

  let day: Day | null = null;
  let source: DateSource = "unspecified";
  let raw = "";
  const full = FULL.exec(text);
  const yearWord = ref ? YEAR_WORD.exec(text) : null;
  const partial = PARTIAL.exec(text);
  if (full) {
    day = validDay(+full[1], +full[2], +full[3]);
    if (!day) return result;
    source = "explicit";
    raw = full[0];
  } else if (yearWord && ref) {
    day = validDay(ref.year + YEAR_OFFSETS[yearWord[1]], +yearWord[2], +yearWord[3]);
    if (!day) return result;
    source = "relative-to-user-date";
    raw = yearWord[0];
  } else if (partial && (contextYear || ref)) {
    day = validDay(contextYear || ref!.year, +partial[1], +partial[2]);
    if (!day) return result;
    // Without a year, a day well after the reference date was last year's ("11월 12일" told on
    // 1 January), unless the sentence looks ahead to it: a deadline, a hearing, a threat to come.
    if (!contextYear) {
      const ahead = (Date.UTC(day.year, day.month - 1, day.day) - Date.UTC(ref!.year, ref!.month - 1, ref!.day)) / 86400000;
      const before = text.slice(0, partial.index).split(/[.!?\n]/).pop() ?? "";
      const rest = text.slice(partial.index + partial[0].length).split(/[.!?\n]/)[0];
      if (ahead > 31 && !looksAhead(before, rest)) day = validDay(day.year - 1, day.month, day.day) ?? day;
    }
    source = contextYear ? "year-from-context" : "year-from-reference";
    raw = partial[0];
  } else if (ref) {
    const relative = RELATIVE_DAY.exec(text);
    const week = WEEKDAY.exec(text);
    const month = MONTH_WORD.exec(text);
    const ago = countedBack(text);
    if (relative) {
      day = shift(ref, DAY_OFFSETS[relative[0].replace(/\s/g, "")]);
      raw = relative[0];
    } else if (week) {
      day = shift(ref, -weekday(ref) + "월화수목금토일".indexOf(week[2]) + WEEK_OFFSETS[week[1]]);
      raw = week[0];
    } else if (month) {
      const first = new Date(Date.UTC(ref.year, ref.month - 1 + MONTH_OFFSETS[month[1]], 1));
      day = validDay(first.getUTCFullYear(), first.getUTCMonth() + 1, +month[2]);
      if (!day) return result;
      raw = month[0];
    } else if (ago) {
      day = shift(ref, ago.days);
      raw = ago.raw;
    }
    if (day) source = "relative-to-user-date";
  }
  if (!day) {
    // A month or a year alone is kept as the user's wording; the day stays unknown.
    const loose =
      /(?<![\d.])(?:(?:재작년|작년|지난해|올해)\s*)?(?:1[0-2]|[1-9])월(?!\s*\d)(?:\s*(?:초|중순|말|쯤|경))?|지난달|저번\s*달|이번\s*달|재작년|작년|지난해/.exec(text);
    return loose ? { ...result, approximateTimeText: [loose[0], result.approximateTimeText].filter(Boolean).join(" ") } : result;
  }

  let hour = 0;
  let minute = 0;
  let precise = false;
  if (clock) {
    const word = clock[2].replace(/\s+/g, "");
    hour = /^\d+$/.test(word) ? +word : HOURS[word];
    minute = clock[5] ? 30 : +(clock[3] || clock[4] || 0);
    const half = clock[1];
    if ((half === "오전" || half === "오후") && !(hour >= 1 && hour <= 12)) return result;
    // "저녁 7시" is 19:00 and "밤 10시" 22:00; "밤 1시" and "새벽 2시" are the small hours.
    if ((half === "오후" || half === "저녁") && hour < 12) hour += 12;
    if (half === "밤" && hour >= 6 && hour < 12) hour += 12;
    if ((half === "낮" && hour >= 1 && hour <= 6) || (half === "점심" && hour >= 1 && hour <= 3)) hour += 12;
    if ((half === "오전" || half === "새벽") && hour === 12) hour = 0;
    // Midnight closes the night it is told with: the last minute of that day, not its noon.
    if ((half === "밤" || half === "저녁") && hour === 12) [hour, minute] = [23, 59];
    if (hour > 23 || minute > 59) return result;
    // "어젯밤 1시", "간밤 새벽 2시": the night began the day before, its small hours are of the next day.
    if (/젯밤|간밤|지난\s?밤/.test(raw) && hour < 6) day = shift(day, 1);
    precise = Boolean(clock[3] || clock[4] || clock[5]);
  }
  const inferredYear = source === "year-from-context" || source === "year-from-reference";
  // "어젯밤 11시": the night is already named by the day.
  const clockText = clock && (clock[1] && raw.endsWith(clock[1]) ? clock[0].slice(clock[1].length).trim() : clock[0]);
  return {
    datetime: `${day.year}-${pad(day.month)}-${pad(day.day)}T${pad(hour)}:${pad(minute)}:00+09:00`,
    isApproximateTime: !precise || inferredYear,
    dateSource: source,
    approximateTimeText:
      raw + (clockText ? " " + clockText : "") + (inferredYear ? " · 기준일/문맥으로 연도 확인 필요" : ""),
    year: day.year,
  };
}

const minuteOf = (datetime: string | null | undefined) => {
  const [hour, minute] = clockTime(datetime).slice(11).split(":").map(Number);
  return hour * 60 + minute;
};
/**
 * The hour a few words give to the day of a stored time ("저녁 7시쯤"). A time that holds an hour already is changed
 * only by words that say so: under its name ("시간은 저녁 8시예요", `named`), in place of the hour there ("7시가 아니라
 * 8시였어요", `wrong` being "7시"), or with the half of the day it was told without ("오후 3시였어요" of "3시"). Told
 * without its half, the new hour is the one near the old. Null when the words name no hour or change nothing.
 */
export function withHour(at: string, words: string, wrong: string | null, named: boolean): ParsedDate | null {
  const on = (text: string) => parseDate(`${dayText(at)} ${text}`);
  const read = on(words);
  if (!hourText(read.datetime)) return null;
  if (!hourText(at)) return read;
  const had = minuteOf(at), now = minuteOf(read.datetime), taken = wrong ? on(wrong).datetime : null, whole = !halfOpen(words) && now !== 720;
  const same = (minute: number) => minute % 720 === had % 720;
  if (!named && !(hourText(taken) && same(minuteOf(taken))) && !(whole && now !== had && same(now))) return null;
  if (whole) return read;
  const near = [now % 720, (now % 720) + 720].find((minute) => Math.abs(minute - had) <= 360);
  return near === undefined ? null
    : { ...read, datetime: `${calendarDay(at)}T${pad(Math.floor(near / 60))}:${pad(near % 60)}:00+09:00`, approximateTimeText: null };
}
