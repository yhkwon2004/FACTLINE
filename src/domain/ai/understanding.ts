/**
 * Precise understanding: sentence vectors from an open-source encoder, read by
 * small heads trained in this repository, and combined with the built-in
 * classifiers.
 *
 * This module holds only arithmetic. It never loads or runs the encoder: the
 * caller (a browser worker, or a training script) supplies the vector of a
 * sentence, and without one every classifier answers from the built-in engine
 * alone. Nothing here sends text anywhere.
 */
export type Task = "relation" | "event" | "intent" | "reply";
export type Score = { label: string; score: number };
export type Head = {
  labels: string[];
  /** One row of weights per label, over the scaled sentence vector. */
  weights: number[][];
  bias: number[];
  /** Share of the head in the combined score; the rest is the built-in classifier. Chosen on dev sentences. */
  alpha: number;
};

/**
 * The encoder the heads were trained on. A head only fits the vectors of this
 * exact file, so the revision and the 8-bit variant are pinned.
 * Source model: intfloat/multilingual-e5-small (MIT licence); ONNX conversion: Xenova/multilingual-e5-small.
 */
export const ENCODER = {
  id: "Xenova/multilingual-e5-small",
  revision: "761b726dd34fb83930e26aab4e9ac3899aa1fa78",
  dtype: "q8",
  /** E5 models expect this in front of every text that is compared or classified. */
  prefix: "query: ",
  dimension: 384,
  bytes: 118_308_185,
  source: "intfloat/multilingual-e5-small",
  licence: "MIT",
} as const;

/** Unit-length vectors have small components; the heads were trained on them multiplied by this. */
export const HEAD_SCALE = 20;

/** A sentence vector for sentences the caller has had encoded, by the exact text of the sentence. */
export type SentenceVectors = ReadonlyMap<string, ArrayLike<number>>;

function normalised(values: number[], labels: string[]): Score[] {
  const peak = Math.max(...values);
  const exponent = values.map((value) => Math.exp(value - peak));
  const total = exponent.reduce((sum, value) => sum + value, 0);
  return labels.map((label, i) => ({ label, score: exponent[i] / total })).sort((a, b) => b.score - a.score);
}

/** What the head alone makes of a sentence vector: every label with its probability, most likely first. */
export function headScores(head: Head, vector: ArrayLike<number>): Score[] {
  const values = head.weights.map((row, k) => {
    let sum = head.bias[k];
    for (let d = 0; d < row.length; d++) sum += row[d] * vector[d] * HEAD_SCALE;
    return sum;
  });
  return normalised(values, head.labels);
}

/**
 * The head and the built-in classifier combined: a weighted mean of their log
 * probabilities, so a label both find likely wins over one only either does.
 * `alpha` is the head's share (0 = built-in only, 1 = head only).
 */
export function fuseScores(semantic: Score[], builtIn: Score[], alpha: number): Score[] {
  const labels = builtIn.map((score) => score.label);
  const of = (scores: Score[]) => new Map(scores.map((score) => [score.label, score.score]));
  const a = of(semantic), b = of(builtIn);
  const floor = 1e-6;
  return normalised(
    labels.map((label) => alpha * Math.log((a.get(label) ?? 0) + floor) + (1 - alpha) * Math.log((b.get(label) ?? 0) + floor)),
    labels,
  ).map((score) => ({ label: score.label, score: Math.round(score.score * 1000) / 1000 }));
}

/** Cosine similarity of two sentence vectors (the encoder returns them at unit length, so this is their dot product). */
export function similarity(a: ArrayLike<number>, b: ArrayLike<number>) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}
