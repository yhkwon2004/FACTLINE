/**
 * Writes what the encoder that reads whole texts is taught from (ai/whole_text/train.py): every clause of the marked statements with whoever
 * may be its subject or its other, where the text names each of them, and which of them the marks give.
 *
 *   node --import tsx scripts/whole-text-rows.ts OUT.jsonl [--with=ACTS.json]
 *
 * One text to a line: {"by","text","people":{key:[[from,to],…]},"names":[[from,to],…],"unsure":[…],"clauses":[{"at":[from,to],"aside","kind","looks","subject":{"of":[[key,kind,here],…],"is"},"other":{…}}]}.
 * Every text that has names stands there once more with other names, and most others with names for whoever they call 언니 or 팀장; half of them also
 * with other things and places in them, which teaches only what is no name (whole-text-names.ts).
 * With `--with`, each choice also has the score that model of the act reader gives it, to weigh the two against each other.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { standsApart, type Frame } from "../src/domain/ai/acts";
import { advance, aheadOf, around, askedOf, asideParties, factsOf, factsWith, freshDiscourse, harmTold, looksHarmful, otherChoices, scoresOf, subjectChoices, takeNote, unpack, type Choice, type NetPart } from "../src/domain/ai/parties";
import { findNames } from "../src/domain/ai/mentions";
import { splitSentences } from "../src/domain/ai/text";
import { align, goldChoice, readText } from "./marked-acts";
import { readStatements, type MarkedText } from "./statements";
import { mayBeEither, nameMaker, namesOf, placesOf, renamed, swapped, written, type Named } from "./whole-text-names";

const args = process.argv.slice(2), out = args.find((a) => !a.startsWith("--")), base = args.find((a) => a.startsWith("--with="))?.slice(7);
if (!out) throw new Error("usage: whole-text-rows.ts OUT.jsonl [--with=ACTS.json]");
const model = base ? unpack(JSON.parse(readFileSync(base, "utf8"))) : null;
let count = 0;
/** The clauses of a statement, with where it gives a name, and where the reader takes something for one that the marks do not give. */
function rowOf(t: MarkedText, names: Named[], unsure: string[]) {
  const read = readText(t, names.map(written)), places = placesOf(t.text, names), apart = (from: number, to: number) => !places.some(([a, b]) => a < to && from < b);
  const either = places.filter((place) => mayBeEither(t.text, place)), sure = places.filter((place) => !either.includes(place));
  const doubted = [...either, ...placesOf(t.text, unsure.map((given) => ({ surname: "", given }))), ...read.sentences.flatMap(({ start, text, tokens }) => findNames(text, tokens).map((found): [number, number] => [start + found.start, start + found.end]))].filter(([from, to]) => apart(from, to));

  const { frames } = align(read), discourse = freshDiscourse(read.sentences), asked = askedOf(read.sentences, discourse.cast, read.text), standsAt = new Map(asked.clauses.map(({ id, start, end }) => [id, [start, end]]));
  const clauses: object[] = [];
  read.sentences.forEach((sentence, s) => {
    takeNote(sentence, discourse);
    let before: Frame | null = null;
    sentence.frames.forEach((frame, f) => {
      const m = frames.get(`${s}.${f}`), apart = standsApart(frame);
      discourse.ahead = aheadOf(read.sentences, s, f);
      const facts = factsOf(frame, sentence.tokens, discourse, before), among = around(read.sentences, s, f, discourse);
      if (!apart) before = frame;
      // As the act reader is taught: the story goes on by what the marks say, not by what was read of it.
      if (m === undefined) return void (apart || advance(discourse, frame, facts, ...(frame.aside ? asideParties(frame, discourse) : [discourse.subject, discourse.other] as const)));
      const { act } = read.marks[m], subjects = subjectChoices(frame, facts, discourse), subject = goldChoice(subjects, act.subj);
      // Where no one agreed on who it was, or the rules leave them out, it still teaches what kind of act it is.
      if (subject < 0) {
        clauses.push({ at: standsAt.get(`${s}.${f}`), aside: frame.aside ?? "", kind: act.kind, looks: /^(?:violence|threat)$/.test(looksHarmful(frame) ?? ""), subject: { of: [], is: -1 }, other: { of: [], is: -1 } });
        return void (apart || advance(discourse, frame, facts, null, null));
      }
      const others = otherChoices(frame, facts, discourse, subjects[subject]), other = goldChoice(others, act.other);
      const side = (part: NetPart, choices: Choice[], of: string[], is: number) => ({ of: choices.map((c) => [c.key, c.kind, c.here ? 1 : 0]), is, ...(model ? { before: scoresOf(model, part, choices, of, frame.aside === "whose").map((v) => Number(v.toFixed(3))) } : {}) });
      clauses.push({ at: standsAt.get(`${s}.${f}`), aside: frame.aside ?? "", kind: act.kind, looks: /^(?:violence|threat)$/.test(looksHarmful(frame) ?? ""), subject: side("subject", subjects, [...facts, ...among], subject), other: side("other", others, [...factsWith(facts, subjects[subject], frame), ...among], other) });
      count++;
      if (!apart) advance(discourse, frame, facts, subjects[subject].person ? subjects[subject].key : null, other >= 0 && others[other].person ? others[other].key : null, harmTold(frame, act.kind, act.as, act.neg));
    });
  });
  return { by: read.by, text: read.text, people: Object.fromEntries(asked.people), names: sure, unsure: doubted, clauses };
}
/** What the reader takes for a name of its own accord, where the marks give none. */
const namesRead = (text: string, names: Named[]) => { const places = placesOf(text, names); return splitSentences(text).flatMap((s) => findNames(s.text).map((found): [number, number] => [s.start + found.start, s.start + found.end])).filter(([from, to]) => !places.some(([a, b]) => a < to && from < b)); };
// Each statement as it is, and once more with other names in it, which are the same ones every time.
let seed = 20261231;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647, make = nameMaker(random);
const rows = ["ai/data/statement-supervision.json", "ai/data/harm-stories.json"].filter(existsSync).flatMap(readStatements).flatMap((t) => {
  // The stories of what looks like harm and may be none are few, and each stands there three times with other names.
  const { names, unsure } = namesOf(t), others = Array.from({ length: t.names ? 3 : 1 }, () => renamed(t, make, random)).filter((one) => !!one), other = others[0];
  // Half of them once more with other things and places in them, for what is no name.
  const last = other?.text ?? t, text = random() < 0.5 ? swapped(last, random) : null, own = other?.names ?? names;
  return [
    rowOf(t, names, unsure), ...others.map((one) => ({ ...rowOf(one.text, one.names, []), renamed: true })),
    ...(text ? [{ by: t.by, text, people: {}, names: placesOf(text, own).filter((place) => !mayBeEither(text, place)), unsure: [...placesOf(text, unsure.map((given) => ({ surname: "", given }))), ...placesOf(text, own).filter((place) => mayBeEither(text, place)), ...(other ? [] : namesRead(text, own))], clauses: [] as object[], swapped: true }] : []),
  ];
}).filter((row) => row.clauses.length || "swapped" in row);
writeFileSync(out, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
console.log(`${rows.length}글 (이름을 바꾼 글 ${rows.filter((row) => "renamed" in row).length}, 물건과 곳을 바꾼 글 ${rows.filter((row) => "swapped" in row).length}) · 절 ${count}개 · 이름 ${rows.reduce((sum, row) => sum + row.names.length, 0)}곳 → ${out}`);
