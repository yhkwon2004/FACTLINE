/**
 * A decoder-only Transformer language model, written from scratch.
 *
 * Everything a framework would normally provide is here in plain TypeScript:
 * the forward pass, the hand-derived backward pass, and incremental decoding
 * with cached keys and values. There is no autograd; each layer's gradient is
 * written out and checked against finite differences in the tests.
 *
 * Architecture (pre-norm GPT): token + position embeddings, N blocks of
 * [LayerNorm → causal multi-head self-attention → residual,
 *  LayerNorm → ReLU MLP → residual], a final LayerNorm, and an output layer
 * tied to the token embedding.
 */
export type TransformerConfig = {
  vocab: number;
  context: number;
  width: number;
  heads: number;
  layers: number;
  hidden: number;
};

export type Parameters = Record<string, Float64Array>;

const EPSILON = 1e-5;

/** Names and sizes of every parameter tensor, in a fixed order. */
export function parameterShapes(config: TransformerConfig): Array<[name: string, size: number]> {
  const { vocab, context, width: d, layers, hidden } = config;
  const shapes: Array<[string, number]> = [["token", vocab * d], ["position", context * d]];
  for (let l = 0; l < layers; l++) {
    shapes.push(
      [`l${l}.ln1.g`, d], [`l${l}.ln1.b`, d],
      [`l${l}.q.w`, d * d], [`l${l}.q.b`, d],
      [`l${l}.k.w`, d * d], [`l${l}.k.b`, d],
      [`l${l}.v.w`, d * d], [`l${l}.v.b`, d],
      [`l${l}.o.w`, d * d], [`l${l}.o.b`, d],
      [`l${l}.ln2.g`, d], [`l${l}.ln2.b`, d],
      [`l${l}.f1.w`, d * hidden], [`l${l}.f1.b`, hidden],
      [`l${l}.f2.w`, hidden * d], [`l${l}.f2.b`, d],
    );
  }
  shapes.push(["ln.g", d], ["ln.b", d], ["out.b", vocab]);
  return shapes;
}

export function initParameters(config: TransformerConfig, random: () => number): Parameters {
  const parameters: Parameters = {};
  // Box-Muller: the model needs small symmetric noise, not uniform values.
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  for (const [name, size] of parameterShapes(config)) {
    const values = new Float64Array(size);
    if (name.endsWith(".g")) values.fill(1);
    else if (name.endsWith(".w") || name === "token" || name === "position") {
      // Residual branches start small so a deep stack begins close to the identity.
      const scale = name.includes(".o.") || name.includes(".f2.") ? 0.02 / Math.sqrt(2 * config.layers) : 0.02;
      for (let i = 0; i < size; i++) values[i] = normal() * scale;
    }
    parameters[name] = values;
  }
  return parameters;
}

export function zeroLike(parameters: Parameters): Parameters {
  const out: Parameters = {};
  for (const name in parameters) out[name] = new Float64Array(parameters[name].length);
  return out;
}

// ---------------------------------------------------------------------------
// Layers: each forward returns what its backward needs.
// ---------------------------------------------------------------------------

/** y = x·W + b, with x: rows×inputs and W: inputs×outputs (row-major). */
function linear(x: Float64Array, rows: number, inputs: number, outputs: number, w: Float64Array, b: Float64Array) {
  const y = new Float64Array(rows * outputs);
  for (let r = 0; r < rows; r++) {
    const xr = r * inputs, yr = r * outputs;
    for (let o = 0; o < outputs; o++) y[yr + o] = b[o];
    for (let i = 0; i < inputs; i++) {
      const value = x[xr + i];
      if (value === 0) continue;
      const wi = i * outputs;
      for (let o = 0; o < outputs; o++) y[yr + o] += value * w[wi + o];
    }
  }
  return y;
}

function linearBackward(
  dy: Float64Array, x: Float64Array, rows: number, inputs: number, outputs: number,
  w: Float64Array, dw: Float64Array, db: Float64Array,
) {
  const dx = new Float64Array(rows * inputs);
  for (let r = 0; r < rows; r++) {
    const xr = r * inputs, yr = r * outputs;
    for (let o = 0; o < outputs; o++) db[o] += dy[yr + o];
    for (let i = 0; i < inputs; i++) {
      const value = x[xr + i], wi = i * outputs;
      let sum = 0;
      for (let o = 0; o < outputs; o++) {
        const g = dy[yr + o];
        dw[wi + o] += value * g;
        sum += g * w[wi + o];
      }
      dx[xr + i] = sum;
    }
  }
  return dx;
}

type NormCache = { normalised: Float64Array; deviation: Float64Array };

function layerNorm(x: Float64Array, rows: number, d: number, gain: Float64Array, bias: Float64Array) {
  const y = new Float64Array(rows * d);
  const normalised = new Float64Array(rows * d);
  const deviation = new Float64Array(rows);
  for (let r = 0; r < rows; r++) {
    const at = r * d;
    let mean = 0;
    for (let i = 0; i < d; i++) mean += x[at + i];
    mean /= d;
    let variance = 0;
    for (let i = 0; i < d; i++) variance += (x[at + i] - mean) ** 2;
    const sigma = Math.sqrt(variance / d + EPSILON);
    deviation[r] = sigma;
    for (let i = 0; i < d; i++) {
      const n = (x[at + i] - mean) / sigma;
      normalised[at + i] = n;
      y[at + i] = n * gain[i] + bias[i];
    }
  }
  return { y, cache: { normalised, deviation } as NormCache };
}

function layerNormBackward(
  dy: Float64Array, cache: NormCache, rows: number, d: number,
  gain: Float64Array, dGain: Float64Array, dBias: Float64Array,
) {
  const dx = new Float64Array(rows * d);
  for (let r = 0; r < rows; r++) {
    const at = r * d;
    let sum = 0, weighted = 0;
    for (let i = 0; i < d; i++) {
      const g = dy[at + i], n = cache.normalised[at + i];
      dBias[i] += g;
      dGain[i] += g * n;
      const dn = g * gain[i];
      sum += dn;
      weighted += dn * n;
    }
    sum /= d;
    weighted /= d;
    // Derivative of (x − mean)/σ: remove the mean of the gradient and its projection on the output.
    for (let i = 0; i < d; i++) dx[at + i] = (dy[at + i] * gain[i] - sum - cache.normalised[at + i] * weighted) / cache.deviation[r];
  }
  return dx;
}

type BlockCache = {
  input: Float64Array; norm1: NormCache; a: Float64Array;
  q: Float64Array; k: Float64Array; v: Float64Array; attention: Float64Array; mixed: Float64Array;
  middle: Float64Array; norm2: NormCache; m: Float64Array; activated: Float64Array;
  /** Dropout masks of the two residual branches; absent when dropout is off. */
  dropAttention?: Float64Array; dropFeed?: Float64Array;
};

export type ForwardCache = {
  tokens: number[]; blocks: BlockCache[]; finalInput: Float64Array; finalNorm: NormCache;
  final: Float64Array; probabilities: Float64Array;
  smoothing: number; dropEmbedding?: Float64Array;
};

/** Regularisers used while training. Leave empty to evaluate. */
export type TrainingNoise = {
  /** Label smoothing ε: the target keeps 1 − ε and the rest is spread evenly over the vocabulary. */
  smoothing?: number;
  /** Inverted dropout on the embedding and on both residual branches of every block. */
  dropout?: { rate: number; random: () => number };
};

function dropMask(size: number, rate: number, random: () => number) {
  const mask = new Float64Array(size);
  const keep = 1 / (1 - rate);
  for (let i = 0; i < size; i++) mask[i] = random() < rate ? 0 : keep;
  return mask;
}

/**
 * Run the model over a sequence. Position t predicts token t+1, so the loss is
 * the mean cross-entropy of tokens[1..] given tokens[..−1].
 */
export function forward(config: TransformerConfig, p: Parameters, tokens: number[], noise: TrainingNoise = {}) {
  const { width: d, heads, hidden, vocab, layers } = config;
  const T = tokens.length - 1;
  if (T < 1 || T > config.context) throw new Error("sequence length out of range");
  const headWidth = d / heads;
  const scale = 1 / Math.sqrt(headWidth);
  const smoothing = noise.smoothing ?? 0;
  const drop = noise.dropout && noise.dropout.rate > 0 ? noise.dropout : null;

  let h = new Float64Array(T * d);
  for (let t = 0; t < T; t++)
    for (let i = 0; i < d; i++) h[t * d + i] = p.token[tokens[t] * d + i] + p.position[t * d + i];
  const dropEmbedding = drop ? dropMask(T * d, drop.rate, drop.random) : undefined;
  if (dropEmbedding) for (let i = 0; i < h.length; i++) h[i] *= dropEmbedding[i];

  const blocks: BlockCache[] = [];
  for (let l = 0; l < layers; l++) {
    const input = h;
    const n1 = layerNorm(input, T, d, p[`l${l}.ln1.g`], p[`l${l}.ln1.b`]);
    const a = n1.y;
    const q = linear(a, T, d, d, p[`l${l}.q.w`], p[`l${l}.q.b`]);
    const k = linear(a, T, d, d, p[`l${l}.k.w`], p[`l${l}.k.b`]);
    const v = linear(a, T, d, d, p[`l${l}.v.w`], p[`l${l}.v.b`]);
    // attention[head][t][s] for s ≤ t; later positions stay zero (the causal mask).
    const attention = new Float64Array(heads * T * T);
    const mixed = new Float64Array(T * d);
    for (let head = 0; head < heads; head++) {
      const offset = head * headWidth;
      for (let t = 0; t < T; t++) {
        const row = (head * T + t) * T;
        let peak = -Infinity;
        for (let s = 0; s <= t; s++) {
          let dot = 0;
          for (let i = 0; i < headWidth; i++) dot += q[t * d + offset + i] * k[s * d + offset + i];
          attention[row + s] = dot * scale;
          if (attention[row + s] > peak) peak = attention[row + s];
        }
        let total = 0;
        for (let s = 0; s <= t; s++) total += attention[row + s] = Math.exp(attention[row + s] - peak);
        for (let s = 0; s <= t; s++) {
          const weight = (attention[row + s] /= total);
          for (let i = 0; i < headWidth; i++) mixed[t * d + offset + i] += weight * v[s * d + offset + i];
        }
      }
    }
    const projected = linear(mixed, T, d, d, p[`l${l}.o.w`], p[`l${l}.o.b`]);
    const dropAttention = drop ? dropMask(T * d, drop.rate, drop.random) : undefined;
    if (dropAttention) for (let i = 0; i < projected.length; i++) projected[i] *= dropAttention[i];
    const middle = new Float64Array(T * d);
    for (let i = 0; i < middle.length; i++) middle[i] = input[i] + projected[i];

    const n2 = layerNorm(middle, T, d, p[`l${l}.ln2.g`], p[`l${l}.ln2.b`]);
    const m = n2.y;
    const activated = linear(m, T, d, hidden, p[`l${l}.f1.w`], p[`l${l}.f1.b`]);
    for (let i = 0; i < activated.length; i++) if (activated[i] < 0) activated[i] = 0;
    const fed = linear(activated, T, hidden, d, p[`l${l}.f2.w`], p[`l${l}.f2.b`]);
    const dropFeed = drop ? dropMask(T * d, drop.rate, drop.random) : undefined;
    if (dropFeed) for (let i = 0; i < fed.length; i++) fed[i] *= dropFeed[i];
    h = new Float64Array(T * d);
    for (let i = 0; i < h.length; i++) h[i] = middle[i] + fed[i];
    blocks.push({ input, norm1: n1.cache, a, q, k, v, attention, mixed, middle, norm2: n2.cache, m, activated, dropAttention, dropFeed });
  }

  const finalInput = h;
  const fn = layerNorm(finalInput, T, d, p["ln.g"], p["ln.b"]);
  const final = fn.y;
  // Output layer tied to the token embedding: logits[t][w] = final[t] · token[w] + bias[w].
  const probabilities = new Float64Array(T * vocab);
  let loss = 0;
  for (let t = 0; t < T; t++) {
    const row = t * vocab;
    let peak = -Infinity;
    for (let w = 0; w < vocab; w++) {
      let dot = p["out.b"][w];
      for (let i = 0; i < d; i++) dot += final[t * d + i] * p.token[w * d + i];
      probabilities[row + w] = dot;
      if (dot > peak) peak = dot;
    }
    let total = 0;
    for (let w = 0; w < vocab; w++) total += probabilities[row + w] = Math.exp(probabilities[row + w] - peak);
    for (let w = 0; w < vocab; w++) probabilities[row + w] /= total;
    const hit = -Math.log(Math.max(probabilities[row + tokens[t + 1]], 1e-300));
    if (!smoothing) loss += hit;
    else {
      // Cross-entropy against the smoothed target: (1 − ε)·one-hot + ε/V.
      let all = 0;
      for (let w = 0; w < vocab; w++) all -= Math.log(Math.max(probabilities[row + w], 1e-300));
      loss += (1 - smoothing) * hit + (smoothing / vocab) * all;
    }
  }
  const cache: ForwardCache = { tokens, blocks, finalInput, finalNorm: fn.cache, final, probabilities, smoothing, dropEmbedding };
  return { loss: loss / T, cache };
}

/** Accumulate the gradient of the mean cross-entropy into `g`. */
export function backward(config: TransformerConfig, p: Parameters, cache: ForwardCache, g: Parameters) {
  const { width: d, heads, hidden, vocab, layers } = config;
  const { tokens } = cache;
  const T = tokens.length - 1;
  const headWidth = d / heads;
  const scale = 1 / Math.sqrt(headWidth);

  // Softmax with cross-entropy: d(loss)/d(logit) = (probability − target) / T,
  // where the target is the one-hot label, smoothed when smoothing is on.
  const dFinal = new Float64Array(T * d);
  const { smoothing } = cache;
  const floor = smoothing / vocab;
  for (let t = 0; t < T; t++) {
    const row = t * vocab;
    for (let w = 0; w < vocab; w++) {
      const delta = (cache.probabilities[row + w] - floor - (w === tokens[t + 1] ? 1 - smoothing : 0)) / T;
      if (delta === 0) continue;
      g["out.b"][w] += delta;
      for (let i = 0; i < d; i++) {
        g.token[w * d + i] += delta * cache.final[t * d + i];
        dFinal[t * d + i] += delta * p.token[w * d + i];
      }
    }
  }
  let dh = layerNormBackward(dFinal, cache.finalNorm, T, d, p["ln.g"], g["ln.g"], g["ln.b"]);

  for (let l = layers - 1; l >= 0; l--) {
    const b = cache.blocks[l];
    // MLP branch; the residual passes dh straight through to `middle`.
    let dFed = dh;
    if (b.dropFeed) {
      dFed = new Float64Array(dh.length);
      for (let i = 0; i < dh.length; i++) dFed[i] = dh[i] * b.dropFeed[i];
    }
    const dActivated = linearBackward(dFed, b.activated, T, hidden, d, p[`l${l}.f2.w`], g[`l${l}.f2.w`], g[`l${l}.f2.b`]);
    for (let i = 0; i < dActivated.length; i++) if (b.activated[i] <= 0) dActivated[i] = 0;
    const dm = linearBackward(dActivated, b.m, T, d, hidden, p[`l${l}.f1.w`], g[`l${l}.f1.w`], g[`l${l}.f1.b`]);
    const dMiddle = layerNormBackward(dm, b.norm2, T, d, p[`l${l}.ln2.g`], g[`l${l}.ln2.g`], g[`l${l}.ln2.b`]);
    for (let i = 0; i < dMiddle.length; i++) dMiddle[i] += dh[i];

    // Attention branch.
    let dProjected = dMiddle;
    if (b.dropAttention) {
      dProjected = new Float64Array(dMiddle.length);
      for (let i = 0; i < dMiddle.length; i++) dProjected[i] = dMiddle[i] * b.dropAttention[i];
    }
    const dMixed = linearBackward(dProjected, b.mixed, T, d, d, p[`l${l}.o.w`], g[`l${l}.o.w`], g[`l${l}.o.b`]);
    const dq = new Float64Array(T * d), dk = new Float64Array(T * d), dv = new Float64Array(T * d);
    const dWeight = new Float64Array(T);
    for (let head = 0; head < heads; head++) {
      const offset = head * headWidth;
      for (let t = 0; t < T; t++) {
        const row = (head * T + t) * T;
        let expected = 0;
        for (let s = 0; s <= t; s++) {
          const weight = b.attention[row + s];
          let dot = 0;
          for (let i = 0; i < headWidth; i++) {
            const gradient = dMixed[t * d + offset + i];
            dot += gradient * b.v[s * d + offset + i];
            dv[s * d + offset + i] += weight * gradient;
          }
          dWeight[s] = dot;
          expected += weight * dot;
        }
        // Through the softmax, then into the query and the keys.
        for (let s = 0; s <= t; s++) {
          const dScore = b.attention[row + s] * (dWeight[s] - expected) * scale;
          if (dScore === 0) continue;
          for (let i = 0; i < headWidth; i++) {
            dq[t * d + offset + i] += dScore * b.k[s * d + offset + i];
            dk[s * d + offset + i] += dScore * b.q[t * d + offset + i];
          }
        }
      }
    }
    const da = linearBackward(dq, b.a, T, d, d, p[`l${l}.q.w`], g[`l${l}.q.w`], g[`l${l}.q.b`]);
    const daK = linearBackward(dk, b.a, T, d, d, p[`l${l}.k.w`], g[`l${l}.k.w`], g[`l${l}.k.b`]);
    const daV = linearBackward(dv, b.a, T, d, d, p[`l${l}.v.w`], g[`l${l}.v.w`], g[`l${l}.v.b`]);
    for (let i = 0; i < da.length; i++) da[i] += daK[i] + daV[i];
    dh = layerNormBackward(da, b.norm1, T, d, p[`l${l}.ln1.g`], g[`l${l}.ln1.g`], g[`l${l}.ln1.b`]);
    for (let i = 0; i < dh.length; i++) dh[i] += dMiddle[i];
  }

  const mask = cache.dropEmbedding;
  for (let t = 0; t < T; t++)
    for (let i = 0; i < d; i++) {
      const gradient = mask ? dh[t * d + i] * mask[t * d + i] : dh[t * d + i];
      g.token[tokens[t] * d + i] += gradient;
      g.position[t * d + i] += gradient;
    }
}

// ---------------------------------------------------------------------------
// Optimiser
// ---------------------------------------------------------------------------

export type AdamState = { m: Parameters; v: Parameters; step: number };

export const createAdam = (parameters: Parameters): AdamState => ({ m: zeroLike(parameters), v: zeroLike(parameters), step: 0 });

/** Weight matrices and embeddings are decayed; biases and normalisation gains are not. */
const decays = (name: string) => name.endsWith(".w") || name === "token" || name === "position";

/**
 * One Adam step with global-norm gradient clipping. With `decay` it is AdamW:
 * the weights shrink by rate × decay, separately from the gradient step.
 * Returns the gradient norm before clipping.
 */
export function adamStep(parameters: Parameters, gradients: Parameters, state: AdamState, rate: number, clip = 1, decay = 0) {
  let squared = 0;
  for (const name in gradients) for (const value of gradients[name]) squared += value * value;
  const norm = Math.sqrt(squared);
  const shrink = norm > clip ? clip / norm : 1;
  state.step++;
  const b1 = 0.9, b2 = 0.98;
  const correction1 = 1 - b1 ** state.step, correction2 = 1 - b2 ** state.step;
  for (const name in parameters) {
    const w = parameters[name], g = gradients[name], m = state.m[name], v = state.v[name];
    const shrinkage = decay && decays(name) ? 1 - rate * decay : 1;
    for (let i = 0; i < w.length; i++) {
      if (shrinkage !== 1) w[i] *= shrinkage;
      const gradient = g[i] * shrink;
      m[i] = b1 * m[i] + (1 - b1) * gradient;
      v[i] = b2 * v[i] + (1 - b2) * gradient * gradient;
      w[i] -= (rate * (m[i] / correction1)) / (Math.sqrt(v[i] / correction2) + 1e-9);
    }
  }
  return norm;
}

// ---------------------------------------------------------------------------
// Incremental decoding
// ---------------------------------------------------------------------------

export type Decoder = {
  /** Feed one token and get the log-probabilities of the next. */
  step(token: number): Float64Array;
  readonly length: number;
};

/**
 * Decode one token at a time. Keys and values of earlier positions are kept,
 * so each step costs one position's work instead of re-running the sequence.
 */
export function createDecoder(config: TransformerConfig, p: Parameters): Decoder {
  const { width: d, heads, hidden, vocab, layers, context } = config;
  const headWidth = d / heads;
  const scale = 1 / Math.sqrt(headWidth);
  const keys = Array.from({ length: layers }, () => new Float64Array(context * d));
  const values = Array.from({ length: layers }, () => new Float64Array(context * d));
  let position = 0;
  const weights = new Float64Array(context);
  return {
    get length() {
      return position;
    },
    step(token: number) {
      if (position >= context) throw new Error("context is full");
      const t = position++;
      let h = new Float64Array(d);
      for (let i = 0; i < d; i++) h[i] = p.token[token * d + i] + p.position[t * d + i];
      for (let l = 0; l < layers; l++) {
        const a = layerNorm(h, 1, d, p[`l${l}.ln1.g`], p[`l${l}.ln1.b`]).y;
        const q = linear(a, 1, d, d, p[`l${l}.q.w`], p[`l${l}.q.b`]);
        keys[l].set(linear(a, 1, d, d, p[`l${l}.k.w`], p[`l${l}.k.b`]), t * d);
        values[l].set(linear(a, 1, d, d, p[`l${l}.v.w`], p[`l${l}.v.b`]), t * d);
        const mixed = new Float64Array(d);
        for (let head = 0; head < heads; head++) {
          const offset = head * headWidth;
          let peak = -Infinity;
          for (let s = 0; s <= t; s++) {
            let dot = 0;
            for (let i = 0; i < headWidth; i++) dot += q[offset + i] * keys[l][s * d + offset + i];
            weights[s] = dot * scale;
            if (weights[s] > peak) peak = weights[s];
          }
          let total = 0;
          for (let s = 0; s <= t; s++) total += weights[s] = Math.exp(weights[s] - peak);
          for (let s = 0; s <= t; s++) {
            const weight = weights[s] / total;
            for (let i = 0; i < headWidth; i++) mixed[offset + i] += weight * values[l][s * d + offset + i];
          }
        }
        const projected = linear(mixed, 1, d, d, p[`l${l}.o.w`], p[`l${l}.o.b`]);
        const middle = new Float64Array(d);
        for (let i = 0; i < d; i++) middle[i] = h[i] + projected[i];
        const m = layerNorm(middle, 1, d, p[`l${l}.ln2.g`], p[`l${l}.ln2.b`]).y;
        const activated = linear(m, 1, d, hidden, p[`l${l}.f1.w`], p[`l${l}.f1.b`]);
        for (let i = 0; i < hidden; i++) if (activated[i] < 0) activated[i] = 0;
        const fed = linear(activated, 1, hidden, d, p[`l${l}.f2.w`], p[`l${l}.f2.b`]);
        h = new Float64Array(d);
        for (let i = 0; i < d; i++) h[i] = middle[i] + fed[i];
      }
      const final = layerNorm(h, 1, d, p["ln.g"], p["ln.b"]).y;
      const logits = new Float64Array(vocab);
      let peak = -Infinity;
      for (let w = 0; w < vocab; w++) {
        let dot = p["out.b"][w];
        for (let i = 0; i < d; i++) dot += final[i] * p.token[w * d + i];
        logits[w] = dot;
        if (dot > peak) peak = dot;
      }
      let total = 0;
      for (let w = 0; w < vocab; w++) total += Math.exp(logits[w] - peak);
      const normaliser = peak + Math.log(total);
      for (let w = 0; w < vocab; w++) logits[w] -= normaliser;
      return logits;
    },
  };
}
