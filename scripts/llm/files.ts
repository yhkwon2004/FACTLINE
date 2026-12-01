/** Readers for the binary files the C trainer reads and writes. */
import { readFileSync } from "node:fs";
import { parameterShapes, type Parameters, type TransformerConfig } from "../../src/domain/ai/nn/transformer";

export type ModelFile = { config: TransformerConfig; values: Float32Array };

/** "EUMW", version, vocab, context, width, heads, layers, hidden; then every parameter as float32 in parameterShapes order. */
export function readModel(path: string): ModelFile {
  const bytes = readFileSync(path);
  if (bytes.toString("latin1", 0, 4) !== "EUMW" || bytes.readUInt32LE(4) !== 1) throw new Error(path + " is not a model file");
  const [vocab, context, width, heads, layers, hidden] = [8, 12, 16, 20, 24, 28].map((at) => bytes.readUInt32LE(at));
  const config = { vocab, context, width, heads, layers, hidden };
  const total = parameterShapes(config).reduce((sum, [, size]) => sum + size, 0);
  if (bytes.length !== 32 + total * 4) throw new Error("model file has the wrong size");
  const values = new Float32Array(total);
  for (let i = 0; i < total; i++) values[i] = bytes.readFloatLE(32 + i * 4);
  return { config, values };
}

/** The flat array as named tensors, in double precision, for the reference implementation. */
export function asParameters(model: ModelFile): Parameters {
  const parameters: Parameters = {};
  let at = 0;
  for (const [name, size] of parameterShapes(model.config)) {
    parameters[name] = Float64Array.from(model.values.subarray(at, at + size));
    at += size;
  }
  return parameters;
}

export type TokenFile = { vocabulary: number; context: number; sequences: Array<{ tokens: number[]; weights: number[] }> };

export function readTokens(path: string, limit = Infinity): TokenFile {
  const bytes = readFileSync(path);
  if (bytes.toString("latin1", 0, 4) !== "EUML") throw new Error(path + " is not a token file");
  const vocabulary = bytes.readUInt32LE(8);
  const context = bytes.readUInt32LE(12);
  const count = Math.min(bytes.readUInt32LE(16), limit);
  const sequences: TokenFile["sequences"] = [];
  let at = 20;
  for (let i = 0; i < count; i++) {
    const length = bytes.readUInt16LE(at);
    at += 2;
    const tokens = Array.from({ length }, (_, t) => bytes.readUInt16LE(at + t * 2));
    at += length * 2;
    const weights = Array.from({ length }, (_, t) => bytes.readUInt8(at + t) / 100);
    at += length;
    sequences.push({ tokens, weights });
  }
  return { vocabulary, context, sequences };
}
