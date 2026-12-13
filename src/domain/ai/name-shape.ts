/**
 * What a two-syllable word looks like to the name-shape model: its syllables by position, their jamo, how the two
 * syllables join, the pair of vowels, and each syllable with the edge of the other it meets (서 + ㅎ, ㄴ + 후).
 * Shared by training (scripts/train-names.ts) and by the engine.
 */
import { decompose } from "./hangul";

export function shapeFeatures(word: string): string[] {
  const a = decompose(word[0]), b = decompose(word[1]);
  if (!a || !b || word.length !== 2) return [];
  return [
    "1" + word[0], "2" + word[1],
    "1i" + a.initial, "1v" + a.vowel, "1f" + a.final, "2i" + b.initial, "2v" + b.vowel, "2f" + b.final,
    "1iv" + a.initial + a.vowel, "1vf" + a.vowel + a.final, "2iv" + b.initial + b.vowel, "2vf" + b.vowel + b.final,
    "j" + a.final + b.initial,
    "o" + (a.final ? "c" : "o") + (b.final ? "c" : "o"),
    "vv" + a.vowel + b.vowel,
    "s1j" + word[0] + b.initial,
    "j2" + a.final + word[1],
  ];
}
