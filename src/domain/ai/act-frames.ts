/**
 * The dictionary of predicates, by itself: the reading of acts asks it who does what to whom, and the reading of names whether a word is a
 * verb that tells of the noun after it.
 */
import { compose, decompose } from "./hangul";
import FRAMES from "./models/act-frames.json";

/**
 * What the dictionary of predicates says of a verb, or of a noun and its verb (연락+오): who is its subject and who its
 * counterpart (A does it to the other, B has it done by the other, C with the other, D no other, E a thing is its subject),
 * which side the one who writes a statement is on when they leave it out (m the writer, t the other party, e either, x a
 * thing), and whether it harms or helps (h, g, n neither). Each entry of the file lists the words that share one answer.
 */
export const KINDS = new Map<string, string[]>();
for (const [code, words] of Object.entries(FRAMES as Record<string, string>)) {
  const [ways, [side, does]] = code.split(" ");
  const said = [...[...ways].map((w) => `has${w}`), ...(ways.length === 1 ? [`only${ways}`] : []), side, does, ways[0] + side];
  for (const word of words.split(" ")) KINDS.set(word, said);
}

const isStem = (stem: string) => KINDS.has(stem) || (/[하되]$/.test(stem) && KINDS.has(`${stem.slice(0, -1)}+${stem.at(-1)}`));
/** 기다린, 부서진, 변호한, 사귀던, 무서운: a verb or an adjective in the form it has before the noun it tells of. */
export function beforeItsNoun(word: string): boolean {
  if (word.length < 2) return false;
  const last = decompose(word.at(-1)!), head = word.slice(0, -1);
  if (!last) return false;
  if (/[던는]$/.test(word) && isStem(head)) return true;
  if (/^[ㄴㄹ]$/.test(last.final) && isStem(head + compose(last.initial, last.vowel))) return true;
  const stem = decompose(head.at(-1)!);
  if (!stem) return false;
  if (/[은을]$/.test(word) && stem.final && isStem(head)) return true;
  return word.endsWith("운") && !stem.final && isStem(head.slice(0, -1) + compose(stem.initial, stem.vowel, "ㅂ"));
}
