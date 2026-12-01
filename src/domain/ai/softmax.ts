/**
 * Sparse multinomial logistic regression, written from scratch.
 *
 * Features arrive as hashed (index, value) pairs. Training is per-example
 * AdaGrad on the cross-entropy loss with L2 shrinkage applied to the weights an
 * example touches. Trained weights are stored sparsely and quantised to int8,
 * which keeps a model at a few tens of kilobytes so it can run in a browser.
 */
export type SparseVector = { index: Uint32Array; value: Float32Array };

export type SoftmaxModel = {
  labels: string[];
  dimension: number;
  /** Sorted feature indices that carry a non-zero weight. */
  rows: number[];
  /** int8 weights, row-major: rows.length × labels.length. */
  weights: Int8Array;
  bias: number[];
  scale: number;
};

export type SerializedSoftmax = {
  labels: string[];
  dimension: number;
  rows: string;
  weights: string;
  bias: number[];
  scale: number;
};

/** FNV-1a, 32 bit. */
export function hashFeature(feature: string, dimension: number) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < feature.length; i++) {
    hash ^= feature.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % dimension;
}

/** Merge weighted string features into an L2-normalised hashed vector. */
export function vectorize(features: Array<[string, number]>, dimension: number): SparseVector {
  const merged = new Map<number, number>();
  for (const [name, weight] of features) {
    const at = hashFeature(name, dimension);
    merged.set(at, (merged.get(at) ?? 0) + weight);
  }
  const index = Uint32Array.from([...merged.keys()].sort((a, b) => a - b));
  const value = new Float32Array(index.length);
  let norm = 0;
  for (let i = 0; i < index.length; i++) {
    value[i] = merged.get(index[i])!;
    norm += value[i] * value[i];
  }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < value.length; i++) value[i] /= norm;
  return { index, value };
}

function softmaxInPlace(logits: Float64Array) {
  let max = -Infinity;
  for (const v of logits) if (v > max) max = v;
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    logits[i] = Math.exp(logits[i] - max);
    sum += logits[i];
  }
  for (let i = 0; i < logits.length; i++) logits[i] /= sum;
  return logits;
}

/** Deterministic PRNG so a training run can be reproduced exactly. */
export function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type TrainOptions = {
  dimension: number;
  epochs?: number;
  learningRate?: number;
  l2?: number;
  seed?: number;
  /**
   * Return the mean of the weights at the end of each epoch of the second half
   * of training instead of the last iterate. Per-example updates make the last
   * iterate depend on which example happened to come last; the mean does not.
   */
  average?: boolean;
};

export type TrainingTrace = { epoch: number; loss: number; accuracy: number };

export function trainSoftmax(
  examples: Array<{ vector: SparseVector; label: string }>,
  options: TrainOptions,
) {
  const { dimension, epochs = 60, learningRate = 0.5, l2 = 1e-4, seed = 42, average = false } = options;
  const labels = [...new Set(examples.map((e) => e.label))].sort();
  const classes = labels.length;
  const target = examples.map((e) => labels.indexOf(e.label));
  const weights = new Float32Array(dimension * classes);
  const squared = new Float32Array(dimension * classes);
  const bias = new Float64Array(classes);
  const biasSquared = new Float64Array(classes);
  const random = mulberry32(seed);
  const order = examples.map((_, i) => i);
  const logits = new Float64Array(classes);
  const trace: TrainingTrace[] = [];
  const averageFrom = Math.floor(epochs / 2) + 1;
  const meanWeights = average ? new Float32Array(dimension * classes) : null;
  const meanBias = new Float64Array(classes);
  let averaged = 0;

  for (let epoch = 1; epoch <= epochs; epoch++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    let loss = 0;
    let correct = 0;
    for (const at of order) {
      const { index, value } = examples[at].vector;
      logits.set(bias);
      for (let k = 0; k < index.length; k++) {
        const row = index[k] * classes;
        for (let c = 0; c < classes; c++) logits[c] += weights[row + c] * value[k];
      }
      softmaxInPlace(logits);
      const gold = target[at];
      loss -= Math.log(Math.max(logits[gold], 1e-12));
      let best = 0;
      for (let c = 1; c < classes; c++) if (logits[c] > logits[best]) best = c;
      if (best === gold) correct++;
      for (let c = 0; c < classes; c++) {
        const error = logits[c] - (c === gold ? 1 : 0);
        biasSquared[c] += error * error;
        bias[c] -= (learningRate * error) / (Math.sqrt(biasSquared[c]) + 1e-8);
        for (let k = 0; k < index.length; k++) {
          const cell = index[k] * classes + c;
          const gradient = error * value[k] + l2 * weights[cell];
          squared[cell] += gradient * gradient;
          weights[cell] -= (learningRate * gradient) / (Math.sqrt(squared[cell]) + 1e-8);
        }
      }
    }
    trace.push({ epoch, loss: loss / order.length, accuracy: correct / order.length });
    if (meanWeights && epoch >= averageFrom) {
      averaged++;
      for (let i = 0; i < weights.length; i++) meanWeights[i] += weights[i];
      for (let c = 0; c < classes; c++) meanBias[c] += bias[c];
    }
  }
  if (meanWeights && averaged) {
    for (let i = 0; i < meanWeights.length; i++) meanWeights[i] /= averaged;
    return { model: quantize(labels, dimension, meanWeights, Array.from(meanBias, (v) => v / averaged)), trace };
  }
  return { model: quantize(labels, dimension, weights, Array.from(bias)), trace };
}

/**
 * Divide the logits by a temperature. Fitted on held-out predictions, it makes
 * the reported probabilities match how often the model is right; the ranking
 * of the labels does not change.
 */
export function withTemperature(model: SoftmaxModel, temperature: number): SoftmaxModel {
  return { ...model, scale: model.scale / temperature, bias: model.bias.map((b) => b / temperature) };
}

/** Logits before the softmax, for fitting a temperature. */
export function logits(model: SoftmaxModel, vector: SparseVector) {
  const classes = model.labels.length;
  const out = Float64Array.from(model.bias);
  const { rows } = model;
  let r = 0;
  for (let k = 0; k < vector.index.length; k++) {
    const want = vector.index[k];
    while (r < rows.length && rows[r] < want) r++;
    if (r === rows.length) break;
    if (rows[r] !== want) continue;
    const base = r * classes;
    for (let c = 0; c < classes; c++) out[c] += model.weights[base + c] * model.scale * vector.value[k];
  }
  return out;
}

function quantize(labels: string[], dimension: number, dense: Float32Array, bias: number[]): SoftmaxModel {
  const classes = labels.length;
  let peak = 0;
  for (const v of dense) if (Math.abs(v) > peak) peak = Math.abs(v);
  const scale = peak / 127 || 1;
  const rows: number[] = [];
  const kept: number[] = [];
  for (let row = 0; row < dimension; row++) {
    const cells: number[] = [];
    let any = false;
    for (let c = 0; c < classes; c++) {
      const q = Math.round(dense[row * classes + c] / scale);
      cells.push(q);
      if (q) any = true;
    }
    if (any) {
      rows.push(row);
      kept.push(...cells);
    }
  }
  return { labels, dimension, rows, weights: Int8Array.from(kept), bias, scale };
}

export function predict(model: SoftmaxModel, vector: SparseVector) {
  return softmaxInPlace(logits(model, vector));
}

export function rank(model: SoftmaxModel, vector: SparseVector) {
  const probabilities = predict(model, vector);
  return model.labels
    .map((label, i) => ({ label, score: Math.round(probabilities[i] * 1000) / 1000 }))
    .sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// Serialisation (base64, runtime-neutral)
// ---------------------------------------------------------------------------

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function toBase64(bytes: Uint8Array) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1] ?? 0, c = bytes[i + 2] ?? 0;
    out += ALPHABET[a >> 2] + ALPHABET[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? ALPHABET[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? ALPHABET[c & 63] : "=";
  }
  return out;
}

export function fromBase64(text: string) {
  const clean = text.replace(/=+$/, "");
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0, bits = 0, at = 0;
  for (const char of clean) {
    buffer = (buffer << 6) | ALPHABET.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = (buffer >> bits) & 255;
    }
  }
  return bytes;
}

export function serialize(model: SoftmaxModel): SerializedSoftmax {
  // Row indices are delta-encoded as little-endian uint32 values.
  const deltas = new Uint8Array(model.rows.length * 4);
  const view = new DataView(deltas.buffer);
  model.rows.forEach((row, i) => view.setUint32(i * 4, row - (model.rows[i - 1] ?? 0), true));
  return {
    labels: model.labels,
    dimension: model.dimension,
    rows: toBase64(deltas),
    weights: toBase64(new Uint8Array(model.weights.buffer, model.weights.byteOffset, model.weights.byteLength)),
    bias: model.bias.map((v) => Math.round(v * 1e5) / 1e5),
    scale: model.scale,
  };
}

export function deserialize(data: SerializedSoftmax): SoftmaxModel {
  const deltas = fromBase64(data.rows);
  const view = new DataView(deltas.buffer, deltas.byteOffset, deltas.byteLength);
  const rows: number[] = [];
  for (let i = 0, at = 0; i + 4 <= deltas.length; i += 4) {
    at += view.getUint32(i, true);
    rows.push(at);
  }
  const raw = fromBase64(data.weights);
  return {
    labels: data.labels,
    dimension: data.dimension,
    rows,
    weights: new Int8Array(raw.buffer, raw.byteOffset, raw.byteLength),
    bias: data.bias,
    scale: data.scale,
  };
}
