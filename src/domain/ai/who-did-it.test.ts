import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { indexCase } from "../services/CaseIndex";
import { answerDoers, newCase, recordTurn, validateState } from "../services/DeviceWorkspaceState";
import { marksOf } from "../services/DiagramText";
import { relationshipGraph } from "../services/RelationshipGraph";
import { answerQuestion } from "./answer";
import { inspectText, type DoerAnswer } from "./inspect";
import { interviewTurn, WHO, type Pending } from "./interview";
import { relationPeople } from "./labels";
import { sixW } from "./sixw";
import { readDoers } from "./who-did-it";

const DATE = "2026-12-20";
const inspect = (text: string, answers?: DoerAnswer[]) => inspectText(text, { referenceDate: DATE, answers });
/** What is told of harm with `doers` given for the sentence `quote`. */
const told = (text: string, quote: string, ...doers: string[]) => inspect(text, [{ quote, doers }]).relations!.filter((r) => /^(?:violence|threat)$/.test(r.kind)).map(relationPeople);

describe("whom an answer names", () => {
  const named = (message: string, around: string[] = []) => { const read = readDoers(message, around); return read && typeof read === "object" ? read.doers : read; };
  it("is whoever it says did it, however it is put", () => {
    for (const [message, ...doers] of [
      ["고모부요", "고모부"], ["고모부가 그랬어요", "고모부"], ["네, 정하윤 팀장이요", "정하윤 팀장"], ["범인은 정하윤이에요", "정하윤"], ["밀친 사람은 사촌 형이에요.", "사촌 형"], ["정하윤한테 맞았어요", "정하윤"], ["옆집 아저씨한테요", "옆집 아저씨"],
      ["정하윤이랑 고모부요", "정하윤", "고모부"], ["제가 그랬어요", "나"], ["저요", "나"], ["고모부가 술 마시고 그랬어요", "고모부"], ["고모부요. 원래 자주 그래요.", "고모부"], ["민수가요", "민수"], ["하나가 그랬어요", "하나"], ["고모부가 저를 밀었어요", "고모부"],
    ]) assert.deepEqual(named(message), doers, message);
  });
  it("is someone told of before, where it only points at them and there is no one else", () => {
    assert.deepEqual([named("걔요", ["정하윤"]), named("그 사람이 그랬어요", ["고모부"]), named("걔요", ["정하윤", "고모부"]), named("둘 다요", ["정하윤", "고모부"]), named("둘 다요", ["정하윤"])], [["정하윤"], ["고모부"], null, ["정하윤", "고모부"], null]);
  });
  it("is no one where they cannot say, or only suppose it", () => {
    for (const message of ["누군지 몰라요", "모르는 사람이요", "얼굴을 못 봤어요", "처음 보는 사람이었어요", "기억이 안 나요"]) assert.equal(named(message), "unknown", message);
    for (const message of ["정하윤 같아요", "아마 고모부일 거예요", "고모부인 것 같아요", "고모부일지도 몰라요"]) assert.equal(named(message), "supposed", message);
  });
  it("is no one where it tells of something else, or of when and where", () => {
    for (const message of ["정하윤이 제 돈을 가져갔어요", "어제요", "회의실에서요", "회사에서 그랬어요", "나중에 말할게요"]) assert.equal(named(message), null, message);
  });
});

describe("a sentence that tells of harm and not of who did it", () => {
  it("is known for one, and told apart from one that says no one knows", () => {
    for (const [text, doer] of [["저 어제 학교에서 맞았어요.", "unsaid"], ["어제 회의에서 욕을 들었어요.", "unsaid"], ["어제 또 제 우산을 꺾었어요.", "unsaid"], ["누가 제 우산을 꺾었어요.", "unknown"], ["고모부가 저를 밀쳤어요.", undefined], ["고모부한테 맞았어요.", undefined], ["저 어제 영화를 봤어요.", undefined]] as const)
      assert.equal(inspect(text).candidates[0].doer, doer, text);
  });
  it("is not one that tells of someone else doing something, nor of what was only feared, forbidden or wished", () => {
    for (const text of ["사촌 형이 던진 공에 이마를 맞았어요.", "고모부가 컵을 던져 깨뜨렸어요.", "또 욕할까 봐 걱정했어요.", "저를 때리거나 욕한 사람은 없었어요.", "서로 욕하지 말라고 했어요.", "의자를 걷어차고 싶었지만 참았어요."]) assert.equal(inspect(text).candidates[0].doer, undefined, text);
  });
  it("takes whoever the one who wrote it says it was, marked as told by them", () => {
    assert.deepEqual(told("저 어제 학교에서 맞았어요.", "저 어제 학교에서 맞았어요.", "정하윤"), ["정하윤 (작성자가 알려 줌) → 저"]);
    assert.deepEqual(told("누가 제 우산을 꺾었어요.", "누가 제 우산을 꺾었어요.", "고모부"), ["고모부 (작성자가 알려 줌) → 저"]);
    assert.deepEqual(told("어제 회의에서 욕을 들었어요.", "어제 회의에서 욕을 들었어요.", "부장님"), ["부장님 (작성자가 알려 줌) → 나 (추정)"]);
    assert.deepEqual(told("저 어제 학교에서 맞았어요.", "저 어제 학교에서 맞았어요.", "정하윤", "고모부"), ["정하윤 (작성자가 알려 줌) → 저", "고모부 (작성자가 알려 줌) → 저"]);
  });
  it("is asked about no more, and keeps its words", () => {
    const text = "저 어제 학교에서 맞았어요.", { candidates: [one], relations } = inspect(text, [{ quote: text, doers: ["정하윤"] }]);
    assert.deepEqual([one.doer, one.leftOpen, one.actor, one.quote, relations![0].quote, relations![0].action], [undefined, undefined, null, text, text, "맞았어요"]);
  });
  it("says itself who it was, and no answer goes against it", () => {
    for (const text of ["고모부가 저를 밀쳤어요.", "고모부한테 맞았어요."]) assert.deepEqual(told(text, text, "정하윤").map((line) => line.split(" ")[0]), ["고모부"], text);
  });
  it("is told otherwise than was worked out from the rest", () => {
    const text = "고모부가 저를 불렀어요. 그러고는 제 어깨를 밀쳤어요.";
    assert.deepEqual([told(text, ""), told(text, "그러고는 제 어깨를 밀쳤어요.", "정하윤")], [["고모부 (추정) → 저"], ["정하윤 (작성자가 알려 줌) → 저"]]);
  });
  it("gives the sentences after it someone to go on from", () => {
    const text = "어제 또 제 우산을 꺾었어요. 그러고는 저한테 욕을 했어요.";
    assert.deepEqual(told(text, "어제 또 제 우산을 꺾었어요.", "고모부"), ["고모부 (작성자가 알려 줌) → 저", "고모부 (추정) → 저"]);
  });
  it("is laid out with who it was beside its own words, never in them", () => {
    const text = "저 어제 학교에서 맞았어요.", { relations } = inspect(text, [{ quote: text, doers: ["정하윤"] }]), six = sixW(text, relations![0]);
    assert.deepEqual([six.who, six.implied], [null, { who: "정하윤", told: true }]);
  });
});

describe("asking who it was", () => {
  const turn = (message: string, pending: Pending | null = null, extra: Partial<Parameters<typeof interviewTurn>[0]> = {}) => interviewTurn({ message, referenceDate: DATE, turnId: "t" + message.length, pending, ...extra });
  const text = "어제 회의실에서 저한테 욕을 했어요.", open: Pending = { type: "detail", topic: WHO, turnId: "s1", text }, covered = [WHO];
  it("comes before the other details, with those told of before to choose from", async () => {
    const asked = await turn("지금은 없어요", { type: "evidence", turnId: "s1", text }, { history: [{ text: "정하윤 팀장이 제 메일에 답을 안 해요." }, { text }] });
    assert.deepEqual([asked.ask?.type, asked.topic, asked.suggestions], ["detail", WHO, ["정하윤 팀장이 그랬어요", "누군지 몰라요"]]);
    assert.ok(asked.answer.includes(text.slice(0, -1)));
    const other = await turn("지금은 없어요", { type: "evidence", turnId: "s1", text: "정하윤이 저한테 욕을 했어요." });
    assert.equal(other.topic, "시점", "a sentence that says who it was is not asked about");
  });
  it("puts the answer on the record and goes on", async () => {
    const answered = await turn("정하윤 팀장이 그랬어요", open, { covered });
    assert.deepEqual(answered.action, { type: "detail", turnId: "s1", answers: [{ quote: text, doers: ["정하윤 팀장"] }] });
    assert.ok(answered.answer.includes("정하윤 팀장"));
    assert.equal(answered.topic, "알게 된 경위");
  });
  it("leaves it open where they do not know, and puts no guess on the record", async () => {
    for (const message of ["누군지 몰라요", "아마 고모부일 거예요", "말하기 싫어요"]) {
      const reply = await turn(message, open, { covered });
      assert.deepEqual([reply.action, reply.topic], [undefined, "알게 된 경위"], message);
    }
  });
  it("takes what tells of something else for a statement of its own", async () => {
    const reply = await turn("정하윤이 제 돈을 가져갔어요.", open, { covered });
    assert.deepEqual([reply.ask?.type, reply.action], ["record", undefined]);
  });
  it("is put off with a word, and no such word is a place", async () => {
    for (const message of ["건너뛸게요", "넘어갈게요", "패스", "대답 안 할래요"]) for (const topic of [WHO, "장소"]) {
      const reply = await turn(message, { ...open, topic }, { covered: [WHO, "장소"] });
      assert.deepEqual([reply.action, reply.ask?.type], [undefined, "detail"], `${message} · ${topic}`);
    }
  });
});

describe("an answer in the case", () => {
  const text = "어제 또 제 우산을 꺾었어요.";
  const filed = () => {
    const c = newCase("가상 사건");
    c.conversation = [{ id: "t1", text, date: DATE, createdAt: new Date(0).toISOString(), reply: { answer: "", intent: "진술", model: "", inspection: inspect(text) } }];
    recordTurn(c, "t1", { hash: "h", size: 1, type: "text/plain", name: "글 기록" }, ["0"]);
    return c;
  };
  it("is kept beside the record, which is read again with it, until it is taken back", () => {
    const c = filed(), answers = [{ quote: text, doers: ["고모부"] }];
    answerDoers(c, "t1", answers, inspect(text, answers));
    assert.deepEqual([c.evidence[0].answers, c.evidence[0].text, c.evidence[0].analysis!.relations![0].actor], [answers, text, "고모부"]);
    validateState({ version: 1, cases: [c] });
    answerDoers(c, "t1", [{ quote: text, doers: [] }]);
    assert.deepEqual([c.evidence[0].answers, c.evidence[0].analysis], [undefined, undefined], "and is read anew");
  });
  it("is only for words that are in the record, and not in a locked case", () => {
    const c = filed();
    assert.throws(() => answerDoers(c, "t1", [{ quote: "없는 문장", doers: ["고모부"] }]), /근거 원문/);
    c.locked = true;
    assert.throws(() => answerDoers(c, "t1", [{ quote: text, doers: ["고모부"] }]), /잠긴 사건/);
  });
  it("is among what to settle before a consultation until it is given", () => {
    const missing = (c: ReturnType<typeof filed>) => indexCase(c).rows[0].missing, c = filed(), answers = [{ quote: text, doers: ["고모부"] }];
    assert.ok(missing(c).includes("행위자") && !missing(c).includes("상대방"));
    const asked = answerQuestion("상담 전에 더 확인할 부분이 있을까요?", [{ id: "t1", name: "글 기록", text, date: DATE, analysis: inspect(text) }], { referenceDate: DATE }).answer;
    assert.ok(asked.includes("행위자 — 누가 그랬는지"), asked);
    answerDoers(c, "t1", answers, inspect(text, answers));
    assert.ok(!missing(c).includes("행위자"));
  });
  it("is drawn on the map as told by the user, and not as worked out", () => {
    const map = (answers?: DoerAnswer[]) => relationshipGraph([{ id: "t1", name: "글 기록", own: true, analysis: inspect(text, answers) }], []);
    assert.deepEqual([map().edges.length, map().offMap], [0, [{ evidenceId: "t1", candidateId: "0", quote: text, asks: true }]]);
    const { nodes, edges: [edge], offMap } = map([{ quote: text, doers: ["고모부"] }]);
    assert.deepEqual([nodes.find((node) => node.id === edge.source)?.label, edge.sourceTold, edge.sourceImplied, offMap], ["고모부", true, undefined, undefined]);
    assert.deepEqual(marksOf({ ...edge, manual: false }), ["작성자가 알려 줌"]);
  });
});
