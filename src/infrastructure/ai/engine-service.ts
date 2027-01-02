/**
 * Chooses and runs an engine for each analysis request.
 *
 * No request leaves this project's own code and models. Two engines can answer:
 *   builtin — the in-house TypeScript engine; always available.
 *   worker  — the optional Python analyser on a PC the operator connected
 *             (the project's own fine-tuned weights, run on its own hardware).
 *
 * Structure (who, when, what to ask next) always comes from the built-in
 * engine. When the worker words a reply, what it writes is verified against
 * the record before it is returned, and if the worker fails the request still
 * completes on the built-in engine.
 */
import {
  answerQuestion, guardAnswer, inspectText, interviewTurn, isFixedReply, isLegalQuestion, legalAnswer, loadLegalCorpus,
  parseInterviewContext, reviewLegal, searchLegal, ENGINE_NAME,
} from "../../domain/ai";
import metrics from "../../domain/ai/models/metrics.json";
import { createCircuitBreaker, createRateLimiter } from "./limits";
import { localAI, workerConfigured, type Inspection } from "./local-worker";

export type EngineId = "builtin" | "worker";
export type EnginePreference = EngineId | "auto";
export type PrivateTask = "inspect" | "chat" | "legal" | "interview";
export type TaskInput = {
  task: PrivateTask;
  /** Anonymised record (inspect, chat, legal) or the reviewed conversation context (interview). */
  text: string;
  question?: string;
  referenceDate?: string;
  engine?: EnginePreference;
};
export type WorkerCall = <T>(task: string, payload: unknown) => Promise<T>;
export type TaskHooks = {
  userId?: string;
  /** Network address of the caller. Guests can mint new accounts, so users alone cannot bound usage. */
  clientAddress?: string;
  onMeta?: (meta: { engine: EngineId; model: string }) => void;
  /** Test seam: a stand-in for the connected analyser. */
  worker?: WorkerCall;
};

const positive = (value: string | undefined, fallback: number) => (Number(value) > 0 ? Number(value) : fallback);
const newLimits = () => {
  const burst = positive(process.env.EUMLOG_WORKER_BURST, 20);
  const perMinute = positive(process.env.EUMLOG_WORKER_PER_MINUTE, 4);
  return {
    user: createRateLimiter({ capacity: burst, refillPerMinute: perMinute }),
    address: createRateLimiter({ capacity: burst * 2, refillPerMinute: perMinute * 2 }),
    // One bucket for the whole instance, so many fresh guest accounts cannot queue up on one PC without bound.
    everyone: createRateLimiter({
      capacity: positive(process.env.EUMLOG_WORKER_GLOBAL_BURST, 60),
      refillPerMinute: positive(process.env.EUMLOG_WORKER_GLOBAL_PER_MINUTE, 30),
    }),
  };
};
let breaker = createCircuitBreaker();
let limits = newLimits();

/** Forget failures and usage; for tests and for an operator who just reconnected the analyser. */
export function resetEngineGuards() {
  breaker = createCircuitBreaker();
  limits = newLimits();
}

function mayUseWorker(hooks: TaskHooks) {
  // Checked in this order so a caller who is over their own limit does not drain the shared bucket.
  return (
    limits.user.take(hooks.userId ?? "anonymous") &&
    (!hooks.clientAddress || limits.address.take(hooks.clientAddress)) &&
    limits.everyone.take("all")
  );
}

const NOTE = {
  limited: "요청이 많아 이번에는 내장 엔진이 답했어요.",
  unavailable: "연결 PC 분석기가 응답하지 않아 내장 엔진이 답했어요.",
  unverified: "분석기의 답에서 원문으로 확인되지 않는 내용이 많아 내장 엔진의 답으로 바꿨어요.",
};

async function workerUsable(hooks: TaskHooks) {
  if (breaker.isOpen("worker")) return false;
  if (hooks.worker) return true;
  try {
    return await workerConfigured();
  } catch {
    return false;
  }
}

export async function engineStatus() {
  const worker = await workerUsable({});
  return {
    engines: {
      builtin: { available: true as const, name: ENGINE_NAME, runsOn: "기기·서버", metrics },
      worker: { available: worker },
    },
    generation: (worker ? "worker" : "builtin") as EngineId,
    analysis: "builtin" as EngineId,
  };
}

type Generated = { answer: string; model: string; verification: ReturnType<typeof guardAnswer>["verification"] };

/**
 * Let the connected analyser word a reply, then verify it. Returns null when
 * the analyser was not asked for, is unavailable, or wrote something the record
 * does not support.
 */
async function generate(
  preference: EnginePreference,
  hooks: TaskHooks,
  sources: string[],
  call: (worker: WorkerCall) => Promise<{ answer: string; model: string }>,
): Promise<{ generated: Generated | null; note?: string }> {
  if (preference === "builtin" || !(await workerUsable(hooks))) return { generated: null };
  if (!mayUseWorker(hooks)) return { generated: null, note: NOTE.limited };
  try {
    hooks.onMeta?.({ engine: "worker", model: "연결 PC 분석기" });
    const raw = await call(hooks.worker ?? localAI);
    breaker.reset("worker");
    const guarded = guardAnswer(raw.answer, sources);
    // A reply that is mostly unverifiable is worse than a plain extractive one.
    if (!guarded.answer.trim() || (guarded.verification.checked >= 2 && guarded.verification.score < 0.5))
      return { generated: null, note: NOTE.unverified };
    return { generated: { answer: guarded.answer, model: raw.model, verification: guarded.verification } };
  } catch {
    breaker.trip("worker", 45_000);
    return { generated: null, note: NOTE.unavailable };
  }
}

const modelLabel = (g: Generated) => `${g.model} · 근거 검증 ${ENGINE_NAME}`;

async function runInspect(input: TaskInput, hooks: TaskHooks) {
  if (input.engine === "worker")
    return (hooks.worker ?? localAI)<Inspection>("inspect", { text: input.text, referenceDate: input.referenceDate });
  return inspectText(input.text, { referenceDate: input.referenceDate, references: await searchLegal(input.text.slice(0, 4000)) });
}

async function runLegal(input: TaskInput, hooks: TaskHooks) {
  if (input.engine === "worker") return (hooks.worker ?? localAI)("legal", { text: input.text });
  const corpus = await loadLegalCorpus();
  return { ...reviewLegal(input.text.slice(0, 60000), corpus), relatedReferences: await searchLegal(input.text.slice(0, 4000)), engine: "builtin" as EngineId };
}

async function runChat(input: TaskInput, hooks: TaskHooks) {
  const question = input.question?.trim() || "이 기록의 관계와 확인할 내용을 정리해 주세요.";
  // Liability questions always get the checklist; no engine is asked to reason about them.
  if (isLegalQuestion(question)) {
    const checked = await legalAnswer(question, input.text);
    hooks.onMeta?.({ engine: "builtin", model: checked.model });
    return { ...checked, evidenceQuotes: [], engine: "builtin" as EngineId };
  }
  const analysis = inspectText(input.text, { referenceDate: input.referenceDate });
  const base = answerQuestion(question, [{ id: "record", name: "기록", text: input.text, date: input.referenceDate, analysis }], {
    referenceDate: input.referenceDate,
  });
  const { generated, note } = await generate(input.engine ?? "auto", hooks, [input.text, question], (worker) =>
    worker<{ answer: string; model: string }>("chat", { question, context: input.text }),
  );
  if (!generated) {
    hooks.onMeta?.({ engine: "builtin", model: base.model });
    return { ...base, engine: "builtin" as EngineId, engineNote: note };
  }
  return {
    ...base,
    answer: generated.answer,
    model: modelLabel(generated),
    notice: "생성한 초안입니다. 인용 원문과 대조해 주세요.",
    engine: "worker" as EngineId,
    verification: generated.verification,
  };
}

async function runInterview(input: TaskInput, hooks: TaskHooks) {
  const message = input.question?.trim() ?? "";
  const referenceDate = input.referenceDate!;
  if (!message || input.text.length > 8000) throw new Error("메시지 또는 대화 맥락 길이를 확인해 주세요.");
  const parsed = parseInterviewContext(input.text);
  const base = await interviewTurn({ message, referenceDate, ...parsed });
  // Replies written by rule (pauses, crisis guidance, the app's own guide), liability questions and the
  // conversation model's own replies are final: nothing rewords them.
  const fixed = isFixedReply(base.model) || (base.intent === "질문" && isLegalQuestion(message)) || base.model.startsWith("이음 대화 모델");
  const { generated, note } = fixed
    ? { generated: null, note: undefined }
    : await generate(input.engine ?? "auto", hooks, [input.text, message], async (worker) => {
        const reply = await worker<{ answer: string; model: string }>("interview", { context: input.text, message, referenceDate });
        return { answer: reply.answer, model: reply.model };
      });
  if (!generated) {
    hooks.onMeta?.({ engine: "builtin", model: base.model });
    return { ...base, engine: "builtin" as EngineId, engineNote: note };
  }
  return { ...base, answer: generated.answer, model: modelLabel(generated), engine: "worker" as EngineId, verification: generated.verification };
}

/** Raised when a caller has used up their share of the server's time. */
export class BusyError extends Error {}

const newConversationLimits = () => ({
  user: createRateLimiter({ capacity: positive(process.env.EUMLOG_CHAT_BURST, 20), refillPerMinute: positive(process.env.EUMLOG_CHAT_PER_MINUTE, 20) }),
  address: createRateLimiter({ capacity: 40, refillPerMinute: 40 }),
  // The model runs on the server's own processor: one bucket bounds what the whole instance spends on it.
  everyone: createRateLimiter({ capacity: positive(process.env.EUMLOG_CHAT_GLOBAL_PER_MINUTE, 240), refillPerMinute: positive(process.env.EUMLOG_CHAT_GLOBAL_PER_MINUTE, 240) }),
});
let conversationLimits = newConversationLimits();
export function resetConversationLimits() {
  conversationLimits = newConversationLimits();
}

export type ConversationInput = { message: string; history?: Array<{ user: string; reply: string }>; referenceDate?: string };

/**
 * Free conversation with the in-house language model, run on this server.
 * The same model and code run in the browser; this path exists for clients
 * that cannot run it themselves. Nothing is stored and nothing is logged.
 */
export async function runConversation(input: ConversationInput, hooks: Pick<TaskHooks, "userId" | "clientAddress"> = {}) {
  const allowed =
    conversationLimits.user.take(hooks.userId ?? "anonymous") &&
    (!hooks.clientAddress || conversationLimits.address.take(hooks.clientAddress)) &&
    conversationLimits.everyone.take("all");
  if (!allowed) throw new BusyError("요청이 많아요. 잠시 후 다시 시도해 주세요.");
  const { chat } = await import("../../domain/ai/llm/chat");
  const reply = await chat({ message: input.message, history: input.history, referenceDate: input.referenceDate });
  return {
    text: reply.text, mode: reply.mode, fixed: reply.fixed, sources: reply.sources, tool: reply.tool, model: reply.model,
    tokens: reply.tokens, milliseconds: reply.milliseconds, engine: "builtin" as EngineId, runsOn: "server" as const,
  };
}

export async function runPrivateTask(input: TaskInput, hooks: TaskHooks = {}) {
  switch (input.task) {
    case "inspect":
      return runInspect(input, hooks);
    case "legal":
      return runLegal(input, hooks);
    case "chat":
      return runChat(input, hooks);
    case "interview":
      return runInterview(input, hooks);
    default:
      throw new Error("지원하지 않는 작업");
  }
}
