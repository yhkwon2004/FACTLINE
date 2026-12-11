/**
 * Scores the spacing model of src/domain/ai/spacing.ts, through the tokenizer the engine reads with, on
 * ai/data/spacing-eval.json: sentences written with standard spacing, each with the names a person reads in it.
 *
 *   node --import tsx scripts/check-spacing.ts           dev split
 *   node --import tsx scripts/check-spacing.ts --list    dev split, with what it got wrong
 *   node --import tsx scripts/check-spacing.ts --test    test split, totals only (scored once, at the end)
 *
 * Each sentence is read three ways:
 *  - as written: how many of its words, written correctly, the tokenizer cuts;
 *  - with no spaces: where the tokenizer starts a word, against the spaces of the sentence (precision, recall and F1
 *    over the places a word may start, between two Hangul syllables or a syllable and a digit), and how many whole
 *    sentences come out right;
 *  - with about half the spaces (each space kept or dropped by a hash of the sentence): the same, over the places
 *    inside what was written together.
 * A place before 씨 or 님 is not scored: the tokenizer keeps 민수씨 in one piece on purpose, and the name readers read
 * it as 민수 씨.
 *
 * Names: how many of the names listed for a sentence a person mention covers, each way it is written, and the person
 * mentions that cover none of them (a word read as someone). The names are read with the lists as shipped.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findMentions } from "../src/domain/ai/mentions";
import { tokenize } from "../src/domain/ai/text";

type Item = { text: string; names: string[] };
type Tally = { tp: number; fp: number; fn: number; sentences: number; whole: number };
type Way = "written" | "glued" | "half";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(readFileSync(path.join(root, "ai/data/spacing-eval.json"), "utf8"));
const testRun = process.argv.includes("--test");
const listing = process.argv.includes("--list") && !testRun;
const items: Item[] = testRun ? data.test : data.dev;

const syllable = (char: string | undefined) => char !== undefined && char >= "가" && char <= "힣";
const digit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9";
/** A place a word may start, as spacing.ts boundaryPlace has it, less the places before a title. */
const scored = (text: string, at: number) =>
  at > 0 && at < text.length &&
  (syllable(text[at - 1]) ? syllable(text[at]) || digit(text[at]) : digit(text[at - 1]) && syllable(text[at])) &&
  text[at] !== "씨" && text[at] !== "님";

/** The sentence with some spaces left out, and the places of the result where a left-out space was. */
function written(text: string, keep: (space: number) => boolean) {
  let out = "";
  const left = new Set<number>();
  let space = 0;
  for (const char of text) {
    if (char !== " ") out += char;
    else if (keep(space++)) out += " ";
    else left.add(out.length);
  }
  return { text: out, left };
}

const halfKept = (sentence: string) => (space: number) => createHash("sha256").update(`${sentence}|${space}`).digest()[0] % 2 === 0;

/** Where the tokenizer starts a word. */
const starts = (text: string) => new Set(tokenize(text).map((token) => token.start));

function score(way: Way, item: Item, tally: Tally, wrong: string[]) {
  const { text, left } = way === "written" ? written(item.text, () => true) : written(item.text, way === "half" ? halfKept(item.text) : () => false);
  const found = starts(text);
  let right = true;
  for (let at = 1; at < text.length; at++) {
    if (text[at - 1] === " " || text[at] === " " || !scored(text, at)) continue;
    const gold = left.has(at), said = found.has(at);
    if (gold && said) tally.tp++;
    else if (said) tally.fp++;
    else if (gold) tally.fn++;
    if (gold !== said) right = false;
  }
  tally.sentences++;
  if (right) tally.whole++;
  if (!right && listing) {
    const tokens = tokenize(text).map((token) => token.text).join(" · ");
    wrong.push(`  ${way} · ${item.text}\n      → ${tokens}`);
  }
  return text;
}

type Names = { listed: number; read: number; tentative: number; wrongReadings: number };
const namesTally = (): Names => ({ listed: 0, read: 0, tentative: 0, wrongReadings: 0 });

function readNames(text: string, item: Item, tally: Names, misses: string[], way: Way) {
  const people = findMentions(text).filter((mention) => mention.kind === "person" && !mention.ambiguous && !mention.firstPerson);
  const places = item.names.flatMap((name) => {
    const at: { name: string; at: number; end: number }[] = [];
    for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + 1)) at.push({ name, at: i, end: i + name.length });
    return at;
  });
  for (const name of item.names) {
    tally.listed++;
    const covering = people.filter((mention) => places.some((p) => p.name === name && mention.start <= p.at && p.end <= mention.end));
    if (covering.length) {
      tally.read++;
      if (covering.every((mention) => mention.tentative)) tally.tentative++;
    } else if (listing) misses.push(`  ${way} · ${name} not read · ${text}`);
  }
  for (const mention of people) {
    if (places.some((p) => mention.start <= p.at && p.end <= mention.end)) continue;
    tally.wrongReadings++;
    if (listing) misses.push(`  ${way} · read ${mention.text}${mention.tentative ? "?" : ""} · ${text}`);
  }
}

const ways: Way[] = ["written", "glued", "half"];
const tallies = Object.fromEntries(ways.map((way) => [way, { tp: 0, fp: 0, fn: 0, sentences: 0, whole: 0 }])) as Record<Way, Tally>;
const names = Object.fromEntries(ways.map((way) => [way, namesTally()])) as Record<Way, Names>;
const wrong: string[] = [];
const misses: string[] = [];
let words = 0, cutWords = 0;

for (const item of items) {
  for (const way of ways) {
    const text = score(way, item, tallies[way], wrong);
    readNames(text, item, names[way], misses, way);
  }
  // Words written correctly that the tokenizer cuts.
  const found = starts(item.text);
  let from = 0;
  for (const word of item.text.split(" ")) {
    words++;
    const cut = [...found].some((at) => at > from && at < from + word.length && scored(item.text, at));
    if (cut) {
      cutWords++;
      if (listing) wrong.push(`  cut · ${word} · ${item.text}`);
    }
    from += word.length + 1;
  }
}

const pct = (n: number, d: number) => `${n}/${d} (${((100 * n) / Math.max(1, d)).toFixed(1)}%)`;
const f1 = (t: Tally) => {
  const p = t.tp / Math.max(1, t.tp + t.fp), r = t.tp / Math.max(1, t.tp + t.fn);
  return `precision ${(100 * p).toFixed(1)}% · recall ${(100 * r).toFixed(1)}% · F1 ${((200 * p * r) / Math.max(1e-9, p + r)).toFixed(1)}%`;
};

const split = testRun ? "test" : "dev";
console.log(`${split} · ${items.length} sentences · ${words} words`);
console.log(`${split} · as written: words cut ${pct(cutWords, words)} · sentences left as written ${pct(tallies.written.whole, tallies.written.sentences)}`);
console.log(`${split} · no spaces: ${f1(tallies.glued)} · whole sentences right ${pct(tallies.glued.whole, tallies.glued.sentences)}`);
console.log(`${split} · half the spaces: ${f1(tallies.half)} · whole sentences right ${pct(tallies.half.whole, tallies.half.sentences)}`);
for (const way of ways) {
  const n = names[way];
  console.log(`${split} · names ${way === "written" ? "as written" : way === "glued" ? "with no spaces" : "with half the spaces"}: read ${pct(n.read, n.listed)} (only as a guess ${n.tentative}) · words read as someone ${n.wrongReadings}`);
}
if (listing) {
  console.log("\nspacing:");
  console.log(wrong.join("\n"));
  console.log("\nnames:");
  console.log(misses.join("\n"));
}
