/**
 * Writes what the encoder that reads whole texts is taught from (ai/whole_text/train.py): every clause of the marked statements with whoever
 * may be its subject or its other, where the text names each of them, and which of them the marks give.
 *
 *   node --import tsx scripts/whole-text-rows.ts OUT.jsonl [--with=ACTS.json]
 *
 * One text to a line: {"by","text","people":{key:[[from,to],…]},"clauses":[{"at":[from,to],"aside","kind","subject":{"of":[[key,kind,here],…],"is"},"other":{…}}]}.
 * With `--with`, each choice also has the score that model of the act reader gives it, to weigh the two against each other.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { standsApart, type Frame } from "../src/domain/ai/acts";
import { advance, aheadOf, around, askedOf, asideParties, factsOf, factsWith, freshDiscourse, harmTold, otherChoices, scoresOf, subjectChoices, takeNote, unpack, type Choice, type NetPart } from "../src/domain/ai/parties";
import { align, goldChoice, readText } from "./marked-acts";
import { readStatements } from "./statements";

const args = process.argv.slice(2), out = args.find((a) => !a.startsWith("--")), base = args.find((a) => a.startsWith("--with="))?.slice(7);
if (!out) throw new Error("usage: whole-text-rows.ts OUT.jsonl [--with=ACTS.json]");
const model = base ? unpack(JSON.parse(readFileSync(base, "utf8"))) : null;
let count = 0;
const rows = readStatements("ai/data/statement-supervision.json").map(readText).map((read) => {
  const { frames } = align(read), discourse = freshDiscourse(read.sentences), asked = askedOf(read.sentences, discourse.cast, read.text), places = new Map(asked.clauses.map(({ id, start, end }) => [id, [start, end]]));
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
      if (subject < 0) return void (apart || advance(discourse, frame, facts, null, null));
      const others = otherChoices(frame, facts, discourse, subjects[subject]), other = goldChoice(others, act.other);
      const side = (part: NetPart, choices: Choice[], of: string[], is: number) => ({ of: choices.map((c) => [c.key, c.kind, c.here ? 1 : 0]), is, ...(model ? { before: scoresOf(model, part, choices, of, frame.aside === "whose").map((v) => Number(v.toFixed(3))) } : {}) });
      clauses.push({ at: places.get(`${s}.${f}`), aside: frame.aside ?? "", kind: act.kind, subject: side("subject", subjects, [...facts, ...among], subject), other: side("other", others, [...factsWith(facts, subjects[subject], frame), ...among], other) });
      count++;
      if (!apart) advance(discourse, frame, facts, subjects[subject].person ? subjects[subject].key : null, other >= 0 && others[other].person ? others[other].key : null, harmTold(frame, act.kind, act.as, act.neg));
    });
  });
  return { by: read.by, text: read.text, people: Object.fromEntries(asked.people), clauses };
}).filter((row) => row.clauses.length);
writeFileSync(out, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
console.log(`${rows.length}글 · 절 ${count}개 → ${out}`);
