/**
 * Runs the precise understanding model's encoder in a browser worker.
 *
 * The encoder is an open-source sentence model (see ENCODER in the domain layer).
 * Its weights are downloaded once from the model hub, at the pinned revision, and
 * kept by the browser; the sentences themselves never leave this worker.
 */
import { env, pipeline } from "@huggingface/transformers";
import { ENCODER } from "../../domain/ai/understanding";

env.allowLocalModels = false;
env.backends.onnx.wasm!.wasmPaths = "/onnx/";

type Encode = (input: string[], options: object) => Promise<{ data: Float32Array; dims: number[] }>;
// The library types pipeline() as a union over every task; this is the one shape used here.
const load = pipeline as unknown as (task: "feature-extraction", id: string, options: object) => Promise<Encode>;
let model: Promise<Encode> | undefined;

self.onmessage = async (event: MessageEvent<{ id: number; texts: string[] }>) => {
  const { id, texts } = event.data;
  try {
    model ??= load("feature-extraction", ENCODER.id, {
      revision: ENCODER.revision, dtype: ENCODER.dtype, device: "wasm",
      progress_callback: (progress: unknown) => self.postMessage({ progress }),
    });
    const encode = await model;
    const vectors: Float32Array[] = [];
    // Small batches keep memory flat on phones and let the page show progress on long documents.
    for (let start = 0; start < texts.length; start += 8) {
      const batch = texts.slice(start, start + 8);
      const output = await encode(batch.map((text) => ENCODER.prefix + text), { pooling: "mean", normalize: true });
      const width = output.dims[1];
      for (let i = 0; i < batch.length; i++) vectors.push(output.data.slice(i * width, (i + 1) * width));
      if (texts.length > 8) self.postMessage({ id, done: Math.min(texts.length, start + 8), total: texts.length });
    }
    self.postMessage({ id, vectors }, { transfer: vectors.map((vector) => vector.buffer) });
  } catch {
    model = undefined;
    self.postMessage({ id, error: "정밀 이해 모델을 이 기기에서 실행하지 못했어요. 저장 공간과 브라우저 메모리를 확인해 주세요." });
  }
};
