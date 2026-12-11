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
  /(?:(오전|오후)\s*|(?<![가-힣0-9])|(?<!\d)(?=\d))(\d{1,2}|열\s*한|열\s*두|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*(?::\s*(\d{2})|시(?!간|작)(?:\s*(?:(\d{1,2})\s*분|(반)))?)/;
const FULL = /(20\d{2})[년./-]\s*(\d{1,2})[월./-]\s*(\d{1,2})일?/;
const PARTIAL = /(?<!\d)(\d{1,2})월\s*(\d{1,2})일/;
const YEAR_WORD = /(재작년|작년|지난해|올해|금년|내년)\s*(\d{1,2})월\s*(\d{1,2})일/;
const MONTH_WORD = /(지난|저번|이번|다음)\s*달\s*(\d{1,2})일/;
const RELATIVE_DAY = /그끄저께|그저께|엊그제|그제|어제|오늘|내일|모레|글피/;
const DAYS_AGO = /(\d{1,3})\s*(일|주|주일)\s*(전|뒤|후)(?!\s*부터)/;
/** Days, weeks and months counted in words: "이틀 전", "사흘 뒤", "열흘 전", "일주일 전", "두 주 전", "한 달 전", "3개월 전". */
const COUNTED_AGO =
  /(?<![가-힣])(하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘|일주일|한\s*주|두\s*주|세\s*주|네\s*주|한\s*달|두\s*달|세\s*달|석\s*달|네\s*달|넉\s*달|\d{1,2}\s*(?:달|개월))\s*(전|뒤|후)(?!\s*부터)/;
const COUNTED_DAYS: Record<string, number> = {
  하루: 1, 이틀: 2, 사흘: 3, 나흘: 4, 닷새: 5, 엿새: 6, 이레: 7, 여드레: 8, 아흐레: 9, 열흘: 10, 일주일: 7, 한주: 7, 두주: 14, 세주: 21, 네주: 28,
};
const COUNTED_MONTHS: Record<string, number> = { 한달: 1, 두달: 2, 세달: 3, 석달: 3, 네달: 4, 넉달: 4 };
/** A part of the day said instead of 오전 or 오후, right before the hour: "저녁 7시", "밤 11시", "새벽 2시", "낮 2시". */
const PART_OF_DAY = /(새벽|아침|낮|점심|저녁|밤)\s*(?:에\s*)?$/;
const WEEKDAY = /(지지난|지난|저번|이번|다음)\s*주\s*([월화수목금토일])요일/;

const DAY_OFFSETS: Record<string, number> = {
  그끄저께: -3, 그저께: -2, 엊그제: -2, 그제: -2, 어제: -1, 오늘: 0, 내일: 1, 모레: 2, 글피: 3,
};
const YEAR_OFFSETS: Record<string, number> = { 재작년: -2, 작년: -1, 지난해: -1, 올해: 0, 금년: 0, 내년: 1 };
const WEEK_OFFSETS: Record<string, number> = { 지지난: -14, 지난: -7, 저번: -7, 이번: 0, 다음: 7 };
const MONTH_OFFSETS: Record<string, number> = { 지난: -1, 저번: -1, 이번: 0, 다음: 1 };

type Day = { year: number; month: number; day: number };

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
    source = contextYear ? "year-from-context" : "year-from-reference";
    raw = partial[0];
  } else if (ref) {
    const relative = RELATIVE_DAY.exec(text);
    const week = WEEKDAY.exec(text);
    const month = MONTH_WORD.exec(text);
    const ago = DAYS_AGO.exec(text);
    const counted = COUNTED_AGO.exec(text);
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
    } else if (counted) {
      const word = counted[1].replace(/\s+/g, "");
      const sign = counted[2] === "전" ? -1 : 1;
      const months = COUNTED_MONTHS[word] ?? (/^\d+(?:달|개월)$/.test(word) ? parseInt(word, 10) : 0);
      if (months) {
        // The same day of the month, or the month's last day when it has no such day ("3월 31일" less a month).
        const first = new Date(Date.UTC(ref.year, ref.month - 1 + sign * months, 1));
        const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
        day = validDay(first.getUTCFullYear(), first.getUTCMonth() + 1, Math.min(ref.day, last));
      } else day = shift(ref, sign * COUNTED_DAYS[word]);
      raw = counted[0];
    }
    if (day) source = "relative-to-user-date";
  }
  if (!day) return result;

  let hour = 0;
  let minute = 0;
  let precise = false;
  const part = clock && !clock[1] ? PART_OF_DAY.exec(text.slice(0, clock.index))?.[1] : undefined;
  if (clock) {
    const word = clock[2].replace(/\s+/g, "");
    hour = /^\d+$/.test(word) ? +word : HOURS[word];
    minute = clock[5] ? 30 : +(clock[3] || clock[4] || 0);
    if (clock[1] && !(hour >= 1 && hour <= 12)) return result;
    if (clock[1] === "오후" && hour < 12) hour += 12;
    if (clock[1] === "오전" && hour === 12) hour = 0;
    // "저녁 7시" is 19:00, "밤 11시" 23:00 but "밤 1시" 1:00, "낮 2시" 14:00, "새벽 12시" midnight.
    if (part && hour >= 1 && hour <= 12) {
      if ((part === "저녁" && hour < 12) || (part === "밤" && hour >= 6 && hour < 12) || ((part === "낮" || part === "점심") && hour <= 6)) hour += 12;
      else if ((part === "새벽" || part === "밤") && hour === 12) hour = 0;
    }
    if (hour > 23 || minute > 59) return result;
    precise = Boolean(clock[3] || clock[4] || clock[5]);
  }
  const inferredYear = source === "year-from-context" || source === "year-from-reference";
  return {
    datetime: `${day.year}-${pad(day.month)}-${pad(day.day)}T${pad(hour)}:${pad(minute)}:00+09:00`,
    isApproximateTime: !precise || inferredYear,
    dateSource: source,
    approximateTimeText:
      raw + (clock ? " " + (part ? part + " " : "") + clock[0] : "") + (inferredYear ? " · 기준일/문맥으로 연도 확인 필요" : ""),
    year: day.year,
  };
}

/**
 * A date picked on a calendar, as the user would have typed it: "2025년 7월 20일", with the time when one was
 * picked ("2025년 7월 20일 오후 3시 30분"). `answer` ends it as a reply to "when was it?". parseDate reads the
 * result back as an explicit date, so a picked date is recorded exactly.
 */
export function pickedDateText(date: string, time = "", answer = false) {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!day) return "";
  let text = `${+day[1]}년 ${+day[2]}월 ${+day[3]}일`;
  const clock = /^(\d{2}):(\d{2})$/.exec(time);
  if (clock) {
    const hour = +clock[1], minute = +clock[2];
    text += ` ${hour < 12 ? "오전" : "오후"} ${hour % 12 || 12}시` + (minute ? ` ${minute}분` : "");
  }
  // 시 ends in a vowel and takes 였어요; 일 and 분 end in a consonant and take 이었어요.
  return answer ? text + (text.endsWith("시") ? "였어요" : "이었어요") : text;
}
