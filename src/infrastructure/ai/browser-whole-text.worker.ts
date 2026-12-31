/**
 * Reads whole texts in a browser worker, for who did what to whom (src/domain/ai/whole-text.ts).
 *
 * The encoder is this project's own, taught further from an open-source one (public/whole-text/NOTICE.txt). It comes from
 * where the app comes from, once, and the browser keeps it; the texts never leave this worker and the page it answers.
 */
import { InferenceSession, Tensor, env } from "onnxruntime-web/wasm";
import { WHOLE_TEXT, stretchesToRead, type ReadStretch, type StoredHead } from "../../domain/ai/whole-text";
import { WordPieces } from "../../domain/ai/wordpiece";

env.wasm.wasmPaths = "/onnx/";
// More threads would need the page to be cross-origin isolated, which it is not.
env.wasm.numThreads = 1;

const KEPT = "eumlog-whole-text";
/** A file of the encoder, from what the browser has kept of this version, or from the server, which tells how much has come. */
async function file(name: string, tell?: (share: number) => void): Promise<ArrayBuffer> {
  const url = `/whole-text/${name}?v=${WHOLE_TEXT.version}`;
  const kept = await caches.open(KEPT).catch(() => null), found = await kept?.match(url);
  if (found) return found.arrayBuffer();
  const answer = await fetch(url);
  if (!answer.ok || !answer.body) throw new Error(`${name}: ${answer.status}`);
  const parts: Uint8Array[] = [], reader = answer.body.getReader();
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) { parts.push(next.value); size += next.value.length; tell?.(Math.min(1, size / WHOLE_TEXT.bytes)); }
  const whole = new Uint8Array(size);
  parts.reduce((at, part) => { whole.set(part, at); return at + part.length; }, 0);
  if (kept) {
    // An older version is of no more use.
    for (const old of await kept.keys()) if (new URL(old.url).search !== `?v=${WHOLE_TEXT.version}`) await kept.delete(old);
    await kept.put(url, new Response(whole.slice())).catch(() => undefined);
  }
  return whole.buffer;
}

type Ready = { session: InferenceSession; pieces: WordPieces; head: StoredHead };
let ready: Promise<Ready> | undefined;
async function prepare(): Promise<Ready> {
  const text = async (name: string) => new TextDecoder().decode(await file(name));
  const [model, vocabulary, head] = await Promise.all([file("encoder.onnx", (progress) => self.postMessage({ progress })), text("vocab.txt"), text("head.json")]);
  return { session: await InferenceSession.create(new Uint8Array(model), { executionProviders: ["wasm"] }), pieces: new WordPieces(vocabulary), head: JSON.parse(head) as StoredHead };
}

self.onmessage = async (event: MessageEvent<{ id: number; texts: string[] }>) => {
  const { id, texts } = event.data;
  try {
    ready ??= prepare();
    const { session, pieces, head } = await ready, read: ReadStretch[][] = [];
    for (const text of texts) {
      const stretches: ReadStretch[] = [];
      for (const { ids, offsets } of stretchesToRead(pieces.cut(text, Infinity))) {
        const dims = [1, ids.length], mask = new BigInt64Array(ids.length).fill(BigInt(1));
        const { last_hidden_state: states } = await session.run({ input_ids: new Tensor("int64", BigInt64Array.from(ids, BigInt), dims), attention_mask: new Tensor("int64", mask, dims) });
        stretches.push({ states: (states.data as Float32Array).slice(), offsets });
      }
      read.push(stretches);
    }
    // The head goes along with the first answer, which is asked for to get everything ready.
    self.postMessage({ id, read, ...(texts.length ? {} : { head }) }, { transfer: read.flat().flatMap(({ states, offsets }) => [states.buffer, offsets.buffer]) });
  } catch {
    ready = undefined;
    self.postMessage({ id, error: "이야기 읽기 모델을 이 기기에서 실행하지 못했어요. 저장 공간과 브라우저 메모리를 확인해 주세요." });
  }
};
