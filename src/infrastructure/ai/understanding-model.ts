/**
 * The precise understanding model on this device: turning sentences into the vectors the engine's classifiers can use.
 *
 * Its encoder is a 118 MB download, so the user turns it on (device-model.ts). When it is off, or loading, or failed,
 * `vectorsFor` answers null and every caller goes on with the built-in engine alone, exactly as before.
 */
import { ENCODER } from "../../domain/ai/understanding";
import { deviceEngine } from "./device-engine";
import { deviceModel } from "./device-model";

export const UNDERSTANDING_SIZE = `${Math.round(ENCODER.bytes / 1_000_000)}MB`;
const KEEP = 1500;
const kept = new Map<string, Float32Array>();

export const understandingModel = deviceModel<Float32Array[]>({
  preference: "eumlog.understanding", script: "/device-understanding.js", called: "정밀 이해 모델",
  // One short sentence.
  first: ["준비"],
  progressOf: ({ progress }) => {
    // The weights file is nearly all of the download; the small tokenizer files would make the bar jump.
    const { status, file, progress: share } = (progress ?? {}) as { status?: string; file?: string; progress?: number };
    return status === "progress" && /\.onnx/.test(file ?? "") ? (share ?? 0) / 100 : null;
  },
  answerOf: ({ vectors }) => (vectors as Float32Array[] | undefined) ?? null,
  onOff: () => kept.clear(),
});

/**
 * Vectors for texts and for each of their sentences, by exact text — what the engine's classifiers look up.
 * Null when the model is not ready, so the caller simply passes nothing and the built-in engine answers alone.
 */
export async function vectorsFor(texts: Array<string | null | undefined>): Promise<Map<string, Float32Array> | null> {
  if (understandingModel.state().status !== "ready") return null;
  try {
    const engine = await deviceEngine();
    const wanted = new Set<string>();
    for (const text of texts) {
      const whole = text?.trim();
      if (!whole) continue;
      if (whole.length <= 400) wanted.add(whole);
      for (const sentence of engine.sentencesToEncode(whole)) wanted.add(sentence);
    }
    const missing = [...wanted].filter((text) => !kept.has(text));
    if (missing.length) {
      const vectors = await understandingModel.ask(missing);
      missing.forEach((text, i) => kept.set(text, vectors[i]));
      // Oldest first out: a long session does not grow without bound.
      for (const key of kept.keys()) { if (kept.size <= KEEP) break; if (!wanted.has(key)) kept.delete(key); }
    }
    return new Map([...wanted].flatMap((text) => (kept.has(text) ? [[text, kept.get(text)!] as [string, Float32Array]] : [])));
  } catch {
    return null;
  }
}
