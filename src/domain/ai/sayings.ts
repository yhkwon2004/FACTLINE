/**
 * A quotation of several sentences, read one at a time: 이서연이 "박지훈이 저를 밀쳤어요. 너무 아파요"라고 했어요 tells what 박지훈 did, as 이서연 has it, and then that
 * it hurts. Read all at once, only the last of them would be told. Each is put back into the sentence that says who said it, as a quotation of one, and
 * every word of it still knows where it stands in what was written.
 */
import { finalOf } from "./hangul";
import type { Mention } from "./mentions";
import type { Told } from "./parties";
import { splitSentences, type Eojeol } from "./text";

/** `at`: where a character of the words stands in the sentence; `last`: the one the sentence ends with, which tells what the whole of it does. */
export type Saying = { text: string; at: number[]; last: boolean };

const SHUT: Record<string, string> = { "“": "”", "‘": "’", "「": "」", "『": "』", '"': '"', "'": "'" };
/** 라고 했어요, 하며 울었어요, 고 말했어요: by which someone says what stands before it. */
const SAID_BY = /^\s*(?:이?라(?:고|며|면서|는|던|네)|하(?:고|며|면서|는|던|더니|자|시|셨|길래)|(?:고|며|면서|는)(?=\s)|소리|외치|외쳤|물었|말했|말하|했|울|대답|답했|따졌|신고|털어놓|얘기|이야기)/;
/** 맞았다고 해요, 때렸다고 합니다: told on by whoever is quoted, and so as they would have said it themselves (맞았어요). */
const TOLD_ON = /다고\s(?:해요|합니다|하네요|하더라고요|하더군요|그래요|그러네요|그럽니다|하던데요|했어요|했습니다)$/;

/** Where 다고 해요 begins after what was done: 맞았|다고 해요. Not 때린다고 해요, 온다고 합니다. */
const toldOnAt = (said: string) => { const at = TOLD_ON.exec(said)?.index ?? -1; return at > 0 && finalOf(said[at - 1]) === "ㅆ" ? at : -1; };
/** The sayings of a sentence that quotes more than one, or one that is told on (“맞았다고 해요”라고 하셨어요); null for any other sentence. */
export function sayingsIn(sentence: string): Saying[] | null {
  for (let open = 0; open < sentence.length; open++) {
    const shut = SHUT[sentence[open]];
    if (!shut || (/["']/.test(sentence[open]) && open > 0 && !/[\s(,.…:]/.test(sentence[open - 1]))) continue;
    const close = sentence.indexOf(shut, open + 1);
    if (close < 0) return null;
    const inner = sentence.slice(open + 1, close);
    if (!SAID_BY.test(sentence.slice(close + 1)) || inner.length < 6) { open = close; continue; }
    const parts = splitSentences(inner, Infinity, false);
    if (parts.length < 2 && toldOnAt(inner.replace(/[.!…\s]+$/, "")) < 0) return null;
    return parts.map((part, k) => {
      const text: string[] = [], at: number[] = [], put = (from: number, to: number) => { for (let p = from; p < to; p++) { text.push(sentence[p]); at.push(p); } };
      put(0, open + 1);
      const from = open + 1 + part.start, said = part.text.replace(/[.…\s]+$/, ""), told = toldOnAt(said);
      put(from, from + (told > 0 ? told : said.length));
      if (told > 0) for (const [letter, where] of [["어", told], ["요", said.length - 1]] as const) { text.push(letter); at.push(from + where); }
      put(close, sentence.length);
      return { text: text.join(""), at, last: k === parts.length - 1 };
    });
  }
  return null;
}

/** What was read of a saying, with everything put back where it stands in the sentence: `written` are its words before they were told. */
export function putBack(told: Told, written: Eojeol[], mentions: Mention[], at: number[]): void {
  const moved = new Set<object>();
  const move = (one: { start: number; end: number } | undefined | null) => {
    if (!one || typeof one !== "object" || moved.has(one) || typeof one.start !== "number" || typeof one.end !== "number") return;
    moved.add(one);
    one.start = at[one.start] ?? one.start;
    one.end = (at[one.end - 1] ?? one.end - 1) + 1;
  };
  written.forEach(move);
  told.tokens.forEach(move);
  mentions.forEach(move);
  const people = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(people);
    else if (value instanceof Set) value.forEach(people);
    else if (value && typeof value === "object" && "part" in value && "start" in value) {
      const one = value as unknown as { start: number; end: number; mention?: Mention; same?: unknown; beside?: unknown };
      if (moved.has(one)) return;
      move(one); move(one.mention); people(one.same); people(one.beside);
    }
  };
  for (const frame of told.frames) Object.values(frame).forEach(people);
  people(told.people);
}
