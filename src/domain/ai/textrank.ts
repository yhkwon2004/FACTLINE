/**
 * TextRank extractive summarisation.
 *
 * Sentences are nodes; an edge weighs how much vocabulary two sentences share.
 * PageRank over that graph ranks sentences by how central they are to the
 * text. Nothing is generated: a summary is a selection of original sentences.
 */
import { retrievalTokens, splitSentences, type Sentence } from "./text";

const DAMPING = 0.85;
const ITERATIONS = 40;
const TOLERANCE = 1e-6;

function similarity(a: Set<string>, b: Set<string>) {
  if (a.size < 2 || b.size < 2) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  return shared / (Math.log(a.size) + Math.log(b.size));
}

export function rankSentences(sentences: string[]) {
  const count = sentences.length;
  const bags = sentences.map((s) => new Set(retrievalTokens(s)));
  const weights: Float64Array[] = Array.from({ length: count }, () => new Float64Array(count));
  const outgoing = new Float64Array(count);
  for (let i = 0; i < count; i++)
    for (let j = i + 1; j < count; j++) {
      const weight = similarity(bags[i], bags[j]);
      weights[i][j] = weights[j][i] = weight;
      outgoing[i] += weight;
      outgoing[j] += weight;
    }
  let scores = new Float64Array(count).fill(1 / Math.max(1, count));
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    const next = new Float64Array(count).fill((1 - DAMPING) / Math.max(1, count));
    for (let j = 0; j < count; j++) {
      if (!outgoing[j]) continue;
      const share = (DAMPING * scores[j]) / outgoing[j];
      for (let i = 0; i < count; i++) if (weights[j][i]) next[i] += share * weights[j][i];
    }
    let change = 0;
    for (let i = 0; i < count; i++) change += Math.abs(next[i] - scores[i]);
    scores = next;
    if (change < TOLERANCE) break;
  }
  return Array.from(scores);
}

/** The most central sentences of a text, returned in their original order. */
export function summarize(text: string, limit = 3): Sentence[] {
  const sentences = splitSentences(text, 200).filter((s) => s.text.length >= 8);
  if (sentences.length <= limit) return sentences;
  const scores = rankSentences(sentences.map((s) => s.text));
  return sentences
    .map((sentence, index) => ({ sentence, index, score: scores[index] }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.sentence);
}
