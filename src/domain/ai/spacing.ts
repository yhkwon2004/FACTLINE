/**
 * Where a run of Hangul written without spaces breaks into words: "어제민수가저를밀쳤어요" is read as 어제 · 민수가 ·
 * 저를 · 밀쳤어요. People typing on a phone leave spaces out ("어제민수가 나 때렸어", "안왔어요"), and every reader
 * after the tokenizer looks for a name or a particle at the start and end of a word.
 *
 * A logistic model scores each place between two Hangul syllables from the characters around it, the ordinary words
 * of models/words.json that end, start or run across the place, and how the rest of the text is spaced: a run of
 * five syllables in a sentence spaced as people usually space is most often one word (학교에서는), while a sentence
 * with no space at all is many. It was trained by scripts/train-spacing.ts on correctly spaced text written for this
 * project and on the official statutes in ai/data, with some of the spaces taken out. It never changes the text: it
 * only says where a token starts, so every span stays a piece of what the person wrote.
 */
import { COMPOUND_SURNAMES, SURNAMES } from "./lexicon";
import { GIVEN_NAMES, WORD_LIKE_GIVEN_NAMES } from "./name-lists";
import { shapeFeatures } from "./name-shape";
import givenNames from "./models/given-names.json";
import shapeModel from "./models/name-shape.json";
import model from "./models/spacing.json";
import words from "./models/words.json";

/**
 * `split`: the log-odds a place must reach to start a word in text spaced as people space, where most words are written
 * correctly and cutting one is worse than missing a space. `glued`: the same for text with no space at all, or with
 * so few that words must have run together (five or more syllables a word, density 6 and 7): there every place is the
 * model's to decide.
 */
type SpacingModel = { bias: number; split: number; glued?: number; weights: Record<string, number> };

const SPACING = model as SpacingModel;
const GLUED = new Set(["s", "6", "7"]);
/** Which split holds for text spaced as `context` says; shared by training and the engine. */
export const splitOf = (context: SpacingContext, splits: Pick<SpacingModel, "split" | "glued">) =>
  GLUED.has(context.density) ? splits.glued ?? splits.split : splits.split;
/** The split for text spaced as `context` says. */
export const splitFor = (context: SpacingContext) => splitOf(context, SPACING);
const WEIGHTS = new Map(Object.entries(SPACING.weights));

/** Outside the run: a known boundary. */
const EDGE = "_";

/** The character as the model sees it: a syllable or a jamo as itself, digits, Latin letters and marks as classes. */
function seen(char: string | undefined) {
  if (char === undefined) return EDGE;
  if (/[가-힣ㄱ-ㅣ]/.test(char)) return char;
  if (/[0-9]/.test(char)) return "0";
  if (/[A-Za-z]/.test(char)) return "a";
  if (/[.,!?…~]/.test(char)) return ".";
  return "#";
}

const syllable = (char: string | undefined) => char !== undefined && char >= "가" && char <= "힣";
const digit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9";

// ---- ordinary words ----------------------------------------------------------------------------------------------
type Words = { two: Record<string, string>; three: string; four: string };
const WORDS = words as unknown as Words;
const pieces = (all: string, size: number) => {
  const set = new Set<string>();
  for (let i = 0; i + size <= all.length; i += size) set.add(all.slice(i, i + size));
  return set;
};
const THREE = pieces(WORDS.three, 3), FOUR = pieces(WORDS.four, 4);

/** Is `chars[from..to)` an ordinary word of two to four syllables (학교, 휴대폰, 가난뱅이)? */
function isWord(chars: readonly string[], from: number, to: number) {
  if (from < 0 || to > chars.length) return false;
  const size = to - from;
  if (size === 2) return WORDS.two[chars[from]]?.includes(chars[from + 1]) ?? false;
  if (size === 3) return THREE.has(chars[from] + chars[from + 1] + chars[from + 2]);
  if (size === 4) return FOUR.has(chars.slice(from, to).join(""));
  return false;
}

/** Is the word an ordinary word of two to four syllables (사랑, 친구랑 is not)? For the tokenizer. */
export const isOrdinaryWord = (word: string) => isWord(Array.from(word), 0, word.length);

// ---- names ------------------------------------------------------------------------------------------------------
const SHAPE = shapeModel as { bias: number; weights: Record<string, number> };
const shapes = new Map<string, number>();
/** How much a two-syllable word that is no ordinary word looks like a given name (the name-shape model of names.ts). */
function nameLike(chars: readonly string[], from: number) {
  if (from < 0 || from + 2 > chars.length || !syllable(chars[from]) || !syllable(chars[from + 1]) || isWord(chars, from, from + 2)) return 0;
  const word = chars[from] + chars[from + 1];
  let shape = shapes.get(word);
  if (shape === undefined) {
    let z = SHAPE.bias;
    for (const feature of shapeFeatures(word)) z += SHAPE.weights[feature] ?? 0;
    shapes.set(word, (shape = 1 / (1 + Math.exp(-z))));
  }
  return shape;
}
/** Syllables a particle after a name starts with, the 이 people add to a name included (채율이가, 로하한테, 해솔이랑). */
const PARTICLE_START = new Set(Array.from("이가는은를을랑한하도만의에와과야아께보처까부씨님"));
const shapeClass = (shape: number) => (shape >= 0.8 ? "h" : shape >= 0.5 ? "m" : "");

// ---- the rest of the text ----------------------------------------------------------------------------------------
/** How the text around a run is spaced; the same for every run of one text. */
export type SpacingContext = { density: string };

/**
 * The syllables per word of the text, as a class: "s" when the text has no space at all, "1" for under 2.5 syllables
 * a word … "7" for seven or more.
 */
export function spacingContext(text: string): SpacingContext {
  let chunks = 0, syllables = 0;
  for (const chunk of text.split(/\s+/)) {
    const count = chunk.match(/[가-힣]/g)?.length ?? 0;
    if (!count) continue;
    chunks++;
    syllables += count;
  }
  if (chunks <= 1) return { density: "s" };
  const r = syllables / chunks;
  return { density: r < 2.5 ? "1" : r < 3 ? "2" : r < 3.5 ? "3" : r < 4 ? "4" : r < 5 ? "5" : r < 7 ? "6" : "7" };
}

/** The length of a run as a class: itself up to eight, then 9 (9–11), c (12–15) and g (longer). */
const lengthClass = (length: number) => (length <= 8 ? String(length) : length <= 11 ? "9" : length <= 15 ? "c" : "g");

/**
 * The features of the place before `chars[at]`: the characters to the left (a, b, c), to the right (d, e, f) and the
 * windows across the place (g … l); an ordinary word ending at the place (xL2–4), starting there (xR2–4) or running
 * across it (xI2–4, the longest); two syllables that look like a name starting (y), ending (z) or running across (w)
 * the place; the length of the run (m), how the text is spaced (n) and both (q); how far the place is from the start
 * (p) and the end (r) of the run. Shared by training and the engine.
 */
export function boundaryFeatures(chars: readonly string[], at: number, context: SpacingContext): string[] {
  const l1 = seen(chars[at - 1]), l2 = seen(chars[at - 2]) + l1, l3 = seen(chars[at - 3]) + l2;
  const r1 = seen(chars[at]), r2 = r1 + seen(chars[at + 1]), r3 = r2 + seen(chars[at + 2]);
  const features = ["a" + l1, "b" + l2, "c" + l3, "d" + r1, "e" + r2, "f" + r3, "g" + l1 + r1, "h" + l2 + r1, "i" + l1 + r2, "j" + l2 + r2, "k" + l3 + r1, "l" + l1 + r3];
  for (let size = 2; size <= 4; size++) {
    if (isWord(chars, at - size, at)) features.push("xL" + size);
    if (isWord(chars, at, at + size)) features.push("xR" + size);
  }
  let across = 0;
  for (let from = Math.max(0, at - 3); from < at; from++)
    for (let to = at + 1; to <= Math.min(chars.length, from + 4); to++) if (to - from > across && isWord(chars, from, to)) across = to - from;
  if (across) features.push("xI" + across);
  // 어제로하가: a word that looks like a name starts here, and a particle or the end comes after it (y); a name ends
  // here and a particle starts (z).
  const after = chars[at + 2];
  const right = shapeClass(nameLike(chars, at));
  if (right) features.push("y" + right + (after === undefined ? "e" : PARTICLE_START.has(after) ? "p" : "o"));
  const left = shapeClass(nameLike(chars, at - 2));
  if (left) features.push("z" + left + (PARTICLE_START.has(chars[at]) ? "p" : "o"));
  // 로하님이저한테: two syllables that look like a name run across the place (w), with a particle, the end or something
  // else after them, and at the start of the run or not.
  const inside = shapeClass(nameLike(chars, at - 1));
  const next = chars[at + 1];
  if (inside) features.push("w" + inside + (next === undefined ? "e" : PARTICLE_START.has(next) ? "p" : "o") + (syllable(chars[at - 2]) ? "" : "s"));
  const length = lengthClass(chars.length);
  features.push("m" + length, "n" + context.density, "q" + context.density + length, "p" + Math.min(at, 5), "r" + Math.min(chars.length - at, 5));
  return features;
}

/** May a word start before `chars[at]`? Between two Hangul syllables, and between a syllable and a digit (한테|30만). */
export function boundaryPlace(chars: readonly string[], at: number) {
  if (at <= 0 || at >= chars.length) return false;
  const left = chars[at - 1], right = chars[at];
  return syllable(left) ? syllable(right) || digit(right) : digit(left) && syllable(right);
}

/** The model's log-odds that a word starts before `chars[at]`. */
export function boundaryScore(
  chars: readonly string[],
  at: number,
  context: SpacingContext,
  weights: ReadonlyMap<string, number> = WEIGHTS,
  bias = SPACING.bias,
) {
  let score = bias;
  for (const feature of boundaryFeatures(chars, at, context)) score += weights.get(feature) ?? 0;
  return score;
}

/**
 * Given names of two syllables that people bear: the hand lists and the names of models/given-names.json that are
 * nothing else or are borne widely (not the "shared" ones a few people bear, like 가이 in 제가이민수를).
 */
const GIVEN = new Set([
  ...GIVEN_NAMES,
  ...WORD_LIKE_GIVEN_NAMES,
  ...(["known", "widely", "wordlike"] as const).flatMap((kind) =>
    Object.entries((givenNames as unknown as Record<string, Record<string, string>>)[kind]).flatMap(([first, seconds]) => Array.from(seconds, (second) => first + second)),
  ),
]);

/**
 * Does a surname and a given name people bear run across the place before `chars[at]` (이|영애, 박은|선에, 남궁|민수가),
 * or a surname and 씨 (한|씨의)? Then it is one word, though 이, 한 and 박은 are words too. The surname must start a
 * word: in 사장님이지원을 the 이 after 님 is a particle, and 지원 a word of its own.
 */
function nameAcross(chars: readonly string[], at: number, starts: (at: number) => boolean) {
  if (chars[at] === "씨" && SURNAMES.has(chars[at - 1]) && (at === 1 || !syllable(chars[at - 2]))) return true;
  for (let first = Math.max(0, at - 3); first < at; first++) {
    if (first > 0 && !starts(first)) continue;
    const surname = COMPOUND_SURNAMES.has(chars.slice(first, first + 2).join("")) ? 2 : SURNAMES.has(chars[first]) ? 1 : 0;
    if (!surname) continue;
    const end = first + surname + 2;
    if (end > at && GIVEN.has(chars.slice(first + surname, end).join(""))) return true;
  }
  return false;
}

/**
 * 김구라씨가, 민수씨한테: 씨 after a name is written on to it as often as apart, and the name readers take both
 * forms. A word that starts with 씨 (씨름, 씨앗) is still a word of its own.
 */
const TITLE_SSI = /^씨(?![름앗족알줄감받뿌발팔])/;

/** The places of `chars` where a word starts, from the log-odds of each place; shared by training and the engine. */
export function startsOf(chars: readonly string[], score: (at: number) => number, split: number): number[] {
  const starts: number[] = [];
  if (chars.length < 3) return starts;
  const scores = chars.map((_, at) => (boundaryPlace(chars, at) ? score(at) : -Infinity));
  const reaches = (at: number) => scores[at] >= split;
  for (let at = 1; at < chars.length; at++) {
    if (!reaches(at) || nameAcross(chars, at, reaches) || TITLE_SSI.test(chars[at] + (chars[at + 1] ?? ""))) continue;
    starts.push(at);
  }
  return starts;
}

const cache = new Map<string, number[]>();

/**
 * The offsets in `run` (a token as written, without spaces) where another word starts. `context` is how the text the
 * run stands in is spaced (spacingContext of that text); without it the run is taken to be the whole text. A run of
 * two syllables is not split: no word is that short on both sides of a slip of the thumb.
 */
export function wordStarts(run: string, context: SpacingContext = spacingContext(run), split = splitFor(context)): number[] {
  if (run.length < 3 || (run.match(/[가-힣]/g)?.length ?? 0) < 3) return [];
  const key = `${context.density}\u0000${split}\u0000${run}`;
  const known = cache.get(key);
  if (known) return known;
  const chars = Array.from(run);
  // Array.from counts characters; a surrogate pair is one, so offsets are counted back in UTF-16 units.
  const offsets: number[] = [];
  let unit = 0;
  for (const char of chars) {
    offsets.push(unit);
    unit += char.length;
  }
  const starts = startsOf(chars, (at) => boundaryScore(chars, at, context), split).map((at) => offsets[at]);
  if (cache.size > 5000) cache.clear();
  cache.set(key, starts);
  return starts;
}
