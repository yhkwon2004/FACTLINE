/**
 * The precise understanding model on this device: whether it is on, loading it,
 * and turning sentences into the vectors the engine's classifiers can use.
 *
 * It is off until the user turns it on, because the encoder is a 118 MB
 * download. The choice is remembered in this browser. When it is off, or
 * loading, or failed, `vectorsFor` answers null and every caller goes on with the
 * built-in engine alone, exactly as before.
 */
import { ENCODER } from "../../domain/ai/understanding";
import { deviceEngine } from "./device-engine";

export type UnderstandingState = {
  status: "off" | "loading" | "ready" | "failed";
  /** Share of the encoder downloaded so far, 0–1, while loading. */
  progress: number;
  message?: string;
};

const PREFERENCE = "eumlog.understanding";
const KEEP = 1500;
export const UNDERSTANDING_SIZE = `${Math.round(ENCODER.bytes / 1_000_000)}MB`;

let state: UnderstandingState = { status: "off", progress: 0 };
const listeners = new Set<() => void>();
let worker: Worker | null = null;
let ready: Promise<boolean> | null = null;
let serial = 0;
const waiting = new Map<number, { resolve: (vectors: Float32Array[]) => void; reject: (error: Error) => void }>();
const kept = new Map<string, Float32Array>();

function set(next: UnderstandingState) {
  state = next;
  for (const listener of listeners) listener();
}
export const understandingState = () => state;
export function onUnderstandingChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function wantsUnderstanding() {
  try { return typeof localStorage !== "undefined" && localStorage.getItem(PREFERENCE) === "on"; } catch { return false; }
}
function remember(on: boolean) {
  try { if (on) localStorage.setItem(PREFERENCE, "on"); else localStorage.removeItem(PREFERENCE); } catch { /* private mode: the choice lasts for this page only */ }
}

function start() {
  worker = new Worker("/device-understanding.js", { type: "module" });
  worker.onmessage = (event: MessageEvent<{ id?: number; vectors?: Float32Array[]; error?: string; progress?: { status?: string; file?: string; progress?: number } }>) => {
    const { id, vectors, error, progress } = event.data;
    if (progress) {
      // The weights file is nearly all of the download; the small tokenizer files would make the bar jump.
      if (state.status === "loading" && progress.status === "progress" && /\.onnx/.test(progress.file ?? ""))
        set({ status: "loading", progress: Math.min(0.99, (progress.progress ?? 0) / 100) });
      return;
    }
    const request = id === undefined ? undefined : waiting.get(id);
    if (!request || (!vectors && !error)) return;
    waiting.delete(id!);
    if (error) request.reject(new Error(error));
    else request.resolve(vectors!);
  };
  worker.onerror = () => {
    for (const request of waiting.values()) request.reject(new Error("정밀 이해 모델이 멈췄어요."));
    waiting.clear();
  };
}
function encode(texts: string[]) {
  return new Promise<Float32Array[]>((resolve, reject) => {
    if (!worker) { reject(new Error("정밀 이해 모델이 꺼져 있어요.")); return; }
    const id = ++serial;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, texts });
  });
}

/** Turn the model on: download the encoder if this browser does not have it yet, and get it ready. */
export function enableUnderstanding(): Promise<boolean> {
  remember(true);
  if (state.status === "ready") return Promise.resolve(true);
  ready ??= (async () => {
    set({ status: "loading", progress: 0 });
    try {
      if (!worker) start();
      // One short sentence loads the weights and proves the model runs here.
      await encode(["준비"]);
      set({ status: "ready", progress: 1 });
      return true;
    } catch (error) {
      worker?.terminate();
      worker = null;
      set({ status: "failed", progress: 0, message: error instanceof Error ? error.message : "정밀 이해 모델을 준비하지 못했어요." });
      return false;
    } finally {
      ready = null;
    }
  })();
  return ready;
}

/** Turn the model off. The downloaded encoder stays in the browser's cache, so turning it on again is quick. */
export function disableUnderstanding() {
  remember(false);
  worker?.terminate();
  worker = null;
  waiting.clear();
  kept.clear();
  set({ status: "off", progress: 0 });
}

/** Start loading if the user turned the model on in an earlier visit. Safe to call on every page. */
export function resumeUnderstanding() {
  if (state.status === "off" && wantsUnderstanding()) void enableUnderstanding();
}

/**
 * Vectors for texts and for each of their sentences, by exact text — what the engine's classifiers look up.
 * Null when the model is not ready, so the caller simply passes nothing and the built-in engine answers alone.
 */
export async function vectorsFor(texts: Array<string | null | undefined>): Promise<Map<string, Float32Array> | null> {
  if (state.status !== "ready") return null;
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
      const vectors = await encode(missing);
      missing.forEach((text, i) => kept.set(text, vectors[i]));
      // Oldest first out: a long session does not grow without bound.
      for (const key of kept.keys()) { if (kept.size <= KEEP) break; if (!wanted.has(key)) kept.delete(key); }
    }
    return new Map([...wanted].flatMap((text) => (kept.has(text) ? [[text, kept.get(text)!] as [string, Float32Array]] : [])));
  } catch {
    return null;
  }
}
