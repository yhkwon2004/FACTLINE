/**
 * The marks of a statement (statements.ts) matched to the clauses the act reader finds in it, and to whoever may be the subject and the
 * other of each: what the models of src/domain/ai/parties.ts and the encoder of src/domain/ai/whole-text.ts are both taught from.
 */
import { NO_ONE_IN_PARTICULAR, type Frame } from "../src/domain/ai/acts";
import { toldWithForm } from "../src/domain/ai/form-lines";
import { findMentions, namesInText } from "../src/domain/ai/mentions";
import { aboutAtLast, type Choice, type Told } from "../src/domain/ai/parties";
import { splitSentences, tokenize } from "../src/domain/ai/text";
import type { MarkedAct, MarkedText } from "./statements";

export const FIRST = /^(?:나|저|제|내|제가|내가|우리|저희|본인|난|전|날|절)$/;
const plain = (name: string) => name.normalize("NFC").replace(/\s+/g, "").replace(/(?:님|씨)$/, "");
/** Whether two ways of writing someone may be one: 김 과장님 and 과장님, 같은 반 애들 and 애들. */
export function sameOne(a: string, b: string) {
  if (FIRST.test(a.trim()) || FIRST.test(b.trim())) return FIRST.test(a.trim()) && FIRST.test(b.trim());
  const x = plain(a), y = plain(b);
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 2 ? long.includes(short) : long.endsWith(short) || long.startsWith(short);
}
export type Read = { by: string; text: string; sentences: Array<{ start: number; text: string } & Told>; marks: Array<{ act: MarkedAct; start: number; end: number; aside: boolean }>; asides: boolean };
/** `known`: names the text is known to give, as when an encoder has found them in it. */
export function readText(t: MarkedText, known: Iterable<string> = []): Read {
  const sentences = splitSentences(t.text);
  const context = { knownNames: namesInText(sentences.map((s) => s.text), { knownNames: new Set(known) }) };
  const placed = (acts: MarkedAct[], aside: boolean) => {
    let from = 0;
    return acts.map((act) => {
      const start = t.text.indexOf(act.say, from);
      if (start >= 0) from = start + act.say.length;
      return { act, start, end: start + act.say.length, aside };
    });
  };
  const marks = [...placed(t.acts, false), ...placed(t.asides ?? [], true)];
  let lately: "me" | "other" | null = null;
  return {
    by: t.by, text: t.text, marks, asides: !!t.asides,
    sentences: sentences.map((s) => {
      const tokens = tokenize(s.text);
      // As the app reads it: with whoever stands in a sentence of no act, and quoted words told (quoted-words.ts).
      const names = findMentions(s.text, tokens, context), told = toldWithForm(s.text, tokens, names, context, lately);
      lately = aboutAtLast(told) ?? lately;
      return { ...told, start: s.start, text: s.text, names };
    }),
  };
}
export const spanOf = (tokens: ReturnType<typeof tokenize>, frame: Frame, start: number) => ({
  start: start + tokens[frame.nounAt ?? frame.predicate.first].start,
  end: start + tokens[frame.predicate.last].end,
});
/** The mark each frame of a text answers to, by how much they share. */
export function align(read: Read) {
  const pairs: Array<{ s: number; f: number; m: number; shared: number }> = [];
  read.sentences.forEach((sentence, s) => sentence.frames.forEach((frame, f) => {
    // Where a text is marked without the acts inside other clauses, nothing is known of them.
    if (frame.aside && !read.asides) return;
    // 때렸다고 (엄마가 알려 줬어요): the mark on it all is of the telling.
    const ofTelling = !!frame.teller;
    const span = spanOf(sentence.tokens, frame, sentence.start);
    read.marks.forEach((mark, m) => {
      const shared = Math.min(span.end, mark.end) - Math.max(span.start, mark.start);
      if (mark.start >= 0 && shared > 0 && !(ofTelling && !mark.aside)) pairs.push({ s, f, m, shared: shared + (mark.aside === !!frame.aside ? 0.5 : 0) });
    });
  }));
  // The verb of the act stands at its end: a frame that ends with the mark is preferred to one that only touches it.
  pairs.sort((a, b) => b.shared - a.shared);
  const frames = new Map<string, number>(), taken = new Set<number>();
  for (const { s, f, m } of pairs) if (!frames.has(`${s}.${f}`) && !taken.has(m)) { frames.set(`${s}.${f}`, m); taken.add(m); }
  return { frames, missed: read.marks.map((_, m) => m).filter((m) => !taken.has(m) && !read.marks[m].aside), passed: read.marks.map((_, m) => m).filter((m) => !taken.has(m) && read.marks[m].aside) };
}
/** 누군가, 다들, 아무도: marked as someone unknown, whoever the sentence calls so. */
export const inParticular = (text: string | null | undefined) => !!text && !NO_ONE_IN_PARTICULAR.test(text);
const answers = (choice: Choice, name: string | null) =>
  name === null ? choice.kind === "none" : name === "-" ? choice.kind === "thing" : name === "?" ? choice.kind === "unknown" : !!choice.person && (sameOne(choice.person.text, name) || (!!choice.here && sameOne(choice.here.text, name)));
export function goldChoice(choices: Choice[], name: string | null) {
  if (name === "?") {
    const said = choices.findIndex((c) => !!c.here && !inParticular(c.here.text));
    if (said >= 0) return said;
  }
  const exact = choices.findIndex((c) => c.person && name && plain(c.person.text) === plain(name));
  return exact >= 0 ? exact : choices.findIndex((c) => answers(c, name));
}
