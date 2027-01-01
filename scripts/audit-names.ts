/**
 * Counts, over sentences whose personal names are marked, how often each kind of evidence the given-name reader
 * takes points at a person. This is how the thresholds in src/domain/ai/names.ts were chosen and how a change to
 * them is checked against text the evaluation sentences do not look like.
 *
 *   node --import tsx scripts/audit-names.ts <sentences.jsonl>              table by evidence and word class
 *   node --import tsx scripts/audit-names.ts <sentences.jsonl> --wrong 40   also the most frequent wrong readings
 *   node --import tsx scripts/audit-names.ts <sentences.jsonl> --wrong 40 --only "act "   those of one evidence or word class
 *   node --import tsx scripts/audit-names.ts <sentences.jsonl> --totals     totals only
 *   … --totals --encoder[=0.9] [--every=4]                                  with the names the encoder of whole texts sees, over every fourth sentence
 *
 * Each line of the file is {"text": "...", "entities": [{"start": 0, "end": 3, "type": "PS"}]}; only entities of
 * type PS (a person) are used. The file is not part of the repository: ai/prepare_name_audit.py makes it from
 * KLUE-NER (CC BY-SA 4.0), which nothing shipped here is trained on. The thresholds were chosen on its train
 * split; its validation split was read once at the end, totals only.
 */
import { readFileSync } from "node:fs";
import { findMentions, findNames } from "../src/domain/ai/mentions";
import { decideGivenName, givenNameEvidence } from "../src/domain/ai/names";
import { namesFrom } from "../src/domain/ai/names-seen";
import { tokenize } from "../src/domain/ai/text";
import { wholeTextReader } from "./whole-text-node";

type Entity = { start: number; end: number; type: string };
type Row = { text: string; entities: Entity[] };

const file = process.argv[2];
if (!file) throw new Error("usage: audit-names.ts <sentences.jsonl> [--wrong n] [--totals]");
const flag = (name: string) => process.argv.includes(name);
const wrongCount = flag("--wrong") ? Number(process.argv[process.argv.indexOf("--wrong") + 1] ?? 40) : 0;
const only = flag("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
const every = Number(process.argv.find((a) => a.startsWith("--every="))?.slice(8) ?? 1), encoder = process.argv.find((a) => a.startsWith("--encoder"));
const rows: Row[] = readFileSync(file, "utf8").split("\n").filter(Boolean).filter((_, k) => k % every === 0).map((line) => JSON.parse(line));
const whole = encoder ? await (await wholeTextReader(process.argv.find((a) => a.startsWith("--from="))?.slice(7)))(rows.map((row) => row.text)) : null, least = Number(encoder?.split("=")[1] ?? 0.9);

const cells = new Map<string, { right: number; wrong: number }>();
const wrongNames = new Map<string, { count: number; text: string }>();
let readings = 0, right = 0, people = 0, peopleRead = 0, given = 0, givenRead = 0, tentative = 0, tentativeRight = 0;
for (const row of rows) {
  const gold = row.entities.filter((entity) => entity.type === "PS");
  const touches = (start: number, end: number) => gold.some((person) => start < person.end && person.start < end);
  const tokens = tokenize(row.text);
  const seen = namesFrom([{ text: row.text, start: 0, end: row.text.length }], whole?.get(row.text), least), context = whole ? { knownNames: seen.names, seen: seen.places } : {};
  const mentions = findMentions(row.text, tokens, context);
  const names = findNames(row.text, tokens, context);
  for (const name of names) {
    readings++;
    const ok = touches(name.start, name.end);
    if (ok) right++;
    if (name.tentative) { tentative++; if (ok) tentativeRight++; }
  }
  for (const person of gold) {
    people++;
    const read = names.some((name) => name.start < person.end && person.start < name.end);
    if (read) peopleRead++;
    const text = row.text.slice(person.start, person.end);
    if (/^[가-힣]{2}$/.test(text)) { given++; if (read) givenRead++; }
  }
  if (flag("--totals")) continue;
  // What the given-name reader itself decides, token by token, with the people the whole reading found.
  const sure = new Set<number>();
  tokens.forEach((token, index) => {
    if (mentions.some((mention) => mention.kind === "person" && !mention.tentative && mention.start >= token.start && mention.end <= token.end)) sure.add(index);
  });
  tokens.forEach((token, index) => {
    const evidence = givenNameEvidence(tokens, index, (other) => sure.has(other) && other !== index);
    if (!evidence || evidence.kind === "listed") return;
    const decided = decideGivenName(evidence);
    if (!decided) return;
    const ok = touches(token.start, token.start + evidence.name.length);
    const key = `${decided.by.padEnd(9)} ${evidence.kind}`;
    const cell = cells.get(key) ?? { right: 0, wrong: 0 };
    if (ok) cell.right++; else cell.wrong++;
    cells.set(key, cell);
    if (!ok && (!only || key.includes(only))) {
      const seen = wrongNames.get(evidence.name) ?? { count: 0, text: `${decided.by} · ${row.text.slice(Math.max(0, token.start - 20), token.start + 30)}` };
      seen.count++;
      wrongNames.set(evidence.name, seen);
    }
  });
}
const percent = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) + "%" : "—");
console.log(`${rows.length} sentences · ${people} marked people · read ${peopleRead} (${percent(peopleRead, people)}) · of them two-syllable ${given}, read ${givenRead} (${percent(givenRead, given)})`);
console.log(`names read ${readings} · on a marked person ${right} (${percent(right, readings)}) · tentative ${tentative}, on a marked person ${tentativeRight} (${percent(tentativeRight, tentative)})`);
if (!flag("--totals")) {
  console.log("\ngiven names read from the sentence, by evidence and word class (on a marked person / all):");
  for (const [key, cell] of [...cells].sort()) console.log(`   ${key.padEnd(22)} ${String(cell.right).padStart(5)} / ${String(cell.right + cell.wrong).padEnd(5)} ${percent(cell.right, cell.right + cell.wrong)}`);
  if (wrongCount) {
    console.log("\nmost frequent readings that touch no marked person:");
    for (const [name, seen] of [...wrongNames].sort((a, b) => b[1].count - a[1].count).slice(0, wrongCount)) console.log(`   ${seen.count} ${name} · ${seen.text}`);
  }
}
