/** Runs the encoder that reads a whole text (src/domain/ai/whole-text.ts) in Node, for the checks: the same files the browser gets, in the same stretches. */
import { readFileSync } from "node:fs";
import { InferenceSession, Tensor } from "onnxruntime-node";
import { readHead, stretchesToRead, type WholeText, type WholeTexts } from "../src/domain/ai/whole-text";
import { WordPieces } from "../src/domain/ai/wordpiece";

export async function wholeTextReader(folder = "public/whole-text"): Promise<(texts: Iterable<string>) => Promise<WholeTexts>> {
  const pieces = new WordPieces(readFileSync(`${folder}/vocab.txt`, "utf8")), head = readHead(JSON.parse(readFileSync(`${folder}/head.json`, "utf8")));
  const session = await InferenceSession.create(`${folder}/encoder.onnx`);
  return async (texts) => {
    const out = new Map<string, WholeText>();
    for (const text of new Set(texts)) {
      const stretches: WholeText["stretches"] = [];
      for (const { ids, offsets } of stretchesToRead(pieces.cut(text, Infinity))) {
        const whole = BigInt64Array.from(ids, BigInt), dims = [1, ids.length];
        const { last_hidden_state: states } = await session.run({ input_ids: new Tensor("int64", whole, dims), attention_mask: new Tensor("int64", new BigInt64Array(ids.length).fill(BigInt(1)), dims) });
        stretches.push({ states: states.data as Float32Array, offsets });
      }
      out.set(text, { text, head, stretches });
    }
    return out;
  };
}
