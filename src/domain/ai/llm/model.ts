/**
 * Runs the conversation model: the same decoder-only Transformer as
 * ../nn/transformer.ts, in single precision and one token at a time.
 *
 * Keys and values of earlier positions are cached, so a step costs one
 * position's work. All buffers are allocated once per session; a step
 * allocates nothing. The code has no dependencies and runs unchanged in a
 * browser and in a server function.
 */
import { fromBase64 } from "../softmax";
import { parameterShapes, type TransformerConfig } from "../nn/transformer";

const EPSILON = 1e-5;

/** One tensor as 8-bit integers. Matrices carry one scale per row, so a row of small weights keeps its precision. */
export type QuantizedTensor = { rows: number; scales: string; data: string };
export type SerializedModel = {
  name: string;
  config: TransformerConfig;
  parameters: number;
  /** FNV-1a of the tokenizer the weights were trained with. */
  tokenizerHash: string;
  tensors: Record<string, QuantizedTensor>;
};

export type Model = { config: TransformerConfig; weights: Record<string, Float32Array> };

function decodeBase64(text: string): Uint8Array {
  if (typeof atob === "function") {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  return fromBase64(text);
}

export function loadModel(serialized: SerializedModel): Model {
  const weights: Record<string, Float32Array> = {};
  for (const [name, size] of parameterShapes(serialized.config)) {
    const tensor = serialized.tensors[name];
    if (!tensor) throw new Error("missing tensor " + name);
    const bytes = decodeBase64(tensor.data);
    if (bytes.length !== size) throw new Error("wrong tensor size " + name);
    const scaleBytes = decodeBase64(tensor.scales);
    const scales = new Float32Array(scaleBytes.buffer, scaleBytes.byteOffset, tensor.rows);
    const width = size / tensor.rows;
    const values = new Float32Array(size);
    for (let row = 0, at = 0; row < tensor.rows; row++) {
      const scale = scales[row];
      for (let i = 0; i < width; i++, at++) values[at] = ((bytes[at] << 24) >> 24) * scale;
    }
    weights[name] = values;
  }
  return { config: serialized.config, weights };
}

/** y = x·W + b for one row, with W: inputs×outputs (row-major). */
function linear(x: Float32Array, inputs: number, outputs: number, w: Float32Array, b: Float32Array, y: Float32Array) {
  for (let o = 0; o < outputs; o++) y[o] = b[o];
  for (let i = 0; i < inputs; i++) {
    const value = x[i];
    if (value === 0) continue;
    const at = i * outputs;
    let o = 0;
    for (; o + 4 <= outputs; o += 4) {
      y[o] += value * w[at + o];
      y[o + 1] += value * w[at + o + 1];
      y[o + 2] += value * w[at + o + 2];
      y[o + 3] += value * w[at + o + 3];
    }
    for (; o < outputs; o++) y[o] += value * w[at + o];
  }
}

function layerNorm(x: Float32Array, d: number, gain: Float32Array, bias: Float32Array, y: Float32Array) {
  let mean = 0;
  for (let i = 0; i < d; i++) mean += x[i];
  mean /= d;
  let variance = 0;
  for (let i = 0; i < d; i++) variance += (x[i] - mean) * (x[i] - mean);
  const inverse = 1 / Math.sqrt(variance / d + EPSILON);
  for (let i = 0; i < d; i++) y[i] = (x[i] - mean) * inverse * gain[i] + bias[i];
}

export type Session = {
  /** Feed one token. With `wantLogits`, returns the log-probabilities of the next token (a buffer reused by the next call). */
  step(token: number, wantLogits?: boolean): Float32Array | null;
  /** Number of tokens fed so far. */
  readonly length: number;
  /** Forget everything after the first `length` tokens, to decode again from there. */
  rewind(length: number): void;
};

export function createSession(model: Model): Session {
  const { width: d, heads, hidden, vocab, layers, context } = model.config;
  const p = model.weights;
  const headWidth = d / heads;
  const scale = 1 / Math.sqrt(headWidth);
  const keys = Array.from({ length: layers }, () => new Float32Array(context * d));
  const values = Array.from({ length: layers }, () => new Float32Array(context * d));
  const layer = Array.from({ length: layers }, (_, l) => ({
    ln1g: p[`l${l}.ln1.g`], ln1b: p[`l${l}.ln1.b`], qw: p[`l${l}.q.w`], qb: p[`l${l}.q.b`], kw: p[`l${l}.k.w`], kb: p[`l${l}.k.b`],
    vw: p[`l${l}.v.w`], vb: p[`l${l}.v.b`], ow: p[`l${l}.o.w`], ob: p[`l${l}.o.b`], ln2g: p[`l${l}.ln2.g`], ln2b: p[`l${l}.ln2.b`],
    f1w: p[`l${l}.f1.w`], f1b: p[`l${l}.f1.b`], f2w: p[`l${l}.f2.w`], f2b: p[`l${l}.f2.b`],
  }));
  const h = new Float32Array(d), a = new Float32Array(d), q = new Float32Array(d), kv = new Float32Array(d);
  const mixed = new Float32Array(d), projected = new Float32Array(d), activated = new Float32Array(hidden), fed = new Float32Array(d);
  const weights = new Float32Array(context);
  const logits = new Float32Array(vocab);
  const token = p.token, position = p.position, outBias = p["out.b"];
  let length = 0;

  return {
    get length() {
      return length;
    },
    rewind(to) {
      if (to < 0 || to > length) throw new Error("cannot rewind forward");
      length = to;
    },
    step(id, wantLogits = true) {
      if (length >= context) throw new Error("context is full");
      const t = length++;
      for (let i = 0; i < d; i++) h[i] = token[id * d + i] + position[t * d + i];
      for (let l = 0; l < layers; l++) {
        const w = layer[l];
        const K = keys[l], V = values[l];
        layerNorm(h, d, w.ln1g, w.ln1b, a);
        linear(a, d, d, w.qw, w.qb, q);
        linear(a, d, d, w.kw, w.kb, kv);
        K.set(kv, t * d);
        linear(a, d, d, w.vw, w.vb, kv);
        V.set(kv, t * d);
        mixed.fill(0);
        for (let head = 0; head < heads; head++) {
          const offset = head * headWidth;
          let peak = -Infinity;
          for (let s = 0; s <= t; s++) {
            const at = s * d + offset;
            let dot = 0;
            for (let i = 0; i < headWidth; i++) dot += q[offset + i] * K[at + i];
            dot *= scale;
            weights[s] = dot;
            if (dot > peak) peak = dot;
          }
          let total = 0;
          for (let s = 0; s <= t; s++) total += weights[s] = Math.exp(weights[s] - peak);
          const inverse = 1 / total;
          for (let s = 0; s <= t; s++) {
            const weight = weights[s] * inverse;
            if (weight < 1e-6) continue;
            const at = s * d + offset;
            for (let i = 0; i < headWidth; i++) mixed[offset + i] += weight * V[at + i];
          }
        }
        linear(mixed, d, d, w.ow, w.ob, projected);
        for (let i = 0; i < d; i++) h[i] += projected[i];
        layerNorm(h, d, w.ln2g, w.ln2b, a);
        linear(a, d, hidden, w.f1w, w.f1b, activated);
        for (let i = 0; i < hidden; i++) if (activated[i] < 0) activated[i] = 0;
        linear(activated, hidden, d, w.f2w, w.f2b, fed);
        for (let i = 0; i < d; i++) h[i] += fed[i];
      }
      if (!wantLogits) return null;
      layerNorm(h, d, p["ln.g"], p["ln.b"], a);
      // Output layer tied to the token embedding.
      let peak = -Infinity;
      for (let v = 0; v < vocab; v++) {
        const at = v * d;
        let dot = outBias[v];
        for (let i = 0; i < d; i++) dot += a[i] * token[at + i];
        logits[v] = dot;
        if (dot > peak) peak = dot;
      }
      let total = 0;
      for (let v = 0; v < vocab; v++) total += Math.exp(logits[v] - peak);
      const normaliser = peak + Math.log(total);
      for (let v = 0; v < vocab; v++) logits[v] -= normaliser;
      return logits;
    },
  };
}
