/**
 * Claude over the Anthropic SDK, streamed.
 *
 * Only text the user reviewed and approved on their device reaches this
 * module. Nothing here logs or stores prompt or response content.
 */
import Anthropic from "@anthropic-ai/sdk";

export type LlmEffort = "low" | "medium" | "high";
export type LlmRequest = {
  system: string;
  prompt: string;
  maxTokens?: number;
  effort?: LlmEffort;
  signal?: AbortSignal;
  onText?: (delta: string) => void;
};
export type LlmResult = {
  text: string;
  model: string;
  stopReason: string | null;
  usage: { inputTokens: number; outputTokens: number };
};
export type LlmFailure = "not-configured" | "auth" | "rate-limit" | "connection" | "refusal" | "request" | "server" | "empty";

export class LlmUnavailableError extends Error {
  constructor(
    readonly reason: LlmFailure,
    message: string,
  ) {
    super(message);
    this.name = "LlmUnavailableError";
  }
}

const DEFAULT_MODEL = "claude-opus-5-5";
/** Models whose safety refusals can be re-run on a fallback model inside the same request. */
const SERVER_FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-fable-5-2", "claude-fable-5-1", "claude-sonnet-5-5"]);
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export const llmModel = () => process.env.EUMLOG_LLM_MODEL?.trim() || DEFAULT_MODEL;

export function llmConfigured() {
  if (process.env.EUMLOG_LLM === "off") return false;
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim() || process.env.ANTHROPIC_AUTH_TOKEN?.trim());
}

function effortFor(requested?: LlmEffort): LlmEffort {
  const configured = process.env.EUMLOG_LLM_EFFORT;
  return configured === "low" || configured === "medium" || configured === "high" ? configured : (requested ?? "low");
}

/** The slice of the SDK this module uses, so tests can supply a stand-in. */
export type ClaudeClient = { beta: { messages: Pick<Anthropic["beta"]["messages"], "stream"> } };

let shared: Anthropic | null = null;
function defaultClient(): ClaudeClient {
  if (!llmConfigured()) throw new LlmUnavailableError("not-configured", "확장 AI가 설정되지 않았습니다.");
  shared ??= new Anthropic({ timeout: 120_000, maxRetries: 2 });
  return shared;
}

function translate(error: unknown): never {
  if (error instanceof LlmUnavailableError) throw error;
  if (error instanceof Anthropic.APIUserAbortError) throw error;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError)
    throw new LlmUnavailableError("auth", "확장 AI 인증 설정을 확인해 주세요.");
  if (error instanceof Anthropic.RateLimitError)
    throw new LlmUnavailableError("rate-limit", "확장 AI 요청이 많습니다. 잠시 후 다시 시도해 주세요.");
  if (error instanceof Anthropic.BadRequestError)
    throw new LlmUnavailableError("request", "확장 AI가 요청을 처리하지 못했습니다.");
  if (error instanceof Anthropic.APIConnectionError)
    throw new LlmUnavailableError("connection", "확장 AI에 연결하지 못했습니다.");
  if (error instanceof Anthropic.APIError)
    throw new LlmUnavailableError("server", "확장 AI가 일시적으로 응답하지 않습니다.");
  throw error;
}

export async function streamClaude(request: LlmRequest, client: ClaudeClient = defaultClient()): Promise<LlmResult> {
  const model = llmModel();
  const fallback = SERVER_FALLBACK_MODELS.has(model);
  try {
    const stream = client.beta.messages.stream(
      {
        model,
        max_tokens: request.maxTokens ?? 16000,
        // Thinking is adaptive by default on current models; effort is the depth control.
        output_config: { effort: effortFor(request.effort) },
        system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: request.prompt }],
        ...(fallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
      },
      { signal: request.signal },
    );
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") request.onText?.(event.delta.text);
    }
    const message = await stream.finalMessage();
    if (message.stop_reason === "refusal")
      throw new LlmUnavailableError("refusal", "확장 AI가 이 요청에 답하지 않았습니다.");
    const text = message.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("")
      .trim();
    if (!text) throw new LlmUnavailableError("empty", "확장 AI가 빈 답변을 돌려주었습니다.");
    return {
      text,
      model: message.model,
      stopReason: message.stop_reason,
      usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
    };
  } catch (error) {
    translate(error);
  }
}
