/**
 * A model the user may turn on to run on this device: whether it is on, getting it here, and asking it.
 *
 * It is off until the user turns it on, because it has to be downloaded. The choice is remembered in this browser. While it
 * is off, or loading, or failed, asking it is refused and every caller goes on with the built-in engine alone, exactly as before.
 */
export type DeviceModelState = {
  status: "off" | "loading" | "ready" | "failed";
  /** Share of the download that has come so far, 0–1, while loading. */
  progress: number;
  message?: string;
};
type Told = { id?: number; error?: string } & Record<string, unknown>;

export function deviceModel<Answer>({ preference, script, called, first, progressOf, answerOf, onReady, onOff }: {
  /** Where the browser remembers that the user turned it on. */
  preference: string;
  /** The worker it runs in. */
  script: string;
  /** What the user knows it by, for what goes wrong. */
  called: string;
  /** What to ask before anything else, which loads the weights and proves the model runs here. */
  first: string[];
  progressOf: (told: Told) => number | null;
  answerOf: (told: Told) => Answer | null;
  onReady?: (answer: Answer) => void;
  onOff?: () => void;
}) {
  let state: DeviceModelState = { status: "off", progress: 0 }, worker: Worker | null = null, ready: Promise<boolean> | null = null, serial = 0;
  const listeners = new Set<() => void>(), waiting = new Map<number, { resolve: (answer: Answer) => void; reject: (error: Error) => void }>();
  const set = (next: DeviceModelState) => { state = next; for (const listener of listeners) listener(); };
  const wanted = () => { try { return typeof localStorage !== "undefined" && localStorage.getItem(preference) === "on"; } catch { return false; } };
  const remember = (on: boolean) => {
    try { if (on) localStorage.setItem(preference, "on"); else localStorage.removeItem(preference); } catch { /* private mode: the choice lasts for this page only */ }
  };

  function start() {
    worker = new Worker(script, { type: "module" });
    worker.onmessage = (event: MessageEvent<Told>) => {
      const progress = progressOf(event.data), request = event.data.id === undefined ? undefined : waiting.get(event.data.id);
      if (progress !== null && state.status === "loading") set({ status: "loading", progress: Math.min(0.99, progress) });
      const answer = answerOf(event.data);
      if (!request || (answer === null && !event.data.error)) return;
      waiting.delete(event.data.id!);
      if (event.data.error) request.reject(new Error(event.data.error));
      else request.resolve(answer!);
    };
    worker.onerror = () => {
      for (const request of waiting.values()) request.reject(new Error(`${called}이 멈췄어요.`));
      waiting.clear();
    };
  }
  function ask(texts: string[]) {
    return new Promise<Answer>((resolve, reject) => {
      if (!worker) { reject(new Error(`${called}이 꺼져 있어요.`)); return; }
      const id = ++serial;
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, texts });
    });
  }
  /** Turn the model on: download it if this browser does not have it yet, and get it ready. */
  function enable(): Promise<boolean> {
    remember(true);
    if (state.status === "ready") return Promise.resolve(true);
    ready ??= (async () => {
      set({ status: "loading", progress: 0 });
      try {
        if (!worker) start();
        const answer = await ask(first);
        onReady?.(answer);
        set({ status: "ready", progress: 1 });
        return true;
      } catch (error) {
        worker?.terminate();
        worker = null;
        set({ status: "failed", progress: 0, message: error instanceof Error ? error.message : `${called}을 준비하지 못했어요.` });
        return false;
      } finally {
        ready = null;
      }
    })();
    return ready;
  }
  /** Turn the model off. What was downloaded stays in the browser, so turning it on again is quick. */
  function disable() {
    remember(false);
    worker?.terminate();
    worker = null;
    waiting.clear();
    onOff?.();
    set({ status: "off", progress: 0 });
  }
  return {
    state: () => state,
    onChange: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    enable, disable, ask,
    /** Start loading if the user turned the model on in an earlier visit. Safe to call on every page. */
    resume: () => { if (state.status === "off" && wanted()) void enable(); },
  };
}
export type DeviceModel = Pick<ReturnType<typeof deviceModel>, "state" | "onChange" | "enable" | "disable" | "resume">;
