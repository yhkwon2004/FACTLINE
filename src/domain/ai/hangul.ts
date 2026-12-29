/**
 * Hangul syllable arithmetic.
 *
 * A precomposed syllable is 0xAC00 + (initial * 21 + medial) * 28 + final.
 * Working on that index lets the rest of the engine reason about Korean
 * conjugation (vowel contraction, fused endings) without a morphological
 * dictionary.
 */
const BASE = 0xac00;
const LAST = 0xd7a3;
const MEDIALS = 21;
const FINALS = 28;

export const INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
export const VOWELS = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
/** Index 0 means "no final consonant". */
export const FINAL_CONSONANTS = [
  "", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ", "ㄻ", "ㄼ", "ㄽ", "ㄾ",
  "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
];

export type Jamo = { initial: string; vowel: string; final: string };

export function isHangulSyllable(char: string) {
  const code = char.charCodeAt(0);
  return code >= BASE && code <= LAST;
}

export function decompose(char: string): Jamo | null {
  if (!char || !isHangulSyllable(char)) return null;
  const offset = char.charCodeAt(0) - BASE;
  const final = offset % FINALS;
  const medial = ((offset - final) / FINALS) % MEDIALS;
  const initial = Math.floor(offset / (MEDIALS * FINALS));
  return {
    initial: INITIALS[initial],
    vowel: VOWELS[medial],
    final: FINAL_CONSONANTS[final],
  };
}

export function compose(initial: string, vowel: string, final = "") {
  const i = INITIALS.indexOf(initial);
  const v = VOWELS.indexOf(vowel);
  const f = FINAL_CONSONANTS.indexOf(final);
  if (i < 0 || v < 0 || f < 0) return "";
  return String.fromCharCode(BASE + (i * MEDIALS + v) * FINALS + f);
}

/** Final consonant of the last Hangul syllable, "" when the syllable is open. */
export function finalOf(text: string) {
  return decompose(text.slice(-1))?.final ?? "";
}

export const hasFinal = (text: string) => finalOf(text) !== "";

/** The sounds that digits and Latin letters end in when they are read aloud: 일, 삼, 육, 엘, 엠. */
const READ_ALOUD: Record<string, string> = { 0: "ㅇ", 1: "ㄹ", 3: "ㅁ", 6: "ㄱ", 7: "ㄹ", 8: "ㄹ", l: "ㄹ", r: "ㄹ", m: "ㅁ", n: "ㄴ" };
/** The form of a particle that goes with the last sound of `word`, whatever marks close it: 묶음 ‘친구’는. */
export function particle(word: string, pair: "이/가" | "은/는" | "을/를" | "과/와" | "으로/로") {
  const [closed, open] = pair.split("/"), last = word.replace(/[^\p{L}\p{N}]+$/u, "").slice(-1), final = finalOf(last) || READ_ALOUD[last.toLowerCase()];
  // After ㄹ there is nothing between: 서울로, 1로.
  return final && !(final === "ㄹ" && open === "로") ? closed : open;
}

export const isHangul = (text: string) =>
  text.length > 0 && Array.from(text).every(isHangulSyllable);

/**
 * Vowels a stem-final vowel may surface as once 어/아 has been contracted into
 * it (리+어 → 려, 보+아 → 봐, 주+어 → 줘, 쓰+어 → 써, 하+여 → 해, 되+어 → 돼).
 */
const CONTRACTED: Record<string, string> = {
  ㅣ: "ㅣㅕ",
  ㅗ: "ㅗㅘ",
  ㅜ: "ㅜㅝ",
  ㅡ: "ㅡㅓㅏ",
  ㅏ: "ㅏㅐ",
  ㅚ: "ㅚㅙ",
};

/** Final consonants that an ending can fuse onto an open stem syllable (간, 갈, 갑니다, 갔다, 감). */
const FUSED_FINALS = ["", "ㅆ", "ㄴ", "ㄹ", "ㅂ", "ㅁ"];

/**
 * Number of characters of `surface` consumed by a conjugated form of `stem`,
 * or 0 when `surface` is not such a form.
 *
 * All stem syllables but the last must match exactly. The last one must share
 * its initial consonant, may carry a contracted vowel, and — when the stem is
 * open — may have picked up a fused final consonant. A stem ending in ㄹ may
 * drop it (밀다 → 미는, 민).
 */
export function matchStem(surface: string, stem: string) {
  if (!stem || surface.length < stem.length) return 0;
  const head = stem.length - 1;
  if (surface.slice(0, head) !== stem.slice(0, head)) return 0;
  const want = decompose(stem[head]);
  const got = decompose(surface[head]);
  if (!want || !got) return surface.startsWith(stem) ? stem.length : 0;
  if (want.initial !== got.initial) return 0;
  // 하 + 여 → 해 is the only ㅏ → ㅐ contraction (가다 never becomes 개-).
  const vowels =
    want.vowel === "ㅏ" && want.initial !== "ㅎ"
      ? "ㅏ"
      : (CONTRACTED[want.vowel] ?? want.vowel);
  if (!vowels.includes(got.vowel)) return 0;
  if (want.final) {
    if (got.final === want.final) return got.vowel === want.vowel ? stem.length : 0;
    // ㄹ-drop before ㄴ, ㅂ, ㅅ and the adnominal ending.
    if (want.final === "ㄹ" && got.vowel === want.vowel && ["", "ㄴ", "ㅂ"].includes(got.final))
      return stem.length;
    return 0;
  }
  return FUSED_FINALS.includes(got.final) ? stem.length : 0;
}

/**
 * The stem syllables a conjugated syllable can stand for, undoing what matchStem accepts: 켰 → 키, 줘 → 주, 했 → 하,
 * 냈 → 내, 갔 → 가, 갚 → 갚. A candidate is only a guess, to be checked against a list of stems.
 */
export function stemSyllables(syllable: string): readonly string[] {
  const known = STEM_SYLLABLES.get(syllable);
  if (known) return known;
  const jamo = decompose(syllable);
  if (!jamo) return NO_STEMS;
  const vowels = new Set([jamo.vowel]);
  for (const [vowel, surfaces] of Object.entries(CONTRACTED)) if (surfaces.includes(jamo.vowel)) vowels.add(vowel);
  const finals = new Set([jamo.final]);
  if (FUSED_FINALS.includes(jamo.final)) finals.add("");
  const stems: string[] = [];
  for (const vowel of vowels) for (const final of finals) stems.push(compose(jamo.initial, vowel, final));
  const found: readonly string[] = stems.filter(Boolean);
  STEM_SYLLABLES.set(syllable, found);
  return found;
}
/** What stemSyllables found for a syllable: the word lattice asks for the same few thousand at every place of a run. */
const STEM_SYLLABLES = new Map<string, readonly string[]>();
const NO_STEMS: readonly string[] = [];

/** True when a syllable carries the past/future marker final ㅆ (했, 었, 겠, 갔 …). */
export function hasTenseFinal(char: string) {
  return decompose(char)?.final === "ㅆ";
}
/** 았, 했, 셨, 렀: the syllables that put a verb in the past, for the class of a pattern. Not 있 or 겠. */
export const PAST = Array.from({ length: 399 }, (_, k) => String.fromCharCode(0xac00 + k * 28 + 20)).filter((syllable) => syllable !== "있" && syllable !== "겠").join("");
