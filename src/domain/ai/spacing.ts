/**
 * Where a run of Hangul written without spaces breaks into words: "어제민수가저를밀쳤어요" is read as 어제 · 민수가 ·
 * 저를 · 밀쳤어요. People typing on a phone leave spaces out ("어제민수가 나 때렸어", "안왔어요"), and every reader
 * after the tokenizer looks for a name or a particle at the start and end of a word.
 *
 * A logistic model scores each place between two Hangul syllables from the characters around it, the ordinary words
 * and verb stems of models/words.json and models/spacing-words.json that end, start or run across the place, what the
 * word lattice of spacing-lattice.ts says of it (whether the cheapest reading of the run as dictionary words with
 * their particles and endings starts a word there, and how much dearer a reading without one is), and how the rest
 * of the text is spaced: a run of five syllables in a sentence spaced as people usually space is most often one word
 * (학교에서는), while a sentence with no space at all is many. It was trained by scripts/train-spacing.ts on correctly
 * spaced text written for this project and on the official statutes in ai/data, with some of the spaces taken out. It
 * never changes the text: it only says where a token starts, so every span stays a piece of what the person wrote.
 *
 * The lattice is a feature, not the judge: it reads 꺼내가는걸 or a name no list has wrong often enough that the
 * characters and the name shapes around a place must be able to outvote it, and they are weighed against it by the
 * training text.
 */
import { compose, decompose, stemSyllables } from "./hangul";
import { COMPOUND_SURNAMES, ROLE_NOUNS, SURNAMES } from "./lexicon";
import { shapeFeatures } from "./name-shape";
import { headOf, isBorneByFew, isForgotten, isFunctionWord, isGivenName, isListedNoun, latticeOf, learnWords, particleAfter, titleAt } from "./spacing-lattice";
import shapeModel from "./models/name-shape.json";
import model from "./models/spacing.json";
import words from "./models/words.json";
import spacingWords from "./models/spacing-words.json";

/**
 * `split`: the log-odds a place must reach to start a word in text spaced as people space, where most words are written
 * correctly and cutting one is worse than missing a space. `glued`: the same for text with no space at all, or with
 * so few that words must have run together (five or more syllables a word, density 6 and 7): there every place is the
 * model's to decide.
 */
type SpacingModel = { bias: number; split: number; glued?: number; seen?: string; weights: Record<string, number> };

const SPACING = model as SpacingModel;
// The words the model met in its training text that no list has (알바, 캡처) are words of the lattice it was trained
// with: it reads every run with them.
learnWords((SPACING.seen ?? "").split(" ").filter(Boolean));
const GLUED = new Set(["s", "6", "7"]);
/** Which split holds for text spaced as `context` says; shared by training and the engine. */
export const splitOf = (context: SpacingContext, splits: Pick<SpacingModel, "split" | "glued">) =>
  GLUED.has(context.density) ? splits.glued ?? splits.split : splits.split;
/** Whether the text leaves its spaces out, all of them or most. */
export const isGluedText = (context: SpacingContext) => GLUED.has(context.density);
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
  // A word the lattice was told to forget while the model is trained (spacing-lattice.ts forgetting) is no word here either.
  if (size === 2) return (WORDS.two[chars[from]]?.includes(chars[from + 1]) ?? false) && !isForgotten(chars[from] + chars[from + 1], "noun");
  if (size !== 3 && size !== 4) return false;
  const word = chars.slice(from, to).join("");
  return (size === 3 ? THREE : FOUR).has(word) && !isForgotten(word, "noun");
}

// ---- words and stems the model alone looks up --------------------------------------------------------------------
type SpacingWords = { nouns3: string; nouns4: string; stems3: string; stems4: string };
const MORE = spacingWords as SpacingWords;
const NOUNS3 = pieces(MORE.nouns3, 3), NOUNS4 = pieces(MORE.nouns4, 4), STEMS3 = pieces(MORE.stems3, 3), STEMS4 = pieces(MORE.stems4, 4);
const STEMS2 = (words as unknown as { stems: Record<string, string> }).stems;

/** Is `chars[from..to)` a word the model knows: an ordinary word, or a noun of three or four syllables (놀이터, 아이디어)? */
function isKnownWord(chars: readonly string[], from: number, to: number) {
  if (isWord(chars, from, to)) return true;
  if (from < 0 || to > chars.length) return false;
  const size = to - from;
  if (size !== 3 && size !== 4) return false;
  const word = chars.slice(from, to).join("");
  return (size === 3 ? NOUNS3 : NOUNS4).has(word) && !isForgotten(word, "noun");
}

const isStem = (stem: string) =>
  (stem.length === 2 ? STEMS2[stem[0]]?.includes(stem[1]) ?? false : stem.length === 3 ? STEMS3.has(stem) : stem.length === 4 && STEMS4.has(stem)) && !isForgotten(stem, "stem");
/** 워, 웠, 운, 울, 움, 우, 와, 왔: what the ㅂ of a stem turns into before a vowel (고맙 → 고마워, 돕 → 도와). */
const AFTER_B = new Set(Array.from("워웠운울움우와왔"));
/**
 * The syllables of `chars` from `from` that a verb or adjective stem of `size` syllables is written in, or 0: the stem
 * itself (기다리|고), with the vowel of the ending drawn in or its consonant under it (기다려, 기다렸, 기다린, 만든),
 * one more when its ㅂ turned into 우 or 오 (고마워, 무서운), and 몰라, 불렀 for 모르, 부르.
 */
function stemSpan(chars: readonly string[], from: number, size: number): number {
  if (from < 0 || from + size > chars.length) return 0;
  let head = "";
  for (let i = from; i < from + size - 1; i++) head += chars[i];
  const last = chars[from + size - 1];
  if (isStem(head + last)) return size;
  const jamo = decompose(last);
  if (!jamo) return 0;
  for (const candidate of stemSyllables(last)) if (candidate !== last && isStem(head + candidate)) return size;
  // 만든, 만드는, 만듭니다: the ㄹ of a stem dropped.
  if ((jamo.final === "" || jamo.final === "ㄴ" || jamo.final === "ㅂ") && isStem(head + compose(jamo.initial, jamo.vowel, "ㄹ"))) return size;
  // 몰라, 불렀어: 르 after a vowel turned into ㄹ + 라/러.
  if (size >= 2 && jamo.initial === "ㄹ" && (jamo.vowel === "ㅏ" || jamo.vowel === "ㅓ") && (jamo.final === "" || jamo.final === "ㅆ")) {
    const before = decompose(chars[from + size - 2]);
    if (before?.final === "ㄹ" && isStem(head.slice(0, -1) + compose(before.initial, before.vowel) + "르")) return size;
  }
  // 고마워, 무서운: the ㅂ of a stem turned into 우 or 오, one syllable more.
  if (jamo.final === "" && AFTER_B.has(chars[from + size] ?? "") && isStem(head + compose(jamo.initial, jamo.vowel, "ㅂ"))) return size + 1;
  return 0;
}
/** 하, 했, 해 …: the syllables 하다, 되다, 당하다 and 시키다 start with after a noun (사과했어요, 걱정돼요, 무시당했어요). */
const LIGHT_VERB = new Set(Array.from("하한할함합해했되된될됨돼됐당시"));
/** 제, 내, 새, 한 …: words of one syllable that stand before a noun (제 의자, 새 방, 한 푼). */
const BEFORE_NOUN = new Set(Array.from("제내네새한그이저두세첫옛온전각딴헌맨"));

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
 * windows across the place (g … l); a word the lists have ending at the place (xL2–4), starting there (xR2–4) or
 * running across it (xI2–4, the longest), one ending before 하다 or 되다 (xh) and one starting after 제, 새, 한 (xd); a
 * verb or adjective stem in one of its written forms starting (vR), ending (vL) or running across (vI); two syllables
 * that look like a name starting (y), ending (z) or running across (w) the place; how the cheapest reading of the
 * lattice passes the place (P), how much it wants a word there (D), and where it starts one the kinds of the two
 * words that meet (K) and how dear each is (R), all four once more for text spaced as people space (sP, sD, sK, sR);
 * the length of the run (m), how the text is spaced (n) and both (q); how far the place is from the start (p) and
 * the end (r) of the run. Shared by training and the engine.
 */
export function boundaryFeatures(chars: readonly string[], at: number, context: SpacingContext): string[] {
  const l1 = seen(chars[at - 1]), l2 = seen(chars[at - 2]) + l1, l3 = seen(chars[at - 3]) + l2;
  const r1 = seen(chars[at]), r2 = r1 + seen(chars[at + 1]), r3 = r2 + seen(chars[at + 2]);
  const features = ["a" + l1, "b" + l2, "c" + l3, "d" + r1, "e" + r2, "f" + r3, "g" + l1 + r1, "h" + l2 + r1, "i" + l1 + r2, "j" + l2 + r2, "k" + l3 + r1, "l" + l1 + r3];
  let ends = false, starts = false;
  for (let size = 2; size <= 4; size++) {
    if (isKnownWord(chars, at - size, at)) { features.push("xL" + size); ends = true; }
    if (isKnownWord(chars, at, at + size)) { features.push("xR" + size); starts = true; }
  }
  let across = 0;
  for (let from = Math.max(0, at - 3); from < at; from++)
    for (let to = at + 1; to <= Math.min(chars.length, from + 4); to++) if (to - from > across && isKnownWord(chars, from, to)) across = to - from;
  if (across) features.push("xI" + across);
  // 사과|했어요: a word ends here and 하다 or 되다 follows (xh); 제|의자를: a word starts here after 제, 새, 한 (xd).
  if (ends && LIGHT_VERB.has(chars[at])) features.push("xh" + chars[at]);
  if (starts && BEFORE_NOUN.has(chars[at - 1])) features.push("xd" + chars[at - 1] + (at === 1 ? "s" : ""));
  // A verb or adjective stem starts here (vR), ends here before its ending (vL) or runs across the place (vI): 기|다리고,
  // 만|들었어요, 고마|워요.
  let stemStarts = 0, stemEnds = 0, stemAcross = 0;
  for (let size = 4; size >= 2; size--) {
    if (!stemStarts && stemSpan(chars, at, size)) stemStarts = size;
    for (let from = at - size - 1; from < at; from++) {
      const span = from >= 0 ? stemSpan(chars, from, size) : 0;
      if (!span) continue;
      if (from + span === at) stemEnds = Math.max(stemEnds, size);
      else if (from + span > at && from < at) stemAcross = Math.max(stemAcross, size);
    }
  }
  if (stemStarts) features.push("vR" + stemStarts);
  if (stemEnds) features.push("vL" + stemEnds);
  if (stemAcross) features.push("vI" + stemAcross);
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
  // What the word lattice says of the place: how its cheapest reading passes it (a word starts, a head ends, inside a
  // head or a tail), the kinds of the two words where one starts, and how much dearer the best reading is without a
  // word starting here than with one.
  const lattice = latticeOf(chars);
  const pass = lattice.pass[at];
  const margin = lattice.margin[at], size = Math.abs(margin);
  const said = ["P" + pass, "D" + (margin >= 0 ? "+" : "-") + (size < 0.25 ? "0" : size < 0.75 ? "h" : size < 1.5 ? "1" : size < 2.5 ? "2" : size < 4 ? "3" : "4")];
  if (pass === "B") said.push("K" + lattice.kinds[at], "R" + lattice.dear[at]);
  for (const feature of said) features.push(feature);
  // In text spaced as people space a run is a word the person wrote, and the lattice is right about it less often than
  // about text with no space: what it says is weighed again there (s).
  if (!GLUED.has(context.density)) for (const feature of said) features.push("s" + feature);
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
    if (end > at && isGivenName(chars.slice(first + surname, end).join(""))) return true;
  }
  return false;
}

/**
 * 김구라씨가, 민수씨한테: 씨 after a name is written on to it as often as apart, and the name readers take both
 * forms. A word that starts with 씨 (씨름, 씨앗) is still a word of its own.
 */
const TITLE_SSI = /^씨(?![름앗족알줄감받뿌발팔])/;

/**
 * Words people write right before a name and, leaving the space out, on to it: a time (어제민수가) or a word that
 * opens what is said (근데지훈이가). Each is a word of its own, so where a given name people bear follows it, a word
 * starts there.
 */
const LEADS = new Set(
  (
    "어제 오늘 내일 아까 방금 그때 그날 요즘 지금 작년 올해 아침 저녁 점심 새벽 그제 그저께 어젯밤 오늘밤 " +
    "근데 그런데 그래서 그리고 그러니까 그러더니 갑자기 계속 자꾸 진짜 원래 사실 그냥 혹시 맨날 항상 매일 처음 결국 이제 다시"
  ).split(" "),
);
/**
 * Words for who someone is, written before their name (동생라희가, 오빠지호가, 집주인최현수씨가). They end the word
 * they stand in, too: 전남자친구|이준호가, 원룸집주인|최현수, 3학년|강민선배.
 */
const ROLE_LEADS = new Set(
  (
    "동생 남동생 여동생 언니 오빠 누나 친구 남편 아내 와이프 아들 선배 후배 동기 남친 여친 남자친구 여자친구 사촌 조카 반장 부반장 짝꿍 " +
    "학년 집주인 판매자 구매자 점장 사장 담임 매니저 알바생 동료 상사 이웃 룸메이트 룸메 시누이 올케 처제 형부 새언니"
  ).split(" "),
);
const ROLE_LENGTHS = [...new Set([...ROLE_LEADS].map((word) => word.length))].sort((a, b) => b - a);
const LONGEST_LEAD = Math.max(...[...LEADS].map((word) => word.length));
/** Is `chars[from..at)` a lead word, or does it end in a word for who someone is? */
function leadsName(chars: readonly string[], from: number, at: number) {
  if (at - from < 2) return false;
  // Only the end of a long run is looked at: no lead word and no word for who someone is is longer.
  const word = chars.slice(Math.max(from, at - Math.max(LONGEST_LEAD, ROLE_LENGTHS[0])), at).join("");
  return (at - from <= LONGEST_LEAD && LEADS.has(word)) || ROLE_LENGTHS.some((length) => length <= word.length && ROLE_LEADS.has(word.slice(-length)));
}
/** 이, 은, 가, 는, 도: a surname that may also be the particle of the word before it (동생이 준호가, not 동생 이준호가). */
const particleOfWord = particleAfter;
/**
 * Two syllables a particle or the copula is written in, which a list of names may also have (에만, 이든): after a
 * word they are its particle (작년에만, 뭐든), not a name.
 */
const PARTICLE_PAIRS = new Set(
  "에만 에서 에게 에도 에는 에선 에야 까지 부터 마다 처럼 보다 한테 하고 만큼 조차 마저 밖에 께서 이나 이랑 이라 이야 이든 이고 이며 이면 이지 이다 이는 이도 이만 이요 이건 이에 인데 이던 이란 이니 이네 이래 이여 이었 이셨 이시 이신 이자 이죠 인지 으로 로는 로도 와는 과는 랑은".split(" "),
);
/** Does a given name people bear stand at `at`, with a particle, a title or the end of the run after it? */
function givenNameAt(chars: readonly string[], at: number) {
  const name = chars.slice(at, at + 2).join("");
  if (!isGivenName(name) || PARTICLE_PAIRS.has(name)) return false;
  const after = chars[at + 2];
  return after === undefined || PARTICLE_START.has(after) || titleAt(chars, at + 2) > 0;
}
/**
 * 학원차에서|준기형이, 여자친구|서아가, 친구|이준호가: a name that starts a word is not cut (준|기형이, 이|준호가),
 * though a piece of it starts a word of its own (기형), nor is the title written on to it (정우매|니저님이), nor the
 * particle after that title (준기형|이).
 */
function withinName(chars: readonly string[], from: number, at: number) {
  const name = givenNameAt(chars, from) ? 2 : fullNameAt(chars, from) ? 3 : 0;
  if (!name) return false;
  if (at < from + name) return true;
  const title = titleAt(chars, from + name);
  return title > 0 && ((at > from + name && at < from + name + title) || (at === from + name + title && PARTICLE_START.has(chars[at])));
}
/** Does a surname and a given name people bear stand at `at` (이준호가, 최현수씨)? */
const fullNameAt = (chars: readonly string[], at: number) => SURNAMES.has(chars[at]) && givenNameAt(chars, at + 1);
/**
 * 동생이|돈을, 엄마가|키를: the first syllable of a given name few bear (이돈, 가키) is the particle of the word before it
 * where the lattice reads it so with all it knows: no word at `at`, and one right after. A name many bear stays the
 * name after a word for who someone is (동생|이안이, 친구|은서가).
 */
function particleBeforeWord(chars: readonly string[], at: number) {
  if (!particleOfWord(chars[at - 1], chars[at]) || !isBorneByFew(chars[at] + (chars[at + 1] ?? ""))) return false;
  const { pass } = latticeOf(chars);
  return pass[at] !== "B" && pass[at + 1] === "B";
}
/** 어제|민수가, 동생|라희가, 오빠|지호형이, 친구|이준호가: a lead word from `from`, then a name. */
const leadThenName = (chars: readonly string[], from: number, at: number) =>
  leadsName(chars, from, at) &&
  ((givenNameAt(chars, at) && !particleBeforeWord(chars, at)) || (fullNameAt(chars, at) && !particleOfWord(chars[at - 1], chars[at])));

/** 왜|민수가, 또|지훈이가, 막|유나한테: adverbs and a question word of one syllable that open a clause before who does it. */
const ONE_OPENERS = new Set(Array.from("왜또막꼭딱늘곧좀걍"));
/**
 * 누가|민수한테, 우리|민재가, 왜|서연이만: an adverb, a pronoun, a determiner or a question word and then a given name many
 * bear with its particle, where the lattice reads the run so with all it knows. 학교에서|도윤이가, 제가|주원이한테,
 * 그랬더니|서연이가: or a word with its particle or its ending, and then such a name. 누가|김민수한테: the name with its
 * surname too, where the surname is no particle of the word before. A verb form whose stem is a dear reading is no sure
 * word (시에라리온에 is no 시에라), and a name with nothing written on to it is left (좋아하진). The word before the name
 * starts no earlier than `from`, the last place a word was found to start.
 */
function wordThenName(chars: readonly string[], from: number, at: number) {
  const given = givenNameAt(chars, at) ? at : fullNameAt(chars, at) && !particleOfWord(chars[at - 1], chars[at]) ? at + 1 : -1;
  if (given < 0 || chars[given + 2] === undefined || isBorneByFew(chars[given] + chars[given + 1])) return false;
  const { pass, kinds, dear } = latticeOf(chars);
  if (pass[at] !== "B" || kinds[at][2] !== "p" || !"nfv".includes(kinds[at][0])) return false;
  // Where the word before starts, and where its head ends if something is written on to it.
  let first = at - 1, joint = at;
  for (; first > 0 && pass[first] !== "B"; first--) if (pass[first] === "J") joint = first;
  if (first < from) return false;
  if (joint < at) return at - first >= 2 && (kinds[at][0] !== "v" || dear[at][0] === "0");
  return first === at - 1 ? kinds[at][0] === "f" && ONE_OPENERS.has(chars[first]) : isFunctionWord(chars.slice(first, at).join(""));
}

/**
 * 인스타그램, 카카오톡, 디스코드, 제페토: names of the apps and sites where evidence is kept, posted or traded, which
 * people write whole and the word lists (dictionary words) do not hold. Cut, a piece of one reads as a name
 * (카카오톡으로협박했어 → 카카, 텔레그램방에서 → 텔레).
 */
const APPS =
  "인스타그램 에브리타임 카카오페이 카카오뱅크 카카오스토리 카카오택시 오픈채팅방 단체채팅방 단체카톡방 " +
  "카카오톡 페이스북 텔레그램 디스코드 네이버밴드 당근마켓 번개장터 중고나라 로블록스 마인크래프트 메이플스토리 메이플 제페토";
/**
 * With them, the words for who someone is of four syllables and more (여자친구, 사촌동생, 담임선생님, 크리에이터): each
 * is written whole too, and cut, the reading of who it was keeps only its last piece (여자 친구가 → 친구). Only where
 * one starts what is written: further in, the same syllables may be the end of one word and another (다시 어머니가). And
 * not where the lattice, which holds these words too, reads two others in them (대학원|생활비가, 성범죄|자료를).
 */
const LONG_WORDS = new Map<string, Array<{ word: string[]; anywhere: boolean }>>();
for (const [words, anywhere] of [[APPS.split(" "), true], [[...ROLE_NOUNS].filter((role) => role.length >= 4), false]] as const)
  for (const text of words) {
    const word = Array.from(text);
    LONG_WORDS.set(word[0], [...(LONG_WORDS.get(word[0]) ?? []), { word, anywhere }]);
  }
const SHORTEST_LONG_WORD = 3;
/** The places inside one of the long words in `chars`, where no word starts. */
function insideLongWords(chars: readonly string[]): Set<number> {
  const inside = new Set<number>();
  for (let from = 0; from + SHORTEST_LONG_WORD <= chars.length; from++)
    for (const { word, anywhere } of LONG_WORDS.get(chars[from]) ?? [])
      if ((anywhere || from === 0) && from + word.length <= chars.length && word.every((char, i) => chars[from + i] === char))
        for (let at = from + 1; at < from + word.length; at++) if (anywhere || latticeOf(chars).pass[at] !== "B") inside.add(at);
  return inside;
}

/**
 * 향자때문에, 그것덕분에, 걔땜에: 때문 and 덕분 (and 땜에 at the end) stand only after a noun or a verb made a noun, and
 * no word has them inside, so a word starts there however the text is spaced.
 */
const afterNounOnly = (chars: readonly string[], at: number) =>
  at >= 2 && /[가-힣]/.test(chars[at - 1]) &&
  (/^(?:때문|덕분)$/.test(chars[at] + (chars[at + 1] ?? "")) || (at === chars.length - 2 && chars[at] === "땜" && chars[at + 1] === "에"));

/**
 * 민수말고, 그거말고는, 로하빼고: 말고 and 빼고, which leave out what stands before them, end what is written as words of
 * their own, after a noun and after a verb alike (하지말고 is 하지 말고), so a word starts there however the text is spaced:
 * where they end the run, and where the run goes on with a word the model starts (민수말고다른사람은). Not in 양말고리,
 * where no word starts after 말고, nor in 거짓말고치라고, where the word before it goes on to 말, nor in the verbs 내빼고
 * and 살빼고.
 */
const LEAVING_OUT = /^(?:말고|말구|말고는|말곤|말고도|빼고|빼고는|빼곤|빼고도)$/;
/** 막내|빼고, 비용|빼고, 지용|빼고: does a noun or a given name the lists hold, of two to four syllables, end at `at`? */
const wordEndsAt = (chars: readonly string[], at: number) =>
  [2, 3, 4].some((size) => {
    if (at < size) return false;
    const word = headOf(chars.slice(at - size, at));
    return !!word && word.joint === size && (word.kind === "n" || word.kind === "p");
  });
/** 7살, 두살, 여섯살, 스무살, 몇살: the last syllable of what counts years. */
const COUNTS_YEARS = /[0-9한두세네섯곱덟홉열물무른흔몇]/;
/** 내빼고, 살빼고: is the 빼 at `at` the end of one of these two verbs? Not in 막내빼고 and 화살빼고, nor in 7살빼고. */
const takesOff = (chars: readonly string[], at: number) =>
  (chars[at - 1] === "내" || (chars[at - 1] === "살" && !COUNTS_YEARS.test(chars[at - 2] ?? ""))) && !wordEndsAt(chars, at);
function leavesOut(chars: readonly string[], from: number, at: number, starts: (at: number) => boolean): boolean {
  if (at < 1 || (chars[at] !== "말" && chars[at] !== "빼") || !/[가-힣]/.test(chars[at - 1])) return false;
  for (const size of [3, 2]) {
    const end = at + size;
    if (end > chars.length || !LEAVING_OUT.test(chars.slice(at, end).join(""))) continue;
    if (chars[at] === "빼" && takesOff(chars, at)) return false;
    if (end === chars.length) return true;
    if (starts(end) && !(chars[at] === "말" && isListedNoun(chars.slice(from, at + 1).join("")) && latticeOf(chars).pass[at] !== "J")) return true;
  }
  return false;
}

/** 때|문에, 덕|분에: no word starts inside 때문 or 덕분 where its particle or the copula follows. */
const insideNounOnly = (chars: readonly string[], at: number) =>
  (chars[at - 1] === "때" && chars[at] === "문" && /[에이인입일임]/.test(chars[at + 1] ?? "")) || (chars[at - 1] === "덕" && chars[at] === "분" && /[에이인입일임으]/.test(chars[at + 1] ?? ""));

/** The places of `chars` where a word starts, from the log-odds of each place; shared by training and the engine. */
export function startsOf(chars: readonly string[], score: (at: number) => number, split: number): number[] {
  const starts: number[] = [];
  if (chars.length < 3) return starts;
  const scores = chars.map((_, at) => (boundaryPlace(chars, at) ? score(at) : -Infinity));
  const reaches = (at: number) => scores[at] >= split;
  const inside = chars.length >= SHORTEST_LONG_WORD ? insideLongWords(chars) : new Set<number>();
  for (let at = 1; at < chars.length; at++) {
    if (inside.has(at) || insideLastOfTwo(chars, at) || insideNounOnly(chars, at)) continue;
    const from = starts.at(-1) ?? 0;
    if (afterNounOnly(chars, at) || leavesOut(chars, from, at, reaches)) {
      starts.push(at);
      continue;
    }
    if (boundaryPlace(chars, at) && (leadThenName(chars, from, at) || wordThenName(chars, from, at))) {
      starts.push(at);
      continue;
    }
    if (!reaches(at) || nameAcross(chars, at, reaches) || TITLE_SSI.test(chars[at] + (chars[at + 1] ?? ""))) continue;
    if (withinName(chars, from, at)) continue;
    starts.push(at);
  }
  return starts;
}

/** 수, 것, 줄: nouns that stand only after a verb (할 수, 간 것), never on their own after a noun and its particle. */
const BOUND_NOUNS = new Set("수 것 줄 바 데 듯 척 뻔".split(" "));
/**
 * 인기가수, 국민가수를: two ordinary words written as one, perhaps with a particle. A cut that leaves the last syllable
 * on its own (인기가|수) splits the second word, and takes its first syllable for a particle before a noun that cannot
 * stand there.
 */
function insideLastOfTwo(chars: readonly string[], at: number): boolean {
  for (const end of [chars.length, chars.length - 1]) {
    if (end < chars.length && !"가이를을는은도만의에와과로".includes(chars[end])) continue;
    if (at === end - 1 && BOUND_NOUNS.has(chars[at]) && isWord(chars, at - 1, end) && isWord(chars, 0, at - 1)) return true;
  }
  return false;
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
