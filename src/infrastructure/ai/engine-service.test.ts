import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { engineStatus, resetEngineGuards, runPrivateTask, type WorkerCall } from "./engine-service";
import { createCircuitBreaker, createRateLimiter } from "./limits";

const RECORD = "2026년 11월 18일 오후 3시 20분 인물A는 인물B에게 7만원을 송금했다. 인물A는 인물B를 때리지 않았다고 말했다.";
const QUOTED = "기록에는 ‘인물A는 인물B에게 7만원을 송금했다’고 적혀 있어요.";

/** A stand-in for the analyser on a connected PC: replies with scripted text, or fails. */
function fakeWorker(script: { answer?: string; error?: Error; reply?: unknown }) {
  const calls: Array<{ task: string; payload: unknown }> = [];
  const worker = (async (task: string, payload: unknown) => {
    calls.push({ task, payload });
    if (script.error) throw script.error;
    return script.reply ?? { answer: script.answer ?? "", model: "Qwen3-1.7B + 이음 LoRA" };
  }) as WorkerCall;
  return { worker, calls };
}

beforeEach(() => {
  resetEngineGuards();
  for (const name of ["EUMLOG_WORKER_BURST", "EUMLOG_WORKER_PER_MINUTE", "EUMLOG_WORKER_GLOBAL_BURST", "EUMLOG_WORKER_GLOBAL_PER_MINUTE"]) delete process.env[name];
});

describe("built-in engine path", () => {
  it("analyses approved text with nothing else connected", async () => {
    const result = (await runPrivateTask({ task: "inspect", text: RECORD, referenceDate: "2026-11-19" })) as {
      relations: Array<{ actor: string; target: string | null; amount: string | null; polarity: string }>;
      candidates: Array<{ datetime: string | null }>;
    };
    assert.ok(result.relations.some((r) => r.amount === "7만원" && r.actor === "인물A" && r.target === "인물B"));
    assert.ok(result.relations.some((r) => r.polarity === "denied" && r.target === "인물B"));
    assert.equal(result.candidates[0].datetime, "2026-11-18T15:20:00+09:00");
  });
  it("answers, reviews law and converses on its own", async () => {
    const chat = (await runPrivateTask({ task: "chat", text: RECORD, question: "누가 누구에게 얼마를 보냈나요?", engine: "builtin" })) as { answer: string; engine: string };
    assert.equal(chat.engine, "builtin");
    assert.ok(chat.answer.includes("7만원"));
    const legal = (await runPrivateTask({ task: "legal", text: RECORD })) as { issues: unknown[]; relatedReferences: unknown[] };
    assert.ok(legal.issues.length >= 1 && legal.relatedReferences.length >= 1);
    const turn = (await runPrivateTask({ task: "interview", text: "첫 대화", question: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요", referenceDate: "2026-11-29", engine: "builtin" })) as {
      intent: string; engine: string; inspection: { classification: unknown[] };
    };
    assert.equal(turn.intent, "진술");
    assert.equal(turn.engine, "builtin");
    assert.ok(turn.inspection.classification.length > 0);
  });
  it("never hands a liability question to a generative model", async () => {
    const { worker, calls } = fakeWorker({ answer: "사기죄에 해당합니다." });
    const reply = (await runPrivateTask({ task: "chat", text: RECORD, question: "이 송금 기록만으로 사기죄가 확정되나요?" }, { worker })) as { answer: string; method: string };
    assert.equal(calls.length, 0);
    assert.equal(reply.method, "legal-checklist");
    assert.ok(reply.answer.includes("단정할 수 없습니다"));
  });
  it("reports only engines this project runs itself", async () => {
    const status = await engineStatus();
    assert.deepEqual(Object.keys(status.engines).sort(), ["builtin", "worker"]);
    assert.equal(status.engines.builtin.available, true);
    assert.equal(status.analysis, "builtin");
  });
});

describe("connected analyser path", () => {
  it("lets the analyser word a reply, verifies it and labels the engine", async () => {
    const { worker, calls } = fakeWorker({ answer: QUOTED });
    const metas: string[] = [];
    const result = (await runPrivateTask(
      { task: "chat", text: RECORD, question: "누가 누구에게 얼마를 보냈나요?" },
      { worker, userId: "u1", onMeta: (m) => metas.push(m.engine) },
    )) as { answer: string; engine: string; model: string; verification: { grounded: boolean }; evidenceQuotes: unknown[] };
    assert.equal(result.engine, "worker");
    assert.equal(result.answer, QUOTED);
    assert.deepEqual(metas, ["worker"]);
    assert.equal(result.verification.grounded, true);
    assert.match(result.model, /Qwen3-1\.7B.*근거 검증 이음 엔진/);
    assert.ok(result.evidenceQuotes.length > 0);
    assert.deepEqual(calls.map((c) => c.task), ["chat"]);
    assert.equal((calls[0].payload as { context: string }).context, RECORD);
  });
  it("replaces a mostly unverifiable reply with the extractive answer", async () => {
    const { worker } = fakeWorker({ answer: "인물A가 인물C에게 70만원을 11월 20일에 보냈고 “인물A는 돈을 빼앗았다”고 합니다." });
    const result = (await runPrivateTask({ task: "chat", text: RECORD, question: "누가 누구에게 얼마를 보냈나요?" }, { worker })) as { engine: string; answer: string; engineNote?: string };
    assert.equal(result.engine, "builtin");
    assert.ok(result.answer.includes("7만원") && !result.answer.includes("70만원"));
    assert.match(result.engineNote ?? "", /확인되지 않는/);
  });
  it("removes a legal conclusion the analyser added", async () => {
    const { worker } = fakeWorker({ answer: "‘인물A는 인물B에게 7만원을 송금했다’고 적혀 있어요. 이는 사기죄에 해당합니다." });
    const result = (await runPrivateTask({ task: "chat", text: RECORD, question: "무슨 일이 있었나요?" }, { worker })) as { answer: string; verification: { removedLegalConclusions: number } };
    assert.ok(!result.answer.includes("해당합니다"));
    assert.equal(result.verification.removedLegalConclusions, 1);
  });
  it("falls back when the analyser fails and stops retrying for a while", async () => {
    const failing = fakeWorker({ error: new Error("connection refused") });
    const first = (await runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { worker: failing.worker })) as { engine: string; engineNote?: string; answer: string };
    assert.equal(first.engine, "builtin");
    assert.ok(first.answer.includes("7만원"));
    assert.match(first.engineNote ?? "", /응답하지 않아/);
    const healthy = fakeWorker({ answer: QUOTED });
    const second = (await runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { worker: healthy.worker })) as { engine: string };
    assert.equal(second.engine, "builtin");
    assert.equal(healthy.calls.length, 0);
  });
  it("leaves the guide's, the checklist's and the crisis reply as they are written", async () => {
    const { worker, calls } = fakeWorker({ answer: "사기죄에 해당합니다." });
    for (const [question, kept] of [
      // The app's own guide, whatever asked for it.
      ["이거 누가 봐요?", "이 기기의 암호화 보관함에만 저장돼요"], ["처음 써 봐요", "한 문장씩 편하게 말씀해"], ["타임라인이 뭐예요?", "날짜순으로 모아 보는 화면이에요"],
      // Crisis guidance and the checklist for liability, also when a statement stands beside the question.
      ["살려주세요", "112"], ["이거 사기죄예요?", "법적 책임을 단정할 수 없습니다"],
      ["어제 인물A가 저를 밀쳤어요. 신고할 수 있나요?", "법적 책임을 단정할 수 없습니다"],
      // The guide's answer to where to report.
      ["월급을 못 받았는데 어디에 신고해요?", "1350"],
    ] as const) {
      const turn = (await runPrivateTask({ task: "interview", text: "첫 대화", question, referenceDate: "2026-11-29" }, { worker })) as { answer: string; engine: string };
      assert.ok(turn.answer.includes(kept), question + " → " + turn.answer);
      assert.equal(turn.engine, "builtin", question);
    }
    assert.equal(calls.length, 0);
  });
  it("words an interview reply but keeps the engine's own analysis", async () => {
    const { worker, calls } = fakeWorker({ answer: "말씀해 주셔서 고마워요. 두 분은 어떤 사이였나요?" });
    const result = (await runPrivateTask(
      { task: "interview", text: "첫 대화", question: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요", referenceDate: "2026-11-29" },
      { worker },
    )) as { answer: string; engine: string; intent: string; inspection: { candidates: unknown[]; relations: unknown[] } };
    assert.equal(result.engine, "worker");
    assert.equal(result.answer, "말씀해 주셔서 고마워요. 두 분은 어떤 사이였나요?");
    assert.equal(result.intent, "진술");
    assert.equal(result.inspection.candidates.length, 1);
    assert.equal(result.inspection.relations.length, 1);
    assert.equal(calls[0].task, "interview");
  });
  it("honours an explicit request for the built-in engine", async () => {
    const { worker, calls } = fakeWorker({ answer: QUOTED });
    const result = (await runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?", engine: "builtin" }, { worker })) as { engine: string };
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
  it("answers on the built-in engine when one user asks the analyser too often", async () => {
    process.env.EUMLOG_WORKER_BURST = "1";
    resetEngineGuards();
    const { worker } = fakeWorker({ answer: QUOTED });
    const ask = () => runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { worker, userId: "busy" }) as Promise<{ engine: string; engineNote?: string }>;
    assert.equal((await ask()).engine, "worker");
    const limited = await ask();
    assert.equal(limited.engine, "builtin");
    assert.match(limited.engineNote ?? "", /요청이 많아/);
  });
  it("bounds analyser use across users, so new guest accounts cannot queue on one PC without limit", async () => {
    process.env.EUMLOG_WORKER_GLOBAL_BURST = "2";
    resetEngineGuards();
    const { worker, calls } = fakeWorker({ answer: QUOTED });
    const engines: string[] = [];
    for (const userId of ["guest-1", "guest-2", "guest-3", "guest-4"])
      engines.push(((await runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { worker, userId })) as { engine: string }).engine);
    assert.deepEqual(engines, ["worker", "worker", "builtin", "builtin"]);
    assert.equal(calls.length, 2);
  });
  it("bounds analyser use per network address", async () => {
    process.env.EUMLOG_WORKER_BURST = "1";
    resetEngineGuards();
    const { worker } = fakeWorker({ answer: QUOTED });
    const ask = (userId: string) => runPrivateTask({ task: "chat", text: RECORD, question: "얼마를 보냈나요?" }, { worker, userId, clientAddress: "203.0.113.7" }) as Promise<{ engine: string }>;
    assert.deepEqual([(await ask("a")).engine, (await ask("b")).engine, (await ask("c")).engine], ["worker", "worker", "builtin"]);
  });
});
