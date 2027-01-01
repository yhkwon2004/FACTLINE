/**
 * Conservative Korean date and time parsing.
 *
 * A date is only produced when the wording anchors it: an explicit calendar
 * date, a month and day with a year taken from context, or an expression
 * relative to the date the user supplied. A bare clock time never becomes a
 * date. Inferred years stay marked as approximate.
 */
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
const RELATIVE_DAY = /그끄저께|그저께|엊그제|그제|어제|오늘|내일|모레|글피/;
const DAYS_AGO = /(\d{1,3})\s*(일|주|주일)\s*(전|뒤|후)(?!\s*부터)/;
const WEEKDAY = /(지지난|지난|저번|이번|다음)\s*주\s*([월화수목금토일])요일/;

const DAY_OFFSETS: Record<string, number> = {
  그끄저께: -3, 그저께: -2, 엊그제: -2, 그제: -2, 어제: -1, 오늘: 0, 내일: 1, 모레: 2, 글피: 3,
};
const YEAR_OFFSETS: Record<string, number> = { 재작년: -2, 작년: -1, 지난해: -1, 올해: 0, 금년: 0, 내년: 1 };
const WEEK_OFFSETS: Record<string, number> = { 지지난: -14, 지난: -7, 저번: -7, 이번: 0, 다음: 7 };
const MONTH_OFFSETS: Record<string, number> = { 지난: -1, 저번: -1, 이번: 0, 다음: 1 };

type Day = { year: number; month: number; day: number };

const seoulDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" });
/** The calendar day in Korea of a stored time, however it was written ("…+09:00" or "…Z"). */
export function calendarDay(datetime: string | null | undefined): string | null {
  if (!datetime) return null;
  const at = new Date(datetime);
  return Number.isNaN(at.getTime()) ? null : seoulDay.format(at);
}

/**
 * Does the wording around a date without a year look ahead to it: a deadline ("3월 10일까지"), a day
 * something is set for ("다음 재판은 4월 2일로", "3월 10일에 기일이 잡혔어요"), something someone
 * said they would do that day ("12월 24일에 찾아오겠다고", "3월 10일에 갚을 거라고")?
 */
function looksAhead(before: string, rest: string) {
  // "다음 재판은 4월 2일로", "오는 3월 10일에": not "그 다음 날인 3월 10일에", which tells on.
  if (/(?:(?<!그\s?)다음(?!\s*날|에|부터)[^.!?]{0,10}|(?<![가-힣])(?:돌아)?오는\s+)$/.test(before)) return true;
  if (/^\s*(?:까지|이전|전까지|안에|안으로|내로)/.test(rest)) return true;
  // A day something was set for or moved to.
  if (/^\s*(?:으로|로)\s*(?:잡혔|잡혀|정해졌|정해져|미뤄|연기|변경|바뀌|옮겨)/.test(rest)) return true;
  if (/(?:기일|일정|약속|재판|조사|상담|면담|조정|심리|변론|예약)(?:이|가|은|는|도)?\s*(?:잡혔|잡혀|정해졌|정해져|있어요|있습니다|있대요)/.test(rest)) return true;
  if (/기일|기한|마감|만기|예정/.test(rest)) return true;
  // What someone said they would do: "찾아오겠다고", "만나기로", and a verb in ㄹ before 거 or 게
  // ("갚을 거라고", "갈게요"). With its own subject between ("3월 10일에 김민수가 …겠다고 했어요")
  // the day is when it was said, and that is told of the past.
  const vow = /겠다(?:고|며|면서|는)|겠대|겠답|기로\s/.exec(rest);
  const will = /([가-힣])\s*(?:(?:거|것)(?:라고|래요?|예요|에요|이에요|입니다)|게요?(?=[\s.!?~,]|$))/.exec(rest);
  const said = vow ?? (will && (will[1].charCodeAt(0) - 0xac00) % 28 === 8 ? will : null);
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
    const ago = DAYS_AGO.exec(text);
    if (relative) {
      day = shift(ref, DAY_OFFSETS[relative[0]]);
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
      const unit = ago[2] === "일" ? 1 : 7;
      day = shift(ref, +ago[1] * unit * (ago[3] === "전" ? -1 : 1));
      raw = ago[0];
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
    precise = Boolean(clock[3] || clock[4] || clock[5]);
  }
  const inferredYear = source === "year-from-context" || source === "year-from-reference";
  return {
    datetime: `${day.year}-${pad(day.month)}-${pad(day.day)}T${pad(hour)}:${pad(minute)}:00+09:00`,
    isApproximateTime: !precise || inferredYear,
    dateSource: source,
    approximateTimeText:
      raw + (clock ? " " + clock[0] : "") + (inferredYear ? " · 기준일/문맥으로 연도 확인 필요" : ""),
    year: day.year,
  };
}
