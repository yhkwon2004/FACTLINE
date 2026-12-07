/**
 * Scores how the engine reads personal names written without a surname or a title ("채율이가 …"), and how often it
 * takes an everyday word for a person.
 *
 *   node --import tsx scripts/check-names.ts            dev split, by kind of sentence
 *   node --import tsx scripts/check-names.ts --list     dev split, with the sentences it got wrong
 *   node --import tsx scripts/check-names.ts --test     test split, totals only
 *   node --import tsx scripts/check-names.ts --record   also write the totals to ai/training/names-run.json
 *   node --import tsx scripts/check-names.ts --listed   let the engine use its list of known given names
 *
 * A name counts as read when a person mention that is not a pronoun or a role noun covers it, or when the name is
 * offered for masking. Anything else read as a named person is a wrong reading.
 *
 * The names of the evaluation are read as if no list had them, which is what the evaluation is about: a name the
 * engine has never seen. Some of them are in the public dictionary the list of known names comes from; --listed
 * scores the engine as it ships, list included.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findMentions, suggestNames, type MentionContext } from "../src/domain/ai/mentions";

type Row = { text: string; people: string[]; kind: string };
type Reading = { read: string[]; asParticipant: string[]; wrong: string[] };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(readFileSync(path.join(root, "ai/data/name-eval.json"), "utf8"));

const unlisted: MentionContext = { unlistedNames: new Set<string>([...data.names.dev, ...data.names.test]) };

export function readNames(row: Row, context: MentionContext = unlisted): Reading {
  const named = findMentions(row.text, undefined, context).filter((mention) => mention.kind === "person" && !mention.ambiguous);
  const offered = suggestNames(row.text, 40, context);
  const places = row.people.map((name) => ({ name, at: row.text.indexOf(name) }));
  const covers = (name: string, at: number) => named.some((mention) => mention.start <= at && at + name.length <= mention.end);
  const asParticipant = places.filter(({ name, at }) => covers(name, at)).map(({ name }) => name);
  const read = places.filter(({ name, at }) => covers(name, at) || offered.includes(name)).map(({ name }) => name);
  const wrong = new Set<string>();
  for (const mention of named)
    if (!places.some(({ name, at }) => mention.start <= at && at + name.length <= mention.end)) wrong.add(mention.text);
  for (const name of offered) if (!row.people.some((person) => name.includes(person) || person.includes(name))) wrong.add(name);
  return { read, asParticipant, wrong: [...wrong] };
}

export function score(rows: Row[], context: MentionContext = unlisted) {
  const kinds: Record<string, { names: number; read: number; asParticipant: number }> = {};
  let names = 0, read = 0, asParticipant = 0, wrongReadings = 0, wordSentences = 0, wordSentencesWrong = 0;
  const missed: string[] = [], mistaken: string[] = [];
  for (const row of rows) {
    const reading = readNames(row, context);
    const kind = (kinds[row.kind] ??= { names: 0, read: 0, asParticipant: 0 });
    kind.names += row.people.length; kind.read += reading.read.length; kind.asParticipant += reading.asParticipant.length;
    names += row.people.length; read += reading.read.length; asParticipant += reading.asParticipant.length;
    wrongReadings += reading.wrong.length;
    if (!row.people.length) { wordSentences++; if (reading.wrong.length) wordSentencesWrong++; }
    const lost = row.people.filter((name) => !reading.read.includes(name));
    if (lost.length) missed.push(`${row.kind} · ${row.text} → ${lost.join(", ")}`);
    if (reading.wrong.length) mistaken.push(`${row.kind} · ${row.text} → ${reading.wrong.join(", ")}`);
  }
  const ratio = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 1000 : null);
  return {
    totals: {
      sentences: rows.length, names, read, recall: ratio(read, names), asParticipant, participantRecall: ratio(asParticipant, names),
      wrongReadings, precision: ratio(read, read + wrongReadings), wordSentences, wordSentencesWrong, wordSentencesClean: ratio(wordSentences - wordSentencesWrong, wordSentences),
    },
    kinds, missed, mistaken,
  };
}

const main = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (main) {
  const name = process.argv.includes("--test") ? "test" : "dev";
  const listed = process.argv.includes("--listed");
  const result = score(data[name] as Row[], listed ? {} : unlisted);
  const percent = (value: number | null) => (value === null ? "—" : (value * 100).toFixed(1) + "%");
  const t = result.totals;
  console.log(`${name} · ${t.sentences} sentences · ${listed ? "with the list of known names" : "names read as if no list had them"}`);
  console.log(`names read: ${t.read}/${t.names} (${percent(t.recall)}) · as a participant with a role: ${t.asParticipant}/${t.names} (${percent(t.participantRecall)})`);
  console.log(`wrong readings: ${t.wrongReadings} · of the readings, right: ${percent(t.precision)}`);
  console.log(`sentences without a name left alone: ${t.wordSentences - t.wordSentencesWrong}/${t.wordSentences} (${percent(t.wordSentencesClean)})`);
  if (name === "dev") {
    for (const [kind, k] of Object.entries(result.kinds)) if (k.names) console.log(`   ${kind}: ${k.read}/${k.names} read · ${k.asParticipant} with a role`);
    if (process.argv.includes("--list")) {
      console.log("missed:"); for (const line of result.missed) console.log("   " + line);
      console.log("mistaken:"); for (const line of result.mistaken) console.log("   " + line);
    }
  }
  if (process.argv.includes("--record")) {
    const file = path.join(root, "ai/training/names-run.json");
    let run: Record<string, unknown> = {};
    try { run = JSON.parse(readFileSync(file, "utf8")); } catch { /* first record */ }
    const label = process.argv[process.argv.indexOf("--record") + 1];
    const entry = { scoredAt: new Date().toISOString(), ...result.totals, ...(name === "dev" ? { kinds: result.kinds } : {}) };
    run[(label && !label.startsWith("--") ? `${name}:${label}` : name) + (listed ? ":listed" : "")] = entry;
    writeFileSync(file, JSON.stringify(run, null, 1) + "\n");
  }
}
