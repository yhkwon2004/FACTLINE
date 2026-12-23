/**
 * Builds what the engine needs to read a given name written without a surname or a title ("채율이가 …").
 *
 *   node --import tsx scripts/train-names.ts
 *
 * 1. Ordinary words, from two open dictionaries (open-korean-text and mecab-ko-dic, both Apache-2.0). A candidate
 *    that is one of them is a word, not a name, unless the sentence gives evidence of a person. An entry the
 *    dictionary did not count is a word when open-korean-text's frequency list has seen it written and no list
 *    of people has it; the stems of verbs and adjectives are kept apart (나오, 준하, the one-syllable ones, and
 *    those of three syllables that could be cut into a surname and a given name: 소리치, 가르치).
 * 2. A name-shape model: logistic regression over the syllables and jamo of a two-syllable word, trained to tell
 *    given names from words. It generalises from names it saw to names it did not.
 * 3. Given names people are known to bear: the given-name part of the full names in mecab-ko-dic's list of
 *    people. A name that is nothing else is "known", or one that "few" bear when the list has it under two surnames
 *    at most (to names.ts the two are one class; the spacing lattice reads the second as dearer names, since many are
 *    pieces of foreign names). One that is also a dictionary entry nobody counted is
 *    "widely" borne when the list has it under twenty surnames or more, and "shared" (as is a place) when under
 *    fewer; an ordinary word that many people bear is "wordlike". Each needs more from the sentence than the last.
 *
 * The names of ai/data/name-eval.json (dev and test) are removed from everything the model learns from. They
 * stay in the list of known names when the dictionary has them; scripts/check-names.ts scores them as if no
 * list had them.
 * 4. The word lists of the spacing model's lattice (scripts/spacing-words.ts), from the same two dictionaries.
 *
 * Outputs src/domain/ai/models/{words,given-names,name-shape,spacing-words}.json, ai/training/names-model.json and, for
 * the trainer of the spacing model, ai/data/unlisted-words.json (single words of the dictionary no list holds).
 * The run is deterministic: the same inputs give byte-identical files.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, inflateRawSync } from "node:zlib";
import { decompose, hasFinal } from "../src/domain/ai/hangul";
import { COMPOUND_SURNAMES, NAME_SYLLABLES, PRONOUNS, ROLE_NOUNS, SURNAMES } from "../src/domain/ai/lexicon";
import { shapeFeatures } from "../src/domain/ai/name-shape";
import { GIVEN_NAMES, WORD_LIKE_GIVEN_NAMES, isCommonWord } from "../src/domain/ai/vocabulary";
import { countedPlaces, spacingWords } from "./spacing-words";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const models = path.join(root, "src/domain/ai/models");
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));

// ---------------------------------------------------------------------------------------------------------
// 1. Word lists
// ---------------------------------------------------------------------------------------------------------
const JAR = {
  url: "https://repo1.maven.org/maven2/org/openkoreantext/open-korean-text/2.1.0/open-korean-text-2.1.0.jar",
  sha256: "568fd66e85b849a18f838a9ff88b5e1c6c29b210fa36eb3b61865a736c7b3fe6",
  file: path.join(root, "ai/models/cache/names/open-korean-text-2.1.0.jar"),
  prefix: "org/openkoreantext/processor/util/",
};

/** mecab-ko-dic as packaged for Python (PyPI mecab-ko-dic 1.0.0): the compiled system dictionary inside the source archive. */
const DIC = {
  url: "https://files.pythonhosted.org/packages/db/86/b88d823b0c912bb8e86584d697d51c866df567bd328f9196efab7835b8ab/mecab-ko-dic-1.0.0.tar.gz",
  sha256: "3ba22858736e02e8a0e92f2a7f099528c733ae47701b29d12c75e982a85d1f11",
  file: path.join(root, "ai/models/cache/names/mecab-ko-dic-1.0.0.tar.gz"),
  member: "mecab-ko-dic-1.0.0/mecab_ko_dic/dicdir/sys.dic",
};

/** A pinned download, kept in the cache and checked against its hash every time it is read. */
async function pinned(source: { url: string; sha256: string; file: string }) {
  if (!existsSync(source.file)) {
    mkdirSync(path.dirname(source.file), { recursive: true });
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(`Could not download ${source.url}: ${response.status}`);
    writeFileSync(source.file, Buffer.from(await response.arrayBuffer()));
  }
  const bytes = readFileSync(source.file);
  if (sha(bytes) !== source.sha256) throw new Error(`${path.basename(source.file)} is not the pinned file.`);
  return bytes;
}

/** The files of a zip archive, read from its central directory. */
function unzip(bytes: Buffer) {
  let end = bytes.length - 22;
  while (end >= 0 && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Not a zip archive.");
  const files = new Map<string, Buffer>();
  let at = bytes.readUInt32LE(end + 16);
  for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) throw new Error("Broken zip directory.");
    const method = bytes.readUInt16LE(at + 10), size = bytes.readUInt32LE(at + 20);
    const nameLength = bytes.readUInt16LE(at + 28), extra = bytes.readUInt16LE(at + 30), comment = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const body = bytes.subarray(start, start + size);
    if (!name.endsWith("/")) files.set(name, method === 8 ? inflateRawSync(body) : Buffer.from(body));
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

/** One file of a gzipped tar archive. */
function untar(bytes: Buffer, member: string) {
  const tar = gunzipSync(bytes);
  for (let at = 0; at + 512 <= tar.length; ) {
    const name = tar.toString("utf8", at, at + 100).replace(/\0.*$/, "");
    if (!name) break;
    const size = parseInt(tar.toString("latin1", at + 124, at + 136).replace(/[^0-7]/g, ""), 8) || 0;
    if (name === member) return tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${member} is not in the archive.`);
}

type Entry = { surface: string; tag: string; kind: string; cost: number; type: string };
/**
 * The entries of a MeCab system dictionary whose surface is one to `syllables` Hangul syllables: the surface, its
 * part-of-speech tag, its semantic class (인명, 지명), its word cost and how it is listed (Compound: made of other
 * entries). The file is a header, a double-array
 * trie of the surfaces, a table of tokens and their feature strings; it is only read, never run.
 */
function dictionaryEntries(dic: Buffer, syllables: number): Entry[] {
  const deepest = 3 * syllables;
  if (((dic.readUInt32LE(0) ^ 0xef718f77) >>> 0) !== dic.length) throw new Error("Not a MeCab dictionary.");
  const trieBytes = dic.readUInt32LE(24), tokenBytes = dic.readUInt32LE(28);
  const trieAt = 72, tokensAt = trieAt + trieBytes, featuresAt = tokensAt + tokenBytes;
  const units = trieBytes / 8;
  const base = new Int32Array(units), check = new Uint32Array(units);
  for (let i = 0; i < units; i++) { base[i] = dic.readInt32LE(trieAt + 8 * i); check[i] = dic.readUInt32LE(trieAt + 8 * i + 4); }
  const features = new Map<number, string[]>();
  const feature = (at: number) => {
    let fields = features.get(at);
    if (!fields) {
      let end = featuresAt + at;
      while (dic[end] !== 0) end++;
      fields = dic.toString("utf8", featuresAt + at, end).split(",");
      features.set(at, fields);
    }
    return fields;
  };
  const out: Entry[] = [];
  const key = Buffer.alloc(64);
  const walk = (state: number, depth: number) => {
    // A key ends where the state points at itself with a negative value: the value is a token index and a count.
    if (state >= 0 && state < units && check[state] === state && base[state] < 0 && depth % 3 === 0 && depth >= 3 && depth <= deepest) {
      const surface = key.toString("utf8", 0, depth);
      if (/^[가-힣]+$/.test(surface)) {
        const value = -base[state] - 1;
        for (let t = 0; t < (value & 0xff); t++) {
          const at = tokensAt + 16 * ((value >>> 8) + t);
          const fields = feature(dic.readUInt32LE(at + 8));
          out.push({ surface, tag: fields[0], kind: fields[1], cost: dic.readInt16LE(at + 6), type: fields[4] });
        }
      }
    }
    if (depth >= deepest) return;
    for (let byte = 0; byte < 256; byte++) {
      const next = state + byte + 1;
      if (next > 0 && next < units && check[next] === state) { key[depth] = byte; walk(base[next], depth + 1); }
    }
  };
  walk(base[0], 0);
  return out;
}

const archive = unzip(await pinned(JAR));
const list = (name: string) => {
  const file = archive.get(JAR.prefix + name);
  if (!file) throw new Error("Missing word list " + name);
  const text = (name.endsWith(".gz") ? gunzipSync(file) : file).toString("utf8");
  return text.split("\n").map((line) => line.trim()).filter(Boolean);
};
const HANGUL = /^[가-힣]+$/;
const hangul = (words: string[], min = 2, max = 4) => words.filter((word) => HANGUL.test(word) && word.length >= min && word.length <= max);
// Words and names are read from the entries of up to four syllables; the endings of the spacing lists run to six.
const everyEntry = dictionaryEntries(untar(await pinned(DIC), DIC.member), 6);
const entries = everyEntry.filter((entry) => entry.surface.length <= 4);

// Names the evaluation keeps for itself.
const evaluation = read("ai/data/name-eval.json");
const held = new Set<string>([...evaluation.names.dev, ...evaluation.names.test]);

// ---------------------------------------------------------------------------------------------------------
// 2. Ordinary words
// ---------------------------------------------------------------------------------------------------------
/**
 * The cost mecab-ko-dic gives a noun it has no count for. A noun below it was met often enough, in the corpus
 * the dictionary was trained on, to earn a lower cost; one at or above it is an entry with nothing behind it.
 */
const UNCOUNTED_NOUN = 2788;
/**
 * Places with a cost this low are the ones the corpus speaks of: countries, large cities. Not the places whose
 * cost comes from their first syllable (내가면, 내간리: every place that begins with 내), see countedPlaces.
 */
const COUNTED_PLACE = 3200;
/** The same for the root of an adjective (확실, 궁금): most roots are listed without a count. */
const UNCOUNTED_ROOT = 4700;
const BARE_STEM = new Set(["VV", "VA", "VX", "VCP", "VCN"]);
/** Tags of words that stand on their own. Endings, particles and affixes (E…, J…, XS…) do not. */
const STANDS_ALONE = /^(?:V[VAXC][PN]?\+|MAG|MAJ|MM|IC|NP|NR|NNB|NNBC|NNG\+)/;

const oktNouns = hangul(list("noun/nouns.txt"));
const oktOthers = hangul([
  ...list("adverb/adverb.txt"), ...list("auxiliary/exclamation.txt"), ...list("auxiliary/conjunctions.txt"), ...list("auxiliary/determiner.txt"),
  ...list("substantives/modifier.txt"), ...list("noun/slangs.txt"), ...list("noun/twitter.txt"), ...list("noun/profane.txt"), ...list("noun/geolocations.txt"),
]);
const oktStems = hangul([...list("verb/verb.txt"), ...list("adjective/adjective.txt")]);
const places: { places: string[] } = read("ai/data/places.json");
/** 단톡방, 견적서, 민증, 층간소음: everyday words neither dictionary has, and those one of them takes for rare, picked for this project. */
const { words: everydayWords, daily: dailyWords } = read("ai/data/everyday-words.json") as { words: string; daily: string };
const everyday = everydayWords.split(" "), daily = dailyWords.split(" ");

/**
 * How often open-korean-text met a word in the tweets it was built from, as its own score: 0.048 for the rarest
 * and 0.66 for the most frequent. The list has typing errors and names among its words, so it only confirms
 * what another list already says, or speaks for a word no list of people has.
 */
const seen = new Map<string, number>();
for (const line of list("freq/entity-freq.txt.gz")) {
  const [word, score] = line.split("\t");
  if (HANGUL.test(word) && (word.length === 2 || word.length === 3) && Number(score) > 0) seen.set(word, Number(score));
}
/** Met more than a few times, and met often. */
const SEEN = 0.1, OFTEN = 0.2;
/** A given name listed with this many surnames is a name before it is anything else. */
const WIDELY_BORNE = 20;
/**
 * A given name listed with this many surnames at most is borne by few. Three in five of the "known" names are, and many
 * of those are pieces of foreign names written in Hangul (이넥, 가키) or a particle and a short word (이돈).
 */
const BORNE_BY_FEW = 2;

const common = new Set<string>([...oktNouns, ...oktOthers, ...hangul(places.places), ...hangul(everyday)]);
const uncounted = new Set<string>(); // nouns, places and other proper nouns the dictionary lists without a count
const stems = new Set<string>(oktStems);
const oneSyllableStems = new Set<string>(); // 먹(다), 울(다), 하(다)
const people = new Set<string>(); // two-syllable entries of the list of people
const fullNames = new Set<string>(); // its three-syllable entries
const unclassed = new Set<string>(); // proper nouns the dictionary puts in no class; some are people
const longNouns = new Set<string>(); // three-syllable nouns it lists without a count
const bearers = new Map<string, Set<string>>(); // given name → the surnames it is listed with
const familyNames = new Set([...SURNAMES, ...list("substantives/family_names.txt").filter((name) => name.length === 1)]);
const { costOfSyllable } = countedPlaces(everyEntry);
for (const { surface, tag, kind, cost } of entries) {
  if (surface.length === 1) {
    if (BARE_STEM.has(tag) && tag !== "VCP" && tag !== "VCN") oneSyllableStems.add(surface);
    continue;
  }
  if (tag === "NNG") {
    (cost < UNCOUNTED_NOUN ? common : uncounted).add(surface);
    if (surface.length === 3 && cost >= UNCOUNTED_NOUN) longNouns.add(surface);
  }
  else if (tag === "NNP" && kind === "지명") (cost < COUNTED_PLACE && !costOfSyllable.has(surface[0]) ? common : uncounted).add(surface);
  else if (tag === "NNP" && kind === "인명") {
    if (surface.length === 2) people.add(surface);
    if (surface.length === 3) fullNames.add(surface);
    if (surface.length === 3 && familyNames.has(surface[0])) {
      const given = surface.slice(1);
      if (!bearers.has(given)) bearers.set(given, new Set());
      bearers.get(given)!.add(surface[0]);
    }
  } else if (tag === "NNP") { uncounted.add(surface); unclassed.add(surface); }
  else if (BARE_STEM.has(tag)) {
    // 준하(다), 채이(다): a stem never stands alone, so it only speaks against a name before an ending (준하는).
    if (surface.length <= 3) stems.add(surface);
  } else if (surface.length === 2 && (STANDS_ALONE.test(tag) || (tag === "XR" && cost < UNCOUNTED_ROOT))) {
    // Inflected forms (나온, 해서, 준다), adverbs, pronouns, numerals, contractions (이건, 뭘).
    common.add(surface);
  }
}
for (const word of common) uncounted.delete(word);
const borneBy = (name: string) => bearers.get(name)?.size ?? 0;
const inListOfPeople = (word: string) => (word.length === 3 ? fullNames.has(word) : people.has(word) || bearers.has(word));
// 타악, 헬륨, 민들레, 유명세: an entry without a count that people do write is a word. 액션, 리뷰, 웹툰, 셀카: so
// is a two-syllable word they write often, entry or not. Neither says anything about a word the list of people
// has (서연, 삼성). Of three syllables only nouns and places count: what people write often may be a full name
// (a singer's), and so may a proper noun without a class.
const confirmed = [...uncounted].filter((word) => (seen.get(word) ?? 0) >= SEEN && !inListOfPeople(word) && !(word.length === 3 && unclassed.has(word)));
const written = [...seen].filter(([word, score]) => word.length === 2 && score >= OFTEN && !inListOfPeople(word) && !common.has(word)).map(([word]) => word);
for (const word of [...confirmed, ...written]) { common.add(word); uncounted.delete(word); }

// ---------------------------------------------------------------------------------------------------------
// 3. Given names
// ---------------------------------------------------------------------------------------------------------
/** The given name of a three-syllable full name (surname + two syllables). */
const givenOf = (full: string) => (HANGUL.test(full) && full.length === 3 && familyNames.has(full[0]) ? full.slice(1) : null);
const extra: { given: string[] } = read("ai/data/names.json");
const sources: Record<string, string[]> = {
  "engine name list": [...GIVEN_NAMES, ...WORD_LIKE_GIVEN_NAMES].filter((name) => name.length === 2),
  "open-korean-text given names": hangul(list("substantives/given_names.txt"), 2, 2),
  "given names of members of the National Assembly (open-korean-text)": list("noun/congress.txt").map(givenOf).filter((name): name is string => !!name),
  "given names of singers (open-korean-text)": list("noun/kpop.txt").map(givenOf).filter((name): name is string => !!name),
  "names written for this model": extra.given,
  // One full name could be a foreign name that happens to begin with a surname syllable (하라다, 구보다).
  "given names borne with two or more surnames in the list of people (mecab-ko-dic)": [...bearers.keys()].filter((name) => borneBy(name) >= 2).sort(),
};
const positives = new Set<string>();
const counts: Record<string, { listed: number; added: number }> = {};
for (const [source, names] of Object.entries(sources)) {
  let added = 0;
  for (const name of names) {
    if (!HANGUL.test(name) || name.length !== 2 || held.has(name) || positives.has(name)) continue;
    positives.add(name); added++;
  }
  counts[source] = { listed: names.length, added };
}
/**
 * 율하, 서온, 도담, 별찬: an entry nobody counted, begun by a syllable that begins two or more of the names written
 * for this model and ended by one that ends two or more. Such an entry is as likely a name (or a place named like one)
 * as a word, so the model learns from neither side of it; it stays a word to the engine (words.json).
 */
const modernFirsts = new Map<string, number>(), modernSeconds = new Map<string, number>();
for (const name of extra.given) {
  modernFirsts.set(name[0], (modernFirsts.get(name[0]) ?? 0) + 1);
  modernSeconds.set(name[1], (modernSeconds.get(name[1]) ?? 0) + 1);
}
const shapedLikeAName = (word: string) =>
  uncounted.has(word) && !common.has(word) && !stems.has(word) && (modernFirsts.get(word[0]) ?? 0) >= 2 && (modernSeconds.get(word[1]) ?? 0) >= 2;
const negatives = new Set<string>();
let leftOut = 0;
for (const word of [...common, ...uncounted, ...stems]) {
  if (word.length !== 2 || positives.has(word) || held.has(word) || negatives.has(word)) continue;
  if (shapedLikeAName(word)) { leftOut++; continue; }
  negatives.add(word);
}

// ---------------------------------------------------------------------------------------------------------
// 4. Logistic regression
// ---------------------------------------------------------------------------------------------------------
type Example = { word: string; features: number[]; label: 0 | 1; weight: number };
/**
 * The names written for this model are the given names now in use; the other lists lean to older names (members of
 * the National Assembly) and stage names. Each weighs this many times another name, so the shape of a name of now
 * (서후, 하람, 솔아) is not drowned out. Ten against three: half of the second batch of written names, held out, scored
 * above one half 85% of the time instead of 78%, and ordinary words 8.7% of the time instead of 10.1% (five-fold).
 */
const MODERN_WEIGHT = 10;
const modern = new Set(extra.given);
const featureIndex = new Map<string, number>();
const featureNames: string[] = [];
const index = (name: string, grow: boolean) => {
  let id = featureIndex.get(name);
  if (id === undefined && grow) { id = featureNames.length; featureIndex.set(name, id); featureNames.push(name); }
  return id;
};
const examples: Example[] = [
  ...[...positives].sort().map((word) => ({ word, label: 1 as const })),
  ...[...negatives].sort().map((word) => ({ word, label: 0 as const })),
].map(({ word, label }) => ({ word, label, weight: label === 1 && modern.has(word) ? MODERN_WEIGHT : 1, features: [] as number[] }));
/**
 * A syllable with the edge of the other ("s1j", "j2") met in fewer words than this only learns those words by heart:
 * five-fold scores are the same without them (0.964 AUC kept from 1 to 10 words), and the model is half the size.
 */
const MIN_SYLLABLE_FEATURE = 10;
const met = new Map<string, number>();
for (const row of examples) for (const name of shapeFeatures(row.word)) met.set(name, (met.get(name) ?? 0) + 1);
const kept = (name: string) => !/^(?:s1j|j2)/.test(name) || (met.get(name) ?? 0) >= MIN_SYLLABLE_FEATURE;
for (const row of examples) row.features = shapeFeatures(row.word).filter(kept).map((name) => index(name, true)!);

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
function train(rows: Example[], l2: number, epochs: number) {
  const weights = new Float64Array(featureNames.length);
  let bias = 0;
  // Both classes weigh the same in the loss, so the score does not depend on how many words were listed.
  const total = rows.reduce((sum, row) => sum + row.weight, 0);
  const positive = rows.filter((row) => row.label === 1).reduce((sum, row) => sum + row.weight, 0);
  const weightOf = (row: Example) => row.weight * (row.label === 1 ? total / (2 * positive) : total / (2 * (total - positive)));
  const gradient = new Float64Array(weights.length), squares = new Float64Array(weights.length).fill(1e-8);
  let biasSquare = 1e-8;
  for (let epoch = 0; epoch < epochs; epoch++) {
    gradient.fill(0);
    let biasGradient = 0;
    for (const row of rows) {
      let z = bias;
      for (const f of row.features) z += weights[f];
      const error = (sigmoid(z) - row.label) * weightOf(row);
      for (const f of row.features) gradient[f] += error;
      biasGradient += error;
    }
    for (let f = 0; f < weights.length; f++) {
      const g = gradient[f] / rows.length + l2 * weights[f];
      squares[f] += g * g;
      weights[f] -= (0.5 * g) / Math.sqrt(squares[f]);
    }
    const g = biasGradient / rows.length;
    biasSquare += g * g;
    bias -= (0.5 * g) / Math.sqrt(biasSquare);
  }
  return { weights, bias };
}
const scoreWith = (model: { weights: Float64Array; bias: number }, features: number[]) => {
  let z = model.bias;
  for (const f of features) z += model.weights[f];
  return sigmoid(z);
};

/** Area under the ROC curve, and the share of names scoring above what 99% and 95% of words score below. */
function measure(scored: Array<{ score: number; label: 0 | 1; modern?: boolean }>) {
  const names = scored.filter((s) => s.label === 1).map((s) => s.score).sort((a, b) => a - b);
  const words = scored.filter((s) => s.label === 0).map((s) => s.score).sort((a, b) => a - b);
  const modernNames = scored.filter((s) => s.label === 1 && s.modern).map((s) => s.score);
  let below = 0, at = 0;
  for (const name of names) { while (at < words.length && words[at] < name) at++; below += at; }
  const cut = (share: number) => words[Math.min(words.length - 1, Math.floor(words.length * share))];
  const above = (threshold: number, of = names) => of.filter((score) => score > threshold).length / of.length;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    auc: round(below / (names.length * words.length)), namesAboveWords99: round(above(cut(0.99))), namesAboveWords95: round(above(cut(0.95))),
    // The names written for this model, and the share of words a plain score of one half would let through.
    modernNamesAboveWords95: round(above(cut(0.95), modernNames)), wordsAboveHalf: round(words.filter((score) => score > 0.5).length / words.length),
  };
}

// Five folds by word, so a name is always scored by a model that never saw it.
const fold = (word: string) => parseInt(sha(word).slice(0, 8), 16) % 5;
const EPOCHS = 400;
const settings = [1e-5, 3e-5, 1e-4, 3e-4, 1e-3];
const compared = settings.map((l2) => {
  const scored: Array<{ score: number; label: 0 | 1; modern: boolean }> = [];
  for (let k = 0; k < 5; k++) {
    const model = train(examples.filter((row) => fold(row.word) !== k), l2, EPOCHS);
    for (const row of examples.filter((row) => fold(row.word) === k))
      scored.push({ score: scoreWith(model, row.features), label: row.label, modern: row.label === 1 && modern.has(row.word) });
  }
  return { l2, ...measure(scored) };
});
const best = compared.reduce((a, b) => (b.auc > a.auc ? b : a));
const model = train(examples, best.l2, EPOCHS);

// ---------------------------------------------------------------------------------------------------------
// 5. Files
// ---------------------------------------------------------------------------------------------------------
const weights: Record<string, number> = {};
featureNames.forEach((name, id) => { const value = Math.round(model.weights[id] * 1000) / 1000; if (value) weights[name] = value; });
const shipped = { bias: Math.round(model.bias * 1000) / 1000, weights };
const shapeBody = JSON.stringify(shipped);
writeFileSync(path.join(models, "name-shape.json"), shapeBody);
/**
 * Whether a name the list of people has once is a name, and whether the last two syllables of a three-syllable word
 * could be one, are asked of the same model with the names of now weighing three times another name, as when these
 * lists were first drawn. Ten times would leave out older and foreign names the list has (카야, 존슨); the same
 * weight for every name lets in pieces of the foreign words people write (텔레, 머니). The engine still scores words
 * with the model above.
 */
const LIST_WEIGHT = 3;
const listModel = train(examples.map((row) => ({ ...row, weight: row.weight > 1 ? LIST_WEIGHT : 1 })), best.l2, EPOCHS);
const listShape = (word: string) =>
  scoreWith(listModel, shapeFeatures(word).filter(kept).map((name) => index(name, false)).filter((id): id is number => id !== undefined));

/** Two-syllable words by their first syllable: { 가: "게격결…" }. */
const byFirst = (words: Iterable<string>) => {
  const table: Record<string, string> = {};
  for (const word of [...words].filter((w) => w.length === 2).sort()) table[word[0]] = (table[word[0]] ?? "") + word[1];
  return table;
};

// A given name people bear: listed with two surnames, or listed once and shaped like a name.
const NAME_LIKE = 0.5;
/** 나랑, 나만, 제가, 너는: a pronoun and its particle, whoever the list of people calls so. */
const PRONOUN_WITH_PARTICLE = /^[나너저제내네니][랑도는만와를가의]$/;
const handWord = (word: string) =>
  isCommonWord(word) || ROLE_NOUNS.has(word) || PRONOUNS.has(word) || GIVEN_NAMES.has(word) || WORD_LIKE_GIVEN_NAMES.has(word) || PRONOUN_WITH_PARTICLE.test(word);
/**
 * 보드, 락스, 르치: a consonant before ㅡ with nothing under it is how a foreign word is written. The list of people
 * has such pieces of foreign names by the hundred, and the engine reads none of them as a given name (names.ts).
 */
const foreign = (name: string) => Array.from(name).some((syllable) => { const parts = decompose(syllable); return !!parts && parts.vowel === "ㅡ" && !parts.final && parts.initial !== "ㅇ"; });
const borne = [...new Set([...bearers.keys(), ...people])].filter((name) => name.length === 2 && !common.has(name) && !stems.has(name) && !handWord(name) && !foreign(name))
  .filter((name) => borneBy(name) >= 2 || listShape(name) >= NAME_LIKE).sort();
const known = borne.filter((name) => !uncounted.has(name));
const few = known.filter((name) => borneBy(name) <= BORNE_BY_FEW);
const widely = borne.filter((name) => uncounted.has(name) && borneBy(name) >= WIDELY_BORNE);
const shared = borne.filter((name) => uncounted.has(name) && borneBy(name) < WIDELY_BORNE);
// 영웅, 상식, 연주: an ordinary word that many people are also called.
const wordlike = [...bearers.keys()].filter((name) => name.length === 2 && common.has(name) && borneBy(name) >= WIDELY_BORNE && !handWord(name) && !foreign(name)).sort();
const namesBody = JSON.stringify({
  source:
    "mecab-ko-dic (PyPI package 1.0.0, Apache-2.0): given names of the people it lists. known: nothing else in the dictionary; " +
    `few: such a name listed with ${BORNE_BY_FEW} surnames at most, kept apart from the known; widely: also an entry without a count, ` +
    `but listed with ${WIDELY_BORNE} surnames or more; shared: such an entry with fewer; wordlike: an ordinary word listed with ${WIDELY_BORNE} surnames or more`,
  known: byFirst(known.filter((name) => borneBy(name) > BORNE_BY_FEW)), few: byFirst(few), widely: byFirst(widely), shared: byFirst(shared), wordlike: byFirst(wordlike),
});
writeFileSync(path.join(models, "given-names.json"), namesBody);

// Words of three and four syllables matter only where they could be cut into a name: 국정원 (국 + 정원),
// 고양이 (고양 + 이), 우리나라 (우리나 + 라).
const longer = [...common].filter((word) => word.length >= 3 && (familyNames.has(word[0]) || COMPOUND_SURNAMES.has(word.slice(0, 2)) || word.endsWith("이")));
// 어린이, 원숭이, 움직이(다): any entry, counted or not, says the 이 is part of the word.
const withI = [...uncounted, ...stems].filter((word) => word.length === 3 && word.endsWith("이") && hasFinal(word[1]));
// 예비비, 추모비, 전자석: a noun of three syllables is not a full name, counted or not, unless the list of people
// has it as well (강우진). Kept are those whose last two syllables the engine could take for a given name.
const nameable = (given: string) =>
  positives.has(given) || bearers.has(given) || people.has(given) || listShape(given) >= NAME_LIKE || Array.from(given).every((c) => NAME_SYLLABLES.has(c));
const cuttable = [...longNouns].filter((word) => SURNAMES.has(word[0]) && !fullNames.has(word) && !common.has(word) && nameable(word.slice(1)));
const three = [...new Set([...longer.filter((word) => word.length === 3), ...withI, ...cuttable])].sort();
const four = longer.filter((word) => word.length === 4 && (COMPOUND_SURNAMES.has(word.slice(0, 2)) || /[라란래이]$/.test(word))).sort();
const shortStems = [...stems].filter((word) => word.length === 2).sort();
// 대충, 그래, 하긴, 종일: what open-korean-text lists as an adverb, an interjection, a conjunction or a determiner, and no
// list of given names has. Written bare at the start of a message (대충 나 무시함, 그래 나 무시해라), such a word
// says how or when, not who. The list of people is left out of this: it has 아니 and 대충 under two surnames.
const named = new Set(
  Object.entries(sources).filter(([source]) => !source.includes("mecab-ko-dic")).flatMap(([, names]) => names).filter((name) => !held.has(name)),
);
const adverbs = [...new Set(hangul([...list("adverb/adverb.txt"), ...list("auxiliary/exclamation.txt"), ...list("auxiliary/conjunctions.txt"), ...list("auxiliary/determiner.txt")], 2, 2))]
  .filter((word) => !named.has(word) && !GIVEN_NAMES.has(word) && !WORD_LIKE_GIVEN_NAMES.has(word));
// 한결, 상호, 초롱: a given name of those lists that the dictionaries also have as an adverb (open-korean-text's list of
// adverbs, or mecab-ko-dic's MAG). Written bare, such a word tells how as often as who (한결 나음), so the engine reads it
// as someone only where the sentence gives a person.
const adverbNames = [
  ...new Set([...hangul(list("adverb/adverb.txt"), 2, 2), ...entries.filter((entry) => entry.surface.length === 2 && entry.tag === "MAG").map((entry) => entry.surface)]),
]
  .filter((word) => named.has(word) || GIVEN_NAMES.has(word) || WORD_LIKE_GIVEN_NAMES.has(word))
  .sort();
// 소리치(는), 가르치(는), 지나가(는): a stem of three syllables that could be cut into a surname and a given name.
const longStems = [...stems].filter((word) => word.length === 3 && SURNAMES.has(word[0]) && nameable(word.slice(1))).sort();
const wordsBody = JSON.stringify({
  source:
    "open-korean-text 2.1.0 and mecab-ko-dic (PyPI package 1.0.0), both Apache-2.0, with the places of ai/data/places.json and the words of ai/data/everyday-words.json. two: ordinary words; three, four: words that could be cut into a name; " +
    "stems: verb and adjective stems of two syllables; stem: of one; longStems: of three, where they could be cut into a surname and a given name; " +
    "adverbs: two-syllable adverbs, interjections, conjunctions and determiners that no list of given names has; adverbNames: given names of those lists that are also adverbs",
  two: byFirst(common), three: three.join(""), four: four.join(""), stems: byFirst(shortStems), stem: [...oneSyllableStems].sort().join(""), longStems: longStems.join(""),
  adverbs: byFirst(adverbs), adverbNames: byFirst(adverbNames),
});
writeFileSync(path.join(models, "words.json"), wordsBody);

// ---------------------------------------------------------------------------------------------------------
// The word lists of the spacing model's lattice
// ---------------------------------------------------------------------------------------------------------
const writtenOften = new Map<string, number>();
for (const line of list("freq/entity-freq.txt.gz")) {
  const [word, score] = line.split("\t");
  if (HANGUL.test(word)) writtenOften.set(word, Number(score));
}
const spacing = spacingWords({
  entries: everyEntry,
  nouns: list("noun/nouns.txt"),
  stems: [...list("verb/verb.txt"), ...list("adjective/adjective.txt")],
  verbEndings: list("verb/eomi.txt"),
  writtenOften,
  stemsOfTwo: shortStems,
  two: [...common].filter((word) => word.length === 2),
  three,
  four,
  places: places.places,
  everyday, daily,
});
const spacingBody = JSON.stringify({
  source:
    "open-korean-text 2.1.0 and mecab-ko-dic (PyPI package 1.0.0), both Apache-2.0: what the word lattice of the spacing model looks up beside words.json. " +
    "nouns3, nouns4: nouns and places of three and four syllables words.json leaves out; long: nouns and places of five and six syllables; stems3, stems4, stemsLong: verb and adjective stems of three, four, and five or six syllables; endings: endings written often; rareEndings: endings counted but rare; " +
    "often: two-syllable words written often; seldom, seldomStems: two-syllable words and stems the dictionary met less often than those it has no count for; others: adverbs, conjunctions, pronouns and determiners of two to four syllables; notNouns: two-syllable entries known only as a form of a verb or an ending",
  ...spacing.lists,
});
writeFileSync(path.join(models, "spacing-words.json"), spacingBody);
// Not a list of the engine: words for scripts/spacing-text.ts to write into the sentences the spacing model learns from.
const unlistedBody =
  JSON.stringify(
    {
      provenance:
        "Written by scripts/train-names.ts (npm run ai:names) from mecab-ko-dic (PyPI package 1.0.0, Apache-2.0): nouns of three to six syllables the dictionary lists whole, " +
        "not as a compound of its entries, and has no count for, that the word lists of the lattice (words.json, spacing-words.json) do not hold and that its list of people does not have. " +
        "A share of them, chosen by a hash of the word (scripts/spacing-words.ts).",
      purpose:
        "Read by scripts/spacing-text.ts: each word is written into a sentence the spacing model learns from, as a stand-in for the loan words, brands and places those lists do not hold. " +
        "No word starts inside one, however the lattice of the model reads it.",
      words: spacing.unlisted.join(" "),
    },
    null,
    1,
  ) + "\n";
writeFileSync(path.join(root, "ai/data/unlisted-words.json"), unlistedBody);

const twoSyllables = (words: Iterable<string>) => [...words].filter((word) => word.length === 2).length;
const report = {
  sources: {
    "open-korean-text": { archive: JAR.url, sha256: JAR.sha256, license: "Apache-2.0" },
    "mecab-ko-dic": { archive: DIC.url, sha256: DIC.sha256, file: DIC.member, license: "Apache-2.0", entries: entries.length },
  },
  heldOutNames: held.size,
  names: { total: positives.size, sources: counts },
  words: {
    total: negatives.size, ordinary: twoSyllables(common), uncounted: twoSyllables(uncounted), uncountedShapedLikeANameLeftOut: leftOut, adverbs: adverbs.length, adverbNames,
    writtenInTweets: { list: "freq/entity-freq.txt.gz (open-korean-text)", confirmedAt: SEEN, confirmed: confirmed.filter((word) => word.length === 2).length, confirmedOfThreeSyllables: confirmed.filter((word) => word.length === 3).length, addedAt: OFTEN, added: written.length },
  },
  features: featureNames.length,
  optimizer: { method: "full-batch AdaGrad, balanced classes", epochs: EPOCHS, l2: best.l2, modernNameWeight: MODERN_WEIGHT, minSyllableFeature: MIN_SYLLABLE_FEATURE },
  listsDecidedBy: { modernNameWeight: LIST_WEIGHT, decides: "names the list of people has once, and three-syllable words that could be cut into a name" },
  crossValidation: { folds: 5, by: "word", compared, selected: best },
  givenNames: {
    nameLikeAbove: NAME_LIKE, widelyBorneFrom: WIDELY_BORNE, borneByFewUpTo: BORNE_BY_FEW, known: known.length, knownBorneByFew: few.length, widely: widely.length, shared: shared.length, wordlike: wordlike.length,
    heldOutAmongKnown: known.filter((name) => held.has(name)).length, heldOutAmongWidely: widely.filter((name) => held.has(name)).length,
    heldOutAmongShared: shared.filter((name) => held.has(name)).length, heldOutAmongWordlike: wordlike.filter((name) => held.has(name)).length,
  },
  files: {
    "name-shape.json": { bytes: Buffer.byteLength(shapeBody), sha256: sha(shapeBody), weights: Object.keys(weights).length },
    "words.json": {
      bytes: Buffer.byteLength(wordsBody), sha256: sha(wordsBody), two: twoSyllables(common), three: three.length, threeUncountedNouns: cuttable.length,
      four: four.length, stems: shortStems.length, stem: oneSyllableStems.size, longStems: longStems.length,
    },
    "given-names.json": { bytes: Buffer.byteLength(namesBody), sha256: sha(namesBody) },
    "spacing-words.json": { bytes: Buffer.byteLength(spacingBody), sha256: sha(spacingBody), ...spacing.counts },
  },
  trainingData: { "ai/data/unlisted-words.json": { bytes: Buffer.byteLength(unlistedBody), sha256: sha(unlistedBody), ...spacing.unlistedCounts } },
};
writeFileSync(path.join(root, "ai/training/names-model.json"), JSON.stringify(report, null, 1) + "\n");
console.log(JSON.stringify(report, null, 1));
