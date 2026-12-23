/**
 * Questions answered by calculation rather than by the model.
 *
 * A language model this small cannot be trusted to count days or add amounts,
 * so those questions are computed here and the finished sentence is handed to
 * the model as context. The model decides whether to say it; the numbers are
 * never its own.
 */
import { parseDate } from "../dates";
import { parseWon } from "../grounding";
import { AMOUNT_SOURCE } from "../relations";

export type ToolKind = "today" | "after" | "since" | "until" | "multiply" | "add" | "subtract";
export type ToolResult = { kind: ToolKind; sentence: string };

type Day = { year: number; month: number; day: number };

const WEEKDAYS = "일월화수목금토";
const utc = (day: Day) => Date.UTC(day.year, day.month - 1, day.day);
const fromUtc = (time: number): Day => {
  const value = new Date(time);
  return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1, day: value.getUTCDate() };
};
const DAY_MS = 86_400_000;

export function parseDay(iso: string): Day | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return null;
  const day = { year: +match[1], month: +match[2], day: +match[3] };
  const check = fromUtc(utc(day));
  return check.month === day.month && check.day === day.day ? day : null;
}

/** "2026년 12월 1일 화요일" */
export const dayLabel = (day: Day) => `${day.year}년 ${day.month}월 ${day.day}일 ${WEEKDAYS[new Date(utc(day)).getUTCDay()]}요일`;
/** "2026년 12월 1일" */
export const dateLabel = (day: Day) => `${day.year}년 ${day.month}월 ${day.day}일`;

export const addDays = (day: Day, days: number) => fromUtc(utc(day) + days * DAY_MS);

/** The same day of a later month, or that month's last day when it has no such day (1월 31일 + 1개월 → 2월 28일). */
export function addMonths(day: Day, months: number): Day {
  const first = new Date(Date.UTC(day.year, day.month - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return { year: first.getUTCFullYear(), month: first.getUTCMonth() + 1, day: Math.min(day.day, last) };
}

export const daysBetween = (from: Day, to: Day) => Math.round((utc(to) - utc(from)) / DAY_MS);

/** 1,500,000 → "150만 원", 35,000 → "3만 5천 원", 1,234 → "1,234원" */
export function formatWon(value: number) {
  const amount = Math.round(Math.abs(value));
  const eok = Math.floor(amount / 1e8);
  const man = Math.floor((amount % 1e8) / 1e4);
  const rest = amount % 1e4;
  const parts: string[] = [];
  if (eok) parts.push(eok.toLocaleString("en-US") + "억");
  if (man) parts.push(man.toLocaleString("en-US") + "만");
  if (rest) parts.push(rest % 1000 === 0 ? rest / 1000 + "천" : rest.toLocaleString("en-US"));
  if (!parts.length) return "0원";
  const text = parts.join(" ");
  return /[억만천]$/.test(text) ? text + " 원" : text + "원";
}

const AMOUNTS = new RegExp(AMOUNT_SOURCE, "g");
/** Amounts in the order they are written, repeats included. */
export function amountsInOrder(text: string) {
  const found: number[] = [];
  for (const match of text.matchAll(AMOUNTS)) {
    const value = parseWon(match[0]);
    if (value !== null && value > 0) found.push(value);
  }
  return found;
}

const SPAN = /(\d{1,3})\s*(일|주|개월|달|년)\s*(?:뒤|후|이후|지나면)/;
const COUNT = /(\d{1,4})\s*(번|달|개월|회|명|개|일|주|년|차례|건)(?![가-힣]*\s*(?:뒤|후|전))/;
const TODAY = /(?:오늘|지금).{0,8}(?:며칠|날짜|요일|몇\s*월)|오늘이?\s*(?:무슨|어떤)\s*날/;
const HAS_DATE = /\d{1,2}\s*월\s*\d{1,2}\s*일|20\d{2}[년./-]|어제|그저께|그제|지난\s*달|저번\s*달|지난\s*주|저번\s*주|작년|재작년/;
const SINCE = /(?:부터|에서|이후로?)\s*(?:오늘까지\s*)?(?:며칠|얼마나|몇\s*일)|(?:며칠|얼마나|몇\s*일)\s*(?:전|지났|됐|흘렀)/;
const UNTIL = /까지\s*(?:며칠|얼마나|몇\s*일)/;
const ASKS_AMOUNT = /얼마|합계|총액|모두|합쳐|남았|남아|남은/;

const UNIT_LABEL: Record<string, string> = { 일: "일", 주: "주", 개월: "개월", 달: "개월", 년: "년" };

function shiftBy(day: Day, n: number, unit: string) {
  if (unit === "일") return addDays(day, n);
  if (unit === "주") return addDays(day, n * 7);
  if (unit === "년") return addMonths(day, n * 12);
  return addMonths(day, n);
}

/** (이)면 after a counter: "5번이면", "3회면". */
const ifParticle = (word: string) => (/[번달월명일건]$/.test(word) ? "이면" : "면");

/**
 * Answer a question about dates or amounts, or return null when the message is
 * not one. `referenceDate` is today as YYYY-MM-DD.
 */
export function runTool(message: string, referenceDate: string): ToolResult | null {
  const today = parseDay(referenceDate);
  if (!today || message.length > 120) return null;
  const text = message.trim();

  // --- Amounts ---------------------------------------------------------------
  const amounts = amountsInOrder(text);
  if (amounts.length && ASKS_AMOUNT.test(text)) {
    if (amounts.length >= 2 && /빼|제하|중에|남았|남아|남은/.test(text)) {
      const [a, b] = amounts;
      const sentence = a >= b
        ? `${formatWon(a)}에서 ${formatWon(b)}을 빼면 ${formatWon(a - b)}이에요.`
        : `${formatWon(a)}에서 ${formatWon(b)}을 빼면 ${formatWon(b - a)}이 모자라요.`;
      return { kind: "subtract", sentence };
    }
    if (amounts.length >= 2 && /더하|합치|합하|합쳐|합계|총액/.test(text)) {
      const total = amounts.reduce((sum, value) => sum + value, 0);
      const listed = amounts.map(formatWon);
      const sentence = amounts.length === 2
        ? `${listed[0]}과 ${listed[1]}을 더하면 ${formatWon(total)}이에요.`
        : `${listed.join(", ")}을 모두 더하면 ${formatWon(total)}이에요.`;
      return { kind: "add", sentence };
    }
    const times = /곱하기\s*(\d{1,4})/.exec(text);
    const count = COUNT.exec(text.replace(AMOUNTS, " "));
    if (amounts.length === 1 && (times || count)) {
      const n = +(times?.[1] ?? count![1]);
      const unit = times ? "번" : count![2] === "달" ? "개월" : count![2];
      if (n >= 1 && n <= 9999) {
        const counted = `${n}${unit}`;
        return { kind: "multiply", sentence: `${formatWon(amounts[0])}씩 ${counted}${ifParticle(counted)} 모두 ${formatWon(amounts[0] * n)}이에요.` };
      }
    }
  }

  // --- Dates -----------------------------------------------------------------
  const span = SPAN.exec(text);
  if (span) {
    const n = +span[1];
    const before = text.slice(0, span.index);
    const base = HAS_DATE.test(before) ? parseDay(parseDate(before, referenceDate, null, { deadlines: true }).datetime ?? "") : null;
    const from = base ?? today;
    const result = shiftBy(from, n, span[2]);
    const start = base ? dateLabel(base) : "오늘";
    return { kind: "after", sentence: `${start}부터 ${n}${UNIT_LABEL[span[2]]} 뒤는 ${dayLabel(result)}이에요.` };
  }
  if (HAS_DATE.test(text) && (UNTIL.test(text) || SINCE.test(text))) {
    const day = parseDay(parseDate(text.replace(/오늘/g, " "), referenceDate, null, { deadlines: true }).datetime ?? "");
    if (day) {
      const gap = daysBetween(day, today);
      if (gap === 0) return { kind: "since", sentence: `${dateLabel(day)}은 오늘이에요.` };
      if (gap > 0) return { kind: "since", sentence: `${dateLabel(day)}부터 오늘까지 ${gap}일이 지났어요.` };
      return { kind: "until", sentence: `오늘부터 ${dateLabel(day)}까지 ${-gap}일 남았어요.` };
    }
  }
  if (TODAY.test(text)) return { kind: "today", sentence: `오늘은 ${dayLabel(today)}이에요.` };
  return null;
}
