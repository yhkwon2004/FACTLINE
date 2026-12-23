/**
 * Which sentence of a record is meant. An analysis numbers the sentences as they come, so a number stands for another
 * sentence as soon as one is written above it. What the user confirmed, or set on the map, is found by the words of its
 * sentence instead and, where a record says the same twice, by which time it is.
 */
export type Sentence = { id: string; quote: string };

const wordsOf = (quote: string) => quote.normalize("NFC").replace(/\s+/g, " ").trim();
const numberOf = (id: string) => Number(/\d+$/.exec(id)?.[0] ?? 0);

/** A short name for a text: enough to tell the sentences of a record apart, and not the words themselves. */
export function nameFor(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return [b, a].map((part) => (part >>> 0).toString(36).padStart(7, "0")).join("");
}

/** The name of every sentence of a record, made of its words: the same after the record was edited around it. */
export function sentenceNames(sentences: Iterable<Sentence>): (sentence: Sentence) => string {
  const names = new Map<string, string>(), times = new Map<string, number>();
  const keyOf = ({ id, quote }: Sentence) => id + "\n" + wordsOf(quote);
  for (const sentence of sentences) {
    const words = wordsOf(sentence.quote), key = keyOf(sentence), before = times.get(words) ?? 0;
    if (names.has(key)) continue;
    times.set(words, before + 1);
    names.set(key, "s" + nameFor(words) + (before ? "~" + before : ""));
  }
  return (sentence) => names.get(keyOf(sentence)) ?? "s" + nameFor(wordsOf(sentence.quote));
}

/**
 * What was confirmed of a record, by the id its sentence has now. Where the number and the words still agree that is the
 * sentence; the others go to the equal sentences left over, in the order they were told.
 */
export function confirmedSentences<T extends { candidateId: string; quote: string }>(confirmed: Iterable<T>, sentences: Iterable<Sentence>): Map<string, T> {
  const now = [...sentences].map((sentence) => ({ id: sentence.id, words: wordsOf(sentence.quote) })), found = new Map<string, T>(), waiting: Array<{ one: T; words: string }> = [];
  for (const one of confirmed) {
    const words = wordsOf(one.quote);
    if (!found.has(one.candidateId) && now.some((sentence) => sentence.id === one.candidateId && sentence.words === words)) found.set(one.candidateId, one);
    else waiting.push({ one, words });
  }
  waiting.sort((a, b) => numberOf(a.one.candidateId) - numberOf(b.one.candidateId));
  for (const { one, words } of waiting) {
    const sentence = now.find(({ id, words: said }) => said === words && !found.has(id));
    if (sentence) found.set(sentence.id, one);
  }
  return found;
}

/** The sentence something was confirmed of, as its record is read now. */
export function sentenceOf<T extends Sentence>(sentences: readonly T[] | undefined, confirmed: { candidateId: string; quote: string }): T | undefined {
  const words = wordsOf(confirmed.quote), same = sentences?.filter(({ quote }) => wordsOf(quote) === words);
  return same?.find(({ id }) => id === confirmed.candidateId) ?? same?.[0];
}
