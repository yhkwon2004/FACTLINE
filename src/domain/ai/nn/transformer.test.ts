import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mulberry32 } from "../softmax";
import {
  adamStep, backward, createAdam, createDecoder, forward, initParameters, parameterShapes, zeroLike, type TrainingNoise, type TransformerConfig,
} from "./transformer";

const tiny: TransformerConfig = { vocab: 11, context: 8, width: 8, heads: 2, layers: 2, hidden: 12 };

describe("transformer", () => {
  /** Compare the analytic gradient of every tensor with central differences of the loss. */
  function checkGradients(noise: () => TrainingNoise) {
    const random = mulberry32(7);
    const p = initParameters(tiny, random);
    // Larger weights than the training initialisation, so every path carries a measurable gradient.
    for (const name in p) for (let i = 0; i < p[name].length; i++) p[name][i] += (random() - 0.5) * 0.6;
    const tokens = [3, 1, 4, 1, 5, 9, 2, 6];
    const gradients = zeroLike(p);
    backward(tiny, p, forward(tiny, p, tokens, noise()).cache, gradients);
    let checked = 0;
    for (const [name, size] of parameterShapes(tiny)) {
      for (let trial = 0; trial < Math.min(size, 6); trial++) {
        const at = Math.floor(random() * size);
        const saved = p[name][at];
        const step = 1e-5;
        p[name][at] = saved + step;
        const up = forward(tiny, p, tokens, noise()).loss;
        p[name][at] = saved - step;
        const down = forward(tiny, p, tokens, noise()).loss;
        p[name][at] = saved;
        const numeric = (up - down) / (2 * step);
        const analytic = gradients[name][at];
        const error = Math.abs(numeric - analytic) / Math.max(1e-7, Math.abs(numeric) + Math.abs(analytic));
        assert.ok(error < 1e-4 || Math.abs(numeric - analytic) < 1e-8, `${name}[${at}] numeric ${numeric} analytic ${analytic}`);
        checked++;
      }
    }
    assert.ok(checked > 150);
  }

  it("has a backward pass that matches finite differences for every tensor", () => {
    checkGradients(() => ({}));
  });

  it("keeps that agreement with label smoothing and dropout switched on", () => {
    checkGradients(() => ({ smoothing: 0.1 }));
    // The same seed gives the same masks, so the loss is a fixed function of the weights.
    checkGradients(() => ({ smoothing: 0.1, dropout: { rate: 0.25, random: mulberry32(99) } }));
  });

  it("smooths the target and drops units only while training", () => {
    const p = initParameters(tiny, mulberry32(3));
    const tokens = [2, 7, 1, 8, 2, 8, 1];
    const plain = forward(tiny, p, tokens);
    assert.equal(forward(tiny, p, tokens, {}).loss, plain.loss);
    assert.ok(forward(tiny, p, tokens, { smoothing: 0.2 }).loss !== plain.loss);
    const dropped = forward(tiny, p, tokens, { dropout: { rate: 0.5, random: mulberry32(1) } });
    assert.ok(dropped.cache.dropEmbedding!.some((v) => v === 0) && dropped.cache.dropEmbedding!.some((v) => v === 2));
    assert.ok(dropped.loss !== plain.loss);
  });

  it("decays weights but not biases or normalisation gains", () => {
    const p = initParameters(tiny, mulberry32(4));
    for (const name in p) p[name].fill(1);
    adamStep(p, zeroLike(p), createAdam(p), 0.1, 1, 0.5);
    assert.ok(Math.abs(p["l0.q.w"][0] - 0.95) < 1e-12 && Math.abs(p.token[0] - 0.95) < 1e-12);
    assert.equal(p["l0.q.b"][0], 1);
    assert.equal(p["ln.g"][0], 1);
  });

  it("decodes incrementally to the same distribution as the full forward pass", () => {
    const p = initParameters(tiny, mulberry32(3));
    for (const name in p) for (let i = 0; i < p[name].length; i++) p[name][i] *= 8;
    const tokens = [2, 7, 1, 8, 2, 8, 1];
    const { cache } = forward(tiny, p, tokens);
    const decoder = createDecoder(tiny, p);
    for (let t = 0; t < tokens.length - 1; t++) {
      const logProbabilities = decoder.step(tokens[t]);
      for (let w = 0; w < tiny.vocab; w++)
        assert.ok(Math.abs(Math.exp(logProbabilities[w]) - cache.probabilities[t * tiny.vocab + w]) < 1e-9);
    }
    assert.equal(decoder.length, tokens.length - 1);
  });

  it("cannot see the future", () => {
    const p = initParameters(tiny, mulberry32(5));
    for (const name in p) for (let i = 0; i < p[name].length; i++) p[name][i] *= 8;
    const a = forward(tiny, p, [1, 2, 3, 4, 5, 6]).cache.probabilities;
    const b = forward(tiny, p, [1, 2, 3, 9, 9, 9]).cache.probabilities;
    // Positions 0..2 saw the same prefix, so their predictions must be identical.
    for (let i = 0; i < 3 * tiny.vocab; i++) assert.equal(a[i], b[i]);
  });

  it("learns to continue a repeating sequence", () => {
    const random = mulberry32(11);
    const p = initParameters(tiny, random);
    const adam = createAdam(p);
    const sequences = [[0, 1, 2, 3, 1, 2, 3, 1, 2], [0, 4, 5, 4, 5, 4, 5, 4, 5]];
    let first = 0, last = 0;
    for (let step = 0; step < 300; step++) {
      const gradients = zeroLike(p);
      let loss = 0;
      for (const tokens of sequences) {
        const run = forward(tiny, p, tokens);
        loss += run.loss / sequences.length;
        backward(tiny, p, run.cache, gradients);
      }
      for (const name in gradients) for (let i = 0; i < gradients[name].length; i++) gradients[name][i] /= sequences.length;
      adamStep(p, gradients, adam, 0.01);
      if (step === 0) first = loss;
      last = loss;
    }
    assert.ok(first > 2 && last < 0.15, `loss ${first} → ${last}`);
    const decoder = createDecoder(tiny, p);
    let logits = decoder.step(0);
    logits = decoder.step(4);
    assert.equal(logits.indexOf(Math.max(...logits)), 5);
  });
});
