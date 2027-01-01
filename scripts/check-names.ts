/**
 * Scores how the engine reads personal names written without a surname or a title ("채율이가 …"), and how often it
 * takes an everyday word for a person.
 *
 *   node --import tsx scripts/check-names.ts            dev split, by kind of sentence
 *   node --import tsx scripts/check-names.ts --list     dev split, with the sentences it got wrong
 *   node --import tsx scripts/check-names.ts --test     test split, totals only
 *   node --import tsx scripts/check-names.ts --record   also write the totals to ai/training/names-run.json
 *   node --import tsx scripts/check-names.ts --listed   let the engine use its learned lists as shipped
 *   node --import tsx scripts/check-names.ts --whole    surnames with names no list has (ai/data/whole-name-eval.json), the engine as it ships
 *   … --encoder[=0.9]                                   with the names the encoder of whole texts sees (public/whole-text)
 *
 * A name counts as read when a person mention that is not a pronoun or a role noun covers one of the places it stands,
 * or when the name is offered for masking. It counts as read with a role when the mention is the person of that name
 * (채율, 박서하, 유나 대리), not someone it is related to (예솔이 엄마). A name given twice is read where either place is;
 * a given name inside a full name the row also lists (서하 in 박서하) is that full name's place. Anything else read as
 * a named person is a wrong reading, counted once per place in the sentence however many ways it was read.
 *
 * The names of the evaluation are withheld from the lists the engine learned (given-names.json, words.json), which is
 * what the evaluation is about: a name the engine has never seen. The hand lists in vocabulary.ts are not withheld;
 * a few names of the evaluation stand on WORD_LIKE_GIVEN_NAMES, and a few rows give a surname. --listed scores the
 * engine as it ships, learned lists included.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COMPOUND_SURNAMES, HONORIFICS, SURNAMES } from "../src/domain/ai/lexicon";
import { findMentions, suggestNames, type Mention, type MentionContext } from "../src/domain/ai/mentions";
import { namesFrom } from "../src/domain/ai/names-seen";
import { wholeTextReader } from "./whole-text-node";

type Row = { text: string; people: string[]; kind: string };
type Reading = { read: string[]; asParticipant: string[]; wrong: string[] };

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** Whole names are scored with the lists the engine ships with: what is asked is whether a name none of them has is read. */
const whole = process.argv.includes("--whole");
const data = JSON.parse(readFileSync(path.join(root, whole ? "ai/data/whole-name-eval.json" : "ai/data/name-eval.json"), "utf8"));

const unlisted: MentionContext = whole ? {} : { unlistedNames: new Set<string>([...data.names.dev, ...data.names.test]) };

/** Where `name` stands in `text`, every time. */
function occurrences(text: string, name: string) {
  const at: number[] = [];
  for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) at.push(i);
  return at;
}

/** The mention reads the person of the name itself: with a surname or a title, not as someone's relative. */
function ownReading(mention: Mention, name: string, at: number) {
  const before = mention.text.slice(0, at - mention.start), after = mention.text.slice(at - mention.start + name.length).trim();
  return (!before || SURNAMES.has(before) || COMPOUND_SURNAMES.has(before)) && (!after || HONORIFICS.includes(after));
}

export function readNames(row: Row, context: MentionContext = unlisted): Reading {
  const named = findMentions(row.text, undefined, context).filter((mention) => mention.kind === "person" && !mention.ambiguous);
  const offered = suggestNames(row.text, 40, context);
  const all = row.people.flatMap((name) => occurrences(row.text, name).map((at) => ({ name, at, end: at + name.length })));
  // 서하 in 박서하 is the full name's place when the row lists both.
  const places = all.filter((p) => !all.some((q) => q.name.length > p.name.length && q.at <= p.at && p.end <= q.end));
  const covering = (p: { at: number; end: number }) => named.filter((mention) => mention.start <= p.at && p.end <= mention.end);
  const names = (found: typeof places) => [...new Set(found.map(({ name }) => name))];
  const asParticipant = names(places.filter((p) => covering(p).some((mention) => ownReading(mention, p.name, p.at))));
  const read = names(places.filter((p) => covering(p).length || offered.includes(p.name)));
  // One wrong place is one wrong reading: 준기 형 read as a participant and 준기 offered for masking are one word misread.
  const wrongPlaces = named.filter((mention) => !all.some((p) => mention.start <= p.at && p.end <= mention.end));
  const wrong = wrongPlaces.map((mention) => mention.text);
  for (const name of offered) {
    if (row.people.some((person) => name.includes(person) || person.includes(name))) continue;
    const at = occurrences(row.text, name);
    if (!at.some((start) => wrongPlaces.some((mention) => mention.start < start + name.length && start < mention.end))) wrong.push(name);
  }
  return { read, asParticipant, wrong };
}

export function score(rows: Row[], context: MentionContext | ((row: Row) => MentionContext) = unlisted) {
  const kinds: Record<string, { names: number; read: number; asParticipant: number }> = {};
  let names = 0, read = 0, asParticipant = 0, wrongReadings = 0, wordSentences = 0, wordSentencesWrong = 0;
  const missed: string[] = [], mistaken: string[] = [];
  for (const row of rows) {
    const reading = readNames(row, typeof context === "function" ? context(row) : context);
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
  const encoder = process.argv.find((a) => a.startsWith("--encoder")), rows = data[name] as Row[], base = listed ? {} : unlisted;
  const read = encoder ? await (await wholeTextReader(process.argv.find((a) => a.startsWith("--from="))?.slice(7)))(rows.map((row) => row.text)) : null, least = Number(encoder?.split("=")[1] ?? 0.9);
  const result = score(rows, read ? (row) => { const seen = namesFrom([{ text: row.text, start: 0, end: row.text.length }], read.get(row.text), least); return { ...base, knownNames: seen.names, seen: seen.places }; } : base);
  const percent = (value: number | null) => (value === null ? "—" : (value * 100).toFixed(1) + "%");
  const t = result.totals;
  console.log(`${name} · ${t.sentences} sentences · ${listed || whole ? "with the learned lists as shipped" : "evaluation names withheld from the learned lists"}`);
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
