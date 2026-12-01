/**
 * Okapi BM25 over an inverted index, written from scratch.
 *
 * Tokens are particle-stripped words plus Hangul bigrams (see
 * `retrievalTokens`). Bigrams count for less than whole words so that an exact
 * term match always outranks an incidental overlap of syllables.
 */
import { retrievalTokens } from "./text";

type Posting = { documents: number[]; frequencies: number[] };

export type Bm25Index<T> = {
  documents: T[];
  lengths: Float32Array;
  averageLength: number;
  postings: Map<string, Posting>;
};

export type Hit<T> = { document: T; index: number; score: number; coverage: number; matched: string[] };

const K1 = 1.2;
const B = 0.75;
const tokenWeight = (token: string) => (token.startsWith("#") ? 0.55 : 1);

export function buildIndex<T>(documents: T[], text: (document: T) => string): Bm25Index<T> {
  const postings = new Map<string, Posting>();
  const lengths = new Float32Array(documents.length);
  let total = 0;
  documents.forEach((document, at) => {
    const counts = new Map<string, number>();
    let length = 0;
    for (const token of retrievalTokens(text(document))) {
      counts.set(token, (counts.get(token) ?? 0) + 1);
      length += tokenWeight(token);
    }
    lengths[at] = length;
    total += length;
    for (const [token, frequency] of counts) {
      let posting = postings.get(token);
      if (!posting) postings.set(token, (posting = { documents: [], frequencies: [] }));
      posting.documents.push(at);
      posting.frequencies.push(frequency);
    }
  });
  return { documents, lengths, averageLength: total / Math.max(1, documents.length), postings };
}

export function searchIndex<T>(
  index: Bm25Index<T>,
  query: string | Array<[token: string, weight: number]>,
  limit = 10,
): Hit<T>[] {
  const terms = new Map<string, number>();
  if (typeof query === "string") for (const token of retrievalTokens(query)) terms.set(token, (terms.get(token) ?? 0) + 1);
  else for (const [token, weight] of query) terms.set(token, (terms.get(token) ?? 0) + weight);

  const count = index.documents.length;
  const scores = new Float64Array(count);
  const matched = new Map<number, string[]>();
  let ceiling = 0;
  for (const [token, queryWeight] of terms) {
    const posting = index.postings.get(token);
    const weight = Math.min(queryWeight, 3) * tokenWeight(token);
    if (!posting) {
      // An unseen term still raises the ceiling: the query asked for it and no document has it.
      ceiling += weight * Math.log(1 + (count + 0.5) / 0.5);
      continue;
    }
    const idf = Math.log(1 + (count - posting.documents.length + 0.5) / (posting.documents.length + 0.5));
    ceiling += weight * idf;
    for (let i = 0; i < posting.documents.length; i++) {
      const document = posting.documents[i];
      const frequency = posting.frequencies[i];
      // Saturating term frequency, scaled to at most 1 so `coverage` stays a fraction.
      const saturation = frequency / (frequency + K1 * (1 - B + (B * index.lengths[document]) / index.averageLength));
      scores[document] += weight * idf * saturation;
      if (!token.startsWith("#")) {
        const list = matched.get(document);
        if (list) list.push(token);
        else matched.set(document, [token]);
      }
    }
  }
  const order: number[] = [];
  for (let i = 0; i < count; i++) if (scores[i] > 0) order.push(i);
  order.sort((a, b) => scores[b] - scores[a]);
  return order.slice(0, limit).map((at) => ({
    document: index.documents[at],
    index: at,
    score: scores[at],
    // Share of the query's information the document accounts for, between 0 and 1.
    coverage: ceiling ? Math.min(1, scores[at] / ceiling) : 0,
    matched: matched.get(at) ?? [],
  }));
}

/** Split a long text into overlapping passages that keep their source offset. */
export function passages(text: string, size = 700, overlap = 150) {
  const out: Array<{ text: string; start: number }> = [];
  for (let start = 0; start < text.length; start += size - overlap) {
    out.push({ text: text.slice(start, start + size), start });
    if (start + size >= text.length) break;
  }
  return out;
}
