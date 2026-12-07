import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyEvent, classifyIntent, classifyRelation, classifyReply, type Score } from "./classifiers";
import { ENGINE_MODEL, ENGINE_MODEL_PRECISE, inspectText, sentencesToEncode } from "./inspect";
import { detectIntent, replyAct } from "./interview";
import fixture from "./models/understanding-fixture.json";
import weights from "./models/understanding.json";
import { ENCODER, fuseScores, headScores, similarity, type Head, type Task } from "./understanding";

// Real vectors of a few sentences from the pinned encoder, written by scripts/train-understanding.ts.
const samples = fixture.samples as Array<{ task: Task; text: string; vector: number[]; builtIn: string; combined: string }>;
const vectorOf = (text: string) => samples.find((sample) => sample.text === text)!.vector;
const read: Record<Task, (text: string, vector?: number[]) => Score[]> = {
  relation: classifyRelation,
  intent: classifyIntent,
  event: (text, vector) => classifyEvent([text], vector ? new Map([[text, vector]]) : null),
  reply: (text, vector) => { const answer = classifyReply(text, vector); return [{ label: answer.act, score: answer.score }]; },
};

describe("precise understanding", () => {
  it("has a head for every task that fits the pinned encoder", () => {
    assert.deepEqual(weights.encoder, { ...ENCODER });
    const heads = weights.heads as Record<Task, Head>;
    for (const task of ["relation", "event", "intent", "reply"] as Task[]) {
      const head = heads[task];
      assert.equal(head.weights.length, head.labels.length);
      assert.equal(head.bias.length, head.labels.length);
      assert.ok(head.weights.every((row) => row.length === ENCODER.dimension));
      assert.ok(head.alpha >= 0 && head.alpha <= 1);
      // The head and the built-in classifier must name the same labels, or their scores could not be combined.
      const builtIn = read[task](samples.find((sample) => sample.task === task)!.text);
      if (task !== "reply") assert.deepEqual(builtIn.map((score) => score.label).sort(), [...head.labels].sort());
    }
  });

  it("reads each fixture sentence as recorded, with its vector and without", () => {
    for (const sample of samples) {
      assert.equal(read[sample.task](sample.text, sample.vector)[0].label, sample.combined, sample.text);
      assert.equal(read[sample.task](sample.text)[0].label, sample.builtIn, sample.text + " (built-in)");
    }
    // A place of work is only the setting: the act decides the kind.
    assert.equal(classifyRelation("회사 주차장에서 김민수가 저를 밀쳤어요.", vectorOf("회사 주차장에서 김민수가 저를 밀쳤어요."))[0].label, "violence");
    // Symptoms of anxiety are not an everyday record, which the built-in classifier alone takes them for.
    const anxious = "출근길에 회사 건물만 보여도 심장이 두근거립니다.";
    assert.equal(read.event(anxious, vectorOf(anxious))[0].label, "상담·정서");
  });

  it("combines the two readings by a weighted mean of log probabilities", () => {
    const semantic = [{ label: "a", score: 0.7 }, { label: "b", score: 0.2 }, { label: "c", score: 0.1 }];
    const builtIn = [{ label: "b", score: 0.6 }, { label: "a", score: 0.3 }, { label: "c", score: 0.1 }];
    assert.equal(fuseScores(semantic, builtIn, 0)[0].label, "b");
    assert.equal(fuseScores(semantic, builtIn, 1)[0].label, "a");
    const mixed = fuseScores(semantic, builtIn, 0.5);
    assert.deepEqual(mixed.map((score) => score.label), ["a", "b", "c"]);
    assert.ok(Math.abs(mixed.reduce((sum, score) => sum + score.score, 0) - 1) < 0.01);
    // A label only one side knows still gets a score instead of breaking the sum.
    assert.equal(fuseScores([{ label: "a", score: 1 }], builtIn, 0.5).length, 3);
    const head = (weights.heads as Record<Task, Head>).relation;
    const scores = headScores(head, samples[0].vector);
    assert.ok(Math.abs(scores.reduce((sum, score) => sum + score.score, 0) - 1) < 1e-9);
    assert.ok(scores.every((score, i) => i === 0 || scores[i - 1].score >= score.score));
  });

  it("changes nothing when no vector is given", () => {
    const text = "어제 오후 3시쯤 회사 회의실에서 김민수가 이서연에게 30만 원을 송금했어요. 이서연은 다음 주에 갚겠다고 말했어요.";
    const plain = inspectText(text, { referenceDate: "2026-12-06" });
    assert.deepEqual(inspectText(text, { referenceDate: "2026-12-06", vectors: new Map() }), plain);
    assert.deepEqual(inspectText(text, { referenceDate: "2026-12-06", vectors: null }), plain);
    assert.equal(plain.model, ENGINE_MODEL);
    assert.equal(replyAct("내일 찾아서 올릴게", null), replyAct("내일 찾아서 올릴게"));
    assert.equal(detectIntent("이건 그날 찍은 사진이에요", null), detectIntent("이건 그날 찍은 사진이에요"));
  });

  it("looks vectors up by the exact sentence and says which model answered", () => {
    const sentence = "회사 주차장에서 김민수가 저를 밀쳤어요.";
    const text = sentence + " 그날은 비가 왔어요.";
    assert.deepEqual(sentencesToEncode(text), [sentence, "그날은 비가 왔어요."]);
    const inspection = inspectText(text, { referenceDate: "2026-12-06", vectors: new Map([[sentence, vectorOf(sentence)]]) });
    assert.equal(inspection.model, ENGINE_MODEL_PRECISE);
    assert.equal(inspection.relations?.[0].kind, "violence");
    // A vector for some other text is not used for these sentences.
    assert.equal(inspectText(text, { referenceDate: "2026-12-06", vectors: new Map([["다른 문장", vectorOf(sentence)]]) }).model, ENGINE_MODEL);
  });

  it("lets the dialogue manager read short answers and corrections by their meaning", () => {
    // Fixed phrases inside these answers ("찾아서 올릴게", "없어") point the wrong way; the combined reading does not.
    assert.equal(replyAct("내일 찾아서 올릴게", vectorOf("내일 찾아서 올릴게")), "defer");
    assert.equal(replyAct("아니 필요 없어", vectorOf("아니 필요 없어")), "deny");
    assert.equal(replyAct("네 맞습니다", vectorOf("네 맞습니다")), "affirm");
    // A question is never an answer, whatever its vector says.
    assert.equal(replyAct("그건 왜 필요해요?", vectorOf("네 맞습니다")), "other");
    const correction = "아까 3시라고 했는데 4시가 맞아요.";
    assert.equal(detectIntent(correction, vectorOf(correction)), "정정");
    assert.equal(detectIntent("이게 맞아요?", vectorOf(correction)), "질문");
  });

  it("measures how alike two vectors are", () => {
    assert.ok(Math.abs(similarity([1, 0, 0], [1, 0, 0]) - 1) < 1e-12);
    assert.equal(similarity([1, 0], [0, 1]), 0);
    assert.equal(similarity([0, 0], [1, 1]), 0);
    const pushed = vectorOf("회사 주차장에서 김민수가 저를 밀쳤어요."), late = vectorOf("버스가 20분이나 늦게 왔어요."), mail = vectorOf("제가 인사팀 길하준 대리에게 메일로 경위서를 보냈습니다.");
    assert.ok(similarity(pushed, pushed) > similarity(pushed, late));
    assert.ok(similarity(late, mail) < 1);
  });
});
