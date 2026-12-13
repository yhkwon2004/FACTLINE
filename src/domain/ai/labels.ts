/**
 * How an act is worded on a card or a diagram edge: exactly as it was written.
 *
 * Nothing is conjugated back, shortened into a noun or summarised ("송금했다"
 * stays 송금했다, not 송금). The only choice made here is how much of the
 * sentence to show: the action, and when the action is a bare verb the object
 * written just before it, since "보냈어요" alone does not say what was sent.
 */
import { isKnownNoun } from "./lexicon";
import { THINGS } from "./things";

const TRAILING = /[\s.!?…"'”’」』]+$/;
/** One verb, with the word that denies it when there is one: 보냈어요, 안 갚았어요, 갚지 않았어요, 갚지는 않았어요. */
const BARE_VERB = /^(?:(?:안|못)\s+\S+|\S+(?<!까)지\s+(?:않|못)\S*|\S+(?<!까)(?:지[는도]|진)\s+(?:않|못(?:했|하|해|합|한|할|함))\S*|\S+)$/;

/** The wording of a relation's act: a piece of its sentence, unchanged. */
export function relationLabel(relation: {
  action: string;
  quote: string;
  actor?: string | null;
  target?: string | null;
  amount?: string | null;
}): string {
  const action = relation.action.replace(TRAILING, "").trim();
  // The action runs to the end of its sentence, so it stands at its last occurrence: in "문자를 보냈어요 그 뒤에
  // 박지훈이 저한테 사진을 보냈어요" it is the second 보냈어요, sent with 사진을.
  const at = relation.quote.lastIndexOf(action);
  if (at <= 0 || !BARE_VERB.test(action)) return action;
  const words = [...relation.quote.slice(0, at).matchAll(/\S+/g)];
  const object = words.at(-1);
  if (!object) return action;
  // "가방 던짐", "돈 안 갚음": in a message that leaves its particles out, the bare thing right before the act.
  if (THINGS.has(object[0]) && ![relation.actor, relation.target].some((name) => name && object[0].includes(name)))
    return relation.quote.slice(object.index!, at + action.length);
  // Only a plain object: not the person acted on, and not the amount, which is shown on its own.
  const noun = object[0].slice(0, -1);
  const taken = [relation.actor, relation.target].some((name) => name && noun.includes(name));
  // A one-syllable object is usually a pronoun (저를, 그를); keep it only when it is a known thing (돈을).
  const plain = /^[가-힣]{2,}[을를]$/.test(object[0]) || (/^[가-힣][을를]$/.test(object[0]) && isKnownNoun(noun));
  if (!plain || taken || (relation.amount && relation.amount.replace(/\s/g, "").endsWith(noun))) return action;
  const modifier = words.at(-2);
  const from = modifier && isKnownNoun(modifier[0]) ? modifier.index! : object.index!;
  return relation.quote.slice(from, at + action.length);
}
