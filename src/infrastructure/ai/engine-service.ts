/**
 * Chooses and runs an engine for each analysis request.
 *
 * Three engines can answer:
 *   builtin — the in-house TypeScript engine; always available, deterministic.
 *   claude  — Claude through the Anthropic API; used for wording when a key is configured.
 *   worker  — the optional Python analyser on a connected PC.
 *
 * Structure (who, when, what to ask next) always comes from the built-in
 * engine. A generative engine only words the reply, and what it writes is
 * verified against the record before it is returned. If a generative engine
 * fails, the request still completes on the built-in engine.
 */
import {
  answerQuestion, guardAnswer, inspectText, interviewTurn, isLegalQuestion, legalAnswer, loadLegalCorpus,
  parseInterviewContext, reviewLegal, searchLegal, ENGINE_NAME,
} from "../../domain/ai";
import { buildIndex, passages, searchIndex } from "../../domain/ai/bm25";
import { ASSISTANT_SYSTEM, chatPrompt, interviewPrompt } from "../../domain/ai/prompts";
import metrics from "../../domain/ai/models/metrics.json";
import { llmConfigured, llmModel, LlmUnavailableError, streamClaude, type ClaudeClient } from "./llm/claude";
import { createCircuitBreaker, createRateLimiter } from "./llm/limits";
import { localAI, workerConfigured, type Inspection } from "./local-worker";

export type EngineId = "builtin" | "claude" | "worker";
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
export type TaskHooks = {
  userId?: string;
  /** Network address of the caller. Guests can mint new accounts, so users alone cannot bound usage. */
  clientAddress?: string;
  signal?: AbortSignal;
  onMeta?: (meta: { engine: EngineId; model: string }) => void;
  onDelta?: (text: string) => void;
  /** Test seam for the Anthropic client. */
  claude?: ClaudeClient;
};

const positive = (value: string | undefined, fallback: number) => (Number(value) > 0 ? Number(value) : fallback);
const newLimits = () => {
  const burst = positive(process.env.EUMLOG_LLM_BURST, 20);
  const perMinute = positive(process.env.EUMLOG_LLM_PER_MINUTE, 4);
  return {
    user: createRateLimiter({ capacity: burst, refillPerMinute: perMinute }),
    address: createRateLimiter({ capacity: burst * 2, refillPerMinute: perMinute * 2 }),
    // One bucket for the whole instance, so many fresh guest accounts cannot add up without bound.
    everyone: createRateLimiter({
      capacity: positive(process.env.EUMLOG_LLM_GLOBAL_BURST, 120),
      refillPerMinute: positive(process.env.EUMLOG_LLM_GLOBAL_PER_MINUTE, 60),
    }),
  };
};
let breaker = createCircuitBreaker();
let limits = newLimits();

/** Forget failures and usage; for tests and for an operator who just fixed a configuration. */
export function resetEngineGuards() {
  breaker = createCircuitBreaker();
  limits = newLimits();
}

function mayGenerate(hooks: TaskHooks) {
  // Checked in this order so a caller who is over their own limit does not drain the shared bucket.
  return (
    limits.user.take(hooks.userId ?? "anonymous") &&
    (!hooks.clientAddress || limits.address.take(hooks.clientAddress)) &&
    limits.everyone.take("all")
  );
}

const NOTE = {
  limited: "요청이 많아 이번에는 내장 엔진이 답했어요.",
  unavailable: "확장 AI에 연결하지 못해 내장 엔진이 답했어요.",
  unverified: "확장 AI의 답에서 원문으로 확인되지 않는 내용이 많아 내장 엔진의 답으로 바꿨어요.",
};

async function workerUsable() {
  if (breaker.isOpen("worker")) return false;
  try {
    return await workerConfigured();
  } catch {
    return false;
  }
}

const claudeUsable = (hooks: TaskHooks) => !breaker.isOpen("claude") && (Boolean(hooks.claude) || llmConfigured());

/** Engines to try for wording a reply, best first. The built-in engine is the implicit last resort. */
async function generationOrder(preference: EnginePreference, hooks: TaskHooks): Promise<EngineId[]> {
  if (preference === "builtin") return [];
  const order: EngineId[] = [];
  if ((preference === "auto" || preference === "claude") && claudeUsable(hooks)) order.push("claude");
  if ((preference === "auto" || preference === "worker") && (await workerUsable())) order.push("worker");
  return order;
}

function tripFor(engine: EngineId, error: unknown) {
  const reason = error instanceof LlmUnavailableError ? error.reason : "connection";
  // A bad key will not fix itself in seconds; a dropped connection might.
  breaker.trip(engine, reason === "auth" ? 10 * 60_000 : reason === "refusal" || reason === "request" || reason === "empty" ? 0 : 45_000);
}

export async function engineStatus() {
  const [worker] = await Promise.all([workerUsable()]);
  const claude = llmConfigured() && !breaker.isOpen("claude");
  return {
    engines: {
      builtin: { available: true, name: ENGINE_NAME, runsOn: "기기·서버", metrics },
      claude: { available: claude, configured: llmConfigured(), model: llmConfigured() ? llmModel() : null },
      worker: { available: worker },
    },
    generation: (claude ? "claude" : worker ? "worker" : "builtin") as EngineId,
    analysis: "builtin" as EngineId,
  };
}

/** Fit a long record into the prompt by keeping the passages most relevant to the question. */
function selectContext(text: string, question: string, budget = 9000) {
  if (text.length <= budget) return { context: text, evidence: [] as Array<{ name: string; text: string }> };
  const parts = passages(text, 700, 150);
  const hits = searchIndex(buildIndex(parts, (p) => p.text), question, 10);
  const chosen = (hits.length ? hits.map((h) => h.document) : parts.slice(0, 10)).sort((a, b) => a.start - b.start);
  return { context: "", evidence: chosen.map((p) => ({ name: `발췌 ${p.start + 1}자부터`, text: p.text })) };
}

function relationDigest(analysis: Inspection) {
  const label = { reported: "진술", denied: "부인", uncertain: "전언·미확인", planned: "예정·요청" } as const;
  return (analysis.relations ?? [])
    .slice(0, 20)
    .map((r) => `- [${label[r.polarity]}] ${r.actor}${r.target ? " → " + r.target : ""}: ${r.action}${r.amount ? ` (${r.amount})` : ""}`)
    .join("\n");
}

type Generated = { answer: string; model: string; engine: EngineId; verification: ReturnType<typeof guardAnswer>["verification"] };

/**
 * Word a reply with the first generative engine that works and verify it.
 * Returns null when every generative engine failed or was skipped.
 */
async function generate(
  order: EngineId[],
  hooks: TaskHooks,
  sources: string[],
  build: { prompt: string; maxTokens?: number; worker?: () => Promise<{ answer: string; model: string }> },
): Promise<{ generated: Generated | null; note?: string }> {
  let note: string | undefined;
  for (const engine of order) {
    if (engine === "claude" && !mayGenerate(hooks)) {
      note = NOTE.limited;
      continue;
    }
    try {
      let raw: { answer: string; model: string };
      if (engine === "claude") {
        hooks.onMeta?.({ engine, model: llmModel() });
        const result = await streamClaude(
          { system: ASSISTANT_SYSTEM, prompt: build.prompt, maxTokens: build.maxTokens, signal: hooks.signal, onText: hooks.onDelta },
          hooks.claude,
        );
        raw = { answer: result.text, model: result.model };
      } else {
        if (!build.worker) continue;
        hooks.onMeta?.({ engine, model: "연결 PC 분석기" });
        raw = await build.worker();
      }
      breaker.reset(engine);
      const guarded = guardAnswer(raw.answer, sources);
      // A reply that is mostly unverifiable is worse than a plain extractive one.
      if (guarded.verification.checked >= 2 && guarded.verification.score < 0.5) {
        note = NOTE.unverified;
        continue;
      }
      if (!guarded.answer.trim()) continue;
      return { generated: { answer: guarded.answer, model: raw.model, engine, verification: guarded.verification }, note };
    } catch (error) {
      if (hooks.signal?.aborted) throw error;
      tripFor(engine, error);
      note ??= NOTE.unavailable;
    }
  }
  return { generated: null, note };
}

const modelLabel = (g: Generated) =>
  g.engine === "claude" ? `Claude (${g.model}) · 근거 검증 ${ENGINE_NAME}` : `${g.model} · 근거 검증 ${ENGINE_NAME}`;

async function runInspect(input: TaskInput) {
  if (input.engine === "worker") return localAI<Inspection>("inspect", { text: input.text, referenceDate: input.referenceDate });
  return inspectText(input.text, { referenceDate: input.referenceDate, references: await searchLegal(input.text.slice(0, 4000)) });
}

async function runLegal(input: TaskInput) {
  if (input.engine === "worker") return localAI("legal", { text: input.text });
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
  const order = await generationOrder(input.engine ?? "auto", hooks);
  const { context, evidence } = selectContext(input.text, question);
  const { generated, note } = await generate(order, hooks, [input.text, question], {
    prompt: chatPrompt({ question, context, evidence, digest: relationDigest(analysis) }),
    worker: () => localAI<{ answer: string; model: string }>("chat", { question, context: input.text }),
  });
  if (!generated) {
    hooks.onMeta?.({ engine: "builtin", model: base.model });
    return { ...base, engine: "builtin" as EngineId, engineNote: note };
  }
  return {
    ...base,
    answer: generated.answer,
    model: modelLabel(generated),
    notice: "생성한 초안입니다. 인용 원문과 대조해 주세요.",
    engine: generated.engine,
    verification: generated.verification,
    engineNote: note,
  };
}

async function runInterview(input: TaskInput, hooks: TaskHooks) {
  const message = input.question?.trim() ?? "";
  const referenceDate = input.referenceDate!;
  if (!message || input.text.length > 8000) throw new Error("메시지 또는 대화 맥락 길이를 확인해 주세요.");
  const parsed = parseInterviewContext(input.text);
  const base = await interviewTurn({ message, referenceDate, ...parsed });
  // Pauses and liability questions have fixed, reviewed wording.
  const fixed = base.model === "상담 진행 안내" || (base.intent === "질문" && isLegalQuestion(message));
  const order = fixed ? [] : await generationOrder(input.engine ?? "auto", hooks);
  const { generated, note } = await generate(order, hooks, [input.text, message], {
    prompt: interviewPrompt({ message, context: input.text, intent: base.intent, topic: base.topic }),
    maxTokens: 8000,
    worker: async () => {
      const reply = await localAI<{ answer: string; model: string }>("interview", { context: input.text, message, referenceDate });
      return { answer: reply.answer, model: reply.model };
    },
  });
  if (!generated) {
    hooks.onMeta?.({ engine: "builtin", model: base.model });
    return { ...base, engine: "builtin" as EngineId, engineNote: note };
  }
  return { ...base, answer: generated.answer, model: modelLabel(generated), engine: generated.engine, verification: generated.verification, engineNote: note };
}

export async function runPrivateTask(input: TaskInput, hooks: TaskHooks = {}) {
  switch (input.task) {
    case "inspect":
      return runInspect(input);
    case "legal":
      return runLegal(input);
    case "chat":
      return runChat(input, hooks);
    case "interview":
      return runInterview(input, hooks);
    default:
      throw new Error("지원하지 않는 작업");
  }
}
