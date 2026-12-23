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
const RELATIVE_DAY = /그끄저께|엊그저께|그저께|엊그제|그제|어저께|어제|어젯밤|엊저녁|간밤|지난밤|오늘|내일|모레|글피/;
/** 어젯밤 11시, 엊저녁 7시: the part of the day is in the word for the day. */
const DAY_WITH_PART = /(?:어젯|간|지난)(밤)\s*$|엊(저녁)\s*$/;
/** 12/3에 만났어요, 12/3 밤 11시, 12/3(수): a month and a day as notes have them; not a fraction (1/2만 갚았어요). */
const SLASHED = /(?<![\d./])(\d{1,2})\s*\/\s*(\d{1,2})(?=에|부터|일|\s*\(?[월화수목금토일]\)|\s+(?:오전|오후|새벽|아침|점심|낮|저녁|밤|\d{1,2}\s*(?:시|:)))|^\s*(\d{1,2})\s*\/\s*(\d{1,2})(?=\s)/;
/** 지난 금요일: the last one before the day the user gave. */
const LAST_WEEKDAY = /(?:지난|저번)\s*([월화수목금토일])요일/;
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
  그끄저께: -3, 그저께: -2, 엊그저께: -2, 엊그제: -2, 그제: -2, 어제: -1, 어저께: -1, 어젯밤: -1, 엊저녁: -1, 간밤: -1, 지난밤: -1, 오늘: 0, 내일: 1, 모레: 2, 글피: 3,
};
const YEAR_OFFSETS: Record<string, number> = { 재작년: -2, 작년: -1, 지난해: -1, 올해: 0, 금년: 0, 내년: 1 };
const WEEK_OFFSETS: Record<string, number> = { 지지난: -14, 지난: -7, 저번: -7, 이번: 0, 다음: 7 };
const MONTH_OFFSETS: Record<string, number> = { 지난: -1, 저번: -1, 이번: 0, 다음: 1 };

// ---- the times a text tells of ------------------------------------------------------------------------------------

/**
 * What a time in a text is to the act it stands with: `at` when it was, `since` when it began (작년부터), `until` a
 * deadline or an end (내일까지), `span` how long it went on (두 달째), `often` how it is repeated (매일, 주말마다).
 */
export type TimeRole = "at" | "since" | "until" | "span" | "often";
export type TimeExpression = { text: string; start: number; end: number; role: TimeRole };

const COUNT = "(?:\\d{1,3}|한두|두세|두어|서너|너댓|대여섯|한|두|세|석|네|넉|다섯|여섯|일곱|여덟|아홉|열|몇|수|반)";
const COUNTED_SPAN =
  `(?:${COUNT}\\s*(?:여\\s*)?(?:년|해|개월|달|주일|주|일|시간|분)(?:\\s*반)?|하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘|보름|몇\\s*날\\s*며칠|며칠|일주일|반나절|반년)(?:\\s*(?:정도|가량|남짓|넘게|이상|가까이))?`;
const WEEKDAY_NAME = "[월화수목금토일]요일";
const SPECIAL_DAY = "(?:설날|설|추석|명절|연휴|크리스마스(?:\\s*이브)?|어린이날|어버이날|생일|결혼기념일|기념일|제삿날|제사|개학|방학|여름방학|겨울방학|봄방학|수능)";
/** 회식 때, 점심시간, 퇴근길, 방과 후, 고등학교 때: a time told by what was going on. */
const OCCASION =
  "(?:(?:회식|야근|근무|수업|체육|미술|음악|점심|저녁|쉬는|조회|종례|자습|회의|면담|상담|통화|식사|퇴근|출근|등교|하교|명절|제사|결혼식|장례식|돌잔치|신혼|연애|군대|유치원|초등학교|중학교|고등학교|대학교|대학|초등학생|중학생|고등학생|대학생|학생|초등|신입|수습|인턴|재직|임신|출산|입원|[초중고]\\s*\\d|(?:(?:초등|중|고등|대)학교\\s*)?\\d\\s*학년)\\s*(?:때|시간|시절|중|도중|직후|초반)|(?:퇴근|출근|방과|수업|회식|이혼|결혼|출산|퇴사|입사|이사|사고|졸업|입학|전학)\\s*(?:직후|후|이후|뒤|전|직전)|(?:퇴근|출근|귀갓|등굣|하굣|밤|새벽)길)";
type TimePiece = { rank: number; pattern: RegExp; role?: TimeRole; meal?: true };
const at = (source: string) => new RegExp(source, "y");
/** The pieces of a time, the coarser first: a piece may be followed by a finer one (작년 · 3월, 어제 · 저녁 · 7시). */
const TIME_PIECES: TimePiece[] = [
  { rank: 9, role: "often", pattern: at("(?:하루|일주일|한\\s*주|한\\s*달|일\\s*년|한\\s*시간)에(?:도)?\\s*(?:" + COUNT + "|수십|수백)\\s*(?:번|차례|통|시간|회)(?:씩|이나|넘게|정도|이상)*") },
  { rank: 0, role: "often", pattern: at("(?:매일매일|매일같이|매일|매번|매주|매달|매년|매시간|날마다|맨날|수시로|종종|가끔씩|가끔|자주|항상|툭하면|허구한\\s*날|시도\\s*때도\\s*없이|틈만\\s*나면)") },
  { rank: 3, pattern: at("(?:19|20)\\d{2}\\s*[./-]\\s*\\d{1,2}\\s*[./-]\\s*\\d{1,2}(?!\\d)\\.?(?:\\s*일)?") },
  { rank: 1, pattern: at("(?:(?:19|20)\\d{2}|\\d{2})\\s*년도?(?!\\s*(?:전|뒤|후|째|동안|간|만|넘))") },
  { rank: 1, pattern: at("(?:재재작년|재작년|작년|지난\\s*해|올해|금년|내년|후년|그\\s*해|이듬해)(?:\\s*(?:초반|초|말|상반기|하반기|연말|연초)(?![가-힣]*[을를이가]))?") },
  { rank: 2, pattern: at("(?:지난\\s*)?\\d{1,2}\\s*월(?:달)?(?!\\s*\\d{1,2}\\s*일)(?:\\s*(?:초순|중순|하순|초|말)(?![가-힣]*[을를이가]))?") },
  { rank: 3, pattern: at("(?:지난\\s*)?\\d{1,2}\\s*월\\s*\\d{1,2}\\s*일(?!\\s*(?:간|동안|째))(?:\\s*\\(?[월화수목금토일]\\))?") },
  { rank: 3, pattern: at("\\d{1,2}\\s*/\\s*\\d{1,2}(?![\\d/])(?=\\s|에|부터|까지|$|\\()(?:\\s*\\(?[월화수목금토일]\\))?") },
  { rank: 2, pattern: at("(?:지지난|지난|저번|이번|다음|다다음|그)\\s*(?:달|학기)(?:\\s*(?:초|중순|말)(?![가-힣]*[을를이가]))?") },
  { rank: 2, pattern: at("(?:지난|올|이번|그해)?\\s*(?:봄|여름|가을|겨울)(?:\\s*방학)?(?:\\s*때)?(?![가-힣]*(?:옷|비|이불|방))") },
  { rank: 2, pattern: at(`(?:지난|이번|다음|올)?\\s*${SPECIAL_DAY}(?:\\s*(?:때|날|당일|연휴|전날|다음\\s*날))?`) },
  { rank: 3, pattern: at(`(?:지지난|지난|저번|이번|다음|다다음)\\s*주(?:\\s*주말)?(?:\\s*${WEEKDAY_NAME}(?:날)?)?(?:\\s*초|\\s*중)?(?!말)`) },
  { rank: 3, pattern: at(`(?:지난|저번|이번|다음)?\\s*(?:${WEEKDAY_NAME}(?:날)?|주말|평일)`) },
  { rank: 3, pattern: at("\\d{1,2}\\s*일(?!\\s*(?:간|동안|째|전|뒤|후|정도|가량|이상|이나|밖에|씩|만))(?=\\s|에|부터|까지|날|$|[,.])") },
  { rank: 3, pattern: at("(?:그끄저께|엊그저께|그저께|엊그제|그제|어저께|어제|오늘|내일|모레|글피|다음\\s*날|이튿날|그날|그\\s*날|당일|전날|며칟날|어느\\s*날|하루는)") },
  { rank: 4, pattern: at("(?:어젯밤|엊저녁|간밤|지난밤|오늘밤)(?:\\s*(?:일찍|늦게))?") },
  { rank: 1, pattern: at(`(?:${COUNT}\\s*년(?:\\s*반)?)\\s*(?:정도\\s*|쯤\\s*)?(?:전|뒤|후)(?!체|화|부(?!터)|자)`) },
  { rank: 3, pattern: at(`${COUNTED_SPAN}\\s*(?:쯤\\s*)?(?:전|뒤|후)(?!체|화|부(?!터)|자)`) },
  { rank: 3, pattern: at("(?:(?:얼마|조금|좀|한참|오래|방금)\\s*전|아까|방금|최근|요즘|요새|근래|예전|옛날|그때|그\\s*때|그\\s*당시|당시|얼마\\s*뒤|이맘때|월말|월초|연말|연초|학기\\s*초|학기\\s*말)(?![가-힣]*의)") },
  { rank: 4.5, pattern: at(OCCASION) },
  { rank: 4, meal: true, pattern: at("(?:이른\\s*|늦은\\s*)?(?:한밤중|한밤|대낮|초저녁|새벽녘|해\\s*질\\s*녘|새벽|아침|오전|점심|낮(?!은|고|게|지|아|추|춰|았)|오후|저녁|밤(?!새))(?:\\s*(?:일찍|늦게))?") },
  { rank: 5, pattern: at("(?:\\d{1,2}|열\\s*한|열\\s*두|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*시(?!간|작|절|댁|어머|아버|누이|부모|청|장|내|험|비|도|집|민)(?:\\s*(?:\\d{1,2}\\s*분|반))?") },
  { rank: 5, pattern: at("\\d{1,2}:\\d{2}(?!\\d)") },
  { rank: 5, pattern: at("(?:자정|정오)") },
];
/** 일주일 안에, 사흘 이내로: a length that is a deadline. */
const WITHIN = at(`${COUNTED_SPAN}\\s*(?:안에|안으로|이내(?:에|로)?)`);
const SPAN_PIECE = at(`${COUNTED_SPAN}\\s*(?:째|동안|내내|간(?![가-힣]*[을를이가])|만에|넘게|이상|가까이)|(?:몇\\s*(?:년|달|개월|주|일|시간)|오랫동안|오래|한동안|하루\\s*종일|온종일|종일|밤새|밤새도록|밤새\\s*내내)(?:째|\\s*동안|\\s*내내)?`);
/** 두 달 밀렸어요, 3년 만났어요: how long, with nothing after it to say so. */
const BARE_SPAN = at(`${COUNTED_SPAN}(?=\\s)`);
const NOT_A_SPAN = /^\s*(?:치|분|짜리|월세|월급|급여|임금|임대료|휴가|뒤|후|전|만(?![나났난])|병가|정직|감봉|계약|할부|약정|월치|이자|벌금|선고|형)/;
const ABOUT = /^(?:\s*(?:쯤|경|무렵|즈음|정도|께))?/;
const JOINT = /^(?:\s*|날\s*|의\s*|에\s*|,\s*)/;
const TIME_START = /[가-힣0-9]/;

const ROLE_AFTER: Array<[TimeRole, RegExp]> = [
  ["until", /^(?:에)?\s*(?:까지|이내|안으로|안에|전까지)/],
  ["since", /^(?:에)?(?:서)?부터|^\s*(?:이후로|이후부터|이래로?|뒤로|후로)|^(?:이후|\s+이후)(?=\s|$|에|로|,)/],
  ["often", /^(?:에)?마다|^\s*때마다/],
  ["span", /^\s*(?:동안|내내)/],
];

/** 아침을, 저녁 먹고, 점심 사 달라: the meal, not the time of day. */
const MEAL_AFTER = /^(?:을|은\s*(?:먹|안|못|굶)|도\s*(?:안|못|굶|먹)|밥|\s*(?:밥|식사|먹|사\s|사줘|굶|차려|약속|값|메뉴|준비|거르))/;

/**
 * The times a text tells of, as long as they are written and in order: 지난주 금요일 저녁 8시쯤, 작년 3월부터, 두 달째.
 * A particle that only marks the time (에) is left out; one that gives its part (부터, 까지, 마다, 동안) is kept.
 */
export function timesIn(text: string): TimeExpression[] {
  const found: TimeExpression[] = [];
  const piece = (from: number, above: number) => {
    let best: { end: number; rank: number; role?: TimeRole } | null = null;
    for (const { rank, pattern, role, meal } of TIME_PIECES) {
      if (rank <= above) continue;
      pattern.lastIndex = from;
      const match = pattern.exec(text);
      if (!match || !match[0].trim() || match.index !== from) continue;
      const end = from + match[0].length;
      if (meal && MEAL_AFTER.test(text.slice(end)) && above < 3) continue;
      if (!best || end > best.end) best = { end, rank, role };
    }
    return best;
  };
  /** 밤새, 낮은, 설득, 시월드: a time ends where its word does, or before a particle that a time takes. */
  const closes = (end: number) => {
    const rest = text.slice(end);
    return !/^[가-힣A-Za-z0-9]/.test(rest) ||
      /^(?:에(?!게|너)|날|쯤|경(?![가-힣])|무렵|즈음|정도|께|부터|까지|마다|이후|이래|동안|내내|은\s|는\s|도\s|엔|이나|이었|이에요|이었어요|였|예요|이요|요(?![가-힣])|이라|이고|인데|이던|의\s|이랑\s|하고\s|서부터|만\s|만\s?해도|처럼|보다|로\s|이\s|가\s|을\s|를\s|과\s|와\s|랑\s)/.test(rest);
  };
  for (let i = 0; i < text.length; i++) {
    if (!TIME_START.test(text[i]) || /[가-힣A-Za-z0-9]/.test(text[i - 1] ?? "")) continue;
    SPAN_PIECE.lastIndex = i;
    const span = SPAN_PIECE.exec(text);
    if (span && span.index === i && closes(i + span[0].length)) {
      const end = i + span[0].length;
      found.push({ text: text.slice(i, end), start: i, end, role: "span" });
      i = end - 1;
      continue;
    }
    WITHIN.lastIndex = i;
    const within = WITHIN.exec(text);
    if (within && within.index === i) {
      const end = i + within[0].length;
      found.push({ text: within[0], start: i, end, role: "until" });
      i = end - 1;
      continue;
    }
    let at = piece(i, -1);
    if (!at) {
      BARE_SPAN.lastIndex = i;
      const bare = BARE_SPAN.exec(text);
      if (bare && bare.index === i && !NOT_A_SPAN.test(text.slice(i + bare[0].length))) {
        const end = i + bare[0].length;
        found.push({ text: bare[0], start: i, end, role: "span" });
        i = end - 1;
      }
      continue;
    }
    let role = at.role;
    const start = i;
    let end = at.end;
    // 작년 · 3월, 지난주 금요일 · 저녁 · 8시: as long as the next piece is finer than this one.
    for (;;) {
      const joint = JOINT.exec(text.slice(end))![0];
      const next = piece(end + joint.length, at.rank);
      if (!next) break;
      if (!closes(next.end) && !piece(next.end + (JOINT.exec(text.slice(next.end))?.[0].length ?? 0), next.rank)) break;
      end = next.end;
      role = role ?? next.role;
      at = next;
    }
    if (!closes(end)) continue;
    end += ABOUT.exec(text.slice(end))![0].length;
    const after = text.slice(end);
    for (const [name, pattern] of ROLE_AFTER) {
      const mark = pattern.exec(after);
      if (!mark) continue;
      role = name;
      end += mark[0].length;
      break;
    }
    found.push({ text: text.slice(start, end), start, end, role: role ?? "at" });
    i = end - 1;
  }
  return found;
}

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

/**
 * The time to lay a sentence out with: when it was or began, else how long or how often, else its deadline. A start
 * and an end written side by side are one time (3월 5일부터 3월 9일까지).
 */
export function mainTime(sentence: string): TimeExpression | null {
  const times = timesIn(sentence);
  const index = ["at", "since", "span", "often", "until"].map((role) => times.findIndex((time) => time.role === role));
  const first = [index[0], index[1]].filter((at) => at >= 0).sort((a, b) => a - b)[0] ?? index.find((at) => at >= 0);
  if (first === undefined) return null;
  const time = times[first], next = times[first + 1];
  return time.role === "since" && next?.role === "until" && !sentence.slice(time.end, next.start).trim()
    ? { ...time, text: sentence.slice(time.start, next.end), end: next.end }
    : time;
}

/** 저녁에, 최근에, 그때, 회식 때: a time that leaves the day, the month and the year open. */
const LEAVES_OPEN =
  /^(?:(?:이른|늦은)?\s*(?:한밤중|한밤|대낮|초저녁|새벽녘|해\s*질\s*녘|새벽|아침|오전|점심|낮|오후|저녁|밤)|최근|요즘|요새|근래|예전|옛날|그\s*때|그날|그\s*날|그\s*당시|당시|당일|전날|다음\s*날|이튿날|어느\s*날|하루는|며칟날|아까|방금|주말|평일|[월화수목금토일]요일|얼마|조금|좀|한참|오래|자정|정오|\d{1,2}\s*시|\d{1,2}:|(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*시|그해|그\s*해)/;
/** 작년 3월, 지난 여름, 추석, 2년 전, 고등학교 2학년 때: names a day, a month, a season or a year; not 회식 때. */
const NAMES_WHEN = /[년월달주일]|봄|여름|가을|겨울|설|추석|명절|연휴|크리스마스|생일|기념일|제사|방학|학기|수능|올해|어제|어저께|어젯밤|엊저녁|간밤|오늘|그제|그저께|보름|열흘|사흘|나흘|이틀|하루/;
/** Whether a sentence says when it was, to the season or the year at least. */
export const tellsWhen = (sentence: string) =>
  timesIn(sentence).some((time) => (time.role === "at" || time.role === "since") && !LEAVES_OPEN.test(time.text) && NAMES_WHEN.test(time.text));

/**
 * When what a sentence tells of happened. A deadline in it (내일까지 안 보내면, 3월 5일까지 갚기로) is not that, and is
 * left out unless the caller asks about the date itself (`deadlines`: 3월 5일까지 며칠 남았어요?).
 */
export function parseDate(sentence: string, reference?: string | null, contextYear?: number | null, options: { deadlines?: boolean } = {}): ParsedDate {
  const times = timesIn(sentence);
  const deadlines = options.deadlines ? [] : times.filter((time) => time.role === "until");
  const text = deadlines.reduce((line, time) => line.slice(0, time.start) + " ".repeat(time.end - time.start) + line.slice(time.end), sentence);
  /** A time as long as it is written, from any place in it: 어제 저녁, 작년 3월부터. */
  const asWritten = (index: number) => times.find((time) => time.start <= index && index < time.end)?.text;
  const clock = CLOCK.exec(text);
  const first = times.find((time) => time.role === "at" || time.role === "since") ?? times.find((time) => time.role !== "until") ?? times[0];
  const result: ParsedDate = {
    datetime: null,
    isApproximateTime: true,
    dateSource: "unspecified",
    approximateTimeText: first?.text ?? (clock ? clock[0] : null),
  };
  const ref = parseIsoDay(reference);
  if (ref === null) return result;

  let day: Day | null = null;
  let source: DateSource = "unspecified";
  let raw = "";
  let from = -1;
  const full = FULL.exec(text);
  const yearWord = ref ? YEAR_WORD.exec(text) : null;
  const partial = PARTIAL.exec(text);
  const slashed = full || yearWord || partial ? null : SLASHED.exec(text);
  if (full) {
    day = validDay(+full[1], +full[2], +full[3]);
    if (!day) return result;
    source = "explicit";
    [raw, from] = [full[0], full.index];
  } else if (yearWord && ref) {
    day = validDay(ref.year + YEAR_OFFSETS[yearWord[1]], +yearWord[2], +yearWord[3]);
    if (!day) return result;
    source = "relative-to-user-date";
    [raw, from] = [yearWord[0], yearWord.index];
  } else if (partial && (contextYear || ref)) {
    day = validDay(contextYear || ref!.year, +partial[1], +partial[2]);
    if (!day) return result;
    source = contextYear ? "year-from-context" : "year-from-reference";
    [raw, from] = [partial[0], partial.index];
  } else if (slashed && (contextYear || ref)) {
    day = validDay(contextYear || ref!.year, +(slashed[1] ?? slashed[3]), +(slashed[2] ?? slashed[4]));
    if (!day) return result;
    source = contextYear ? "year-from-context" : "year-from-reference";
    [raw, from] = [slashed[0].trim(), slashed.index + slashed[0].search(/\d/)];
  } else if (ref) {
    const relative = RELATIVE_DAY.exec(text);
    const week = WEEKDAY.exec(text);
    const month = MONTH_WORD.exec(text);
    const ago = DAYS_AGO.exec(text);
    const counted = COUNTED_AGO.exec(text);
    const last = LAST_WEEKDAY.exec(text);
    if (relative) {
      day = shift(ref, DAY_OFFSETS[relative[0]]);
      [raw, from] = [relative[0], relative.index];
    } else if (week) {
      day = shift(ref, -weekday(ref) + "월화수목금토일".indexOf(week[2]) + WEEK_OFFSETS[week[1]]);
      [raw, from] = [week[0], week.index];
    } else if (last) {
      const back = (weekday(ref) - "월화수목금토일".indexOf(last[1]) + 7) % 7 || 7;
      day = shift(ref, -back);
      [raw, from] = [last[0], last.index];
    } else if (month) {
      const first = new Date(Date.UTC(ref.year, ref.month - 1 + MONTH_OFFSETS[month[1]], 1));
      day = validDay(first.getUTCFullYear(), first.getUTCMonth() + 1, +month[2]);
      if (!day) return result;
      [raw, from] = [month[0], month.index];
    } else if (ago) {
      const unit = ago[2] === "일" ? 1 : 7;
      day = shift(ref, +ago[1] * unit * (ago[3] === "전" ? -1 : 1));
      [raw, from] = [ago[0], ago.index];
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
      [raw, from] = [counted[0], counted.index];
    }
    if (day) source = "relative-to-user-date";
  }
  if (!day) return result;

  let hour = 0;
  let minute = 0;
  let precise = false;
  const before = clock && !clock[1] ? text.slice(0, clock.index) : "";
  const joined = DAY_WITH_PART.exec(before);
  const part = PART_OF_DAY.exec(before)?.[1] ?? joined?.[1] ?? joined?.[2];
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
  const written = asWritten(from);
  return {
    datetime: `${day.year}-${pad(day.month)}-${pad(day.day)}T${pad(hour)}:${pad(minute)}:00+09:00`,
    isApproximateTime: !precise || inferredYear,
    dateSource: source,
    approximateTimeText:
      (written && (!clock || written.includes(clock[0].trim())) ? written : raw + (clock ? " " + (part && !joined ? part + " " : "") + clock[0] : "")) +
      (inferredYear ? " · 기준일/문맥으로 연도 확인 필요" : ""),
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
