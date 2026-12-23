/**
 * Trains the spacing model of src/domain/ai/spacing.ts: where a run of Hangul written without spaces breaks into
 * words ("어제민수가저를밀쳤어요" → 어제 · 민수가 · 저를 · 밀쳤어요).
 *
 *   node --import tsx scripts/train-spacing.ts            train, choose the split, write the model and the report
 *   node --import tsx scripts/train-spacing.ts --dry      train and report without writing
 *   --l1 --l2 --alpha --epochs                            the training settings (defaults below)
 *
 * Text (scripts/spacing-text.ts). Correctly spaced sentences that need no permission: the training sentences of
 * ai/data written for this project (never an evaluation file), the conversation patterns of ai/llm/dialogue.ts and the
 * knowledge sentences of src/domain/ai/llm/knowledge.ts expanded, sentences that put the hand-written names of
 * ai/data/names.json in the places a name takes, and the official statutes and court decisions in ai/data (public
 * works). Words of the dictionary that no list of the lattice holds (ai/data/unlisted-words.json) are written into
 * sentences too, so that the model meets long words the lattice cannot read and learns to leave them whole.
 *
 * Examples. Each sentence is cut into runs of words written together, the way a person leaves spaces out: with no
 * space at all, with every space kept or dropped at even odds, with a fifth of them dropped, and as written; and one
 * of its words is written alone, as a message of one word is (채율이요), so that text with no space is not always
 * taken to be many words. Each place between two syllables of a run is an example: a word starts there, or it does
 * not. How the whole sentence is then spaced is part of every example of it (spacing.ts spacingContext).
 *
 * Words. Before any example is made, the words the casual text writes that no dictionary list has (알바, 캡처,
 * 단톡방) and the listed nouns it writes often are read from the text (spacing-text.ts seenWords) and told to the word
 * lattice of spacing-lattice.ts, whose readings are features of every example. They are written into the model, so
 * the lattice reads the same words wherever the model runs. While the examples are made the lattice forgets part of
 * what it knows, sentence by sentence (below, "what the lattice forgets"): text people write has names and words no
 * list holds, and a model that never saw the lattice misread would trust it everywhere.
 *
 * Model. Logistic regression over the features of spacing.ts boundaryFeatures, trained with FTRL-Proximal: the L1
 * term leaves most of the million features at zero, so the model keeps the ones that carry over to new text. A
 * tenth of the sentences of each source is held out by a hash of the sentence; the held-out text gives the scores
 * in the report. The log-odds a split must reach in text spaced as people space is chosen so that almost no word
 * written correctly is cut, which matters more there than finding every missing space; text with no space or few gets
 * its own, lower one (spacing.ts splitOf). Both are chosen on the dev half of
 * ai/data/spacing-eval.json when that file is there (its test half is never read here, but for its names, which are
 * left out of the sentences made up below), and on the held-out text. The two of the run this one replaces
 * (ai/training/spacing-run.json) are kept while they still meet their rules: see "the splits of the last run".
 *
 * Outputs src/domain/ai/models/spacing.json and ai/training/spacing-run.json. Deterministic, given the two splits of
 * the report it replaces.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { boundaryFeatures, boundaryPlace, splitOf, startsOf, type SpacingContext } from "../src/domain/ai/spacing";
import { forgetting, learnWords, type WordList } from "../src/domain/ai/spacing-lattice";
import { bareWord } from "../src/domain/ai/text";
import { KEEPS, clean, evalData, evalNames, hashOf, headCounts, heldOut, mulberry32, names, readData, readText, root, seenWords, sha, sources, used, writtenAs } from "./spacing-text";

// ---- the splits of the last run ----------------------------------------------------------------------------------
/**
 * The splits of the run this one replaces, where its report is there. Each split is chosen against a bound, and from
 * one run to the next the same split falls a word or two on either side of it: of some 15,000 held-out words, one cut
 * more or less. Chosen anew every time the splits move back and forth (1.75 and -0.25, then 1.5 and -0.75 after a
 * change to the text that left the scores where they were), and the model cuts more words it never met for no gain.
 * So a split stays while it still meets its rule, and moves where it no longer does or another is clearly better.
 * Read before anything is trained: a report that cannot be read stops the run here, not after it.
 */
const REPORT = "ai/training/spacing-run.json";
function lastSplits(): Partial<Splits> {
  const file = path.join(root, REPORT);
  if (!existsSync(file)) return {};
  const report = JSON.parse(readFileSync(file, "utf8")) as { split?: { chosen?: unknown }; glued?: { chosen?: unknown } };
  const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
  return { split: number(report.split?.chosen), glued: number(report.glued?.chosen) };
}
const last = lastSplits();

// The word lists and the name models the features are read with (scripts/train-names.ts builds them): in the report.
for (const file of ["words.json", "spacing-words.json", "given-names.json", "name-shape.json"]) readText(`src/domain/ai/models/${file}`);

// The words of the text the lattice has no list for: read first, since every feature below is read with them.
const seen = seenWords();
learnWords(seen);
console.log(`words of the text told to the lattice: ${seen.length}`);

// ---- what the lattice forgets ------------------------------------------------------------------------------------
/**
 * The lattice knows nearly every word of this text: its words were just told to it, and about half the names put in
 * its sentences are in its lists of given names (the other half it reads by their looks, as it would a name it never
 * met). Text people write has far more names no list holds and words no dictionary has, and there the lattice
 * misreads (예나톡 as 예나 and 톡, 군의원 as 군의 and 원). A model that never saw it misread trusts it everywhere. So
 * for every way a sentence is written here the lattice forgets part of what it knows: half the given names, and of the
 * other words the share below, less for a word the text writes more than RARE times, since a word written that often
 * is one any list would hold. The same is done to the held-out text where the split for spaced text is chosen.
 */
const FORGET: Record<WordList, number> = { name: 0.5, seen: 0.3, noun: 0.2, stem: 0.1 };
const RARE = 3;
const writtenTimes = headCounts();
/** A number in [0, 1) from the word and the draw: FNV-1a, then mixed. */
const chanceOf = (word: string, draw: number) => {
  let h = (0x811c9dc5 ^ draw) >>> 0;
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 0x01000193);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 4294967296;
};
const forgetIn = (draw: number) =>
  forgetting((word, list) => chanceOf(word, draw) < FORGET[list] * (list === "name" ? 1 : Math.min(1, RARE / (writtenTimes.get(word) ?? 1))));

// Features as numbers: every place of every run of every training sentence, its feature ids end to end.
const featureIds = new Map<string, number>();
const idOf = (feature: string) => {
  let id = featureIds.get(feature);
  if (id === undefined) featureIds.set(feature, (id = featureIds.size));
  return id;
};
let ids = new Int32Array(1 << 22), filled = 0;
const ends: number[] = [];
const labels: number[] = [];
const weights: number[] = [];
const push = (id: number) => {
  if (filled === ids.length) {
    const grown = new Int32Array(ids.length * 2);
    grown.set(ids);
    ids = grown;
  }
  ids[filled++] = id;
};
const chance = mulberry32(7);
let draw = 0;
const counts: Record<string, { sentences: number; heldOut: number; places: number; starts: number }> = {};
for (const source of sources) {
  const count = (counts[source.name] = { sentences: source.sentences.length, heldOut: 0, places: 0, starts: 0 });
  for (const sentence of source.sentences) {
    if (heldOut(sentence)) {
      count.heldOut++;
      continue;
    }
    // The sentence spaced four ways, and one of its words alone, as a message of one word is written (알겠습니다,
    // 채율이요): text with no space that is still one word.
    const words = sentence.split(" ").filter((word) => (word.match(/[가-힣]/g)?.length ?? 0) >= 2);
    const variants = KEEPS.map((keep) => writtenAs(sentence, keep, chance));
    if (words.length > 1) variants.push(writtenAs(words[Math.floor(chance() * words.length)], 1, chance));
    for (const { runs, context } of variants) {
      forgetIn(++draw);
      for (const run of runs)
        for (let at = 1; at < run.chars.length; at++) {
          if (!boundaryPlace(run.chars, at)) continue;
          for (const feature of boundaryFeatures(run.chars, at, context)) push(idOf(feature));
          ends.push(filled);
          const start = run.starts.has(at) ? 1 : 0;
          labels.push(start);
          weights.push(source.weight);
          count.places++;
          count.starts += start;
        }
    }
  }
}
forgetting();
const places = labels.length;
console.log(`examples: ${places} places, ${featureIds.size} features`, counts);

// ---- training: FTRL-Proximal -----------------------------------------------------------------------------------
const option = (name: string, fallback: number) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? Number(process.argv[at + 1]) : fallback;
};
const ALPHA = option("alpha", 0.1), BETA = 1, L1 = option("l1", 20), L2 = option("l2", 1), EPOCHS = option("epochs", 3);
const z = new Float64Array(featureIds.size), n2 = new Float64Array(featureIds.size);
let zBias = 0, nBias = 0;
const weightOf = (id: number) => {
  const zi = z[id];
  return Math.abs(zi) <= L1 ? 0 : -(zi - Math.sign(zi) * L1) / ((BETA + Math.sqrt(n2[id])) / ALPHA + L2);
};
const biasNow = () => -zBias / ((BETA + Math.sqrt(nBias)) / ALPHA);
const order = Array.from({ length: places }, (_, i) => i);
const shuffle = mulberry32(11);
const current = new Float64Array(64);
for (let epoch = 0; epoch < EPOCHS; epoch++) {
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(shuffle() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  let loss = 0, total = 0;
  for (const n of order) {
    const from = n ? ends[n - 1] : 0, to = ends[n];
    const bias = biasNow();
    let score = bias;
    for (let k = from; k < to; k++) score += current[k - from] = weightOf(ids[k]);
    const p = 1 / (1 + Math.exp(-score));
    const y = labels[n], weight = weights[n];
    loss -= weight * (y ? Math.log(p + 1e-12) : Math.log(1 - p + 1e-12));
    total += weight;
    const g = (p - y) * weight;
    for (let k = from; k < to; k++) {
      const id = ids[k];
      const sigma = (Math.sqrt(n2[id] + g * g) - Math.sqrt(n2[id])) / ALPHA;
      z[id] += g - sigma * current[k - from];
      n2[id] += g * g;
    }
    const sigma = (Math.sqrt(nBias + g * g) - Math.sqrt(nBias)) / ALPHA;
    zBias += g - sigma * bias;
    nBias += g * g;
  }
  console.log(`epoch ${epoch + 1}: loss ${(loss / total).toFixed(4)}`);
}

// ---- the weights kept ------------------------------------------------------------------------------------------
const kept = [...featureIds]
  .map(([feature, id]) => [feature, +weightOf(id).toFixed(3)] as const)
  .filter(([, weight]) => weight !== 0)
  .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const pruned = new Map(kept);
const roundedBias = +biasNow().toFixed(3);
const score = (chars: string[], at: number, context: SpacingContext) => {
  let sum = roundedBias;
  for (const feature of boundaryFeatures(chars, at, context)) sum += pruned.get(feature) ?? 0;
  return sum;
};

// ---- scores and the split threshold ------------------------------------------------------------------------------
type Tally = { tp: number; fp: number; fn: number; words: number; cutWords: number; loss: number; examples: number };
/** The splits: for text spaced as people space, and for text with no space or few (spacing.ts splitOf). */
type Splits = { split: number; glued: number };
const splitIn = (splits: Splits, context: SpacingContext) => splitOf(context, splits);
/** With `forgetful`, the lattice forgets part of what it knows for each sentence, as it did while the examples were made. */
function tally(splits: Splits, sentences: string[], keep: number, seed: number, forgetful = false): Tally {
  const t: Tally = { tp: 0, fp: 0, fn: 0, words: 0, cutWords: 0, loss: 0, examples: 0 };
  const draw = mulberry32(seed);
  for (const sentence of sentences) {
    if (forgetful) forgetIn(hashOf(sentence) ^ seed);
    const { runs, context } = writtenAs(sentence, keep, draw);
    for (const run of runs) {
      let cut = false;
      const scores = run.chars.map((_, at) => (boundaryPlace(run.chars, at) ? score(run.chars, at, context) : -Infinity));
      const found = new Set(startsOf(run.chars, (at) => scores[at], splitIn(splits, context)));
      for (let at = 1; at < run.chars.length; at++) {
        if (!boundaryPlace(run.chars, at)) continue;
        const predicted = found.has(at);
        const truth = run.starts.has(at);
        const p = 1 / (1 + Math.exp(-scores[at]));
        t.loss -= truth ? Math.log(p + 1e-12) : Math.log(1 - p + 1e-12);
        t.examples++;
        if (predicted && truth) t.tp++;
        else if (predicted) { t.fp++; cut = true; }
        else if (truth) t.fn++;
      }
      // A run of one word: was it cut although it was written correctly?
      if (!run.starts.size) {
        t.words++;
        if (cut) t.cutWords++;
      }
    }
  }
  forgetting();
  return t;
}
const rates = (t: Tally) => ({
  precision: +(t.tp / Math.max(1, t.tp + t.fp)).toFixed(4),
  recall: +(t.tp / Math.max(1, t.tp + t.fn)).toFixed(4),
  f1: +((2 * t.tp) / Math.max(1, 2 * t.tp + t.fp + t.fn)).toFixed(4),
  loss: +(t.loss / Math.max(1, t.examples)).toFixed(4),
});
const cutRate = (t: Tally) => +(t.cutWords / Math.max(1, t.words)).toFixed(5);
const heldOutSentences = Object.fromEntries(sources.map((source) => [source.name, source.sentences.filter(heldOut)]));
const casual = [...heldOutSentences.written, ...heldOutSentences.conversation, ...heldOutSentences.names];

// The dev half of the spacing evaluation, when it is there: correctly spaced sentences written apart from all the
// text above. The test half is not read.
const dev: string[] = evalData ? evalData.dev.map((item: { text: string }) => clean(item.text)) : [];
if (dev.length) used.set("ai/data/spacing-eval.json#dev", sha(JSON.stringify(dev)));

// The split for text with spaces: the lowest log-odds at which at most one correctly written word in 1,000 is cut, on
// the dev text when there is one and on the casual and the official held-out text either way: the official text has
// the long words of news and notices (신용평가사, 전국철도노동조합) that casual text lacks. Words people write
// correctly are far more common than runs they write together.
const CANDIDATES = Array.from({ length: 33 }, (_, i) => i * 0.25 - 3);
const both = (split: number): Splits => ({ split, glued: split });
const sweep = CANDIDATES.filter((split) => split >= 0).map((split) => {
  const row: Record<string, unknown> = {
    split,
    heldOutCut: cutRate(tally(both(split), casual, 1, 1)),
    officialCut: cutRate(tally(both(split), heldOutSentences.official, 1, 8)),
    heldOutCutForgetful: cutRate(tally(both(split), casual, 1, 1, true)),
    officialCutForgetful: cutRate(tally(both(split), heldOutSentences.official, 1, 8, true)),
    unlistedCut: cutRate(tally(both(split), heldOutSentences.unlisted, 1, 9)),
    heldOutHalf: rates(tally(both(split), casual, 0.5, 3)),
  };
  if (dev.length) {
    row.devCut = cutRate(tally(both(split), dev, 1, 4));
    row.devCutForgetful = cutRate(tally(both(split), dev, 1, 4, true));
    row.devHalf = rates(tally(both(split), dev, 0.5, 6));
  }
  return row;
});
const CUT_RATES = ["heldOutCut", "officialCut", "heldOutCutForgetful", "officialCutForgetful", "devCut", "devCutForgetful"];
const CUT_BOUND = 0.001;
/** A lower split takes the place of the last one only where it cuts at most this share of the bound: clearly under it, not on its edge. */
const CLEARLY = 0.75;
const meets = (row: Record<string, unknown>, bound: number) => CUT_RATES.every((rate) => row[rate] === undefined || (row[rate] as number) <= bound);
const lowestSplit = (sweep.find((row) => meets(row, CUT_BOUND)) ?? sweep[sweep.length - 1]).split as number;
const clearSplit = (sweep.find((row) => meets(row, CLEARLY * CUT_BOUND)) ?? sweep[sweep.length - 1]).split as number;
// The last split stays between the two: it still meets the bound, and no lower one is clearly under it. Where a lower
// one is, the lowest of those takes its place; where the last one no longer meets the bound, or there is none, the lowest
// that does.
const keptSplit = last.split !== undefined && sweep.some((row) => row.split === last.split) && last.split >= lowestSplit && last.split <= clearSplit;
const split = keptSplit ? last.split! : last.split !== undefined && last.split > clearSplit ? clearSplit : lowestSplit;
console.log(sweep.map((row) => JSON.stringify(row)).join("\n"));

// The split for text with no space at all, or with five or more syllables a word (spacing.ts splitOf): there every
// place is the model's to decide, so the one that gets most places right (F1, the highest within half a point of the
// best) on the dev text with its spaces taken out, or on the casual held-out text when there is no dev text. Never
// above the split for spaced text, and only where at most one word in 50 of the casual held-out text that stands
// alone (a message of one word, 알겠습니다) is cut: some of those are cuts the standard spacing makes, since the text
// was not all written to it (음성메시지 for 음성 메시지), so the bound cannot be that of spaced text.
const ALONE_CUT = 0.02;
const alone = [...new Set(casual.flatMap((sentence) => sentence.split(" ")).map((word) => bareWord(word).text).filter((word) => (word.match(/[가-힣]/g)?.length ?? 0) >= 3))];
const gluedSweep = CANDIDATES.filter((glued) => glued <= split).map((glued) => {
  const row: Record<string, unknown> = {
    glued,
    aloneCut: cutRate(tally({ split, glued }, alone, 1, 7)),
    heldOutGlued: rates(tally({ split, glued }, casual, 0, 2)),
    heldOutHalf: rates(tally({ split, glued }, casual, 0.5, 3)),
  };
  if (dev.length) {
    row.devGlued = rates(tally({ split, glued }, dev, 0, 5));
    row.devHalf = rates(tally({ split, glued }, dev, 0.5, 6));
  }
  return row;
});
/**
 * Of `rows` (from the highest split down), the highest one whose F1 is within half a point of the best: where F1 is
 * about the same, fewer cuts.
 */
const NEAR_BEST = 0.005;
function nearBest(rows: Array<Record<string, unknown>>, f1: (row: Record<string, unknown>) => number) {
  const best = Math.max(...rows.map(f1));
  return rows.find((row) => f1(row) >= best - NEAR_BEST);
}
const f1Of = (row: Record<string, unknown>) => ((dev.length ? row.devGlued : row.heldOutGlued) as { f1: number }).f1;
const allowed = [...gluedSweep].reverse().filter((row) => (row.aloneCut as number) <= ALONE_CUT);
const bestGlued = (nearBest(allowed, f1Of) ?? gluedSweep[gluedSweep.length - 1]).glued as number;
/** The last split for run-together text stays while its F1 is within a point of the best: some 16 of the 874 places a word starts at in the dev text. */
const KEEP_NEAR = 0.01;
const lastGlued = allowed.find((row) => row.glued === last.glued);
const keptGlued = lastGlued !== undefined && f1Of(lastGlued) >= Math.max(...allowed.map(f1Of)) - KEEP_NEAR;
const glued = keptGlued ? last.glued! : bestGlued;
console.log(gluedSweep.map((row) => JSON.stringify(row)).join("\n"));

const chosen: Splits = { split, glued };

const evaluation = Object.fromEntries(
  sources.map((source) => {
    const sentences = heldOutSentences[source.name];
    return [source.name, {
      sentences: sentences.length,
      correctlyWrittenWordsCut: cutRate(tally(chosen, sentences, 1, 3)),
      noSpaces: rates(tally(chosen, sentences, 0, 4)),
      halfTheSpaces: rates(tally(chosen, sentences, 0.5, 5)),
    }];
  }),
);

// ---- output ----------------------------------------------------------------------------------------------------
const body = JSON.stringify({ bias: roundedBias, split: chosen.split, glued: chosen.glued, seen: seen.join(" "), weights: Object.fromEntries(pruned) }) + "\n";
const report = {
  model: "spacing",
  description:
    "Logistic regression over the characters around each place between two Hangul syllables, the ordinary words of words.json and spacing-words.json around it, how the cheapest reading of the run as dictionary words passes it (spacing-lattice.ts) and how the text is spaced, trained with FTRL-Proximal on correctly spaced text with spaces taken out. No pretrained weights.",
  data: Object.fromEntries([...used].sort()),
  sources: Object.fromEntries(sources.map((source) => [source.name, { weight: source.weight, ...counts[source.name] }])),
  namesLeftOut: { file: "ai/data/spacing-eval.json", names: evalNames.size, from: "ai/data/names.json", given: readData("ai/data/names.json").given.length - names.length },
  seenWords: { count: seen.length, bytes: Buffer.byteLength(seen.join(" ")), from: "written, conversation and knowledge text without its held-out sentences" },
  examples: { places, features: featureIds.size, keptSpaces: KEEPS },
  training: { method: "FTRL-Proximal", epochs: EPOCHS, alpha: ALPHA, beta: BETA, l1: L1, l2: L2 },
  weights: { kept: pruned.size },
  split: {
    chosen: chosen.split,
    rule:
      (dev.length
        ? `lowest log-odds at which at most ${CUT_BOUND * 100}% of correctly written words are cut on the dev half of ai/data/spacing-eval.json, on the casual held-out text and on the official held-out text, each read with all the lattice knows and with part of it forgotten as in training`
        : `lowest log-odds at which at most ${CUT_BOUND * 100}% of correctly written words of the casual and of the official held-out text are cut, each read with all the lattice knows and with part of it forgotten as in training`) +
      `; the split of the run this one replaces is kept while it meets that bound and no lower one cuts at most ${CLEARLY * 100}% of it; where one does, the lowest of those takes its place`,
    last: last.split ?? null,
    lowest: lowestSplit,
    lowestClearlyUnder: clearSplit,
    keptLast: keptSplit,
    sweep,
  },
  glued: {
    chosen: chosen.glued,
    rule:
      (dev.length
        ? `for text with no space at all or five or more syllables a word: the log-odds, at most the split above, with the best F1 (the highest within ${NEAR_BEST * 100} points of the best) on the dev half of ai/data/spacing-eval.json with its spaces taken out, among those that cut at most ${ALONE_CUT * 100}% of the words of 3+ syllables of the casual held-out text written alone`
        : `for text with no space at all or five or more syllables a word: the log-odds, at most the split above, with the best F1 (the highest within ${NEAR_BEST * 100} points of the best) on the casual held-out text with its spaces taken out, among those that cut at most ${ALONE_CUT * 100}% of its words of 3+ syllables written alone`) +
      `; the one of the run this one replaces is kept while it is among those and its F1 is within ${KEEP_NEAR * 100} points of the best`,
    last: last.glued ?? null,
    best: bestGlued,
    keptLast: keptGlued,
    alone: alone.length,
    sweep: gluedSweep,
  },
  heldOut: evaluation,
  output: { file: "src/domain/ai/models/spacing.json", bytes: Buffer.byteLength(body), sha256: sha(body) },
};
console.log(JSON.stringify({ split: chosen, heldOut: evaluation, kept: pruned.size, bytes: Buffer.byteLength(body) }, null, 1));
if (!process.argv.includes("--dry")) {
  writeFileSync(path.join(root, "src/domain/ai/models/spacing.json"), body);
  writeFileSync(path.join(root, "ai/training/spacing-run.json"), JSON.stringify(report, null, 1) + "\n");
}
