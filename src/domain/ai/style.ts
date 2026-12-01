/**
 * The same sentence in the three speech levels people write records in:
 * plain (했다), polite (했어요) and formal (했습니다).
 *
 * Used to augment training data, so a classifier learns what a sentence says
 * rather than how politely it ends. Only endings that convert by rule are
 * touched; a sentence whose ending is anything else has no variants.
 */
import { decompose } from "./hangul";

const TAIL = /([.!?…]*)$/;
/** Does the syllable end in ㅆ, as every past-tense stem and 있- does? */
const tense = (syllable: string) => decompose(syllable)?.final === "ㅆ";
const closed = (syllable: string) => !!decompose(syllable)?.final;

export type Style = "plain" | "polite" | "formal";

/** Split off the sentence-final ending and name its speech level, when it is one this module converts. */
function ending(body: string): { stem: string; kind: "tense" | "lack" | "do" | "copula"; style: Style } | null {
  const forms: Array<[suffix: string, kind: "tense" | "lack" | "do" | "copula", style: Style, stemTail?: string]> = [
    ["없습니다", "lack", "formal"], ["없어요", "lack", "polite"], ["없다", "lack", "plain"],
    ["합니다", "do", "formal"], ["해요", "do", "polite"], ["한다", "do", "plain"],
    ["입니다", "copula", "formal"], ["이에요", "copula", "polite"], ["예요", "copula", "polite"], ["이다", "copula", "plain"],
    ["습니다", "tense", "formal"], ["어요", "tense", "polite"], ["다", "tense", "plain"],
  ];
  for (const [suffix, kind, style] of forms) {
    if (!body.endsWith(suffix)) continue;
    const stem = body.slice(0, -suffix.length);
    const last = stem.slice(-1);
    // 없다 stands on its own ("알 수 없다"); every other ending attaches to a syllable.
    if (kind !== "lack" && !/[가-힣]/.test(last)) continue;
    if (kind === "tense" && !tense(last)) continue;
    // "예요" follows an open syllable and "이에요" a closed one; anything else is not the copula.
    if (suffix === "예요" && closed(last)) continue;
    if (suffix === "이에요" && !closed(last)) continue;
    return { stem, kind, style };
  }
  return null;
}

function build(stem: string, kind: "tense" | "lack" | "do" | "copula", style: Style) {
  if (kind === "tense") return stem + { plain: "다", polite: "어요", formal: "습니다" }[style];
  if (kind === "lack") return stem + { plain: "없다", polite: "없어요", formal: "없습니다" }[style];
  if (kind === "do") return stem + { plain: "한다", polite: "해요", formal: "합니다" }[style];
  const open = !closed(stem.slice(-1));
  return stem + { plain: open ? "다" : "이다", polite: open ? "예요" : "이에요", formal: "입니다" }[style];
}

/**
 * The other speech levels of a sentence, without the sentence itself. With
 * `copula`, a sentence ending in an open syllable + 다 ("언니다") is read as
 * noun + copula; leave it off for text where that could be an adjective.
 */
export function styleVariants(sentence: string, options: { copula?: boolean } = {}): string[] {
  const tail = TAIL.exec(sentence)![1];
  const body = sentence.slice(0, sentence.length - tail.length);
  let found = ending(body);
  if (!found && options.copula && body.endsWith("다") && /[가-힣]/.test(body.slice(-2, -1)) && !closed(body.slice(-2, -1)))
    found = { stem: body.slice(0, -1), kind: "copula", style: "plain" };
  if (!found) return [];
  const { stem, kind, style } = found;
  return (["plain", "polite", "formal"] as Style[])
    .filter((other) => other !== style)
    .map((other) => build(stem, kind, other) + tail)
    .filter((variant) => variant !== sentence);
}
