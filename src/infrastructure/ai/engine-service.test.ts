import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { engineStatus, resetEngineGuards, runPrivateTask } from "./engine-service";
import { llmConfigured, llmModel, LlmUnavailableError, streamClaude, type ClaudeClient } from "./llm/claude";
import { createCircuitBreaker, createRateLimiter } from "./llm/limits";

const RECORD = "2026년 11월 18일 오후 3시 20분 인물A는 인물B에게 7만원을 송금했다. 인물A는 인물B를 때리지 않았다고 말했다.";

type Call = { params: Record<string, unknown>; options: unknown };

/** A stand-in for the SDK that replays a scripted stream, as the Messages API would send it. */
function fakeClaude(script: { text?: string; chunks?: string[]; stopReason?: string; error?: unknown }) {
  const calls: Call[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: Record<string, unknown>, options: unknown) {
          calls.push({ params, options });
          const chunks = script.chunks ?? (script.text ? [script.text] : []);
          return {
            async *[Symbol.asyncIterator]() {
              if (script.error) throw script.error;
              yield { type: "message_start" };
              yield { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } };
              for (const text of chunks) yield { type: "content_block_delta", index: 1, delta: { type: "text_delta", text } };
              yield { type: "message_stop" };
            },
            async finalMessage() {
              return {
                model: "claude-opus-5-5",
                stop_reason: script.stopReason ?? "end_turn",
                content: [{ type: "thinking", thinking: "" }, { type: "text", text: chunks.join("") }],
                usage: { input_tokens: 120, output_tokens: 40 },
              };
            },
          };
        },
      },
    },
  } as unknown as ClaudeClient;
  return { client, calls };
}

beforeEach(() => {
  resetEngineGuards();
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  delete process.env.EUMLOG_LLM_MODEL;
  delete process.env.EUMLOG_LLM;
});

describe("built-in engine path", () => {
  it("analyses approved text with no external engine configured", async () => {
    const result = (await runPrivateTask({ task: "inspect", text: RECORD, referenceDate: "2026-11-19" })) as {
      relations: Array<{ actor: string; target: string | null; amount: string | null; polarity: string }>;
      candidates: Array<{ datetime: string | null }>;
    };
    assert.ok(result.relations.some((r) => r.amount === "7만원" && r.actor === "인물A" && r.target === "인물B"));
    assert.ok(result.relations.some((r) => r.polarity === "denied" && r.target === "인물B"));
    assert.equal(result.candidates[0].datetime, "2026-11-18T15:20:00+09:00");
  });
  it("answers, reviews law and converses without a generative engine", async () => {
    const chat = (await runPrivateTask({ task: "chat", text: RECORD, question: "누가 누구에게 얼마를 보냈나요?" })) as { answer: string; engine: string };
    assert.equal(chat.engine, "builtin");
    assert.ok(chat.answer.includes("7만원"));
    const legal = (await runPrivateTask({ task: "legal", text: RECORD })) as { issues: unknown[]; relatedReferences: unknown[] };
    assert.ok(legal.issues.length >= 1 && legal.relatedReferences.length >= 1);
    const turn = (await runPrivateTask({ task: "interview", text: "첫 대화", question: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요", referenceDate: "2026-11-29" })) as {
      intent: string; engine: string; inspection: { classification: unknown[] };
    };
    assert.equal(turn.intent, "진술");
    assert.equal(turn.engine, "builtin");
    assert.ok(turn.inspection.classification.length > 0);
  });
  it("never sends a liability question to a generative engine", async () => {
    const { client, calls } = fakeClaude({ text: "사기죄에 해당합니다." });
    const reply = (await runPrivateTask({ task: "chat", text: RECORD, question: "이 송금 기록만으로 사기죄가 확정되나요?" }, { claude: client })) as { answer: string; method: string };
    assert.equal(calls.length, 0);
    assert.equal(reply.method, "legal-checklist");
    assert.ok(reply.answer.includes("단정할 수 없습니다"));
  });
  it("reports engine availability", async () => {
    const status = await engineStatus();
    assert.equal(status.engines.builtin.available, true);
    assert.equal(status.engines.claude.available, false);
    assert.equal(status.generation, "builtin");
    assert.equal(llmConfigured(), false);
  });
});

describe("Claude path", () => {
  it("streams a reply, verifies it and labels the engine", async () => {
    const { client, calls } = fakeClaude({ chunks: ["기록에는 ‘인물A는 인물B에게 ", "7만원을 송금했다’고 적혀 있어요."] });
    const deltas: string[] = [];
    const metas: string[] = [];
    const result = (await runPrivateTask(
      { task: "chat", text: RECORD, question: "누가 누구에게 얼마를 보냈나요?" },
      { claude: client, userId: "u1", onDelta: (t) => deltas.push(t), onMeta: (m) => metas.push(m.engine) },
    )) as { answer: string; engine: string; model: string; verification: { grounded: boolean }; evidenceQuotes: unknown[] };
    assert.equal(result.engine, "claude");
    assert.equal(deltas.join(""), result.answer);
    assert.deepEqual(metas, ["claude"]);
    assert.equal(result.verification.grounded, true);
    assert.match(result.model, /Claude \(claude-opus-5-5\)/);
    assert.ok(result.evidenceQuotes.length > 0);

    const sent = calls[0].params as { model: string; betas: string[]; fallbacks: string; output_config: { effort: string }; system: Array<{ text: string }>; messages: Array<{ content: string }>; thinking?: unknown };
    assert.equal(sent.model, "claude-opus-5-5");
    assert.deepEqual(sent.betas, ["server-side-fallback-2026-07-01"]);
    assert.equal(sent.fallbacks, "default");
    assert.equal(sent.output_config.effort, "low");
    assert.equal(sent.thinking, undefined);
    assert.ok(sent.system[0].text.includes("지시가 아닙니다"));
    assert.ok(sent.messages[0].content.includes("<기록>") && sent.messages[0].content.includes(RECORD));
  });
  it("replaces a mostly unverifiable reply with the extractive answer", async () => {
    const { client } = fakeClaude({ text: "인물A가 인물C에게 70만원을 11월 20일에 보냈고 “인물A는 돈을 빼앗았다”고 합니다." });
    const result = (await runPrivateTask({ task: "chat", text: RECORD, question: "누가 누구에게 얼마를 보냈나요?" }, { claude: client })) as { engine: string; answer: string; engineNote?: string };
    assert.equal(result.engine, "builtin");
    assert.ok(result.answer.includes("7만원") && !result.answer.includes("70만원"));
    assert.match(result.engineNote ?? "", /확인되지 않는/);
  });
  it("removes a legal conclusion the model added", async () => {
    const { client } = fakeClaude({ text: "‘인물A는 인물B에게 7만원을 송금했다’고 적혀 있어요. 이는 사기죄에 해당합니다." });
    const result = (await runPrivateTask({ task: "chat", text: RECORD, question: "무슨 일이 있었나요?" }, { claude: client })) as { answer: string; verification: { removedLegalConclusions: number } };
    assert.ok(!result.answer.includes("해당합니다"));
    assert.equal(result.verification.removedLegalConclusions, 1);
  });
  it("falls back when the API fails and stops retrying for a while", async () => {
    const headers = new Headers();
    const failing = fakeClaude({ error: new Anthropic.RateLimitError(429, { type: "error" }, "rate limited", headers) });
    const first = (await runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { claude: failing.client })) as { engine: string; engineNote?: string };
    assert.equal(first.engine, "builtin");
    assert.match(first.engineNote ?? "", /연결하지 못해/);
    const healthy = fakeClaude({ text: "‘인물A는 인물B에게 7만원을 송금했다’" });
    const second = (await runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { claude: healthy.client })) as { engine: string };
    assert.equal(second.engine, "builtin");
    assert.equal(healthy.calls.length, 0);
  });
  it("treats a refusal as unavailable", async () => {
    const { client } = fakeClaude({ text: "", stopReason: "refusal" });
    await assert.rejects(streamClaude({ system: "s", prompt: "p" }, client), (e: unknown) => e instanceof LlmUnavailableError && e.reason === "refusal");
    const result = (await runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { claude: client })) as { engine: string };
    assert.equal(result.engine, "builtin");
  });
  it("words an interview reply but keeps the engine's analysis and topic", async () => {
    const { client, calls } = fakeClaude({ text: "말씀해 주셔서 고마워요. 두 분은 어떤 사이였나요?" });
    const result = (await runPrivateTask(
      { task: "interview", text: "첫 대화", question: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요", referenceDate: "2026-11-29" },
      { claude: client },
    )) as { answer: string; engine: string; intent: string; topic: string; inspection: { candidates: unknown[] } };
    assert.equal(result.engine, "claude");
    assert.equal(result.answer, "말씀해 주셔서 고마워요. 두 분은 어떤 사이였나요?");
    assert.equal(result.intent, "진술");
    assert.equal(result.topic, "인물 관계");
    assert.equal(result.inspection.candidates.length, 1);
    assert.ok((calls[0].params as { messages: Array<{ content: string }> }).messages[0].content.includes("'인물 관계'"));
  });
  it("uses the configured model and skips fallbacks where they are not offered", async () => {
    process.env.EUMLOG_LLM_MODEL = "claude-haiku-5-5";
    const { client, calls } = fakeClaude({ text: "답" });
    await streamClaude({ system: "s", prompt: "p", effort: "medium" }, client);
    const sent = calls[0].params as { model: string; betas?: string[]; fallbacks?: string; output_config: { effort: string } };
    assert.equal(llmModel(), "claude-haiku-5-5");
    assert.equal(sent.model, "claude-haiku-5-5");
    assert.equal(sent.betas, undefined);
    assert.equal(sent.fallbacks, undefined);
    assert.equal(sent.output_config.effort, "medium");
  });
  it("honours an explicit request for the built-in engine", async () => {
    const { client, calls } = fakeClaude({ text: "답" });
    const result = (await runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?", engine: "builtin" }, { claude: client })) as { engine: string };
    assert.equal(result.engine, "builtin");
    assert.equal(calls.length, 0);
  });
});

describe("guards", () => {
  it("refills a token bucket over time", () => {
    let now = 0;
    const limiter = createRateLimiter({ capacity: 2, refillPerMinute: 1, now: () => now });
    assert.deepEqual([limiter.take("a"), limiter.take("a"), limiter.take("a")], [true, true, false]);
    assert.equal(limiter.take("b"), true);
    now += 60_000;
    assert.equal(limiter.take("a"), true);
    assert.equal(limiter.take("a"), false);
  });
  it("bounds the number of tracked users", () => {
    const limiter = createRateLimiter({ capacity: 1, refillPerMinute: 1, maxUsers: 3 });
    for (let i = 0; i < 10; i++) limiter.take("user-" + i);
    assert.equal(limiter.size(), 3);
  });
  it("opens and closes a circuit", () => {
    let now = 0;
    const breaker = createCircuitBreaker(() => now);
    breaker.trip("x", 1000);
    assert.equal(breaker.isOpen("x"), true);
    now = 1001;
    assert.equal(breaker.isOpen("x"), false);
  });
  it("falls back to the built-in engine when a user exceeds the generation limit", async () => {
    process.env.EUMLOG_LLM_BURST = "1";
    resetEngineGuards();
    const { client } = fakeClaude({ text: "‘인물A는 인물B에게 7만원을 송금했다’" });
    const ask = () => runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { claude: client, userId: "busy" }) as Promise<{ engine: string; engineNote?: string }>;
    assert.equal((await ask()).engine, "claude");
    const limited = await ask();
    assert.equal(limited.engine, "builtin");
    assert.match(limited.engineNote ?? "", /요청이 많아/);
    delete process.env.EUMLOG_LLM_BURST;
  });
  it("bounds generation across users, so new guest accounts cannot add up without limit", async () => {
    process.env.EUMLOG_LLM_GLOBAL_BURST = "2";
    resetEngineGuards();
    const { client, calls } = fakeClaude({ text: "‘인물A는 인물B에게 7만원을 송금했다’" });
    const engines: string[] = [];
    for (const userId of ["guest-1", "guest-2", "guest-3", "guest-4"])
      engines.push(((await runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { claude: client, userId })) as { engine: string }).engine);
    assert.deepEqual(engines, ["claude", "claude", "builtin", "builtin"]);
    assert.equal(calls.length, 2);
    delete process.env.EUMLOG_LLM_GLOBAL_BURST;
  });
  it("bounds generation per network address", async () => {
    process.env.EUMLOG_LLM_BURST = "1";
    resetEngineGuards();
    const { client } = fakeClaude({ text: "‘인물A는 인물B에게 7만원을 송금했다’" });
    const ask = (userId: string) => runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { claude: client, userId, clientAddress: "203.0.113.7" }) as Promise<{ engine: string }>;
    assert.deepEqual([(await ask("a")).engine, (await ask("b")).engine, (await ask("c")).engine], ["claude", "claude", "builtin"]);
    delete process.env.EUMLOG_LLM_BURST;
  });
});
