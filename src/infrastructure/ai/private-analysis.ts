import { readEventStream } from "../../domain/ai/sse";
import { consentPayload, residualIdentifiers } from "../../domain/services/PrivateData";

export type EngineChoice = "auto" | "builtin" | "claude" | "worker";
export type EngineId = "builtin" | "claude" | "worker";
export type EngineStatus = {
  engines: {
    builtin: { available: true; name: string };
    claude: { available: boolean; configured: boolean; model: string | null };
    worker: { available: boolean };
  };
  /** The engine that would word a reply right now. */
  generation: EngineId;
};
export type Verification = {
  grounded: boolean;
  score: number;
  checked: number;
  removedLegalConclusions: number;
  issues: Array<{ type: string; text: string }>;
};

export const digest = async (input: string | ArrayBuffer) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
    typeof input === "string" ? new TextEncoder().encode(input) : input)),
    byte => byte.toString(16).padStart(2, "0")).join("");

type Task = "inspect" | "chat" | "legal" | "interview";

async function requestBody(task: Task, text: string, question: string | undefined, date: string, engine?: EngineChoice) {
  if (residualIdentifiers(text).length || residualIdentifiers(question ?? "").length)
    throw Error("연락처 등 식별 정보를 먼저 가려 주세요.");
  return JSON.stringify({ task, anonymousText: text, question, referenceDate: date, consent: true, engine,
    digest: await digest(consentPayload(task, text, question, date)) });
}

/** Send reviewed anonymous text for analysis and wait for the complete result. */
export async function privateAnalysis(task: Task, text: string, question: string | undefined, date: string, engine?: EngineChoice) {
  const response = await fetch("/api/private/analyze", {
    method: "POST", headers: { "content-type": "application/json" },
    body: await requestBody(task, text, question, date, engine),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.result) throw Error(data?.error || "분석기에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  return data.result;
}

/**
 * Like `privateAnalysis`, but the reply arrives as it is written. `onDelta`
 * receives the draft; the returned value is the final result, which has passed
 * the grounding check and may differ from the draft.
 */
export async function privateStream(
  task: "chat" | "interview", text: string, question: string | undefined, date: string,
  handlers: { onMeta?: (meta: { engine: EngineId; model: string }) => void; onDelta?: (text: string) => void; signal?: AbortSignal } = {},
  engine?: EngineChoice,
) {
  const response = await fetch("/api/ai/stream", {
    method: "POST", headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: await requestBody(task, text, question, date, engine), signal: handlers.signal,
  });
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
    const data = await response.json().catch(() => null);
    throw Error(data?.error || "분석기에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  }
  let result: unknown;
  let failure = "";
  await readEventStream(response.body, ({ event, data }) => {
    let value: unknown;
    try { value = JSON.parse(data); } catch { return; }
    if (event === "meta") handlers.onMeta?.(value as { engine: EngineId; model: string });
    else if (event === "delta") handlers.onDelta?.((value as { text: string }).text);
    else if (event === "result") result = value;
    else if (event === "error") failure = (value as { message: string }).message;
  });
  if (failure) throw Error(failure);
  if (result === undefined) throw Error("답변이 끝까지 도착하지 않았어요. 다시 시도해 주세요.");
  return result;
}

let statusRequest: Promise<EngineStatus> | null = null;

/** Which engines the server can use right now. Cached for the page; pass `refresh` to ask again. */
export function engineStatus(refresh = false): Promise<EngineStatus> {
  if (refresh) statusRequest = null;
  statusRequest ??= fetch("/api/ai/status", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) throw Error("상태를 확인하지 못했어요.");
      return (await response.json()) as EngineStatus;
    })
    .catch((error) => {
      statusRequest = null;
      throw error;
    });
  return statusRequest;
}
