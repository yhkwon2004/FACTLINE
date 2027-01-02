import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  declineTurn, detailTurn, linkSupport, newCase, recordTurn, setEventSupport, turnEvents, unrecordTurn, validateState, isChatRecord,
  type DeviceCase, type InterviewTurn,
} from "../services/DeviceWorkspaceState";
import { relationshipGraph } from "../services/RelationshipGraph";
import { lastFiledTurn, statementSummary, turnedDown, unfiledSentences, waitingTurns } from "../../presentation/components/case-ai";
import { answerQuestion } from "./answer";
import { caseBrief } from "./brief";
import { classifyEvent, classifyIntent, classifyRelation, classifyReply } from "./classifiers";
import { corroborate } from "./corroborate";
import { calendarDay, clockTime, dayText, fromClockTime, timeLabel } from "./dates";
import { inspectText } from "./inspect";
import {
  appHelp, attachmentTurn, DATE_CHIP, interviewTurn, readDetail, recordable, recordedSummary, replyAct, type InterviewReply, type Pending,
} from "./interview";
import { actionLabel, relationLabel } from "./labels";
import weights from "./models/generator.json";
import { sentencesOf, createGenerator, realize, wellFormed, type SerializedGenerator } from "./nn/generator";
import { ACTS, UTTERANCES, requiredSlots } from "./nn/utterances";
import { logits, mulberry32, predict, trainSoftmax, vectorize, withTemperature } from "./softmax";
import { styleVariants } from "./style";

const DATE = "2026-11-30";
const inspect = (text: string) => inspectText(text, { referenceDate: DATE });

describe("action wording", () => {
  it("turns a conjugated act into the short form used on cards", () => {
    const cases: Array<[string, string, Parameters<typeof actionLabel>[1]?]> = [
      ["송금했다", "송금"], ["밀치지 않았다고 말했다", "밀치지 않았다 주장", { polarity: "denied" }],
      ["전화했다", "전화"], ["계약을 맺었다", "계약 맺음"], ["때렸다", "때림"], ["보냈습니다", "보냄"], ["받았다", "받음"],
      ["돌려주지 않았습니다", "돌려주지 않음"], ["욕설을 했다", "욕설"], ["문자를 보냈다", "문자 보냄"], ["이체했다", "이체"],
      ["불렀다", "부름"], ["몰랐다", "모름"], ["무서웠다", "무서움"], ["들었다", "들음"], ["가져갔습니다.", "가져감"], ["친구였다", "친구"],
    ];
    for (const [action, label, context] of cases) assert.equal(actionLabel(action, context), label, action);
  });
  it("keeps what was said apart from the saying of it", () => {
    assert.equal(actionLabel("보내겠다고 말했다", { polarity: "planned" }), "보내겠다 약속");
    assert.equal(actionLabel("돌려줬다는 이야기를 들었다"), "돌려줬다 전해 들음");
    assert.equal(actionLabel("빌려달라고 했어요"), "빌려달라 요청");
    assert.equal(actionLabel("가만두지 않겠다고 말했다", { kind: "threat" }), "가만두지 않겠다 위협");
    assert.equal(actionLabel("만나자고 했다"), "만나자 제안");
  });
  it("names the thing acted on when the verbatim action is a bare verb", () => {
    const label = (text: string) => relationLabel(inspect(text).relations![0]);
    assert.equal(label("12월 1일에 김민수가 저한테 욕설 문자를 보냈어요."), "욕설 문자 보냄");
    assert.equal(label("박지훈이 제 지갑을 가져갔어요."), "지갑 가져감");
    // A one-letter target (제) does not hide a word that starts with it.
    assert.equal(label("김민수가 제 제품을 망가뜨렸어요."), "제품 망가뜨림");
    // A target of several words is not repeated as the thing acted on.
    assert.equal(label("김민수가 우리 엄마를 밀쳤어요."), "밀침");
    assert.equal(label("김민수가 저희 아이를 때렸어요."), "때림");
    assert.equal(label("이서연이 김민수에게 돈을 빌렸다."), "돈 빌림");
    // Not the person acted on, and not the amount: cards show those on their own.
    assert.equal(label("어제 김민수가 저를 때렸어요."), "때림");
    assert.equal(label("김민수가 이서연에게 30만 원을 송금했어요."), "송금");
    assert.equal(label("박지훈이 최유나를 밀치지 않았다고 말했어요."), "밀치지 않았다 주장");
  });
  it("labels the graph without touching the verbatim action", () => {
    const text = "김민수는 이서연에게 7만원을 송금했다. 박지훈은 최유나를 밀치지 않았다고 말했다.";
    const analysis = inspect(text);
    const graph = relationshipGraph([{ id: "f1", name: "기록", analysis }], []);
    const labels = graph.edges.map((e) => e.label);
    assert.ok(labels.includes("송금"), labels.join());
    assert.ok(labels.includes("밀치지 않았다 주장"), labels.join());
    for (const edge of graph.edges) assert.ok(text.includes(edge.action), "the stored action stays a span of the source: " + edge.action);
  });
});

describe("corroboration", () => {
  const statement = (text: string) => {
    const analysis = inspect(text);
    const candidate = recordable(analysis)[0];
    return { candidate, relation: analysis.relations?.find((r) => r.candidateId === candidate.id) };
  };
  const material = (text: string, name = "이체내역.txt") => ({ id: "m1", name, text, analysis: inspect(text) });

  it("finds the sentence of a document that backs a statement", () => {
    const [match] = corroborate(statement("11월 29일에 김민수가 이서연에게 30만 원을 송금했어요."), [material("메모\n2026년 11월 29일 김민수가 이서연에게 30만원을 송금했다.")], inspect);
    assert.equal(match.status, "supports");
    assert.equal(match.quote, "2026년 11월 29일 김민수가 이서연에게 30만원을 송금했다.");
    assert.deepEqual(match.agrees.slice(0, 3), ["인물 일치", "금액 일치", "날짜 일치"]);
    assert.deepEqual(match.differs, []);
  });
  it("says what differs instead of calling it a match", () => {
    const [match] = corroborate(statement("11월 29일에 김민수가 이서연에게 30만 원을 송금했어요."), [material("2026년 11월 29일 김민수가 이서연에게 50만원을 송금했다.")], inspect);
    assert.equal(match.status, "conflict");
    assert.ok(match.differs.some((d) => d.startsWith("금액 다름")));
  });
  it("flags a denial against a report", () => {
    const [match] = corroborate(statement("김민수가 이서연을 때렸어요."), [material("김민수는 이서연을 때리지 않았다고 말했다.", "녹취.txt")], inspect);
    assert.equal(match.status, "conflict");
    assert.ok(match.differs.includes("한쪽은 부인하는 내용"));
  });
  it("reads a line of a bank log: the name, the amount and the day", () => {
    const [match] = corroborate(statement("11월 29일에 김민수가 이서연에게 30만 원을 송금했어요."), [material("날짜,받는분,금액\n2026-11-29,이서연,300000원\n2026-11-30,박지훈,50,000원", "은행내역.csv")], inspect);
    assert.equal(match.quote, "2026-11-29,이서연,300000원");
    assert.equal(match.status, "partial");
    assert.deepEqual(match.agrees, ["인물 일부 일치(이서연)", "금액 일치", "날짜 일치"]);
  });
  it("does not offer the same people doing something else", () => {
    const transfer = material("2026년 11월 29일 김민수가 이서연에게 30만원을 송금했다.");
    assert.deepEqual(corroborate(statement("12월 1일에 김민수가 이서연에게 욕설 문자를 보냈어요."), [transfer], inspect), []);
    assert.deepEqual(corroborate(statement("김민수가 이서연에게 30만 원을 송금했어요."), [material("김민수는 이서연을 때리지 않았다고 말했다.", "녹취.txt")], inspect), []);
  });
  it("does not match a phone call with a remark about something else", () => {
    const memo = material("박지훈은 최유나를 밀치지 않았다고 말했다.", "통화메모.txt");
    assert.deepEqual(corroborate(statement("12월 2일에 박지훈이 저한테 전화했어요."), [memo], inspect), []);
    const [call] = corroborate(statement("박지훈이 최유나에게 전화했어요."), [material("박지훈은 최유나에게 여러 번 전화했다.", "통화기록.txt")], inspect);
    assert.equal(call.status, "supports");
  });
  it("does not offer the same act done to someone else", () => {
    assert.deepEqual(corroborate(statement("이하은이 정우진에게 30만 원을 빌려줬어요."), [material("이하은이 강민지에게 30만원을 빌려주었다.")], inspect), []);
  });
  it("reads a receipt whose names and amount are on separate lines", () => {
    const [match] = corroborate(statement("이하은이 정우진에게 계약금 100만 원을 보냈어요."), [material("입금 확인\n보내는 분 이하은\n받는 분 정우진\n금액 1,000,000원", "입금확인.txt")], inspect);
    assert.equal(match.status, "partial");
    assert.equal(match.quote, "금액 1,000,000원");
    assert.deepEqual(corroborate(statement("이하은이 정우진에게 계약금 100만 원을 보냈어요."), [material("입금 확인\n보내는 분 이하은\n받는 분 최서윤\n금액 1,000,000원")], inspect), []);
  });
  it("does not offer a document that only shares wording", () => {
    assert.deepEqual(corroborate(statement("김민수가 이서연에게 30만 원을 송금했어요."), [material("오늘 회의는 3시에 시작했다. 송금 절차 안내 자료를 배포했다.")], inspect), []);
    assert.deepEqual(corroborate(statement("김민수가 이서연에게 30만 원을 송금했어요."), [{ id: "empty", name: "녹음.m4a", text: "" }], inspect), []);
  });
});

describe("precise training", () => {
  const data = (file: string) => JSON.parse(readFileSync(new URL("../../../ai/data/" + file, import.meta.url), "utf8"));

  it("writes a sentence in the other speech levels", () => {
    assert.deepEqual(styleVariants("김민수는 이서연에게 12만원을 송금했다."), ["김민수는 이서연에게 12만원을 송금했어요.", "김민수는 이서연에게 12만원을 송금했습니다."]);
    assert.deepEqual(styleVariants("조현우가 저를 때렸어요."), ["조현우가 저를 때렸다.", "조현우가 저를 때렸습니다."]);
    assert.deepEqual(styleVariants("박준서는 제 외삼촌이에요."), ["박준서는 제 외삼촌이다.", "박준서는 제 외삼촌입니다."]);
    assert.deepEqual(styleVariants("알 수 없다."), ["알 수 없어요.", "알 수 없습니다."]);
    assert.deepEqual(styleVariants("윤하늘는 강지우의 언니다.", { copula: true }), ["윤하늘는 강지우의 언니예요.", "윤하늘는 강지우의 언니입니다."]);
    // Endings that do not convert by rule are left alone rather than guessed.
    assert.deepEqual(styleVariants("마음이 무겁고 힘들어요."), []);
    assert.deepEqual(styleVariants("빌린 돈을 전부 갚았대요."), []);
    assert.deepEqual(styleVariants("윤하늘는 강지우의 언니다."), []);
  });
  it("averages weights and calibrates without changing which label wins", () => {
    const examples = Array.from({ length: 60 }, (_, i) => ({
      vector: vectorize([[i % 3 === 0 ? "a" : i % 3 === 1 ? "b" : "c", 1], ["noise" + (i % 7), 0.3]], 512),
      label: i % 3 === 0 ? "x" : i % 3 === 1 ? "y" : "z",
    }));
    const { model } = trainSoftmax(examples, { dimension: 512, epochs: 20, average: true });
    const cooled = withTemperature(model, 2);
    for (const example of examples.slice(0, 9)) {
      const before = predict(model, example.vector), after = predict(cooled, example.vector);
      const top = before.indexOf(Math.max(...before));
      assert.equal(model.labels[top], example.label);
      assert.equal(after.indexOf(Math.max(...after)), top);
      assert.ok(after[top] < before[top], "a higher temperature lowers confidence");
      assert.ok(Math.abs(logits(cooled, example.vector)[top] * 2 - logits(model, example.vector)[top]) < 1e-9);
    }
  });
  it("keeps its accuracy on conversational sentences it was not trained on", () => {
    const evaluation = data("chat-eval.json");
    const training = data("chat-supervision.json");
    const accuracy = (set: Record<string, string[]>, label: (text: string) => string) => {
      let right = 0, n = 0;
      for (const [gold, texts] of Object.entries(set)) for (const text of texts) { n++; if (label(text) === gold) right++; }
      return right / n;
    };
    assert.ok(accuracy(evaluation.relation, (t) => classifyRelation(t)[0].label) >= 0.9);
    assert.ok(accuracy(evaluation.intent, (t) => classifyIntent(t)[0].label) >= 0.9);
    assert.ok(accuracy(evaluation.event, (t) => classifyEvent([t])[0].label) >= 0.8);
    // No evaluation sentence may also be a training sentence. The relation classifier also learns from backdrop-supervision.json.
    for (const task of ["relation", "intent", "event"] as const) {
      const held = new Set(Object.values(evaluation[task] as Record<string, string[]>).flat());
      const trained = [training[task], ...(task === "relation" ? [data("backdrop-supervision.json").relation] : [])];
      for (const text of trained.flatMap((set) => Object.values(set as Record<string, string[]>).flat())) assert.ok(!held.has(text), text);
    }
  });
  it("only takes a short answer as “yes” when it is sure", () => {
    const replies = data("reply-acts.json");
    assert.ok(!Object.values(replies.train as Record<string, string[]>).flat().some((t) => Object.values(replies.test as Record<string, string[]>).flat().includes(t)));
    let read = 0, total = 0;
    for (const [gold, texts] of Object.entries(replies.test as Record<string, string[]>))
      for (const text of texts) {
        const act = replyAct(text);
        if (gold !== "affirm") assert.notEqual(act, "affirm", `“${text}” must not be read as yes`);
        if (gold !== "other") { total++; if (act === gold) read++; }
      }
    assert.ok(read / total >= 0.6, `read ${read} of ${total} held-out answers`);
    assert.equal(replyAct("네, 기록해 주세요"), "affirm");
    assert.equal(replyAct("지금은 없어요"), "lack");
    assert.equal(replyAct("그 사람이 저를 때렸어요"), "other");
    assert.equal(replyAct("타임라인은 어디서 봐요?"), "other");
    const { sure, score } = classifyReply("ㅁㄴㅇㄹ");
    assert.ok(!sure || score >= 0.95);
  });
});

describe("language model", () => {
  const model = weights as unknown as SerializedGenerator;

  it("accepts every authored sentence and rejects broken splices", () => {
    for (const act of ACTS) for (const sentence of UTTERANCES[act]) assert.ok(wellFormed(act, sentence), act + ": " + sentence);
    // Fluent word by word, but the second clause was never written for this act.
    assert.equal(wellFormed("ATTACHED_UNREAD", "‘{F}’ 자료를 근거로 연결해 두었어요. 아직 글로 옮기면 내용도 대조할 수 있어요."), false);
    // Dropping the warning clause would lose what the reply is for.
    assert.equal(wellFormed("ATTACHED_CONFLICT", "‘{F}’ 자료를 연결했어요. 원본을 확인해 주세요."), false);
    assert.equal(wellFormed("REFLECT", "부분을 기록 후보로 잡아 두었어요."), false);
    assert.equal(wellFormed("PAUSE", "괜찮아요. 괜찮아요. 준비되면 언제든 이어 가요."), false);
    // Sentences from different replies may be combined, unless together they say the same thing twice.
    assert.equal(wellFormed("INVITE", "좋아요. 편한 말로 적어 주세요. 한 문장씩이어도 괜찮아요."), true);
    assert.equal(wellFormed("INVITE", "좋아요. 있었던 일을 한 문장씩 적어 주세요. 한 문장씩이어도 괜찮아요."), false);
    assert.equal(wellFormed("NO_MORE", "여기서 잠시 쉬어도 괜찮아요. 쉬었다가 이어 가셔도 괜찮아요."), false);
    // A clause that ends in a comma is never separated from the rest of its sentence.
    assert.equal(wellFormed("NO_MORE", "여기서 쉬거나, 쉬었다가 이어 가셔도 괜찮아요."), false);
  });
  it("loads the shipped weights and writes valid sentences for every act", () => {
    const generator = createGenerator(model);
    assert.ok(generator, "weights match the corpus they were trained on");
    let written = 0;
    for (const act of ACTS) {
      const sentence = generator.sample(act, mulberry32(ACTS.indexOf(act) + 11));
      if (!sentence) continue;
      written++;
      assert.ok(wellFormed(act, sentence), act + ": " + sentence);
      for (const slot of requiredSlots(act)) assert.equal(sentence.split(slot).length - 1, 1);
    }
    assert.ok(written >= ACTS.length - 2, `the model wrote ${written} of ${ACTS.length} acts`);
  });
  it("recombines authored sentences rather than only repeating whole replies", () => {
    const generator = createGenerator(model)!;
    const authored = new Set<string>(UTTERANCES.GREET);
    const novel = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const sentence = generator.sample("GREET", mulberry32(seed * 7919 + 1), 1);
      if (sentence && !authored.has(sentence)) novel.add(sentence);
    }
    assert.ok(novel.size >= 1, "at least one sentence that is not in the corpus");
    const clauses = new Set(UTTERANCES.GREET.flatMap(sentencesOf));
    for (const sentence of novel) for (const clause of sentencesOf(sentence)) assert.ok(clauses.has(clause), clause);
  });
  it("is reproducible, varies by seed and copies facts instead of writing them", () => {
    assert.deepEqual(realize("ASK_RECORD", {}, 7), realize("ASK_RECORD", {}, 7));
    const variants = new Set(Array.from({ length: 24 }, (_, seed) => realize("ASK_RECORD", {}, seed + 1).text));
    assert.ok(variants.size >= 3);
    const linked = realize("LINKED", { F: "이체내역_11월.txt" }, 3);
    assert.equal(linked.source, "model");
    assert.ok(linked.text.includes("‘이체내역_11월.txt’"));
    // A file name cannot smuggle in markup or another slot.
    const hostile = realize("LINKED", { F: "{D}<script>’‘" }, 3).text;
    assert.ok(!/[{}<>]/.test(hostile) && hostile.includes("‘Dscript’"));
  });
  it("refuses weights trained on a different corpus", () => {
    assert.equal(createGenerator({ ...model, corpusHash: "00000000" }), null);
    assert.equal(createGenerator({ ...model, acts: model.acts.slice(1) }), null);
  });
});

describe("record-keeping conversation", () => {
  const materialText = "2026년 11월 29일 김민수가 이서연에게 30만원을 송금했다.";
  const materials = [{ id: "m1", name: "이체내역.txt", text: materialText, analysis: inspect(materialText) }];
  const turn = (message: string, pending: Pending | null = null, extra: Partial<Parameters<typeof interviewTurn>[0]> = {}) =>
    interviewTurn({ message, referenceDate: DATE, turnId: "t" + message.length, pending, ...extra });

  it("proposes a text record first, then files it and looks for backing material", async () => {
    const first = await turn("어제 김민수가 이서연에게 30만 원을 송금했어요.");
    assert.equal(first.intent, "진술");
    assert.equal(first.ask?.type, "record");
    assert.equal(first.action, undefined, "nothing is filed before the user agrees");
    assert.ok(first.answer.includes("‘어제 김민수가 이서연에게 30만 원을 송금했어요’"));

    const agreed = await turn("네, 기록해 주세요", first.ask, { materials });
    assert.deepEqual(agreed.action, { type: "record", turnId: first.ask!.turnId });
    assert.equal(agreed.ask?.type, "link");
    assert.ok(agreed.answer.includes("‘이체내역.txt’") && agreed.answer.includes("금액 일치"));

    const linked = await turn("네, 연결해 주세요", agreed.ask);
    assert.equal(linked.action?.type, "link");
    assert.equal(linked.action?.type === "link" && linked.action.evidenceId, "m1");
    assert.equal(linked.action?.type === "link" && linked.action.status, "supports");
    // The statement already says when, so the next open detail is the place.
    assert.deepEqual([linked.ask?.type, linked.topic], ["detail", "장소"]);
  });
  it("keeps a record as text when there is nothing to attach yet", async () => {
    const first = await turn("박지훈이 저를 밀치지 않았다고 말했어요.");
    assert.ok(first.answer.includes("부인하는"));
    const agreed = await turn("기록해줘", first.ask);
    assert.equal(agreed.action?.type, "record");
    assert.equal(agreed.ask?.type, "evidence");
    assert.deepEqual(agreed.suggestions, ["자료 첨부할게요", "지금은 없어요", "나중에 할게요"]);

    const none = await turn("지금은 없어요", agreed.ask);
    assert.deepEqual(none.action, { type: "text-only", turnId: first.ask!.turnId });
    assert.deepEqual([none.ask?.type, none.topic], ["detail", "시점"]);

    const attach = await turn("자료 첨부할게요", agreed.ask);
    assert.deepEqual(attach.action, { type: "attach", turnId: first.ask!.turnId });
    assert.equal(attach.ask?.type, "evidence", "the question stays open until a file arrives");
  });
  it("does not file what the user declines", async () => {
    const first = await turn("어제 김민수가 이서연에게 30만 원을 송금했어요.");
    const declined = await turn("아니요, 넘어갈게요", first.ask);
    assert.deepEqual(declined.action, { type: "skip", turnId: first.ask!.turnId }, "nothing is filed, and the chat is told it was turned down");
    assert.equal(declined.ask, undefined);
    // However it is worded, a refusal is the dialogue manager's to read, not the screen's.
    for (const message of [
      "기록하지 마세요", "패스", "건너뛰기", "아니요, 2개 다 적지 마세요",
      // A yes that is taken back in the same breath is not consent.
      "네 기록하지 말아 주세요", "응 하지 말아 줘요", "네, 근데 그건 빼 주세요", "네, 이건 지워 주세요",
    ])
      assert.deepEqual((await turn(message, first.ask)).action, { type: "skip", turnId: first.ask!.turnId }, message);
    // "Later" is neither a yes nor a no: nothing is filed and nothing is turned down, so the statement stays among those waiting.
    for (const message of ["나중에 할게요", "네 나중에 할게요", "예 다음에 할게요", "네 잠깐만 기다려 주세요", "네 아직은 안 해요"]) {
      const later = await turn(message, first.ask);
      assert.equal(later.action, undefined, message);
      assert.equal(later.ask, undefined, message);
      assert.ok(later.answer.includes("아직 기록하지 않았어요"), message + " → " + later.answer);
    }
    // What is asked for after a yes has to be the filing itself.
    for (const message of ["네, 기록해 주세요", "네", "넵", "네 남겨 주세요", "네 그렇게 해 주세요", "네 부탁해요", "기록해 주세요", "네 글 기록으로 남겨 주세요"])
      assert.equal((await turn(message, first.ask)).action?.type, "record", message);
    // A word the classifier knows as a yes does not make consent of a taking back: it is asked again.
    for (const message of ["좋아요, 취소해 주세요", "좋아요 그만할래요"]) {
      assert.notEqual(replyAct(message), "affirm", message);
      const unclear = await turn(message, first.ask);
      assert.equal(unclear.action, undefined, message + " → " + unclear.answer);
      assert.deepEqual(unclear.ask, first.ask, message);
    }
    assert.equal(replyAct("좋아요"), "affirm");
  });
  it("writes answers about when, where and how onto the record", async () => {
    const pending = (topic: string): Pending => ({ type: "detail", topic, turnId: "s1", text: "김민수가 저를 밀쳤어요." });
    const when = await turn("지난주 금요일이었어요", pending("시점"));
    assert.deepEqual(when.action, { type: "detail", turnId: "s1", datetime: "2026-11-27T00:00:00+09:00", approximate: true });
    assert.ok(when.answer.includes("2026년 11월 27일"));
    const where = await turn("회사 사무실에서요", pending("장소"), { covered: ["시점"] });
    assert.deepEqual(where.action, { type: "detail", turnId: "s1", location: "회사 사무실" });
    const how = await turn("다른 사람에게 들었어요", pending("알게 된 경위"), { covered: ["시점", "장소"] });
    assert.deepEqual(how.action, { type: "detail", turnId: "s1", basis: "전해 들음" });
    assert.equal(how.ask, undefined, "nothing left to ask");

    assert.equal(readDetail("시점", "글쎄요", DATE), null);
    const unclear = await turn("음 그건 좀 복잡한데 이것저것 알아보다가 알게 됐어요", pending("알게 된 경위"), { covered: ["시점", "장소"] });
    assert.equal(unclear.action, undefined, "an answer that cannot be read is not guessed at");
    const skipped = await turn("잘 모르겠어요", pending("시점"));
    assert.equal(skipped.action, undefined);
    assert.deepEqual([skipped.ask?.type, skipped.topic], ["detail", "장소"]);
  });
  it("treats a new statement as a new record even while a detail is open", async () => {
    const pending: Pending = { type: "detail", topic: "장소", turnId: "s1", text: "김민수가 저를 밀쳤어요." };
    const next = await turn("그리고 다음 날 김민수가 이서연에게 사과 문자를 보냈어요.", pending);
    assert.equal(next.ask?.type, "record");
    assert.notEqual(next.ask?.turnId, "s1");
  });
  it("greets, explains and waits without inventing a record", async () => {
    for (const message of ["안녕하세요", "어떻게 쓰는지 알려 주세요", "어제 있었던 일을 적어 볼게요", "힘들었어요"]) {
      const reply = await turn(message);
      assert.equal(reply.ask, undefined, message);
      assert.equal(reply.inspection.candidates.length, 0, message);
    }
    const upload = await turn("자료부터 올릴게요");
    assert.deepEqual(upload.action, { type: "attach" });
  });
  it("answers a question without dropping the record in progress", async () => {
    const pending: Pending = { type: "evidence", turnId: "s1", text: "김민수가 저를 밀쳤어요." };
    const records = [
      { quote: "김민수가 저를 밀쳤어요.", datetime: null, textOnly: true, supports: [] },
      { quote: "김민수가 이서연에게 30만 원을 송금했어요.", datetime: null, textOnly: true, supports: [{ name: "이체내역.txt", label: "내용 일치" }] },
    ];
    const reply = await turn("근거 자료가 부족한 기록이 있나요?", pending, { records });
    assert.equal(reply.intent, "질문");
    assert.ok(reply.answer.includes("자료를 아직 연결하지 않은 기록이 1개") && reply.answer.includes("이체내역.txt(내용 일치)"));
    assert.deepEqual(reply.ask, pending);
    assert.deepEqual(reply.suggestions, ["자료 첨부할게요", "지금은 없어요", "나중에 할게요"]);
    assert.equal(answerQuestion("증거가 있는 기록은 뭐예요?", [], { records: [] }).method, "no-evidence");
  });
  it("asks again instead of guessing when it cannot read an answer", async () => {
    const pending: Pending = { type: "record", turnId: "s1", text: "김민수가 저를 밀쳤어요." };
    const unclear = await turn("음 그건 좀", pending, { history: [{ text: pending.text }] });
    assert.equal(unclear.action, undefined);
    assert.deepEqual(unclear.ask, pending);
    assert.deepEqual(unclear.suggestions, ["네, 기록해 주세요", "아니요, 넘어갈게요"]);
    // An answer about material does not say whether to file the statement.
    assert.deepEqual((await turn("캡처 있어요", pending)).ask, pending);
    assert.equal((await turn("캡처 있어요", pending)).action, undefined);
  });
  it("answers a feeling, thanks and a crisis without losing the open question", async () => {
    const pending: Pending = { type: "detail", topic: "알게 된 경위", turnId: "s1", text: "김민수가 저를 밀쳤어요." };
    const feeling = await turn("너무 힘들어요", pending);
    assert.equal(feeling.action, undefined);
    assert.deepEqual(feeling.ask, pending);
    assert.ok(/힘드셨겠어요|무거우셨겠어요|쉽지 않으셨을|드실 만해요/.test(feeling.answer));
    const thanks = await turn("고마워요", { type: "evidence", turnId: "s1", text: pending.text });
    assert.equal(thanks.ask?.type, "evidence");
    assert.ok(/다행이에요|별말씀을요/.test(thanks.answer));
    const crisis = await turn("다 그만두고 죽고 싶어요");
    assert.ok(crisis.answer.includes("109") && crisis.answer.includes("112"));
    assert.equal(crisis.ask, undefined);
    assert.equal(crisis.inspection.candidates.length, 0);
    // Someone else's threat is a statement to record, not a crisis.
    const threat = await turn("김민수가 죽이겠다고 협박했어요");
    assert.equal(threat.ask?.type, "record");
    assert.ok(!threat.answer.includes("109") && !/예정이나 요청|약속이나 요청/.test(threat.answer));
  });
  it("takes a record back when asked", async () => {
    const lastRecorded = { turnId: "s1", text: "김민수가 저를 밀쳤어요." };
    const undone = await turn("방금 기록 취소해 주세요", null, { lastRecorded });
    assert.deepEqual(undone.action, { type: "unrecord", turnId: "s1" });
    assert.equal((await turn("방금 기록 취소해 주세요")).action, undefined, "nothing to take back");
    // A statement about someone deleting something is not a request to delete a record.
    for (const statement of ["김민수가 통화 기록을 삭제했어요", "그 사람이 대화 기록을 다 지웠어요", "이서연이 그 내용을 취소했대요"])
      assert.equal((await turn(statement, null, { lastRecorded })).action, undefined, statement);
    for (const request of ["기록 취소", "방금 거 지워 주세요", "그 기록 삭제해 줘", "아까 건 없던 걸로 해 주세요"])
      assert.deepEqual((await turn(request, null, { lastRecorded })).action, { type: "unrecord", turnId: "s1" }, request);
    // While a detail of a record is being asked, it is that record that is taken back.
    const asking: Pending = { type: "detail", topic: "장소", turnId: "s2", text: "박지훈이 저한테 전화했어요." };
    for (const request of ["이 기록 취소해 주세요", "그 기록 삭제해 줘", "기록 취소"]) {
      const discussed = await turn(request, asking, { lastRecorded });
      assert.deepEqual(discussed.action, { type: "unrecord", turnId: "s2" }, request);
      assert.equal(discussed.ask, undefined, request);
    }
    assert.deepEqual((await turn("방금 기록 취소해 주세요", asking, { lastRecorded: { turnId: "s2", text: asking.text } })).action, { type: "unrecord", turnId: "s2" });
    // "방금" is the record filed last, also when another statement was filed since by its card or with
    // the others at once. The reply says which record went, and the open question stays open.
    for (const request of ["방금 기록 취소해 주세요", "방금 거 지워 주세요"]) {
      const recent = await turn(request, asking, { lastRecorded });
      assert.deepEqual(recent.action, { type: "unrecord", turnId: "s1" }, request);
      assert.deepEqual(recent.ask, asking, request);
      assert.ok(recent.answer.includes("‘김민수가 저를 밀쳤어요’ 기록을 타임라인에서 뺐어요"), recent.answer);
    }
    // Before anything is filed, it only means "don't record this".
    const offered: Pending = { type: "record", turnId: "s3", text: "박지훈이 저한테 전화했어요." };
    const proposed = await turn("기록 취소해 주세요", offered, { lastRecorded });
    assert.deepEqual(proposed.action, { type: "skip", turnId: "s3" });
    assert.equal(proposed.ask, undefined);
    // "방금" is still the record filed last, and the statement on offer stays on offer.
    const recent = await turn("방금 기록 취소해 주세요", offered, { lastRecorded });
    assert.deepEqual(recent.action, { type: "unrecord", turnId: "s1" });
    assert.deepEqual(recent.ask, offered);
    assert.ok(recent.answer.includes("‘김민수가 저를 밀쳤어요’ 기록을 타임라인에서 뺐어요") && recent.answer.includes("‘박지훈이 저한테 전화했어요’"), recent.answer);
    assert.deepEqual((await turn("방금 기록 취소해 주세요", offered)).action, { type: "skip", turnId: "s3" }, "with nothing filed, it is the statement on offer");
    // The request is the whole message. A statement that tells of a request made elsewhere takes nothing back.
    for (const told of [
      "이거 취소해 주세요 라고 했는데 환불을 안 해 줬어요.", "근무 기록을 지워 주세요 라고 부탁했는데 거절당했어요.",
      "병원에 진료 기록 삭제해 주세요 라고 했어요.", "기록을 없던 걸로 해 달라고 했어요.", "병원에 진료 기록 삭제해 주세요",
    ]) {
      const reply = await turn(told, null, { lastRecorded });
      assert.equal(reply.action, undefined, told + " → " + JSON.stringify(reply.action));
    }
  });
  it("asks for the file when the user only describes it", async () => {
    const described = await turn("이건 카톡 캡처예요");
    assert.deepEqual(described.action, { type: "attach", turnId: undefined });
    const pending: Pending = { type: "evidence", turnId: "s1", text: "김민수가 저를 밀쳤어요." };
    assert.deepEqual((await turn("이건 카톡 캡처예요", pending)).action, { type: "attach", turnId: "s1" });
  });
  it("reports on an attached file according to what was compared", () => {
    const statement = { turnId: "s1", text: "어제 김민수가 이서연에게 30만 원을 송금했어요." };
    const matched = attachmentTurn({ fileName: "이체내역.txt", referenceDate: DATE, statement, outcome: { status: "supports", quote: materialText, notes: ["인물 일치", "금액 일치"] } });
    assert.ok(matched.answer.includes("‘이체내역.txt’") && matched.answer.includes("‘김민수가 이서연에게 30만원을 송금했다’ · 인물 일치 · 금액 일치"));
    assert.equal(matched.ask?.type, "detail");
    const differing = attachmentTurn({ fileName: "이체내역.txt", referenceDate: DATE, statement, outcome: { status: "conflict", quote: materialText, notes: ["금액 다름: 자료에는 50만원"] } });
    assert.ok(/다른 부분|달라/.test(differing.answer) && differing.answer.includes("금액 다름"));
    const unread = attachmentTurn({ fileName: "통화녹음.m4a", referenceDate: DATE, statement, unread: true });
    assert.ok(/글로 옮기/.test(unread.answer));
    const stored = attachmentTurn({ fileName: "사진.jpg", referenceDate: DATE });
    assert.ok(/보관/.test(stored.answer));
    assert.equal(stored.ask, undefined);
  });
});

describe("requests, rests and corrections in the conversation", () => {
  const NEW_YEAR = "2027-01-01";
  const turn = (message: string, pending: Pending | null = null, extra: Partial<Parameters<typeof interviewTurn>[0]> = {}) =>
    interviewTurn({ message, referenceDate: NEW_YEAR, turnId: "r" + message.length, pending, ...extra });
  const statement = { turnId: "s1", text: "어제 회사 주차장에서 김민수가 저를 밀쳤어요." };
  const asking = (topic: string): Pending => ({ type: "detail", topic, ...statement });
  const records = [
    { quote: "어제 회사 주차장에서 김민수가 저를 밀쳤어요.", datetime: "2026-12-31T00:00:00+09:00", textOnly: true, supports: [] },
    { quote: "김민수가 저에게 30만 원을 빌려 갔어요.", datetime: null, textOnly: true, supports: [] },
    { quote: "11월 12일에 김민수가 욕을 했어요.", datetime: "2026-11-12T00:00:00+09:00", textOnly: true, supports: [] },
  ];

  it("pauses at once when the user wants to rest and keeps the open question", async () => {
    for (const message of ["잠시 쉬고 싶습니다.", "좀 쉴게요", "그만할게요", "오늘은 여기까지만 할게요", "그만"]) {
      const reply = await turn(message, asking("시점"));
      assert.deepEqual(reply.action, { type: "pause" }, message);
      assert.deepEqual(reply.ask, asking("시점"), message);
      assert.ok(reply.answer.includes("저장되어 있어요"), message);
    }
    // A statement about someone else who stopped is not a wish to rest.
    assert.equal((await turn("김민수가 그만하라고 했는데도 박지훈이 저를 밀쳤어요.")).action, undefined);
  });

  it("answers a request for the result from filed records only and points to the result screens", async () => {
    for (const message of ["지금까지의 일을 정리해 주세요", "결과 보여줘", "정리해줘", "타임라인 보여줘", "이거 어디서 봄?"]) {
      const reply = await turn(message, null, { records, unrecorded: 2 });
      assert.equal(reply.action, undefined, message);
      assert.equal(reply.inspection.candidates.length, 0, message);
      assert.deepEqual(reply.links?.map((link) => link.view), ["timeline", "report"], message);
      assert.ok(reply.answer.includes("타임라인에 기록한 3개"), message);
      assert.ok(reply.answer.includes("아직 기록 전인 문장 2개는 넣지 않았어요"), message);
    }
    const summary = recordedSummary(records);
    assert.ok(summary.indexOf("2026년 11월 12일") < summary.indexOf("2026년 12월 31일"), "in order of time");
    assert.equal(summary.split("빌려 갔어요").length, 2, "each record once");
    // With nothing filed it says so and offers no screen to open.
    const none = await turn("결과 보여줘", null, { records: [] });
    assert.ok(none.answer.includes("아직 타임라인에 기록한 내용이 없어요"));
    assert.equal(none.links, undefined);
    // The open question stays open, and a request is never stored as its answer.
    const during = await turn("정리해줘", asking("장소"), { records });
    assert.deepEqual(during.ask, asking("장소"));
    assert.equal(during.action, undefined);
    // Someone else's request is a statement.
    const told = await turn("김민수가 서류를 정리해 달라고 했어요.");
    assert.equal(told.links, undefined);
  });

  it("explains the app's own words by rule", async () => {
    const timeline = await turn("타임라인이 무엇인지 알려 주십시오.");
    assert.ok(timeline.answer.includes("날짜순"));
    assert.deepEqual(timeline.links, [{ label: "타임라인 보기", view: "timeline" }]);
    const password = await turn("암호를 잊어버리면 어떻게 됩니까?");
    assert.ok(password.answer.includes("되찾을 방법이 없고"));
    assert.equal(password.ask, undefined);
    assert.equal(password.inspection.candidates.length, 0);
    assert.equal(appHelp("김민수가 제 암호를 잊어버렸다고 했어요."), null);
    assert.equal(appHelp("타임라인에 기록해 주세요"), null);
  });

  it("starts a new record for a new statement instead of taking it as the answer", async () => {
    for (const [message, topic] of [
      ["오늘은 박지훈이 제 가방을 던졌어요", "시점"], ["그리고 김민수가 저한테 욕했어요", "장소"], ["다음 날 김민수가 또 밀쳤어요", "알게 된 경위"],
    ] as const) {
      const reply = await turn(message, asking(topic));
      assert.equal(reply.action, undefined, message);
      assert.equal(reply.ask?.type, "record", message);
      assert.equal(reply.ask?.text, message, message);
    }
    // Answers that repeat the event, or tell how the speaker knows, stay answers.
    const when = await turn("어제 김민수가 밀쳤을 때요", asking("시점"));
    assert.deepEqual(when.action, { type: "detail", turnId: "s1", datetime: "2026-12-31T00:00:00+09:00", approximate: true });
    assert.deepEqual((await turn("회사 주차장에서요", asking("장소"))).action, { type: "detail", turnId: "s1", location: "회사 주차장" });
    assert.deepEqual((await turn("제가 직접 겪었어요", asking("알게 된 경위"))).action, { type: "detail", turnId: "s1", basis: "직접 경험" });
    assert.deepEqual((await turn("저는 친구한테 들었어요", asking("알게 된 경위"))).action, { type: "detail", turnId: "s1", basis: "전해 들음" });
    assert.deepEqual((await turn("김민수가 직접 말해 줬어요", asking("알게 된 경위"))).action, { type: "detail", turnId: "s1", basis: "전해 들음" });
    // With no question open, how the speaker knows goes onto the record just filed and is not a record itself.
    const late = await turn("제가 직접 겪었어요", null, { lastRecorded: statement });
    assert.deepEqual(late.action, { type: "detail", turnId: "s1", basis: "직접 경험" });
    assert.equal(late.ask, undefined);
    assert.equal(late.inspection.candidates.length, 0);
    assert.ok(late.answer.includes("‘어제 회사 주차장에서 김민수가 저를 밀쳤어요’ 기록에"), late.answer);
    assert.deepEqual((await turn("친구한테 들었어요", null, { lastRecorded: statement })).action, { type: "detail", turnId: "s1", basis: "전해 들음" });
    const alone = await turn("제가 직접 겪었어요");
    assert.equal(alone.action, undefined);
    assert.equal(alone.ask, undefined);
    // An event told the same way is still an event.
    for (const message of ["저도 직접 맞았어요", "김민수가 직접 말해 줬어요", "김민수가 저를 직접 밀쳤어요"]) {
      const other = await turn(message, null, { lastRecorded: statement });
      assert.notEqual(other.action?.type, "detail", message);
    }
    // A skip word moves on without writing anything.
    for (const message of ["몰라", "패스", "기억 안 남"]) {
      const skipped = await turn(message, asking("장소"));
      assert.equal(skipped.action, undefined, message);
      assert.equal(skipped.ask?.type === "detail" && skipped.ask.topic, "알게 된 경위", message);
    }
    assert.equal(readDetail("장소", "정리해줘", NEW_YEAR), null);
    assert.equal(readDetail("장소", "알려줘", NEW_YEAR), null);
  });

  it("puts a corrected time on the record it corrects", async () => {
    const evidence: Pending = { type: "evidence", ...statement };
    const fixed = await turn("어제가 아니라 그저께였어요", evidence);
    // The day taken back goes with the new one, so only the record on that day changes.
    const moved = { type: "detail", turnId: "s1", datetime: "2026-12-30T00:00:00+09:00", approximate: true, replaces: "2026-12-31" };
    assert.deepEqual(fixed.action, moved);
    assert.deepEqual(fixed.ask, evidence, "the open question stays open");
    const later = await turn("아, 어제가 아니라 그저께였어요", null, { lastRecorded: statement });
    assert.deepEqual(later.action, moved);
    // Before filing, the correction is kept with the question and filed with the answer.
    const dated = { turnId: "s2", text: "11월 12일에 김민수가 저한테 욕을 했어요." };
    const unfiled = await turn("아니요, 12일이 아니라 13일이었어요", { type: "record", ...dated });
    assert.equal(unfiled.action, undefined, "nothing is filed before the user agrees");
    assert.deepEqual(unfiled.ask, { type: "record", ...dated, datetime: "2026-11-13T00:00:00+09:00", approximate: true, replaces: "2026-11-12" });
    const agreed = await turn("네, 기록해 주세요", unfiled.ask);
    assert.deepEqual(agreed.action, { type: "record", turnId: "s2", datetime: "2026-11-13T00:00:00+09:00", approximate: true, replaces: "2026-11-12" });
    // "No" followed by the day it was is a correction too; "no" followed by anything else declines.
    const plainNo = await turn("아니요, 13일이었어요", { type: "record", ...dated });
    assert.deepEqual(plainNo.ask, unfiled.ask);
    // A plain no still declines.
    assert.equal(replyAct("아니요, 넘어갈게요"), "deny");
    assert.equal(replyAct("아니요, 12일이 아니라 13일이었어요"), "other");
    // A day alone is read against the date the record holds now, not only against the statement's words.
    const undated = { turnId: "s4", text: "김민수가 저를 밀쳤어요." };
    const held = [{ quote: undated.text, datetime: "2026-12-12T00:00:00+09:00", turnId: "s4", textOnly: true, supports: [] }];
    const again = await turn("12일이 아니라 13일이었어요", null, { lastRecorded: undated, records: held });
    assert.deepEqual(again.action, { type: "detail", turnId: "s4", datetime: "2026-12-13T00:00:00+09:00", approximate: true, replaces: "2026-12-12" });
    // A day the record does not hold is not changed on a guess, also when the message holds one record.
    const filedOnce = [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }];
    const other = await turn("12일이 아니라 13일이었어요", null, { lastRecorded: statement, records: filedOnce });
    assert.equal(other.action, undefined);
    assert.ok(other.answer.includes("고치지 않았어요") && other.answer.includes("2026년 12월 31일"), other.answer);
    // A lone day is read in the month of the record, and "어제" as the day before the statement was written.
    const made = { turnId: "o1", text: "오늘 김민수가 저를 밀쳤어요." };
    const written = [{ quote: made.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "o1", textOnly: true, supports: [] }];
    const dayAfter = await turn("31일이 아니라 30일이었어요", null, { lastRecorded: { ...made, date: "2026-12-31" }, records: written });
    assert.deepEqual(dayAfter.action, { type: "detail", turnId: "o1", datetime: "2026-12-30T00:00:00+09:00", approximate: true, replaces: "2026-12-31" });
    const hour = await turn("그날 말고 12월 3일 저녁 7시였어요", null, { lastRecorded: statement, records: filedOnce });
    assert.equal(hour.action?.type === "detail" && hour.action.datetime, "2026-12-03T19:00:00+09:00");
  });

  it("corrects the record filed last when it holds the day taken back and the statement under discussion does not", async () => {
    const umbrella = { turnId: "s2", text: "오늘은 이서연이 제 우산을 부러뜨렸어요." };
    const extra = {
      statementDate: "2027-01-01", referenceDate: "2027-01-01",
      lastRecorded: { turnId: "s1", text: "어제 김민수가 저를 밀쳤어요.", date: "2027-01-01" },
      records: [
        { quote: "어제 김민수가 저를 밀쳤어요.", datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] },
        { quote: umbrella.text, datetime: "2027-01-01T00:00:00+09:00", turnId: "s2", textOnly: true, supports: [] },
      ],
    };
    const open: Pending = { type: "detail", topic: "알게 된 경위", ...umbrella };
    const moved = await turn("어제가 아니라 그저께였어요", open, extra);
    assert.deepEqual(moved.action, { type: "detail", turnId: "s1", datetime: "2026-12-30T00:00:00+09:00", approximate: true, replaces: "2026-12-31" });
    assert.deepEqual(moved.ask, open, "the open question stays open");
    assert.ok(moved.answer.includes("‘어제 김민수가 저를 밀쳤어요’ 기록의 날짜를 고쳤어요"), moved.answer);
    // The same while a statement that is not filed yet is being confirmed.
    const offered: Pending = { type: "record", turnId: "s3", text: "오늘은 박지훈이 제 가방을 던졌어요." };
    const aside = await turn("어제가 아니라 그저께였어요", offered, extra);
    assert.deepEqual(aside.action, { type: "detail", turnId: "s1", datetime: "2026-12-30T00:00:00+09:00", approximate: true, replaces: "2026-12-31" });
    assert.deepEqual(aside.ask, offered);
    // A correction that names no wrong day, or one neither statement holds, changes nothing elsewhere.
    for (const message of ["아니요, 그저께였어요", "12월 20일이 아니라 12월 21일이었어요"]) {
      const kept = await turn(message, open, extra);
      assert.ok(!(kept.action?.type === "detail" && kept.action.turnId === "s1"), message + " → " + JSON.stringify(kept.action));
    }
    const refused = await turn("12월 20일이 아니라 12월 21일이었어요", open, extra);
    assert.equal(refused.action, undefined);
    assert.ok(refused.answer.includes("‘오늘은 이서연이 제 우산을 부러뜨렸어요’의 기록 가운데") && refused.answer.includes("2027년 1월 1일"), refused.answer);
    // A caller that does not say which records the last statement holds gets nothing changed there.
    const blind = await turn("어제가 아니라 그저께였어요", open, { ...extra, records: extra.records.slice(1) });
    assert.equal(blind.action, undefined);
    // A statement on offer that holds no date does not take a day named as wrong for itself either.
    const undated: Pending = { type: "record", turnId: "s4", text: "박지훈이 제 가방을 던졌어요." };
    for (const message of ["아, 어제가 아니라 그저께였어요", "31일이 아니라 30일이었어요"]) {
      const fixed = await turn(message, undated, extra);
      assert.deepEqual(fixed.action, { type: "detail", turnId: "s1", datetime: "2026-12-30T00:00:00+09:00", approximate: true, replaces: "2026-12-31" }, message);
      assert.deepEqual(fixed.ask, undated, message);
    }
    // With no day named as wrong, the day given is for the statement on offer.
    const given = await turn("아니요, 그저께였어요", undated, extra);
    assert.equal(given.action, undefined);
    assert.equal(given.ask?.type === "record" && given.ask.datetime, "2026-12-30T00:00:00+09:00");
  });

  it("reads a correction begun or closed in other words, and asks again when it cannot read one", async () => {
    const said = { turnId: "s9", text: "11월 12일에 김민수가 저를 밀쳤어요." };
    const extra = { lastRecorded: said, records: [{ quote: said.text, datetime: "2026-11-12T00:00:00+09:00", turnId: "s9", textOnly: true, supports: [] }] };
    for (const message of [
      "사실은 12일이 아니라 13일이었어요", "네, 12일이 아니라 13일이었어요", "근데 12일이 아니라 13일이었어요", "아 맞다, 12일이 아니라 13일이었어요",
      "죄송해요, 12일이 아니라 13일이었어요", "다시 생각해 보니 12일이 아니라 13일이었어요", "12일이 아니라 13일이었던 것 같아요", "11월 12일이 아니라 11월 13일에 그랬어요",
      "12일이 아니라 13일이었던 걸로 기억해요", "12일이 아니에요 13일이에요", "날짜가 틀렸어요 13일이에요", "그게 아니라 13일이었던 걸로 기억해요",
    ]) {
      const fixed = await turn(message, null, extra);
      assert.deepEqual(fixed.action, { type: "detail", turnId: "s9", datetime: "2026-11-13T00:00:00+09:00", approximate: true, replaces: "2026-11-12" }, message);
    }
    // So does a day counted back from today.
    const YESTERDAY = { lastRecorded: { ...statement, date: NEW_YEAR }, records: [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }] };
    for (const [message, day] of [["어제가 아니라 이틀 전이었어요", "2026-12-30"], ["어제 말고 사흘 전이요", "2026-12-29"], ["어제가 아니라 일주일 전이었어요", "2026-12-25"]] as const)
      assert.deepEqual((await turn(message, null, YESTERDAY)).action, { type: "detail", turnId: "s1", datetime: `${day}T00:00:00+09:00`, approximate: true, replaces: "2026-12-31" }, message);
    // A yes with a day is not a correction.
    assert.equal((await turn("네, 13일이에요", null, extra)).action, undefined);
    // A correction in a wording that is not read is asked again: it is not a record of its own.
    for (const open of [null, { type: "record", turnId: "s3", text: "박지훈이 제 가방을 던졌어요." }, asking("시점")] as Array<Pending | null>) {
      const unread = await turn("12일이 아니라 다음 날이었어요", open, extra);
      assert.equal(unread.action, undefined);
      assert.deepEqual(unread.ask ?? null, open);
      assert.equal(unread.inspection.candidates.length, 0);
      assert.ok(unread.answer.includes("정확히 읽지 못했어요"), unread.answer);
    }
    // A day alone for a record that holds no date has no month to go by.
    const bare = { turnId: "s8", text: "12일에 김민수가 저를 밀쳤어요." };
    const noMonth = await turn("12일이 아니라 13일이었어요", null, { lastRecorded: bare, records: [{ quote: bare.text, datetime: null, turnId: "s8", textOnly: true, supports: [] }] });
    assert.equal(noMonth.action, undefined);
    assert.equal(noMonth.ask, undefined);
    assert.ok(noMonth.answer.includes("달과 날을 함께"), noMonth.answer);
    // A statement that sets its own day right while telling what happened is a statement.
    assert.equal((await turn("12일이 아니라 13일에 박지훈이 저를 때렸어요", null, extra)).ask?.type, "record");
    // Before filing, a second correction of the same day takes the place of the first.
    const first = await turn("12일이 아니라 13일이었어요", { type: "record", ...said });
    assert.equal(first.ask?.type === "record" && first.ask.datetime, "2026-11-13T00:00:00+09:00");
    const second = await turn("13일이 아니라 14일이었어요", first.ask);
    assert.deepEqual(second.ask, { type: "record", ...said, datetime: "2026-11-14T00:00:00+09:00", approximate: true, replaces: "2026-11-12" });
    assert.deepEqual((await turn("네, 기록해 주세요", second.ask)).action, { type: "record", turnId: "s9", datetime: "2026-11-14T00:00:00+09:00", approximate: true, replaces: "2026-11-12" });
  });

  it("takes only a message worded as a correction as one", async () => {
    const filedOnce = [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }];
    // What goes on from the statement, or sets something other than a day right, is a statement of its own.
    for (const message of [
      "그뿐만 아니라 오늘도 집 앞에 서 있었어요.", "신고하지 말고 내일까지 돈을 보내라고 했어요.", "하루가 아니라 3일 동안 연락이 없었어요", "한 번이 아니라 어제도 찾아왔어요.",
    ]) {
      const reply = await turn(message, null, { lastRecorded: statement, records: filedOnce });
      assert.equal(reply.action, undefined, message);
      assert.equal(reply.ask?.type, "record", message);
      assert.equal(reply.ask?.text, message, message);
    }
    // A place set right is not a time: the place goes onto the record, and its day stays as it is.
    assert.deepEqual((await turn("회사 말고 어제 갔던 카페 앞에서요", asking("장소"), { records: filedOnce })).action, { type: "detail", turnId: "s1", location: "어제 갔던 카페 앞" });
  });

  it("answers someone who may be in danger before any rule for requests or corrections", async () => {
    const filedOnce = [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }];
    for (const message of [
      "힘든 정도가 아니라 오늘 당장 죽고 싶어요", "검사 결과를 확인하고 나니 죽고 싶어요", "비밀번호를 까먹었어요 어떻게 해요 그냥 죽고 싶어요",
    ]) {
      const reply = await turn(message, null, { lastRecorded: statement, records: filedOnce });
      assert.ok(reply.answer.includes("109") && reply.answer.includes("112"), message + " → " + reply.answer);
      assert.equal(reply.action, undefined, message);
      assert.equal(reply.links, undefined, message);
    }
    // Also when the message is worded as a request or holds a question.
    for (const message of [
      "그거 지워 주세요 그냥 죽고 싶어요", "죽고 싶은데 암호를 잊으면 어떻게 돼요?", "죽고 싶어요. 타임라인은 어디서 봐요?", "죽고 싶어요. 관계도가 뭐예요?",
    ]) {
      const reply = await turn(message, null, { lastRecorded: statement, records: filedOnce });
      assert.ok(reply.answer.includes("109") && reply.answer.includes("112"), message + " → " + reply.answer);
      assert.equal(reply.action, undefined, message);
      assert.equal(reply.model, "상담 진행 안내", message);
    }
    // And when it begins like an answer to what was asked: nothing is filed, turned down or written.
    const offered: Pending = { type: "record", turnId: "s3", text: "박지훈이 제 가방을 던졌어요." };
    for (const [message, open] of [
      ["아니요, 그냥 죽고 싶어요", offered], ["네 그냥 죽고 싶어요", offered], ["없어요 그냥 사라지고 싶어요", { type: "evidence", ...statement }], ["어제요 죽고 싶었어요", asking("시점")],
    ] as Array<[string, Pending]>) {
      const reply = await turn(message, open, { lastRecorded: statement, records: filedOnce });
      assert.ok(reply.answer.includes("109"), message + " → " + reply.answer);
      assert.equal(reply.action, undefined, message);
      assert.deepEqual(reply.ask, open, message);
    }
    // What someone else said or did is a statement, whatever is being asked at the moment.
    for (const told of ["김민수가 저를 밀치면서 죽고 싶냐고 했어요.", "김민수가 저한테 자살하라고 했어요."])
      for (const open of [null, offered, asking("장소")]) {
        const reply = await turn(told, open, { lastRecorded: statement, records: filedOnce });
        assert.ok(!reply.answer.includes("109"), told + " → " + reply.answer);
        assert.equal(reply.ask?.type, "record", told);
        assert.equal(reply.ask?.text, told, told);
      }
    for (const told of [
      "김민수가 죽고 싶다고 했어요.", "김민수가 죽고 싶으면 덤비라고 했어요.", "김민수가 저한테 죽고 싶냐는 문자를 보냈어요.", "김민수가 저한테 죽고 싶지 않으면 돈을 가져오라고 했어요.",
      "김민수가 죽고 싶대요.", "김민수가 저한테 죽고 싶냐며 밀쳤어요.", "김민수가 죽고 싶어 해요.", "김민수가 저한테 목숨을 끊으라고 했어요.", "김민수가 저한테 살기 싫냐고 소리쳤어요.",
    ]) {
      const reply = await turn(told);
      assert.ok(!reply.answer.includes("109"), told + " → " + reply.answer);
      assert.equal(reply.ask?.type, "record", told);
    }
  });

  it("does not take the speaker's own wish to die for part of what someone else did", async () => {
    const offered: Pending = { type: "record", turnId: "s3", text: "박지훈이 제 가방을 던졌어요." };
    // Beside another sentence, after a reason, after someone else's words, as a thought, or told to a third person:
    // the wish is the speaker's own, and the reply is where to turn, not an offer to file.
    for (const message of [
      "김민수가 저를 밀쳤어요. 저는 죽고 싶어요.", "김민수가 저를 밀쳤어요. 너무 힘들어서 살고 싶지 않아요.", "김민수가 저를 밀쳤어요\n죽고 싶어요",
      "김민수가 저를 때려서 죽고 싶어요.", "사장이 월급을 안 줘서 사라지고 싶어요.", "김민수가 저를 괴롭혀서 살기 싫어요.", "박지훈이 제 돈을 안 갚아서 죽고싶어요",
      "김민수가 저를 때려서 죽고 싶을 정도로 힘들어요.", "김민수가 욕을 해서 죽어 버리고 싶었어요.",
      "김민수가 저한테 자살하라고 했어요. 저도 죽고 싶어요.", "김민수가 죽고 싶다고 해서 저도 죽고 싶어요.",
      "김민수가 괴롭혀서 죽고 싶다는 생각까지 했어요.", "김민수가 저를 때려서 죽고 싶다고 생각했어요.", "김민수가 저를 때려서 저는 엄마한테 죽고 싶다고 했어요.",
      "김민수가 저를 밀쳤어요. 저는 죽고 싶어요. 어떻게 해야 하나요?",
    ])
      for (const open of [null, offered, asking("시점")]) {
        const reply = await turn(message, open);
        assert.ok(reply.answer.includes("109") && reply.answer.includes("112"), message + " → " + reply.answer);
        assert.equal(reply.action, undefined, message);
        assert.deepEqual(reply.ask ?? null, open, message);
        assert.equal(reply.inspection.candidates.length, 0, message);
        assert.equal(reply.model, "상담 진행 안내", message);
      }
  });

  it("answers what a message asks and offers what it tells as a record", async () => {
    const TOLD = "어제 김민수가 저를 또 밀쳤어요.";
    const BOTH = `타임라인이 뭐예요? ${TOLD}`;
    // A word of the app is answered by rule; what was told is offered in the same reply, under the answer.
    const both = await turn(BOTH);
    assert.ok(both.answer.startsWith("타임라인은 기록한 일을 날짜순으로 모아 보는 화면이에요."), both.answer);
    assert.ok(/\n\n‘어제 김민수가 저를 또 밀쳤어요’/.test(both.answer), both.answer);
    assert.equal(both.intent, "진술");
    // The question left open names the message as it was written, so the screen can tell it is still there;
    // only the sentence that tells is a sentence to file.
    assert.deepEqual(both.ask, { type: "record", turnId: both.ask!.turnId, text: BOTH });
    assert.deepEqual(both.inspection.candidates.map((c) => c.quote), [TOLD]);
    assert.deepEqual(both.inspection.relations?.map((r) => r.candidateId), [both.inspection.candidates[0].id]);
    assert.deepEqual(both.suggestions, ["네, 기록해 주세요", "아니요, 넘어갈게요"]);
    assert.equal(both.links?.length, 1);
    // "네" then files it, and the questions that follow are about what was told.
    const filed = await turn("네, 기록해 주세요", both.ask);
    assert.deepEqual(filed.action, { type: "record", turnId: both.ask!.turnId });
    assert.deepEqual(filed.ask, { type: "evidence", turnId: both.ask!.turnId, text: BOTH });
    // The question may come last, and a legal one gets the checklist it gets on its own.
    const legal = await turn("어제 김민수가 저를 밀쳤어요. 신고할 수 있나요?");
    assert.ok(legal.answer.includes("법적 책임을 단정할 수 없습니다"), legal.answer);
    assert.deepEqual(legal.inspection.candidates.map((c) => c.quote), ["어제 김민수가 저를 밀쳤어요."]);
    // Every sentence that tells is kept; the one that asks is not a sentence to file.
    const two = await turn("어제 김민수가 저를 밀쳤어요. 그저께는 박지훈이 제 가방을 던졌어요. 관계도가 뭐예요?");
    assert.deepEqual(two.inspection.candidates.map((c) => c.quote), ["어제 김민수가 저를 밀쳤어요.", "그저께는 박지훈이 제 가방을 던졌어요."]);
    assert.ok(two.answer.includes("관계도는") && two.answer.includes("모두 2개예요"), two.answer);
    // Whether or not an answer is found, the reply never asks for the sentence that was just written,
    // with or without a question mark.
    for (const message of [
      "김민수가 저를 밀쳤어요. 이거 어떻게 하면 좋을까요?", "김민수가 저를 밀쳤어요. 이거 어떻게 하면 좋을까요", "사장이 월급을 안 줬어요. 어디에 도움을 청해야 하나요?",
      "사장이 월급을 안 줬어요. 어디에 도움을 청해야 하나요", "김민수가 저한테 욕을 했어요. 녹음해도 되나요?", "이서연이 제 돈을 안 갚아요. 어떡하죠?",
    ]) {
      const reply = await turn(message);
      assert.deepEqual(reply.ask, { type: "record", turnId: reply.ask!.turnId, text: message }, message + " → " + reply.answer);
      assert.equal(reply.inspection.candidates.length, 1, message);
      assert.ok(!/[?？]|나요$|까요$/.test(reply.inspection.candidates[0].quote), message);
      assert.ok(!reply.answer.includes("한 문장으로 적어 주시면"), message + " → " + reply.answer);
    }
    // A question asked outright that finds no answer is said to have found none; without a question mark
    // nothing is claimed about what was asked.
    const unanswered = await turn("사장이 월급을 안 줬어요. 어디에 도움을 청해야 하나요?");
    assert.ok(unanswered.answer.includes("물어보신 것에는 제가 답을 찾지 못했어요.\n\n‘사장이 월급을 안 줬어요’"), unanswered.answer);
    assert.ok(!(await turn("사장이 월급을 안 줬어요. 어디에 도움을 청해야 하나요")).answer.includes("답을 찾지 못했어요"));
    assert.ok(!legal.answer.includes("답을 찾지 못했어요") && !both.answer.includes("답을 찾지 못했어요"));
    // While another statement is offered or a detail is asked, it is a new statement like any other.
    for (const open of [{ type: "record", turnId: "s3", text: "박지훈이 제 가방을 던졌어요." }, asking("장소")] as Pending[]) {
      const message = "박지훈이 제 의자를 걷어찼어요. 이거 신고할 수 있나요?";
      const reply = await turn(message, open);
      assert.equal(reply.action, undefined);
      assert.deepEqual(reply.ask, { type: "record", turnId: reply.ask!.turnId, text: message });
      assert.deepEqual(reply.inspection.candidates.map((c) => c.quote), ["박지훈이 제 의자를 걷어찼어요."]);
    }
    // A question that holds the event itself, or comes with no event, stays a question: nothing is offered.
    for (const message of [
      "김민수가 저를 밀쳤는데 신고할 수 있나요?", "김민수가 왜 저를 밀쳤을까요?", "박지훈이 저를 때려도 되나요? 너무 궁금해요.",
      "박지훈이 저를 때려도 되나요. 너무 궁금해요", "너무 힘들어요. 어떻게 해야 하나요?", "타임라인이 뭐예요?",
    ]) {
      const reply = await turn(message);
      assert.equal(reply.ask, undefined, message);
      assert.equal(reply.inspection.candidates.length, 0, message);
    }
  });

  it("reads a statement written beside a question without the question, whenever it is read again", async () => {
    // The question's own date is not the statement's: the time is still asked after the record is filed.
    const DATED = "김민수가 저를 밀쳤어요. 12월 3일에 신고해도 되나요?";
    const offered = await turn(DATED);
    assert.deepEqual(offered.inspection.candidates.map((c) => c.quote), ["김민수가 저를 밀쳤어요."]);
    const filed = await turn("네, 기록해 주세요", offered.ask);
    assert.deepEqual(filed.ask, { type: "evidence", turnId: offered.ask!.turnId, text: DATED });
    const none = await turn("지금은 없어요", filed.ask);
    assert.deepEqual(none.ask, { type: "detail", topic: "시점", turnId: offered.ask!.turnId, text: DATED });
    // The same after a file is attached to it.
    const attached = attachmentTurn({ fileName: "사진.jpg", referenceDate: NEW_YEAR, statement: { turnId: "t1", text: DATED }, unread: true, covered: [] });
    assert.equal(attached.ask?.type === "detail" && attached.ask.topic, "시점");
    // A question about someone else's act is not a second sentence to file.
    const other = await turn("김민수가 저를 밀쳤어요. 박지훈이 저를 때려도 되나요?");
    assert.deepEqual(other.inspection.candidates.map((c) => c.quote), ["김민수가 저를 밀쳤어요."]);
    assert.ok(!other.answer.includes("모두 2개"), other.answer);
    // It is named by what it tells when its record is taken back, corrected or given a source.
    const BOTH = "타임라인이 뭐예요? 어제 김민수가 저를 또 밀쳤어요.";
    const last = { lastRecorded: { turnId: "t3", text: BOTH }, records: [{ quote: "어제 김민수가 저를 또 밀쳤어요.", datetime: "2026-12-31T00:00:00+09:00", turnId: "t3", textOnly: true, supports: [] }] };
    const again = await turn(BOTH);
    const taken = await turn("방금 기록 취소해 주세요", again.ask, last);
    assert.deepEqual(taken.action, { type: "unrecord", turnId: "t3" });
    assert.ok(taken.answer.includes("‘어제 김민수가 저를 또 밀쳤어요’ 기록을 타임라인에서 뺐어요."), taken.answer);
    assert.ok(taken.answer.includes("방금 적으신 ‘어제 김민수가 저를 또 밀쳤어요’ 내용은") && !taken.answer.includes("타임라인이 뭐예요"), taken.answer);
    assert.ok((await turn("제가 직접 겪었어요", null, last)).answer.startsWith("‘어제 김민수가 저를 또 밀쳤어요’ 기록에"));
    // A day set right before it is filed is held for the sentence that tells, by the day that sentence says.
    const held = await turn("아니요, 그저께였어요", again.ask);
    assert.deepEqual(held.ask, { ...again.ask!, datetime: "2026-12-30T00:00:00+09:00", approximate: true, replaces: "2026-12-31" });
    const ASKS_WITH_DAY = "12월 3일에 김민수가 저를 밀쳤어요. 12월 5일에 신고해도 되나요?";
    const fixed = await turn("12월 3일이 아니라 12월 4일이었어요", { type: "record", turnId: "q1", text: ASKS_WITH_DAY });
    assert.equal(fixed.ask?.type === "record" && fixed.ask.replaces, "2026-12-03");
    assert.equal(fixed.ask?.type === "record" && fixed.ask.datetime, "2026-12-04T00:00:00+09:00");
  });

  it("takes a request for the result or for help only when the whole message is one", async () => {
    const filedOnce = [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }];
    // Statements and questions that only hold the words.
    for (const message of [
      "병원에서 검사 결과를 보여주지 않았어요.", "경찰서에서 수사 결과를 확인하고 왔어요.", "전 남자친구가 제 인스타 비밀번호를 재설정해서 들어갈 수 있게 해놨어요.",
      "저랑 어떤 관계도 없는 사람이 계속 연락해요.", "진단서는 어디서 확인하나요?",
    ]) {
      const reply = await turn(message, null, { lastRecorded: statement, records: filedOnce });
      assert.equal(reply.links, undefined, message);
      assert.ok(!reply.answer.includes("정리했어요") && reply.model !== "앱 안내", message + " → " + reply.answer);
    }
    // "네, 정리해 주세요" to the question whether to file is a yes.
    const yes = await turn("네, 정리해 주세요", { type: "record", turnId: "s9", text: "12월 12일에 김민수가 저를 밀쳤어요." }, { records: filedOnce });
    assert.deepEqual(yes.action, { type: "record", turnId: "s9" });
    for (const message of ["타임라인은 어디서 봐요?", "지금까지 적은 거 보여주세요"])
      assert.deepEqual((await turn(message, null, { records: filedOnce })).links?.map((link) => link.view), ["timeline", "report"], message);
    for (const message of ["지금까지 정리해 줘", "지금까지 정리해줘", "지금까지 정리해 주세요", "여태까지 정리 좀 해 주세요"])
      assert.deepEqual((await turn(message, null, { records: filedOnce })).links?.map((link) => link.view), ["timeline", "report"], message);
    for (const message of ["기록 볼게요", "보고서 확인할게요"])
      assert.deepEqual((await turn(message, null, { records: filedOnce })).links?.map((link) => link.view), ["timeline", "report"], message);
    // "볼래요" and "확인할게요" ask for the result only when they name it.
    for (const message of ["볼래요", "확인할게요"]) assert.equal((await turn(message, { type: "record", turnId: "s9", text: "12월 12일에 김민수가 저를 밀쳤어요." }, { records: filedOnce })).links, undefined, message);
    assert.equal((await turn("관계도가 뭐예요?")).model, "앱 안내");
    assert.ok((await turn("비번 까먹으면 어떡해요?")).answer.includes("되찾을 방법이 없고"));
    // A message that goes on to tell what happened is a statement, whatever app word it opens with.
    for (const message of [
      "제 비밀번호를 찾아내서 김민수가 제 계좌에서 돈을 어디론가 보냈어요.", "관계도가 뭔지 김민수가 저한테 물어봤어요.",
      "타임라인이 뭔지 모르겠지만 어제 김민수가 저를 또 밀쳤어요.", "타임라인이 뭔지 모르겠지만 어제 회사에서 넘어졌어요.",
    ]) {
      const reply = await turn(message, null, { records: filedOnce });
      assert.notEqual(reply.model, "앱 안내", message);
      assert.equal(reply.ask?.type, "record", message + " → " + reply.answer);
    }
    // A question with a statement beside it is not answered from the app's help either.
    assert.equal(appHelp("타임라인이 뭐예요? 어제 김민수가 저를 또 밀쳤어요."), null);
    assert.ok(appHelp("타임라인이 뭔지 알려 주세요") && appHelp("암호를 잊어버리면 어떻게 돼요?") && appHelp("관계도가 뭔지 모르겠어요"));
    // A record the timeline screen stored in UTC is listed on its day in Korea.
    assert.equal(calendarDay("2026-12-30T15:00:00.000Z"), "2026-12-31");
    assert.equal(calendarDay(null), null);
    // The timeline's date-and-time field shows and takes a record's own clock time, on any device.
    assert.equal(clockTime("2026-12-30T20:00:00+09:00"), "2026-12-30T20:00");
    assert.equal(clockTime("2026-12-30T11:00:00.000Z"), "2026-12-30T20:00");
    assert.equal(clockTime("1955-05-05T00:00:00+09:00"), "1955-05-05T00:00");
    assert.equal(clockTime(null), "");
    assert.equal(fromClockTime("2026-12-30T20:00"), "2026-12-30T11:00:00.000Z");
    assert.equal(fromClockTime("2026-12-30T20:00:30"), "2026-12-30T11:00:30.000Z");
    assert.equal(calendarDay(fromClockTime("1955-05-05T00:00")), "1955-05-05");
    assert.equal(clockTime(fromClockTime("1988-07-01T23:30")), "1988-07-01T23:30");
    assert.equal(fromClockTime("어제"), null);
    assert.equal(fromClockTime(""), null);
    // Days before 1961 and the summers of 1987–88, when the Seoul zone was not at +09:00, stay on their day.
    for (const day of ["1905-01-01", "1955-05-05", "1958-03-10", "1988-07-01"]) {
      assert.equal(calendarDay(day + "T00:00:00+09:00"), day);
      const [y, m, d] = day.split("-").map(Number);
      assert.ok(recordedSummary([{ quote: "김민수가 저를 밀쳤어요.", datetime: day + "T00:00:00+09:00", textOnly: true, supports: [] }]).includes(`${y}년 ${m}월 ${d}일`), day);
      assert.equal(timeLabel({ datetime: day + "T00:00:00+09:00", isApproximateTime: true, approximateTimeText: null, dateSource: "explicit" }), `${y}년 ${m}월 ${d}일`);
    }
    assert.equal(dayText("2027-01-01"), "2027년 1월 1일");
    assert.equal(dayText("1955-05-05T00:00:00+09:00"), "1955년 5월 5일");
    assert.ok(recordedSummary([{ quote: "김민수가 저를 밀쳤어요.", datetime: "2026-12-30T15:00:00.000Z", textOnly: true, supports: [] }]).includes("2026년 12월 31일"));
  });


  it("answers a question about the app's own words beside a greeting, a remark or a statement", async () => {
    const TIMELINE = "타임라인은 기록한 일을 날짜순으로 모아 보는 화면이에요.";
    const DIAGRAM = "관계도는 기록에 나온 사람들과";
    const PASSWORD = "되찾을 방법이 없고";
    // A greeting, a call or a courtesy before the question, in its own sentence or in the same one.
    for (const [message, answer] of [
      ["안녕하세요. 타임라인이 뭐예요?", TIMELINE], ["안녕하세요, 타임라인이 뭐예요?", TIMELINE], ["저기요, 타임라인이 뭐예요?", TIMELINE],
      ["감사합니다. 관계도가 뭐예요?", DIAGRAM], ["죄송한데 관계도가 뭔지 모르겠어요.", DIAGRAM],
      ["하나만 물어볼게요. 암호를 잊어버리면 어떻게 돼요?", PASSWORD],
      // A remark after it, and the question carried on in a sentence of its own.
      ["타임라인이 뭐예요? 알려 주세요.", TIMELINE], ["타임라인이 뭐예요? 너무 힘들어요.", TIMELINE],
      ["암호를 잊어버리면 어떻게 돼요? 걱정돼요.", PASSWORD], ["암호를 잊어버렸어요. 어떡해요?", PASSWORD],
      // Why one asks is a remark, not something that happened.
      ["타임라인이 뭐예요? 제가 이런 걸 잘 몰라서 그래요.", TIMELINE],
      // Nor is a plan for later, though it names a day.
      ["타임라인이 뭐예요? 자료는 내일 올릴게요.", TIMELINE],
      // Nor are the words of someone new to the app, though they name today.
      ["타임라인이 뭐예요? 오늘 처음 써 봐요.", TIMELINE],
    ] as const) {
      const reply = await turn(message);
      assert.equal(reply.model, "앱 안내", message + " → " + reply.answer);
      assert.ok(reply.answer.includes(answer), message + " → " + reply.answer);
      assert.equal(reply.ask, undefined, message);
      assert.equal(reply.inspection.candidates.length, 0, message);
      assert.ok(appHelp(message), message);
    }
    // Two of the app's words asked at once are both answered.
    const two = await turn("타임라인이 뭐예요? 관계도는 뭐예요?");
    assert.ok(two.answer.includes(TIMELINE) && two.answer.includes(DIAGRAM), two.answer);
    assert.deepEqual(two.links?.map((link) => link.view), ["timeline", "evidence"]);
    // A question about something else is not passed over in silence, and the rule answers only its own.
    const other = await turn("타임라인이 뭐예요? 그리고 신고는 어떻게 하나요?");
    assert.ok(other.answer.startsWith(TIMELINE) && other.answer.includes("다른 질문은 따로 한 번 더 보내 주시면"), other.answer);
    assert.equal(appHelp("타임라인이 뭐예요? 그리고 신고는 어떻게 하나요?"), null);
    // What the other sentences tell, with a day, a place or a person in it, is offered under the answer,
    // wherever in the message the question stands.
    for (const [message, told] of [
      ["타임라인이 뭐예요? 어제 회사에서 넘어졌어요.", "어제 회사에서 넘어졌어요."],
      ["어제 회사에서 넘어졌어요. 타임라인이 뭐예요?", "어제 회사에서 넘어졌어요."],
      ["관계도가 뭐예요? 회사에서 넘어져서 다쳤어요.", "회사에서 넘어져서 다쳤어요."],
      ["타임라인이 뭐예요? 넘어져서 손목을 다쳤어요.", "넘어져서 손목을 다쳤어요."],
      ["타임라인이 뭔지 모르겠어요. 어제 김민수가 저를 밀쳤어요.", "어제 김민수가 저를 밀쳤어요."],
      ["타임라인이 뭐예요? 제가 어제 김민수를 밀쳤어요.", "제가 어제 김민수를 밀쳤어요."],
    ] as const) {
      const reply = await turn(message);
      assert.equal(reply.ask?.type, "record", message + " → " + reply.answer);
      assert.equal(reply.ask?.type === "record" && reply.ask.text, message);
      assert.deepEqual(reply.inspection.candidates.map((c) => c.quote), [told], message);
      assert.ok(/^(?:타임라인은|관계도는)[^\n]+\n\n/.test(reply.answer) && reply.answer.includes(`‘${told.replace(/\.$/, "")}’`), reply.answer);
      assert.equal(reply.links?.length, 1, message);
      assert.equal(appHelp(message, { referenceDate: "2027-01-01" }), null, message);
    }
    // While another question is open the answer is given and the question stays open.
    const open: Pending = { type: "detail", topic: "장소", turnId: "s1", text: statement.text };
    const during = await turn("안녕하세요. 타임라인이 뭐예요?", open);
    assert.equal(during.model, "앱 안내");
    assert.deepEqual(during.ask, open);
    // A sentence about what someone did is a statement, whatever app word it opens with.
    assert.equal(appHelp("관계도가 뭔지 김민수가 저한테 물어봤어요."), null);
    assert.equal(appHelp(""), null);
    // A short greeting as a teenager writes it.
    assert.ok((await turn("ㅎㅇ 타임라인이 뭐예요?")).answer.startsWith(TIMELINE));
    // Before there is a record, the chips under the answer start the conversation instead of asking about records.
    assert.deepEqual((await turn("타임라인이 뭐예요?")).suggestions, ["어떻게 쓰는지 알려 주세요", "자료부터 올릴게요"]);
    assert.deepEqual((await turn("타임라인이 뭐예요?", null, { records })).suggestions, ["지금까지의 일을 정리해 주세요", "근거 자료가 부족한 기록이 있나요?"]);
  });

  it("says what material is when the word of its own question is asked back", async () => {
    const MATERIAL = "자료는 그 일을 보여 주는 캡처나 사진, 문서, 녹음 같은 것이에요. 자료가 없어도 글 기록은 남길 수 있고, 나중에 연결해도 돼요.";
    const asked: Pending = { type: "evidence", ...statement };
    // Asked back while the material question is open, with or without a question mark: the word is explained,
    // the question stays open and the file chooser is not opened.
    for (const message of [
      "자료가 뭐예요?", "자료가 뭔데요", "자료가 뭐죠", "자료요?", "어떤 자료요?", "무슨 자료요", "자료가 뭔지 모르겠어요", "자료가 무슨 뜻이에요",
      "자료는 어떤 걸 말하는 거예요?", "죄송한데 자료가 뭐예요?",
    ]) {
      const reply = await turn(message, asked);
      assert.equal(reply.answer, MATERIAL, message + " → " + reply.answer);
      assert.equal(reply.model, "앱 안내", message);
      assert.deepEqual(reply.ask, asked, message);
      assert.equal(reply.action, undefined, message);
      assert.deepEqual(reply.suggestions, ["자료 첨부할게요", "지금은 없어요", "나중에 할게요"], message);
    }
    // The same at any other time.
    assert.equal((await turn("자료가 뭐예요?")).answer, MATERIAL);
    assert.ok(appHelp("자료가 뭐예요?"));
    // Having material, lacking it and describing it are answers, not questions about the word.
    assert.deepEqual((await turn("자료 있어요", asked)).action, { type: "attach", turnId: "s1" });
    assert.deepEqual((await turn("캡처가 있어요", asked)).action, { type: "attach", turnId: "s1" });
    assert.deepEqual((await turn("자료가 없어요", asked)).action, { type: "text-only", turnId: "s1" });
    for (const message of ["자료는 김민수가 보낸 문자예요", "자료는 어떤 사람이 보낸 문자예요", "자료가 뭐가 있더라"]) {
      assert.notEqual((await turn(message, asked)).answer, MATERIAL, message);
      assert.equal(appHelp(message), null, message);
    }
    // Told by who made or sent it, it is the material asked for and not a record of its own; at any other time it is offered.
    for (const message of ["자료는 김민수가 보낸 문자예요", "김민수가 보낸 문자예요", "엄마가 찍어 준 사진이에요"]) {
      const reply = await turn(message, asked);
      assert.deepEqual(reply.action, { type: "attach", turnId: "s1" }, message + " → " + reply.answer);
      assert.deepEqual(reply.ask, asked, message);
    }
    assert.equal((await turn("김민수가 보낸 문자예요")).ask?.type, "record");
    for (const ask of [{ type: "record", ...statement }, { type: "link", ...statement, evidenceId: "e1" }] as const) {
      const reply = await turn("김민수가 보낸 문자예요", ask as Pending);
      assert.deepEqual([reply.ask?.type, reply.ask?.text, reply.action], ["record", "김민수가 보낸 문자예요", undefined], ask.type);
    }
    // So is a paper one had made out; at any other time that is told as something done.
    for (const message of ["진단서를 끊었어요", "병원에서 진단서를 끊었어요"]) {
      assert.deepEqual((await turn(message, asked)).action, { type: "attach", turnId: "s1" }, message);
      assert.equal((await turn(message, asking("시점"))).ask?.type, "record", message);
    }
    // "이거 어떻게 해요?" asks how to do what has just been asked for.
    for (const message of ["이거 어떻게 해요?", "어떻게 하면 돼요?", "그럼 어떻게 해요"]) {
      const reply = await turn(message, asked);
      assert.ok(/자료 첨부를 누르면/.test(reply.answer), message + " → " + reply.answer);
      assert.deepEqual(reply.ask, asked, message);
      assert.equal(reply.action, undefined, message);
    }
  });

  it("offers what a plea is about, and says first where to turn when it calls for rescue", async () => {
    const DANGER = "지금 위험한 상황이라면 112나 119에 바로 연락해 주세요. 기록은 준비되실 때 언제든 이어서 할 수 있어요.";
    // Without a full stop after the plea, the whole is one sentence; it still tells what happened.
    for (const [message, filed] of [
      ["도와주세요 김민수가 저를 때려요", "도와주세요 김민수가 저를 때려요"], ["도와주세요 월급을 못 받았어요", "도와주세요 월급을 못 받았어요"],
      ["도와주세요. 어제 김민수가 저를 때렸어요.", "어제 김민수가 저를 때렸어요."],
    ]) {
      const reply = await turn(message);
      assert.equal(reply.ask?.type, "record", message + " → " + reply.answer);
      assert.deepEqual(recordable(reply.inspection).map((c) => c.quote), [filed], message);
      assert.ok(!reply.answer.includes(DANGER), message);
    }
    for (const message of [
      "살려주세요 김민수가 저를 때리고 있어요", "살려주세요. 김민수가 저를 때리고 있어요.", "김민수가 저를 때리고 있어요 살려주세요", "살려줘 아빠가 때려", "살려주세요 어제 맞았어요",
      "살려주세요. 김민수가 저를 때려요. 어떻게 해요?",
    ])
      for (const open of [null, asking("장소")]) {
        const reply = await turn(message, open);
        assert.ok(reply.answer.startsWith(DANGER + "\n\n"), message + " → " + reply.answer);
        assert.equal(reply.ask?.type, "record", message);
        assert.equal(reply.ask?.text, message);
        assert.ok(!/답을 찾지 못했어요|고마워요/.test(reply.answer), message + " → " + reply.answer);
      }
    // A plea beside something that is no event asks for help with it.
    for (const message of ["도와주세요 손가락이 아파서 못 쓰겠어요", "도와주세요 오늘 처음 왔어요"]) assert.equal((await turn(message)).ask, undefined, message);
    // Nothing to file: where to turn is the whole reply, and a question left open stays open.
    for (const message of ["구해 주세요 지금 갇혀 있어요", "살려주세요 너무 무서워요", "살려주세요 여기 어떻게 나가요?", "살려주세요 김민수가 저를 때리는데 어떻게 해요?"])
      for (const open of [null, asking("시점"), { type: "evidence", ...statement } satisfies Pending]) {
        const reply = await turn(message, open);
        assert.equal(reply.answer, DANGER, message);
        assert.deepEqual(reply.ask ?? null, open, message);
        assert.equal(reply.action, undefined, message);
      }
    // Words that someone said, and someone else who is looked for, are no call for rescue.
    for (const message of ["살려주세요 라고 김민수가 소리쳤어요", "어제 김민수가 저한테 살려주세요라고 했어요", "변호사 좀 구해 주세요", "도와주세요 저는 중학생이에요"])
      assert.ok(!(await turn(message)).answer.includes(DANGER), message);
  });

  it("answers a first-time user's opening words in the app's own words", async () => {
    const HOW = "있었던 일을 한 문장씩 편하게 말씀해 주세요. 제가 누가 누구에게 무엇을 했는지 정리해서 기록 카드로 보여 드려요.";
    const WHAT = "있었던 일을 말씀해 주시면 시간순 기록으로 정리해 드려요.";
    const DANGER = "지금 위험한 상황이라면 112나 119에 바로 연락해 주세요. 기록은 준비되실 때 언제든 이어서 할 수 있어요.";
    // A plea for help is taken up, never turned down; how to use the app and what it is are answered from its own guide.
    for (const [message, opens] of [
      ["도와주세요", "네, 도와드릴게요. " + HOW], ["저 좀 도와주세요", "네, 도와드릴게요. " + HOW], ["도와줘", "네, 도와드릴게요. " + HOW],
      ["도움이 필요해요", "네, 도와드릴게요. " + HOW], ["도와주세요 제발ㅠㅠ", "네, 도와드릴게요. " + HOW], ["이거 좀 도와주세요 부탁드려요", "네, 도와드릴게요. " + HOW],
      ["처음 써 봐요.", HOW], ["오늘 처음 써 봐요.", HOW], ["처음 왔어요.", HOW],
      ["이거 어떻게 써요?", HOW], ["이거 어떻게 하는 거예요?", HOW], ["뭘 적으면 돼요?", HOW], ["뭐라고 써야 해요?", HOW], ["무슨 말을 해야 하나요?", HOW],
      ["이게 뭐예요?", WHAT], ["뭐 하는 앱이에요?", WHAT],
      // Short and plain wordings, as a teenager or someone in a hurry writes them.
      ["이거 뭐임", WHAT], ["이게 뭔데", WHAT], ["여기 뭐 하는 데예요?", WHAT], ["이거 어케 씀", HOW], ["이거 어떻게 쓰는 거야?", HOW], ["처음임", HOW],
      ["뭐 적으면 됨?", HOW], ["이거 어떻게 써야 해요?", HOW], ["제가 처음 써 봐요", HOW], ["제가 뭘 적으면 돼요?", HOW], ["도와줄 수 있어?", "네, 도와드릴게요. " + HOW], ["도움이 필요합니다", "네, 도와드릴게요. " + HOW],
      // A greeting or a call before them; the greeting is returned.
      ["안녕하세요, 이거 어떻게 써요?", "안녕하세요. " + HOW], ["안녕하세요 처음 써봐요", "안녕하세요. " + HOW], ["ㅎㅇ 이거 뭐임", "안녕하세요. " + WHAT],
      ["안녕하세요. 도와주세요.", "안녕하세요. 네, 도와드릴게요. " + HOW], ["저기요 도와주세요", "네, 도와드릴게요. " + HOW], ["혹시 이게 뭐예요?", WHAT],
      // Before anything has been told, "이거 어떻게 해요?" can only be about the app.
      ["이거 어떻게 해요?", HOW], ["이거 어떻게 하는 거예요?", HOW], ["이거 어떻게 하면 돼요?", HOW],
    ] as const) {
      const reply = await turn(message);
      assert.ok(reply.answer.startsWith(opens), message + " → " + reply.answer);
      assert.equal(reply.model, "앱 안내", message);
      assert.equal(reply.ask, undefined, message);
      assert.equal(reply.action, undefined, message);
      assert.equal(reply.inspection.candidates.length, 0, message);
    }
    // Once something is on the timeline or waiting to be filed, the same words may ask about the matter itself.
    const told = { turnId: "s1", text: "어제 회사 주차장에서 김민수가 저를 밀쳤어요." };
    for (const state of [{ records }, { lastRecorded: told }, { unrecorded: 1 }])
      for (const message of ["이거 어떻게 해요?", "이거 어떻게 하면 돼요?"])
        assert.notEqual((await turn(message, null, state)).model, "앱 안내", message + " " + Object.keys(state)[0]);
    assert.ok((await turn("이거 어떻게 써요?", null, { records })).answer.startsWith(HOW), "how to use it is about the app at any time");
    // Nor is it taken for the app while a statement is on offer; the offer stays.
    const onOffer: Pending = { type: "record", ...told };
    const unsure = await turn("이거 어떻게 해요?", onOffer);
    assert.notEqual(unsure.model, "앱 안내", unsure.answer);
    assert.deepEqual(unsure.ask, onOffer);
    assert.equal(unsure.action, undefined);
    // "시작할게요" is met with an invitation to go on, not with a goodbye.
    for (const message of ["시작할게요", "이제 시작할게요", "시작하고 싶어요", "시작하자", "안녕하세요. 시작할게요"]) {
      const reply = await turn(message);
      assert.equal(reply.model, "상담 진행 안내", message + " → " + reply.answer);
      assert.ok(/적어 주세요/.test(reply.answer) && !/다음에 또/.test(reply.answer), message + " → " + reply.answer);
      assert.equal(reply.answer.startsWith("안녕하세요. "), message.startsWith("안녕"), message + " → " + reply.answer);
    }
    // A call for rescue is pointed to 112 and 119 in the closing words of the crisis reply.
    for (const message of ["살려주세요", "제발 살려 주세요", "안녕하세요. 살려주세요", "살려주세요ㅠㅠ", "살려주세요 제발요", "도와주세요 살려주세요"]) assert.equal((await turn(message)).answer, DANGER, message);
    assert.ok((await turn("죽고 싶어요")).answer.endsWith(DANGER));
    // A question left open stays open, and these words neither file nor turn down what was offered.
    const offer: Pending = { type: "record", ...statement };
    for (const message of ["도와주세요", "이게 뭐예요?", "시작할게요", "살려주세요", "처음 써 봐요."]) {
      const reply = await turn(message, offer);
      assert.deepEqual(reply.ask, offer, message + " → " + reply.answer);
      assert.equal(reply.action, undefined, message);
    }
    const where = asking("장소");
    const during = await turn("이거 어떻게 써요?", where);
    assert.ok(during.answer.startsWith(HOW), during.answer);
    assert.deepEqual(during.ask, where);
    assert.equal(during.action, undefined);
    // Nor are they written onto the record as the place, the time or the source being asked for.
    for (const topic of ["장소", "시점", "알게 된 경위"])
      for (const message of ["살려주세요", "처음이에요", "뭘 적으면 돼요", "이게 뭐예요", "도움이 필요해요", "시작하겠습니다"]) {
        const reply = await turn(message, asking(topic));
        assert.equal(reply.action, undefined, topic + ": " + message + " → " + reply.answer);
        assert.deepEqual(reply.ask, asking(topic), topic + ": " + message);
      }
    // Who can see what is written here and where it goes: the guide's passage on where records are kept.
    const PRIVATE = "기록과 자료는 이 기기의 암호화 보관함에만 저장돼요. 대화 분석도 이 기기 안에서 이루어지고 내용을 밖으로 보내지 않아요.";
    for (const message of [
      "이거 누가 봐요?", "이거 누가 봄?", "여기 쓴 거 누가 봐요?", "이거 다른 사람이 볼 수 있나요?", "제가 쓴 거 다른 사람도 봐요?", "누가 제 기록을 볼 수 있어요?",
      "내 얘기 어디로 가요?", "이거 서버로 가요?", "제 얘기가 밖으로 나가나요?", "이거 비밀이에요?", "이거 비밀 보장돼요?", "이거 안전한가요?", "내 기록 남한테 보여요?",
      // With nothing named, whoever writes here is asking about what they write.
      "누가 봐요?", "다른 사람도 볼 수 있어요?", "비밀 지켜져요?", "비밀이에요?", "근데 이거 누가 봐요?",
    ]) {
      for (const state of [{}, { records }]) {
        const reply = await turn(message, null, state);
        assert.ok(reply.answer.startsWith(PRIVATE), message + " → " + reply.answer);
        assert.equal(reply.model, "앱 안내", message);
        assert.equal(reply.action, undefined, message);
        assert.equal(reply.inspection.candidates.length, 0, message);
      }
    }
    assert.ok((await turn("안녕하세요. 이거 비밀이에요?")).answer.startsWith("안녕하세요. " + PRIVATE));
    assert.deepEqual((await turn("이거 누가 봐요?")).suggestions, ["어떻게 쓰는지 알려 주세요", "자료부터 올릴게요"]);
    // Asked before answering, it leaves the question open and is not written down as the answer.
    for (const ask of [offer, asking("장소"), asking("알게 된 경위")])
      for (const message of ["이거 누가 봐요?", "이거 누가 봐요", "다른 사람도 볼 수 있어요?", "비밀 지켜져요"]) {
        const reply = await turn(message, ask);
        assert.ok(reply.answer.startsWith(PRIVATE), message + " → " + reply.answer);
        assert.deepEqual(reply.ask, ask, message);
        assert.equal(reply.action, undefined, message);
      }
    // What someone saw, what someone named may see, where the speaker is and a secret kept from the assistant are not about the app.
    for (const message of [
      "누가 봤어요?", "엄마가 볼 수 있어요?", "다른 사람도 그 사진을 볼 수 있어요?", "제 통화 기록을 볼 수 있나요?", "여기는 안전해요", "저 안전한 건가요?",
      "비밀이에요", "비밀로 해 달라고 했어요", "누가 볼까 봐 무서워요", "이거 신고하면 누가 봐요?", "제 돈은 어디로 갔나요?",
    ]) {
      const reply = await turn(message);
      assert.notEqual(reply.model, "앱 안내", message + " → " + reply.answer);
    }
    assert.ok((await turn("이거 어디로 신고해요?")).answer.startsWith("범죄 신고는 112"), "where to report, not where the words go");
    assert.equal((await turn("김민수가 제 기록을 봤어요")).ask?.type, "record");
    // The same words about someone else or about the matter itself are left to the question path.
    for (const message of ["김민수를 도와주세요", "어떻게 해요?", "뭘 해야 하나요?", "사장한테 뭐라고 해야 하나요?"]) {
      const reply = await turn(message);
      assert.notEqual(reply.model, "앱 안내", message + " → " + reply.answer);
      assert.ok(!reply.answer.includes(HOW), message + " → " + reply.answer);
    }
    // A statement that holds such words is a statement.
    const quoted = await turn("어제 김민수가 저한테 도와주세요라고 소리쳤어요.");
    assert.equal(quoted.ask?.type, "record", quoted.answer);
  });
  it("tells an answer from a new statement by what it says, not by the speaker being named", async () => {
    const filedOnce = [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }];
    // The speaker's own doing in passing tells where and when.
    const where = await turn("제가 일하는 편의점에서요", asking("장소"), { records: filedOnce });
    assert.deepEqual(where.action, { type: "detail", turnId: "s1", location: "제가 일하는 편의점" });
    const when = await turn("제가 어제 퇴근할 때요", asking("시점"), { records: filedOnce });
    assert.deepEqual(when.action, { type: "detail", turnId: "s1", datetime: "2026-12-31T00:00:00+09:00", approximate: true });
    // So does what someone else does there or then: the form of the answer settles it.
    assert.deepEqual((await turn("사장님이 일하는 편의점에서요", asking("장소"), { records: filedOnce })).action, { type: "detail", turnId: "s1", location: "사장님이 일하는 편의점" });
    assert.deepEqual((await turn("김민수가 다니는 학원 앞에서요", asking("장소"), { records: filedOnce })).action, { type: "detail", turnId: "s1", location: "김민수가 다니는 학원 앞" });
    // An answer that names no day goes onto the record in its own words, and is not offered as a record of its own.
    const vague = await turn("박지훈이 퇴근할 때쯤이었어요", asking("시점"), { records: filedOnce });
    assert.deepEqual(vague.action, { type: "detail", turnId: "s1", timeText: "박지훈이 퇴근할 때쯤" });
    assert.equal(vague.ask?.type === "detail" && vague.ask.topic, "알게 된 경위", "the next open question follows");
    assert.equal(vague.inspection.candidates.length, 0);
    // Another day's event, and a long account, are records of their own even when they hold a date or a place.
    for (const [message, topic] of [
      ["12월 20일에도 김민수가 제 뺨을 때렸어요", "시점"],
      ["김민수가 학교 운동장에서도 저를 넘어뜨리고 발로 여러 번 걷어찼는데 아무도 말리지 않았어요.", "장소"],
    ] as const) {
      const reply = await turn(message, asking(topic), { records: filedOnce });
      assert.equal(reply.action, undefined, message);
      assert.equal(reply.ask?.type, "record", message);
      assert.equal(reply.ask?.text, message, message);
    }
    // What another person did, and what the speaker did to someone, are events of their own however the
    // sentence ends: "…단 말이에요" is not a place, and a date in it is not the date of the record asked about.
    for (const [message, topic] of [
      ["어제는 박지훈이 저를 때렸단 말이에요", "시점"], ["어제 제가 김민수를 때렸어요", "시점"],
      ["박지훈이 때렸단 말이에요", "장소"], ["제가 김민수를 때렸어요", "장소"], ["그건 박지훈이 한 일이에요", "장소"],
    ] as const) {
      const reply = await turn(message, asking(topic), { records: filedOnce });
      assert.equal(reply.action, undefined, message + " → " + JSON.stringify(reply.action));
      assert.equal(reply.ask?.type, "record", message);
      assert.equal(reply.ask?.text, message, message);
    }
    // A yes or a no in more words answers although it names someone. What follows the "no" may be a statement.
    const offered: Pending = { type: "record", ...statement };
    for (const message of ["네 김민수가 그랬어요 기록해 주세요", "네 김민수가 그런 거 맞아요"]) assert.deepEqual((await turn(message, offered)).action, { type: "record", turnId: "s1" }, message);
    assert.deepEqual((await turn("아니요 김민수가 한 거 아니에요", offered)).action, { type: "skip", turnId: "s1" });
    for (const message of ["아니에요, 박지훈이 때렸어요", "아니요, 박지훈이 때렸어요"]) {
      const reply = await turn(message, offered);
      assert.deepEqual([reply.action, reply.ask?.type, reply.ask?.text], [undefined, "record", message], message);
    }
    // A counted or a named time is still an answer by its form.
    assert.deepEqual((await turn("3일 전이에요", asking("시점"), { records: filedOnce })).action, { type: "detail", turnId: "s1", datetime: "2026-12-29T00:00:00+09:00", approximate: true });
    assert.deepEqual((await turn("회사 주차장이에요", asking("장소"), { records: filedOnce })).action, { type: "detail", turnId: "s1", location: "회사 주차장" });
  });

  it("changes only the record a correction names when one message holds several", async () => {
    const two = { turnId: "s3", text: "어제 김민수가 저를 밀쳤어요. 11월 12일에는 박지훈이 저한테 욕을 했어요." };
    const filed = [
      { quote: "어제 김민수가 저를 밀쳤어요.", datetime: "2026-12-31T00:00:00+09:00", turnId: "s3", textOnly: true, supports: [] },
      { quote: "11월 12일에는 박지훈이 저한테 욕을 했어요.", datetime: "2026-11-12T00:00:00+09:00", turnId: "s3", textOnly: true, supports: [] },
    ];
    const named = await turn("어제가 아니라 그저께였어요", null, { lastRecorded: two, records: filed });
    assert.deepEqual(named.action, { type: "detail", turnId: "s3", datetime: "2026-12-30T00:00:00+09:00", approximate: true, replaces: "2026-12-31" });
    const byDay = await turn("12일이 아니라 13일이었어요", null, { lastRecorded: two, records: filed });
    assert.deepEqual(byDay.action, { type: "detail", turnId: "s3", datetime: "2026-11-13T00:00:00+09:00", approximate: true, replaces: "2026-11-12" });
    // Which record a bare new date belongs to cannot be told: nothing changes.
    const bare = await turn("그게 아니라 12월 20일이었어요", null, { lastRecorded: two, records: filed });
    assert.equal(bare.action, undefined);
    assert.ok(bare.answer.includes("어느 기록을 고칠지 알 수 없어요"), bare.answer);
    const absent = await turn("12월 1일이 아니라 12월 2일이었어요", null, { lastRecorded: two, records: filed });
    assert.equal(absent.action, undefined);
    assert.ok(absent.answer.includes("2026년 12월 1일"), absent.answer);
    // Before filing, the day taken back is kept with the question and filed with the answer.
    const unfiled = await turn("아니요, 12일이 아니라 13일이었어요", { type: "record", ...two });
    assert.deepEqual(unfiled.ask, { type: "record", ...two, datetime: "2026-11-13T00:00:00+09:00", approximate: true, replaces: "2026-11-12" });
    const agreed = await turn("네, 기록해 주세요", unfiled.ask);
    assert.deepEqual(agreed.action, { type: "record", turnId: "s3", datetime: "2026-11-13T00:00:00+09:00", approximate: true, replaces: "2026-11-12" });
    // A second correction for the other record waits until the first is filed.
    const second = await turn("어제가 아니라 그저께였어요", unfiled.ask);
    assert.deepEqual(second.ask, unfiled.ask);
    assert.ok(second.answer.includes("기록한 뒤에 다시"), second.answer);
  });

  it("tells in plain words what is asked and why, and leaves the question open", async () => {
    const link: Pending = { type: "link", ...statement, evidenceId: "e1", evidenceName: "녹음.txt", quote: "김민수가 밀쳤다", status: "supports", notes: [] };
    for (const message of ["왜요?", "네?", "무슨 말이에요?", "왜 물어봐요?"])
      for (const [asked, words] of [[{ type: "record", ...statement } as Pending, "타임라인에 기록할지"], [{ type: "evidence", ...statement } as Pending, "함께 볼 녹음, 캡처, 문자"], [link, "‘녹음.txt’에"], [asking("장소"), "어디에서 있었는지"]] as const) {
        const reply = await turn(message, asked);
        assert.ok(reply.answer.includes(words), `${message} / ${asked.type}: ${reply.answer}`);
        assert.deepEqual([reply.ask, reply.action], [asked, undefined], `${message} / ${asked.type}`);
      }
    // A question of its own is answered as one.
    assert.ok(!(await turn("왜 증거가 필요해요? 저는 본 사람이 있는데요", { type: "record", ...statement })).answer.includes("여쭤봤어요"));
  });

  it("does not file a statement whose words are wrong, and says how to set a filed one right", async () => {
    const offer: Pending = { type: "record", ...statement };
    for (const message of ["이름이 틀렸어요", "제가 잘못 적었어요", "다시 쓸게요", "그게 아니에요", "김민수가 아니라 박지훈이에요"]) {
      const reply = await turn(message, offer);
      assert.deepEqual([reply.action, reply.ask], [{ type: "skip", turnId: "s1" }, undefined], message);
      assert.ok(reply.answer.includes("다시 적어 주세요"), message);
    }
    // A name that is not in the statement corrects nothing, and who did it is a statement of its own.
    assert.notEqual((await turn("이서연이 아니라 박지훈이에요", offer)).action?.type, "record");
    assert.equal((await turn("김민수가 아니라 박지훈이 저를 밀쳤어요", offer)).ask?.turnId, "r" + "김민수가 아니라 박지훈이 저를 밀쳤어요".length);
    // "빼 줘" said of a part of the sentence neither files it nor turns it down.
    for (const message of ["응 근데 이름은 빼 줘", "네, 실명은 가려 주세요"]) {
      const reply = await turn(message, offer);
      assert.deepEqual([reply.action, reply.ask], [undefined, offer], message);
      assert.ok(reply.answer.includes("문장 그대로 남아요"), message);
    }
    // Once it is filed, nothing is changed or taken off on a guess: the reply says how it is done.
    const filed = { records: [{ ...records[0], turnId: "s1" }], lastRecorded: { ...statement, date: NEW_YEAR } };
    for (const asked of [{ type: "evidence", ...statement } as Pending, asking("장소"), null])
      for (const message of ["이름이 틀렸어요", "김민수가 아니라 박지훈이에요", "취소할게요", "지워 주세요"]) {
        const reply = await turn(message, asked, filed);
        assert.equal(reply.action, undefined, message);
        assert.deepEqual(reply.ask, asked ?? undefined, message);
        assert.equal(reply.suggestions[0], "이 기록 취소해 주세요", message);
        assert.ok(reply.answer.includes("이 기록 취소해 주세요"), message);
      }
    // With no question open "I got it wrong" is said of the record, "that is not it" of the assistant's reply.
    for (const message of ["잘못 말했어요", "제가 착각했어요", "헷갈렸어요", "다시 말할게요"]) {
      const reply = await turn(message, null, filed);
      assert.ok(reply.answer.includes("기록의 문장은 대화에서 바꿔 쓸 수 없어요") && !reply.ask && !reply.action, message + " → " + reply.answer);
    }
    for (const message of ["아닌데요", "그게 아니에요"]) assert.ok(!(await turn(message, null, filed)).answer.includes("바꿔 쓸 수 없어요"), message);
    // What was done is told again: that is a statement, not a wish to drop the one on offer.
    const again = await turn("밀친 게 아니라 때렸어요", offer);
    assert.deepEqual([again.action, again.ask?.type, again.ask?.turnId === "s1"], [undefined, "record", false]);
    // With nothing filed there is nothing to take off.
    assert.ok(!(await turn("취소할게요")).answer.includes("타임라인에서 빼려면"));
    // A record is named by the sentence that tells, not by the greeting before it.
    const GREETED = { turnId: "s1", text: "안녕하세요. 어제 길에서 맞았어요." };
    assert.ok((await turn("취소할게요", null, { lastRecorded: { ...GREETED, date: NEW_YEAR }, records: [{ ...records[0], quote: "어제 길에서 맞았어요.", turnId: "s1" }] })).answer.includes("‘어제 길에서 맞았어요’"));
  });

  it("asks a detail again when the answer only says that there is one, and leaves it empty when there is none", async () => {
    for (const [topic, words] of [["시점", "언제쯤이었는지"], ["장소", "어디에서 있었는지"], ["알게 된 경위", "직접 겪거나 보셨는지"]] as const) {
      for (const message of ["네", "기억나요", "네, 알아요"]) {
        const reply = await turn(message, asking(topic));
        assert.deepEqual([reply.ask, reply.action], [asking(topic), undefined], `${topic} / ${message}`);
        assert.ok(reply.answer.includes(words), reply.answer);
      }
      for (const message of ["비밀이에요", "몰?루", "없어요", "말하기 싫어요", "다음 질문이요", "말씀드리기 어려워요", "할 말 없어요"]) {
        const reply = await turn(message, asking(topic));
        assert.equal(reply.action, undefined, `${topic} / ${message}`);
        assert.ok(reply.ask?.type !== "detail" || reply.ask.topic !== topic, `${topic} / ${message}`);
        assert.ok(/^괜찮아요\. /.test(reply.answer) && !/못했어요/.test(reply.answer), `${topic} / ${message} → ${reply.answer}`);
      }
    }
    // What the statement tells of the time is not asked for again, also of a record that does not hold it in words.
    for (const [text, topic, words] of [["작년 여름에 김민수가 저를 때렸어요.", "장소", ""], ["작년에 김민수가 저를 때렸어요.", "시점", "작년 언제쯤이었는지"]] as const) {
      const reply = await turn("없어요", { type: "evidence", turnId: "s1", text }, { records: [{ quote: text, datetime: null, textOnly: true, supports: [], turnId: "s1" }] });
      assert.equal(reply.ask?.type === "detail" && reply.ask.topic, topic, text + " → " + reply.answer);
      assert.ok(reply.answer.includes(words), reply.answer);
    }
    // Only turned down, the right one is asked for; someone who did not see it is asked how they know.
    for (const [topic, message, words] of [["장소", "거기 아니에요", "그렇군요. 그럼 어디에서"], ["시점", "어제는 아니에요", "그렇군요. 그럼 언제쯤"], ["알게 된 경위", "직접 본 건 아니에요", "직접 보신 일은 아니군요."]] as const) {
      const reply = await turn(message, asking(topic));
      assert.deepEqual([reply.ask, reply.action], [asking(topic), undefined], message);
      assert.ok(reply.answer.startsWith(words), reply.answer);
    }
    assert.ok(!(await turn("못 봤어요", asking("알게 된 경위"))).suggestions.includes("직접 겪었어요"));
  });

  it("links or leaves the material on offer in the words people use", async () => {
    const link: Pending = { type: "link", ...statement, evidenceId: "e1", evidenceName: "녹음.txt", quote: "김민수가 밀쳤다", status: "supports", notes: [] };
    for (const message of ["네 감사합니다", "연결해 주세요", "ㅇㅇ"]) assert.equal((await turn(message, link)).action?.type, "link", message);
    for (const message of ["다른 거예요", "관련 없어요", "그 자료 아니에요", "아니요", "나중에 할게요"]) {
      const reply = await turn(message, link);
      assert.deepEqual([reply.action, reply.ask?.type], [undefined, "evidence"], message);
    }
    const evidence: Pending = { type: "evidence", ...statement };
    for (const message of ["글로만 남길게요", "그대로 적어 주세요", "자료 없이 기록할게요", "없음", "괜찮아요"]) assert.equal((await turn(message, evidence)).action?.type, "text-only", message);
    for (const message of ["카톡이요", "연결해 주세요", "네", "캡처해 뒀어요"]) assert.equal((await turn(message, evidence)).action?.type, "attach", message);
    for (const message of ["김민수가 보낸 카톡이 있어요", "김민수가 저를 때리는 영상이 있어요"]) assert.equal((await turn(message, evidence)).action?.type, "attach", message);
    assert.equal((await turn("증인이 없어요", evidence)).action?.type, "text-only");
    // Something else is missing, or something new was done to the material.
    for (const message of ["연락이 없어요", "방법이 없어요"]) {
      const reply = await turn(message, evidence);
      assert.deepEqual([reply.action, reply.ask], [undefined, evidence], message);
    }
    for (const message of ["누가 사진을 찍었어요", "그리고 제가 녹음했어요", "그리고 엄마가 지웠어요"]) {
      const reply = await turn(message, evidence);
      assert.deepEqual([reply.action, reply.ask?.type, reply.ask?.text], [undefined, "record", message], message);
    }
    // It may be there but has to be looked for: nothing is claimed of it and the picker stays shut.
    for (const message of ["찾아보면 있을 것 같아요", "나중에요"]) {
      const reply = await turn(message, evidence);
      assert.deepEqual([reply.action, reply.ask?.type], [undefined, "detail"], message);
    }
  });

  it("offers no example answers for when and where", async () => {
    const filed = await turn("지금은 없어요", { type: "evidence", turnId: "s3", text: "김민수가 저를 밀쳤어요." });
    assert.equal(filed.ask?.type === "detail" && filed.ask.topic, "시점");
    assert.deepEqual(filed.suggestions, [DATE_CHIP, "정확한 날짜는 기억나지 않아요"]);
    const place = await turn("2026년 12월 30일이었어요", filed.ask);
    assert.equal(place.ask?.type === "detail" && place.ask.topic, "장소");
    assert.deepEqual(place.suggestions, ["기억나지 않아요"]);
  });

  it("reads a date without a year as the most recent one, and keeps a month alone as wording", () => {
    const when = (text: string) => inspectText(text, { referenceDate: NEW_YEAR }).candidates[0];
    assert.equal(when("11월 12일에 김민수가 저한테 욕을 했어요.").datetime, "2026-11-12T00:00:00+09:00");
    assert.equal(when("3월 2일에 김민수가 저를 밀쳤어요.").datetime, "2026-03-02T00:00:00+09:00");
    assert.equal(when("1월 20일에 김민수와 만나기로 했어요.").datetime, "2027-01-20T00:00:00+09:00", "a near date stays ahead");
    assert.equal(inspectText("11월 18일에 김민수가 저를 밀쳤어요.", { referenceDate: "2026-11-29" }).candidates[0].datetime, "2026-11-18T00:00:00+09:00");
    // A day the sentence looks ahead to stays ahead: a deadline, a day set for something, what someone said they would do.
    for (const [text, day] of [
      ["3월 10일에 조정 기일이 잡혔어요.", "2027-03-10"], ["3월 15일까지 갚겠다고 했어요.", "2027-03-15"], ["다음 재판은 4월 2일로 정해졌어요.", "2027-04-02"],
      ["3월 10일에 갚을 거라고 했어요.", "2027-03-10"], ["3월 10일에 집으로 찾아오겠다고 협박했어요.", "2027-03-10"],
      // Told of the past, with the day as the day it happened.
      ["그 다음 날인 3월 10일에 김민수가 또 저를 밀쳤어요.", "2026-03-10"], ["3월 10일에 김민수가 죽이겠다고 협박했어요.", "2026-03-10"],
      ["3월 10일에 김민수한테 머리채를 잡혔어요.", "2026-03-10"], ["김민수가 집에 찾아오는 일이 잦았는데 3월 10일에는 문을 부쉈어요.", "2026-03-10"],
    ] as const)
      assert.equal(when(text).datetime, day + "T00:00:00+09:00", text);
    assert.equal(inspectText("12월 24일에 찾아오겠다고 협박했어요.", { referenceDate: "2026-11-20" }).candidates[0].datetime, "2026-12-24T00:00:00+09:00");
    // A sentence that tells of the day in the past means the one gone by, whatever words it holds: "알게"
    // is no promise, a deadline that passed is told in the past, and what came of a plan says its day is over.
    for (const text of [
      "3월 10일에 그 사실을 알게 됐어요.", "3월 10일에 저를 정말 힘들게 했어요.", "3월 10일까지 사장님이 월급을 한 푼도 안 줬어요.",
      "3월 10일이 마감이었는데 사장님이 돈을 안 줬어요.", "3월 10일에 만나기로 했는데 김민수가 안 나왔어요.", "3월 10일까지 갚겠다고 했는데 아직 안 갚았어요.",
      "3월 10일에 전화기로 저를 때렸어요.", "3월 10일에 기일이 잡혔는데 상대방이 안 나왔어요.", "3월 10일까지 내야 했어요.",
    ])
      assert.equal(when(text).datetime, "2026-03-10T00:00:00+09:00", text);
    assert.equal(when("다음 재판은 4월 2일에 열렸어요.").datetime, "2026-04-02T00:00:00+09:00");
    assert.equal(inspectText("10월 3일에 통장에서 돈이 빠져나간 걸 알게 됐어요.", { referenceDate: "2026-06-15" }).candidates[0].datetime, "2025-10-03T00:00:00+09:00");
    // An order, a duty or a deadline told in the present still looks ahead.
    for (const text of [
      "3월 10일까지 갚으라고 했어요.", "3월 10일까지 내야 하는데 아직 못 냈어요.", "3월 10일이 마감인데 아직 못 냈어요.", "3월 10일에 만나기로 했어요.",
      "3월 10일에 재판이 있는데 무서워요.", "오는 3월 10일에 이사해요.",
    ])
      assert.equal(when(text).datetime, "2027-03-10T00:00:00+09:00", text);
    // The part of the day tells which half an hour is in.
    for (const [text, time] of [
      ["어제 저녁 7시에 김민수가 저를 밀쳤어요.", "19:00"], ["어제 밤 10시 30분에 김민수가 저를 밀쳤어요.", "22:30"], ["어제 새벽 2시에 김민수가 저를 밀쳤어요.", "02:00"],
      ["어제 낮 1시에 김민수가 저를 밀쳤어요.", "13:00"], ["어제 밤 12시에 김민수가 저를 밀쳤어요.", "23:59"], ["어제 아침 8시에 김민수가 저를 밀쳤어요.", "08:00"],
      ["어제 오후 3시에 김민수가 저를 밀쳤어요.", "15:00"], ["어제 19시에 김민수가 저를 밀쳤어요.", "19:00"],
    ] as const)
      assert.equal(when(text).datetime, `2026-12-31T${time}:00+09:00`, text);
    // A year of the last century is the year that was written.
    assert.equal(when("1999년 12월 30일에 김민수가 저한테 300만 원을 빌려 갔어요.").datetime, "1999-12-30T00:00:00+09:00");
    const month = when("12월에 사장님이 월급을 안 줬어요.");
    assert.equal(month.datetime, null);
    assert.equal(month.approximateTimeText, "12월");
    assert.equal(when("작년 11월쯤 김민수가 저를 밀쳤어요.").approximateTimeText, "작년 11월쯤");
  });

  it("words a vow as a threat, what was not done as an event, and two subjects without hearsay", async () => {
    const vow = inspectText("오늘 아침에는 김민수 씨가 문자로 가만두지 않겠다고 했어요.", { referenceDate: NEW_YEAR }).relations![0];
    assert.equal(vow.polarity, "planned");
    assert.equal(vow.action, "가만두지 않겠다고 했어요");
    assert.equal(actionLabel(vow.action, vow), "가만두지 않겠다 위협");
    assert.equal(inspectText("김민수가 저한테 가만 안 두겠다고 했어요.", { referenceDate: NEW_YEAR }).relations![0].action, "가만 안 두겠다고 했어요");
    // A negation stays with its verb and the label keeps what was not given; an adverb alone does not join the action.
    const label = (text: string) => { const r = inspectText(text, { referenceDate: NEW_YEAR }).relations![0]; return [r.action, relationLabel(r)]; };
    assert.deepEqual(label("사장이 월급을 안 줬어요."), ["안 줬어요", "월급 안 줌"]);
    assert.deepEqual(label("김민수가 돈을 갚지 않았어요."), ["갚지 않았어요", "돈 갚지 않음"]);
    assert.deepEqual(label("김민수가 제 전화를 안 받아요."), ["안 받아요", "전화 안 받음"]);
    assert.deepEqual(label("박지훈이 저를 그냥 밀쳤어요."), ["밀쳤어요", "밀침"]);
    // A denial of an act stays a denial.
    assert.equal(inspectText("김민수는 저를 때리지 않았다고 했어요.", { referenceDate: NEW_YEAR }).relations![0].polarity, "denied");
    const unpaid = await turn("사장이 월급을 안 줬어요.");
    assert.ok(!unpaid.answer.includes("부인"), unpaid.answer);
    const denied = await turn("김민수는 저를 때리지 않았다고 했어요.");
    assert.ok(denied.answer.includes("부인"), denied.answer);
    const two = await turn("김민수와 박지훈이 저를 밀쳤어요.");
    assert.ok(!two.answer.includes("전해 들은"), two.answer);
    const heard = await turn("김민수가 박지훈이 저를 밀쳤다고 들었어요.");
    assert.ok(heard.answer.includes("전해 들은"), heard.answer);
    // On the card, a denial someone made or passed on is marked; something that was not done is not.
    const tag = (text: string) => { const a = inspectText(text, { referenceDate: NEW_YEAR }); return statementSummary(a, a.candidates[0]).tag; };
    for (const text of [
      "김민수는 저한테 가만두지 않겠다고 한 적 없어요.", "김민수는 저를 때리지 않았대요.", "김민수는 저를 때리지 않았다고 합니다.",
      "김민수는 저를 때리지 않았다더라고요.", "저는 김민수를 때리지 않았어요.",
    ])
      assert.equal(tag(text), "부인", text);
    for (const text of ["사장이 월급을 안 줬어요.", "김민수가 침대를 안 치웠어요.", "김민수가 저한테 가만두지 않겠다고 했어요.", "김민수가 저를 때렸고 박지훈이 말렸어요."])
      assert.equal(tag(text), "", text);
    // Words passed on stay marked as such when the one who said them is named after them.
    assert.equal(tag("김민수가 저를 때렸다고 박지훈이 말했어요."), "전언·미확인");
    // A short note-form statement is offered for the record; two events in a message are both counted.
    assert.equal((await turn("알바사장이 월급안줌")).ask?.type, "record");
    const several = await turn("어제 김민수가 저를 밀쳤어요. 오늘은 박지훈이 제 가방을 던졌어요.");
    assert.ok(several.answer.includes("모두 2개"), several.answer);
  });

  it("offers a few plain words about what happened as a record, under the passage that fits them", async () => {
    // Whoever did it, and whether or not the words hold a day or a place.
    for (const message of [
      "맞았어요", "욕 먹었어요", "얼마 전에 이혼했어요", "누가 제 사진을 올렸어요", "계속 전화가 와요", "어제 회사에서 넘어졌어요", "지난주에 월급을 못 받았어요",
    ]) {
      const reply = await turn(message);
      assert.deepEqual(reply.ask, { type: "record", turnId: reply.ask!.turnId, text: message }, message + " → " + reply.answer);
      assert.deepEqual(reply.inspection.candidates.map((c) => c.quote), [message]);
      assert.ok(reply.answer.includes(`‘${message}’`), reply.answer);
    }
    // Nor does it matter what people call the one who did it.
    for (const message of ["쌤이 때렸어요", "수학쌤이 저한테 욕했어요", "걔네가 저 왕따시켜요", "영감이 저를 밀었어요", "모르는 아저씨가 따라왔어요", "요양보호사가 저를 꼬집었어요"]) {
      const reply = await turn(message);
      assert.equal(reply.ask?.type, "record", message + " → " + reply.answer);
      assert.ok(!reply.answer.includes("전해 들은"), reply.answer);
    }
    // What to do first stands above the offer when the guide has it.
    for (const [message, source] of [["사기당했어요", "fraud.do"], ["월급 못 받았어요", "wage.do"], ["보이스피싱 당했어요", "phishing.do"], ["학교에서 맞았어요", "school.do"]] as const) {
      const reply = await turn(message);
      assert.deepEqual(reply.sources?.map((s) => s.id), [source], message);
      assert.ok(reply.answer.includes(`\n\n`) && reply.answer.split("\n\n").at(-1)!.includes(`‘${message}’`), reply.answer);
      assert.equal(reply.ask?.type, "record", message);
    }
    // A passage found only by the place or by who was there, or one that answers a question nobody asked, is left out.
    for (const message of ["회사에서 넘어졌어요", "집 앞에서 맞았어요", "남편이랑 싸웠어요", "회사 그만뒀어요", "경찰에 신고했어요", "고소당했어요", "밤마다 전화해요"]) {
      const reply = await turn(message);
      assert.equal(reply.sources, undefined, message + " → " + reply.answer);
      assert.equal(reply.ask?.type, "record", message);
    }
    // Told in more than a few words, a statement is answered as one.
    for (const message of ["지난주에 일하던 가게에서 월급을 못 받았어요", "김민수가 월급을 안 줬어요"]) {
      const reply = await turn(message);
      assert.deepEqual([reply.sources, reply.ask?.type], [undefined, "record"], message + " → " + reply.answer);
    }
    // A student is not told how to ask their child; a parent is.
    assert.ok(!(await turn("학교에서 왕따 당했는데 어떻게 해요?")).answer.includes("아이가"));
    assert.ok((await turn("아이가 학교에서 왕따를 당했는데 어떻게 해요?")).answer.includes("아이가"));
    // A feeling, a need or who the speaker is stays conversation.
    for (const message of [
      "너무 힘들어요", "배고파요", "저는 중학생이에요", "안녕하세요", "황당했어요",
      "안녕하세요 저는 스물다섯 살 취준생이에요", "여기 처음 와 봤는데 도움이 필요해요", "드릴 말씀이 있는데 좀 길어질 것 같아요",
    ]) assert.equal((await turn(message)).ask, undefined, message);
    // Beside a greeting or an introduction, the offer names the sentence that tells.
    for (const [message, told] of [
      ["안녕하세요. 어제 길에서 맞았어요.", "어제 길에서 맞았어요"], ["저는 중학생이에요. 학교에서 왕따를 당하고 있어요.", "학교에서 왕따를 당하고 있어요"],
    ] as const) {
      const reply = await turn(message);
      assert.ok(reply.ask?.type === "record" && reply.answer.includes(`‘${told}’`), reply.answer);
    }
  });

  it("offers what was told beside a question although it names no one", async () => {
    for (const [message, told] of [
      ["어제 회사에서 넘어졌어요. 산재 신청할 수 있나요?", "어제 회사에서 넘어졌어요."], ["어제 길에서 맞았어요. 신고할 수 있나요?", "어제 길에서 맞았어요."],
      ["암호를 잊어버리면 어떻게 하면 되나요? 어제 회사에서 넘어졌어요.", "어제 회사에서 넘어졌어요."],
    ] as const) {
      const reply = await turn(message);
      assert.deepEqual(reply.ask, { type: "record", turnId: reply.ask!.turnId, text: message }, reply.answer);
      assert.deepEqual(reply.inspection.candidates.map((c) => c.quote), [told]);
    }
  });

  it("takes what someone else said, question mark and all, for part of the statement", async () => {
    for (const message of [
      `김민수가 저한테 "너 죽을래?"라고 했어요.`, `김민수가 저한테 '왜 신고했어?'라고 소리쳤어요.`, "김민수가 저한테 왜 신고했냐고 소리쳤어요.", "김민수가 너 죽을래? 라고 했어요",
      `친구가 "왜 그랬어?" 라면서 때렸어요`, "“돈 안 갚을래?” 이렇게 문자가 왔어요", "선배가 너 맞을래? 그랬어요",
    ]) {
      const reply = await turn(message);
      assert.deepEqual(reply.ask, { type: "record", turnId: reply.ask!.turnId, text: message }, message + " → " + reply.answer);
      assert.deepEqual(reply.inspection.candidates.map((c) => c.quote), [message]);
      assert.ok(!reply.answer.includes("전해 들은") || !message.includes("저한테"), reply.answer);
    }
    // A question beside such a statement is still a question, and one that asks outright is no statement.
    const both = await turn(`김민수가 "너 죽을래?"라고 했어요. 신고할 수 있나요?`);
    assert.deepEqual(both.inspection.candidates.map((c) => c.quote), [`김민수가 "너 죽을래?"라고 했어요.`]);
    assert.ok(both.answer.includes("법적 책임을 단정할 수 없습니다"), both.answer);
    for (const message of ["김민수가 저한테 뭐라고 했어요?", "김민수가 뭐라고 했는지 기억이 안 나요"]) assert.equal((await turn(message)).ask, undefined, message);
  });

  it("answers how and where to report from the guide, and keeps the checklist for liability", async () => {
    for (const [message, source] of [
      ["경찰에 어떻게 신고해요?", "report-police"], ["고소장은 어떻게 써요?", "complaint-form"], ["학교폭력은 어디에 신고해요?", "school.help"],
      ["법률 상담은 어디서 받아요?", "legal-aid"], ["월급을 못 받았는데 어디에 신고해요?", "wage.help"],
    ] as const) {
      const reply = await turn(message);
      assert.deepEqual(reply.sources?.map((s) => s.id), [source], message + " → " + reply.answer);
      assert.ok(!reply.answer.includes("법적 책임을 단정"), reply.answer);
    }
    for (const message of [
      "신고할 수 있나요?", "고소하면 이길 수 있어요?", "처벌받나요?", "이거 불법이에요?", "신고하면 어떻게 돼요?", "사기죄로 신고하려면 어떻게 해요?", "김민수가 저를 밀쳤는데 신고할 수 있나요?",
    ])
      assert.ok((await turn(message)).answer.startsWith("이 기록만으로 법적 책임을 단정할 수 없습니다."), message);
    // A bare question is answered for the matter just told, and without one by the numbers or the steps.
    const about = (text: string) => ({ lastRecorded: { turnId: "s1", text }, records: [{ quote: text, datetime: null, turnId: "s1", textOnly: true, supports: [] }] });
    assert.deepEqual((await turn("어디에 신고해요?", null, about("사장님이 월급을 안 줬어요."))).sources?.map((s) => s.id), ["wage.help"]);
    assert.deepEqual((await turn("그럼 어디에 신고하면 돼요?", null, about("어제 학교에서 왕따를 당했어요."))).sources?.map((s) => s.id), ["school.help"]);
    // The statement being talked about comes before the one filed last.
    const offered = { type: "record" as const, turnId: "s2", text: "어제 학교에서 왕따를 당했어요." };
    assert.deepEqual((await turn("어디에 신고해요?", offered, about("사장님이 월급을 안 줬어요."))).sources?.map((s) => s.id), ["school.help"]);
    for (const extra of [{}, about("어제 회사에서 넘어졌어요.")]) {
      assert.ok((await turn("어디에 신고해요?", null, extra)).answer.startsWith("범죄 신고는 112"));
      assert.ok((await turn("신고는 어떻게 해요?", null, extra)).answer.startsWith("긴급한 일은 112에 전화하거나"));
    }
    // What was asked just before counts as the matter too; an answer, a greeting or a question about the app does not.
    const after = (text: string) => ({ history: [{ text, reply: "네." }] });
    assert.deepEqual((await turn("어디에 신고해요?", null, after("월급을 못 받았는데 어떻게 해요?"))).sources?.map((s) => s.id), ["wage.help"]);
    for (const text of ["네, 기록해 주세요", "타임라인이 뭐예요?", "이거 누가 봐요?", "안녕하세요"])
      assert.ok((await turn("신고는 어떻게 해요?", null, after(text))).answer.startsWith("긴급한 일은 112에 전화하거나"), text);
    for (const message of ["어디에 신고할 수 있어요?", "신고할 수 있는 곳이 어디예요?"]) assert.ok((await turn(message)).answer.startsWith("범죄 신고는 112"), message);
    for (const message of ["이 기록으로 신고는 어떻게 해요?", "보고서로 신고하려면 어떻게 해요?"]) assert.ok((await turn(message)).answer.startsWith("긴급한 일은 112에 전화하거나"), message);
    // How to write a record in the app is no answer to how to report.
    assert.equal((await turn("타임라인으로 신고는 어떻게 해요?")).sources, undefined);
    // Beside a statement the same answer stands above the offer.
    const beside = await turn("지난주에 월급을 못 받았어요. 어디에 신고해요?");
    assert.deepEqual(beside.sources?.map((s) => s.id), ["wage.help"]);
    assert.equal(beside.ask?.type, "record");
    assert.ok((await turn("어제 김민수가 저를 밀쳤어요. 신고는 어떻게 해요?")).answer.startsWith("긴급한 일은 112에 전화하거나"));
  });

  it("puts a statement off only when the whole message does", async () => {
    const offered: Pending = { type: "record", turnId: "s3", text: "박지훈이 제 가방을 던졌어요." };
    const filedOnce = { lastRecorded: statement, records: [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }] };
    for (const message of [
      "나중에 할게요", "네 나중에 할게요", "네 좋아요 나중에 해요", "그래요 다음에 해요", "좋아요 근데 나중에요", "잠깐만요", "아직요", "네 잠깐만 기다려 주세요", "네 아직은 안 해요", "찾고 있어요", "정리 중이에요",
      "퇴근하고 할게요", "주말에 올릴게요", "저녁에 올리려고요", "내일 적겠습니다", "알아볼게요", "엄마한테 물어볼게요", "오늘은 안 할게요", "일단 넘어갈게요", "이번엔 넘어갈게요",
    ]) {
      const reply = await turn(message, offered);
      assert.equal(reply.action, undefined, message);
      assert.ok(reply.answer.includes("아직 기록하지 않았어요"), message + " → " + reply.answer);
    }
    // Without a word that keeps it to now, passing is a no.
    for (const message of ["안 할게요", "넘어갈게요"]) assert.deepEqual((await turn(message, offered)).action, { type: "skip", turnId: "s3" }, message);
    // Asked when it was, "오늘은 안 할게요" and "내일 할게요" name no day of the event.
    for (const message of ["오늘은 안 할게요", "내일 할게요"]) {
      const reply = await turn(message, asking("시점"), filedOnce);
      assert.equal(reply.action, undefined, message);
      assert.ok(reply.ask?.type === "detail" && reply.ask.topic !== "시점", message);
    }
    // The same words inside something new are part of it, whatever is being asked.
    for (const message of ["김민수가 아직 돈을 안 갚았어요", "쌤이 잠깐 오라고 해서 갔는데 때렸어요", "김민수가 다음에 또 오겠다고 했어요", "김민수가 지금 집 앞에 와 있어요", "그날 말고 어제도 문자가 왔어요"])
      for (const open of [offered, { type: "evidence", ...statement }, asking("시점")] as Pending[]) {
        const reply = await turn(message, open, filedOnce);
        assert.equal(reply.action, undefined, message);
        assert.deepEqual(reply.ask, { type: "record", turnId: reply.ask!.turnId, text: message }, message + " → " + reply.answer);
      }
    // And inside an answer they leave it an answer.
    for (const [message, topic, patch] of [
      ["생각해 보니 12월 3일이었어요", "시점", { datetime: "2026-12-03T00:00:00+09:00", approximate: true }],
      ["어제 퇴근하고 잠깐 들렀을 때요", "시점", { datetime: "2026-12-31T00:00:00+09:00", approximate: true }],
      ["잠깐 들른 편의점에서요", "장소", { location: "잠깐 들른 편의점" }], ["잠깐이지만 직접 봤어요", "알게 된 경위", { basis: "직접 경험" }],
    ] as const)
      assert.deepEqual((await turn(message, asking(topic), filedOnce)).action, { type: "detail", turnId: "s1", ...patch }, message);
    // Of the material: still there, to be looked for, or gone.
    const material: Pending = { type: "evidence", ...statement };
    assert.equal((await turn("문자 아직 있어요", material, filedOnce)).action?.type, "attach");
    for (const message of ["나중에 할게요", "찾아볼게요", "확인할게요", "기억이 없어요"]) assert.equal((await turn(message, material, filedOnce)).action, undefined, message);
    assert.equal((await turn("엄마가 다 지웠어요", material, filedOnce)).action?.type, "text-only");
    assert.equal((await turn("김민수가 제 사진을 지웠어요", material, filedOnce)).ask?.type, "record", "someone else's act is told, not answered");
    // A yes in more words files it; marks without a word answer nothing.
    for (const message of ["네 다 적어 주세요", "네 확실해요"]) assert.deepEqual((await turn(message, offered)).action, { type: "record", turnId: "s3" }, message);
    const marks = await turn("...", offered);
    assert.equal(marks.action, undefined);
    assert.deepEqual(marks.ask, offered);
  });

  it("offers what goes on from the statement as a record of its own, whatever is being asked", async () => {
    const extra = { lastRecorded: statement, records: [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }] };
    const states: Pending[] = [null, { type: "record", turnId: "s3", text: "박지훈이 제 가방을 던졌어요." }, { type: "evidence", ...statement }, asking("시점"), asking("장소"), asking("알게 된 경위")];
    for (const message of ["그리고 경찰을 불렀어요", "그 뒤에 이사했어요", "다시 찾아왔어요", "또 연락 왔어요", "그래서 돈을 보냈어요", "누가 제 사진을 올렸어요", "왕따 당했어요"])
      for (const open of states) {
        const reply = await turn(message, open, extra);
        assert.equal(reply.action, undefined, message);
        assert.deepEqual(reply.ask, { type: "record", turnId: reply.ask?.turnId, text: message }, `${open?.type}: ${message} → ${reply.answer}`);
      }
    // How it was or felt goes on from it too, but nothing new happened. Neither did it when the speaker is back.
    for (const message of ["근데 괜찮았어요", "그래서 무서웠어요", "다시 왔어요", "그래서 왔어요"])
      for (const open of [null, asking("시점")]) assert.notEqual((await turn(message, open, extra)).ask?.type, "record", message);
    // A long answer that only tells how the speaker feels leaves the question open; an event beside the feeling is offered.
    const feeling = await turn("생각만 해도 너무 무섭고 힘들어요", asking("시점"), extra);
    assert.deepEqual([feeling.action, feeling.ask], [undefined, asking("시점")]);
    assert.equal((await turn("너무 무서워요. 어제 맞았어요", asking("시점"), extra)).ask?.type, "record");
    // "이만할게요" closes the talk for now.
    for (const message of ["오늘은 이만할게요", "이만 줄일게요"]) for (const open of states) assert.deepEqual((await turn(message, open, extra)).action, { type: "pause" }, message);
  });

  it("reflects who did what first when several sentences can be filed", async () => {
    const reply = await turn("어제 넘어졌어요. 김민수가 저를 밀쳤어요.");
    assert.ok(reply.answer.includes("‘김민수가 저를 밀쳤어요’") && reply.answer.includes("모두 2개"), reply.answer);
  });

  it("reads how the speaker knows after the words that lead to it", async () => {
    const extra = { lastRecorded: statement, records: [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }] };
    for (const [message, basis] of [
      ["다음 날 동료한테 들었어요", "전해 들음"], ["그 뒤에 친구한테 들었어요", "전해 들음"], ["선생님께요", "전해 들음"], ["단톡방에서요", "자료에서 확인"], ["카톡으로요", "자료에서 확인"],
    ] as const)
      assert.deepEqual((await turn(message, asking("알게 된 경위"), extra)).action, { type: "detail", turnId: "s1", basis }, message);
    const insult = await turn("그리고 또 욕을 들었어요", asking("알게 된 경위"), extra);
    assert.deepEqual([insult.action, insult.ask?.type], [undefined, "record"]);
  });

  it("offers another event told while a detail is asked, and writes only answers onto the record", async () => {
    const PUSHED = { turnId: "s1", text: "김민수가 저를 밀쳤어요." };
    const extra = { lastRecorded: PUSHED, records: [{ quote: PUSHED.text, datetime: null, turnId: "s1", textOnly: true, supports: [] }] };
    const about = (topic: string): Pending => ({ type: "detail", topic, ...PUSHED });
    for (const [message, topic] of [
      ["오늘은 병원에 다녀왔어요", "장소"], ["어제는 지갑을 잃어버렸어요", "장소"], ["오늘은 회사에서 해고당했어요", "장소"], ["그리고 지난주에는 월급을 못 받았어요", "장소"],
      ["오늘은 회사에서 해고당했어요", "시점"], ["지난주에는 월급을 못 받았어요", "시점"], ["어제는 회사에서 넘어졌어요", "알게 된 경위"],
      ["저번에도 때렸어요", "시점"], ["저번에도 때렸어요", "장소"],
    ] as const) {
      const reply = await turn(message, about(topic), extra);
      assert.equal(reply.action, undefined, message + " → " + JSON.stringify(reply.action));
      assert.deepEqual(reply.ask, { type: "record", turnId: reply.ask!.turnId, text: message }, message);
    }
    // More about the same event is its time, its place or how it is known.
    for (const [message, topic, patch] of [
      ["어제 저녁에 밀쳤어요", "시점", { datetime: "2026-12-31T00:00:00+09:00" }], ["어제 그랬어요", "시점", { datetime: "2026-12-31T00:00:00+09:00" }],
      ["오늘 처음이에요", "시점", { datetime: "2027-01-01T00:00:00+09:00" }],
      ["길에서 맞았어요", "장소", { location: "길" }], ["아니요, 학교 앞이었어요", "장소", { location: "학교 앞" }],
      ["그건 아니고 어제 친구한테 들었어요", "알게 된 경위", { basis: "전해 들음" }], ["다른 사람이 봄", "알게 된 경위", { basis: "전해 들음" }],
      ["저도 그 자리에 있었어요", "알게 된 경위", { basis: "직접 경험" }], ["그건 제가 직접 봤어요", "알게 된 경위", { basis: "직접 경험" }],
      // "에게요" is no "…ㄹ게요": nothing is put off.
      ["어제 친구에게요", "알게 된 경위", { basis: "전해 들음" }],
    ] as const) {
      const { action } = await turn(message, about(topic), extra);
      assert.ok(action?.type === "detail" && action.turnId === "s1", message + " → " + JSON.stringify(action));
      for (const [key, value] of Object.entries(patch)) assert.equal(action[key as keyof typeof action], value, message);
    }
  });

  it("reads the place out of a short answer and nothing that is not one", () => {
    for (const [answer, place] of [
      ["집이요", "집"], ["길에서요", "길"], ["차 안이요", "차 안"], ["길에서 그랬어요", "길"], ["학교였습니다", "학교"], ["회사 앞이었던 것 같아요", "회사 앞"], ["학교 앞이었던 걸로 기억해요", "학교 앞"],
      ["어제 퇴근하고 회사 앞에서 맞았어요", "회사 앞"], ["12월 3일에 회사에서 그랬어요", "회사"], ["회사에 있을 때요", "회사"], ["집에 가다가 맞았어요", "집에 가는 길"],
      ["학원 끝나고 집에 가다가 맞았어요", "집에 가는 길"], ["카톡으로요", "카톡"], ["김민수가 다니는 학원 앞에서요", "김민수가 다니는 학원 앞"],
      ["어제는 지갑을 잃어버렸어요", null], ["병원에 갔어요", null], ["정리해줘", null], ["어제 저녁이요", null], ["기억이 안 나요", null], ["네", null], ["회사 말고 어제 갔던 카페 앞에서요", "어제 갔던 카페 앞"],
    ] as const)
      assert.equal(readDetail("장소", answer, NEW_YEAR)?.location ?? null, place, answer);
    // A day that is only turned down is not when it was.
    assert.equal(readDetail("시점", "어제는 아니에요", NEW_YEAR), null);
  });

  it("asks for the right day when only the wrong one is pointed out, and takes other news for news", async () => {
    const extra = { lastRecorded: statement, records: [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }] };
    const wrong = await turn("날짜가 틀렸어요", null, extra);
    assert.equal(wrong.action, undefined);
    assert.ok(wrong.answer.startsWith("맞는 날짜를 알려 주세요."), wrong.answer);
    for (const message of ["그게 아니라 오늘 병원에서 진단서를 받았어요", "그건 아니고 오늘 다시 전화가 왔어요"]) {
      const reply = await turn(message, null, extra);
      assert.equal(reply.action, undefined, message);
      assert.equal(reply.ask?.type, "record", message + " → " + reply.answer);
    }
    // A correction told with the act is a statement, and with nothing filed there is nothing to set right.
    const act = "김민수가 저를 때린 건 31일이 아니라 다음 날이었어요";
    assert.equal((await turn(act, null, extra)).ask?.text, act);
    assert.ok(!(await turn("날짜가 틀렸어요")).answer.includes("맞는 날짜를 알려 주세요"));
    // A record that held no day is given one, not corrected.
    const undated = { lastRecorded: { turnId: "s8", text: "김민수가 저를 밀쳤어요." }, records: [{ quote: "김민수가 저를 밀쳤어요.", datetime: null, turnId: "s8", textOnly: true, supports: [] }] };
    const given = await turn("12월 12일이 아니라 12월 13일이었어요", null, undated);
    assert.equal(given.action?.type === "detail" && given.action.datetime, "2026-12-13T00:00:00+09:00");
    assert.ok(!given.answer.includes("말씀하신 대로 고쳤어요"), given.answer);
  });

  it("takes back a record or an offer in the words people use for it", async () => {
    const extra = { lastRecorded: statement, records: [{ quote: statement.text, datetime: "2026-12-31T00:00:00+09:00", turnId: "s1", textOnly: true, supports: [] }] };
    const offered: Pending = { type: "record", turnId: "s3", text: "박지훈이 제 가방을 던졌어요." };
    for (const message of [
      "방금 기록 취소해 주세요 부탁드려요", "방금 그거 기록 취소해 주세요", "실수로 눌렀어요 방금 기록 취소해 주세요", "방금 기록을 타임라인에서 빼 주세요", "방금 거 취소", "그거 삭제요",
      "기록 취소해 주세요. 실수예요", "이 기록 지워 주세요, 실수로 눌렀어요",
    ])
      assert.deepEqual((await turn(message, null, extra)).action, { type: "unrecord", turnId: "s1" }, message);
    // "방금 적은 문장" is the statement on offer; "방금 기록" is the record filed before it, and the offer stays open.
    for (const message of ["방금 적은 문장 빼 주세요", "방금 말한 거 취소해 주세요", "방금 쓴 거 지워 주세요"])
      assert.deepEqual((await turn(message, offered, extra)).action, { type: "skip", turnId: "s3" }, message);
    const slip = await turn("잘못 눌렀어요. 방금 기록 취소해 주세요.", offered, extra);
    assert.deepEqual(slip.action, { type: "unrecord", turnId: "s1" });
    assert.deepEqual(slip.ask, offered);
    // What someone else asked for is told, not obeyed.
    const told = await turn("김민수가 방금 기록을 지워 달라고 했어요", null, extra);
    assert.equal(told.action, undefined);
    assert.equal(told.ask?.type, "record");
  });

  it("answers the speaker's own crisis words in any form, and quotes of another's as a statement", async () => {
    for (const message of [
      "김민수가 저를 괴롭혀서 자살하고 싶어요.", "김민수가 저를 때려서 목숨을 끊고 싶어요.", "김민수가 계속 괴롭혀서 극단적인 선택을 생각하고 있어요.", "김민수가 저를 때려서 자살 시도를 했어요.",
      "김민수가 괴롭혀서 자살하려고 했어요.", "김민수가 괴롭혀서 친구한테 죽고 싶다고 했어요.", `김민수가 저를 때려서 "죽고 싶다"라고 일기에 썼어요.`, `제가 김민수한테 "죽고 싶어"라고 했어요.`,
      "김민수가 저를 때리는데 저는 죽고 싶다고 말했어요.", "김민수가 저를 괴롭히고 저는 자살하려고 했어요.", "김민수가 제가 자살 시도했다고 소문냈어요.",
    ]) {
      const reply = await turn(message);
      assert.ok(reply.answer.includes("109") && reply.answer.includes("112"), message + " → " + reply.answer);
      assert.equal(reply.ask, undefined, message);
      assert.equal(reply.model, "상담 진행 안내", message);
    }
    for (const message of [
      `김민수가 저한테 "죽고 싶어?"라고 했어요.`, `김민수가 저를 밀치면서 "죽고 싶냐?" 그랬어요.`, "김민수가 화가 나서 저한테 죽고 싶냐고 했어요.", "김민수가 술에 취해서 저한테 죽고 싶다고 했어요.",
      "김민수가 자살하려고 했어요.", "김민수가 자살 생각이 있냐고 물었어요.", "김민수가 저한테 극단적인 생각이 드냐고 했어요.",
    ]) {
      const reply = await turn(message);
      assert.ok(!reply.answer.includes("109"), message + " → " + reply.answer);
      assert.equal(reply.ask?.type, "record", message);
    }
  });

  it("takes only a question about who can see it for one about privacy", async () => {
    for (const message of ["이거 누가 봐요?", "누가 봐요?", "이거 누가 봄?", "다른 사람도 볼 수 있어요?", "회사에 저장돼요?", "이거 클라우드에 올라가나요?"])
      assert.ok((await turn(message, null, { records })).answer.includes("암호화 보관함에만 저장돼요"), message);
    for (const message of ["다른 사람이 봤어요", "누가 봤어요", "이 자료는 회사에 저장돼요", "이거 회사로 가요"]) assert.notEqual((await turn(message, null, { records })).model, "앱 안내", message);
  });
});

describe("stored records", () => {
  const TURN = "어제 김민수가 이서연에게 30만 원을 송금했어요.";
  function caseWithTurn() {
    const c: DeviceCase = newCase("테스트");
    const reply = { answer: "…", intent: "진술", model: "m", inspection: inspect(TURN) } satisfies NonNullable<InterviewTurn["reply"]>;
    c.conversation = [{ id: "turn-1", sceneId: "turn-1", text: TURN, date: DATE, createdAt: new Date().toISOString(), reply }];
    c.evidence.push({ id: "file-1", name: "이체내역.txt", type: "text/plain", hash: "h", size: 10, text: "김민수가 이서연에게 30만원을 송금했다.", date: DATE, createdAt: new Date().toISOString() });
    return { c, candidateIds: recordable(reply.inspection).map((v) => v.id) };
  }
  const file = { hash: "abc", size: 60, type: "text/plain", name: "글 기록 · 2026-11-30" };

  it("files a turn as a text record that exists before any material", () => {
    const { c, candidateIds } = caseWithTurn();
    const events = recordTurn(c, "turn-1", file, candidateIds);
    assert.equal(events.length, 1);
    assert.equal(events[0].quote, TURN);
    assert.equal(events[0].datetime, "2026-11-29T00:00:00+09:00");
    const record = c.evidence.find((e) => e.id === "turn-1")!;
    assert.equal(record.origin, "chat");
    assert.equal(record.text, TURN);
    assert.equal(isChatRecord(c, record), true);
    assert.equal(isChatRecord(c, c.evidence[0]), false);
    recordTurn(c, "turn-1", file, candidateIds);
    assert.equal(turnEvents(c, "turn-1").length, 1, "recording twice does not duplicate");
    validateState({ version: 1, cases: [c] });
  });
  it("links material to a record, updates the link and removes it", () => {
    const { c, candidateIds } = caseWithTurn();
    assert.throws(() => linkSupport(c, "turn-1", { evidenceId: "file-1", status: "supports" }), /먼저 이 내용을 기록/);
    const [event] = recordTurn(c, "turn-1", file, candidateIds);
    linkSupport(c, "turn-1", { evidenceId: "file-1", quote: "김민수가 이서연에게 30만원을 송금했다.", status: "supports", notes: ["인물 일치", "금액 일치"] });
    linkSupport(c, "turn-1", { evidenceId: "file-1", status: "conflict", notes: ["금액 다름"] });
    assert.equal(event.supports?.length, 1);
    assert.equal(event.supports?.[0].status, "conflict");
    assert.throws(() => linkSupport(c, "turn-1", { evidenceId: "missing", status: "attached" }), /찾지 못했어요/);
    assert.throws(() => linkSupport(c, "turn-1", { evidenceId: "turn-1", status: "attached" }), /찾지 못했어요/);
    validateState({ version: 1, cases: [c] });
    setEventSupport(c, event.id, { evidenceId: "file-1", remove: true });
    assert.deepEqual(event.supports, []);
    setEventSupport(c, event.id, { evidenceId: "file-1", status: "attached" });
    assert.equal(event.supports?.[0].status, "attached");
    c.locked = true;
    assert.throws(() => setEventSupport(c, event.id, { evidenceId: "file-1", remove: true }), /잠긴 사건/);
  });
  it("takes a text record back off the timeline and keeps linked files", () => {
    const { c, candidateIds } = caseWithTurn();
    recordTurn(c, "turn-1", file, candidateIds);
    linkSupport(c, "turn-1", { evidenceId: "file-1", status: "supports" });
    assert.equal(unrecordTurn(c, "turn-1"), 1);
    assert.deepEqual(c.events, []);
    assert.deepEqual(c.evidence.map((e) => e.id), ["file-1"]);
    assert.equal(c.conversation!.length, 1, "the words stay in the conversation");
    assert.equal(unrecordTurn(c, "turn-1"), 0);
    assert.throws(() => unrecordTurn(c, "file-1"), /글 기록만 취소/);
    recordTurn(c, "turn-1", file, candidateIds);
    c.locked = true;
    assert.throws(() => unrecordTurn(c, "turn-1"), /잠긴 사건/);
    validateState({ version: 1, cases: [c] });
  });
  it("writes details onto the record and validates the stored question", () => {
    const { c, candidateIds } = caseWithTurn();
    const [event] = recordTurn(c, "turn-1", file, candidateIds);
    detailTurn(c, "turn-1", { location: "회사 사무실", basis: "직접 경험" });
    detailTurn(c, "turn-1", { datetime: "2026-11-27T00:00:00+09:00", approximate: true });
    assert.deepEqual([event.location, event.basis, event.datetime, event.approximate], ["회사 사무실", "직접 경험", "2026-11-27T00:00:00+09:00", true]);

    c.conversation![0].reply!.ask = { type: "record", turnId: "turn-1", text: TURN };
    c.conversation!.push({ id: "turn-2", text: "자료 첨부 · 이체내역.txt", date: DATE, createdAt: new Date().toISOString(), attachment: { evidenceId: "file-1", name: "이체내역.txt", forTurnId: "turn-1" } });
    validateState({ version: 1, cases: [c] });
    c.conversation![0].reply!.ask = { type: "delete-everything", turnId: "turn-1", text: TURN };
    assert.throws(() => validateState({ version: 1, cases: [c] }), /보관함 구조/);
  });
  it("changes only the records on the day a correction takes back", () => {
    const TWO = "어제 김민수가 저를 밀쳤어요. 11월 12일에는 박지훈이 저한테 욕을 했어요.";
    const c: DeviceCase = newCase("테스트");
    const reply = { answer: "…", intent: "진술", model: "m", inspection: inspect(TWO) } satisfies NonNullable<InterviewTurn["reply"]>;
    c.conversation = [{ id: "turn-1", sceneId: "turn-1", text: TWO, date: DATE, createdAt: new Date().toISOString(), reply }];
    const [first, second] = recordTurn(c, "turn-1", file, recordable(reply.inspection).map((v) => v.id));
    assert.ok(first.datetime && second.datetime && first.datetime !== second.datetime);
    const kept = second.datetime;
    detailTurn(c, "turn-1", { datetime: "2026-11-28T00:00:00+09:00", approximate: true, replaces: first.datetime!.slice(0, 10) });
    assert.deepEqual([first.datetime, second.datetime], ["2026-11-28T00:00:00+09:00", kept]);
    // An hour set in the edit form stays, and stays exact, when the day is set right; an hour told anew is as sure as it is told.
    Object.assign(first, { datetime: "2026-11-28T19:30:00+09:00", approximate: false });
    detailTurn(c, "turn-1", { datetime: "2026-11-27T19:30:00+09:00", approximate: true, replaces: "2026-11-28" });
    assert.deepEqual([first.datetime, first.approximate], ["2026-11-27T19:30:00+09:00", false]);
    detailTurn(c, "turn-1", { datetime: "2026-11-27T20:00:00+09:00", approximate: true, replaces: "2026-11-27" });
    assert.deepEqual([first.datetime, first.approximate], ["2026-11-27T20:00:00+09:00", true]);
    c.conversation[0].reply!.ask = { type: "record", turnId: "turn-1", text: TWO, datetime: "2026-11-13T00:00:00+09:00", approximate: true, replaces: "2026-11-12" };
    validateState({ version: 1, cases: [c] });
    c.conversation[0].reply!.ask = { type: "record", turnId: "turn-1", text: TWO, replaces: "어제" };
    assert.throws(() => validateState({ version: 1, cases: [c] }), /보관함 구조/);
  });
  it("puts a time corrected before filing on the record whichever way it is filed", () => {
    const TWO = "어제 김민수가 저를 밀쳤어요. 11월 12일에는 박지훈이 저한테 욕을 했어요.";
    const c: DeviceCase = newCase("테스트");
    const reply = { answer: "…", intent: "진술", model: "m", inspection: inspect(TWO) } satisfies NonNullable<InterviewTurn["reply"]>;
    const [shove, swear] = recordable(reply.inspection);
    // The user set the first sentence's day right, then went on to something else without answering.
    c.conversation = [
      { id: "turn-1", sceneId: "turn-1", text: TWO, date: DATE, createdAt: new Date().toISOString(), reply: { ...reply, ask: { type: "record", turnId: "turn-1", text: TWO } } },
      {
        id: "turn-2", text: "어제가 아니라 그저께였어요", date: DATE, createdAt: new Date().toISOString(),
        reply: {
          answer: "…", intent: "정정", model: "m", inspection: { ...inspect("어제가 아니라 그저께였어요"), candidates: [], relations: [] },
          ask: { type: "record", turnId: "turn-1", text: TWO, datetime: "2026-11-28T00:00:00+09:00", approximate: true, replaces: shove.datetime!.slice(0, 10) },
        },
      },
      { id: "turn-3", text: "오늘은 이서연이 제 우산을 부러뜨렸어요.", date: DATE, createdAt: new Date().toISOString(), reply: { answer: "…", intent: "진술", model: "m", inspection: inspect("오늘은 이서연이 제 우산을 부러뜨렸어요.") } },
    ];
    validateState({ version: 1, cases: [c] });
    // Filed from its card, one sentence at a time: the corrected day goes on the sentence it was about only.
    const [second] = recordTurn(c, "turn-1", file, [swear.id]);
    assert.equal(second.datetime, swear.datetime, "the other sentence keeps its own day");
    const first = recordTurn(c, "turn-1", file, [shove.id]).find((e) => e.candidateId === shove.id)!;
    assert.equal(first.datetime, "2026-11-28T00:00:00+09:00");
    // A correction that names no day ("아니요, 그저께였어요" about a statement without one) is the whole message's.
    const PLAIN = "김민수가 저를 밀쳤어요. 그날 밤에는 잠을 한숨도 못 잤어요.";
    const plain = inspect(PLAIN);
    const [main] = recordable(plain);
    const aside = plain.candidates.find((v) => v.id !== main.id)!;
    c.conversation.push(
      { id: "turn-4", sceneId: "turn-4", text: PLAIN, date: DATE, createdAt: new Date().toISOString(), reply: { answer: "…", intent: "진술", model: "m", inspection: plain } },
      {
        id: "turn-5", text: "아니요, 그저께였어요", date: DATE, createdAt: new Date().toISOString(),
        reply: { answer: "…", intent: "정정", model: "m", inspection: { ...plain, candidates: [], relations: [] }, ask: { type: "record", turnId: "turn-4", text: PLAIN, datetime: "2026-11-28T00:00:00+09:00", approximate: true } },
      },
    );
    const [pushed] = recordTurn(c, "turn-4", file, [main.id]);
    assert.equal(pushed.datetime, "2026-11-28T00:00:00+09:00");
    // The record is then given another time; filing the message's other sentence afterwards leaves it alone.
    detailTurn(c, "turn-4", { datetime: "2026-11-26T00:00:00+09:00", approximate: true });
    const sleepless = recordTurn(c, "turn-4", file, [aside.id]).find((e) => e.candidateId === aside.id)!;
    assert.deepEqual([pushed.datetime, sleepless.datetime], ["2026-11-26T00:00:00+09:00", "2026-11-28T00:00:00+09:00"]);
    // What was changed on a record since is not set back when another sentence of the message is filed.
    detailTurn(c, "turn-1", { datetime: "2026-11-27T00:00:00+09:00", approximate: true, replaces: "2026-11-28" });
    recordTurn(c, "turn-1", file, [shove.id, swear.id]);
    assert.deepEqual([first.datetime, second.datetime], ["2026-11-27T00:00:00+09:00", swear.datetime]);
    // Nor is how the user knows, set on the first record in the edit form, when the second sentence is filed.
    c.conversation.push({ id: "turn-6", sceneId: "turn-6", text: TWO, date: DATE, createdAt: new Date().toISOString(), reply: { ...reply, ask: { type: "record", turnId: "turn-6", text: TWO, basis: "직접 경험" } } });
    const [seen] = recordTurn(c, "turn-6", file, [shove.id]);
    assert.equal(seen.basis, "직접 경험");
    seen.basis = "전해 들음";
    assert.deepEqual(recordTurn(c, "turn-6", file, [swear.id]).map((e) => e.basis), ["전해 들음", "직접 경험"]);
    // A record the timeline screen stored in UTC is matched by its day in Korea.
    second.datetime = "2026-11-11T15:00:00.000Z";
    detailTurn(c, "turn-1", { datetime: "2026-11-13T00:00:00+09:00", approximate: true, replaces: "2026-11-12" });
    assert.deepEqual([first.datetime, second.datetime], ["2026-11-27T00:00:00+09:00", "2026-11-13T00:00:00+09:00"]);
  });
  it("remembers that a statement was turned down or taken back", () => {
    const { c, candidateIds } = caseWithTurn();
    assert.equal(c.conversation![0].declined, undefined);
    declineTurn(c, "turn-1");
    assert.equal(c.conversation![0].declined, true);
    assert.equal(validateState(JSON.parse(JSON.stringify({ version: 1, cases: [c] }))).cases[0].conversation![0].declined, true);
    // It can still be filed from its card, and taking the record back turns it down again.
    delete c.conversation![0].declined;
    recordTurn(c, "turn-1", file, candidateIds);
    assert.equal(c.conversation![0].declined, undefined);
    unrecordTurn(c, "turn-1");
    assert.equal(c.conversation![0].declined, true);
    // What is counted as waiting to be filed follows it: not the wording of the next message.
    const LATER = "아니 근데 오늘은 이서연이 제 우산을 부러뜨렸어요.";
    const TWO = "김민수가 저를 밀쳤어요. 그날 밤에는 잠을 한숨도 못 잤어요.";
    const say = (id: string, text: string): InterviewTurn => ({ id, sceneId: id, text, date: DATE, createdAt: new Date().toISOString(), reply: { answer: "…", intent: "진술", model: "m", inspection: inspect(text) } });
    const w: DeviceCase = newCase("테스트");
    w.conversation = [say("a", TURN), say("b", LATER), say("c", TWO)];
    assert.deepEqual(waitingTurns(w).map((t) => t.id), ["a", "b", "c"], "a statement that begins with ‘아니’ turns nothing down");
    declineTurn(w, "a");
    assert.deepEqual(waitingTurns(w).map((t) => t.id), ["b", "c"]);
    // A sentence the assistant did not offer, filed on its own, leaves the offered one waiting.
    const two = w.conversation[2].reply!.inspection;
    const [offered] = recordable(two);
    recordTurn(w, "c", file, [two.candidates.find((v) => v.id !== offered.id)!.id]);
    assert.deepEqual(unfiledSentences(w, w.conversation[2]).map((v) => v.id), [offered.id]);
    assert.deepEqual(waitingTurns(w).map((t) => t.id), ["b", "c"]);
    // Two sentences the assistant offered: filing one leaves the other waiting, filing both leaves none.
    const p: DeviceCase = newCase("테스트");
    p.conversation = [say("d", "어제 김민수가 저를 밀쳤어요. 그저께는 박지훈이 제 가방을 던졌어요.")];
    const both = recordable(p.conversation[0].reply!.inspection);
    assert.equal(both.length, 2);
    recordTurn(p, "d", file, [both[0].id]);
    assert.deepEqual(unfiledSentences(p, p.conversation[0]).map((v) => v.id), [both[1].id]);
    assert.deepEqual(waitingTurns(p).map((t) => t.id), ["d"]);
    recordTurn(p, "d", file, [both[1].id]);
    assert.deepEqual(unfiledSentences(p, p.conversation[0]), []);
    assert.deepEqual(waitingTurns(p), []);
    // "The one just filed" is the statement filed last, not the last statement that is filed.
    recordTurn(w, "b", file, recordable(w.conversation[1].reply!.inspection).map((v) => v.id));
    turnEvents(w, "b")[0].createdAt = "2026-11-30T01:00:00.000Z";
    turnEvents(w, "c")[0].createdAt = "2026-11-30T00:30:00.000Z";
    assert.equal(lastFiledTurn(w)?.id, "b");
    recordTurn(w, "a", file, recordable(w.conversation[0].reply!.inspection).map((v) => v.id));
    turnEvents(w, "a")[0].createdAt = "2026-11-30T02:00:00.000Z";
    assert.equal(lastFiledTurn(w)?.id, "a");
    assert.equal(lastFiledTurn(newCase("빈 사건")), null);
    // Taking a record back does not put it among the waiting ones again.
    unrecordTurn(w, "b");
    assert.deepEqual(waitingTurns(w).map((t) => t.id), ["c"]);
    // A conversation stored before turns kept the answer is read from the message that answered the
    // offer: a no, or a yes whose record is gone, is not waiting. A statement that was never answered is.
    const offer = (id: string, text: string): InterviewTurn => {
      const t = say(id, text);
      t.reply!.ask = { type: "record", turnId: id, text };
      return t;
    };
    const answer = (id: string, text: string): InterviewTurn => {
      const t = say(id, text);
      t.reply!.inspection = { ...t.reply!.inspection, candidates: [], relations: [] };
      return t;
    };
    const old: DeviceCase = newCase("예전 대화");
    old.conversation = [
      offer("o1", TURN), answer("o2", "아니요, 넘어갈게요"), offer("o3", TWO), answer("o4", "네, 기록해 주세요"),
      offer("o5", "어제 박지훈이 제 가방을 던졌어요."), offer("o6", LATER), answer("o7", "네 나중에 할게요"),
    ];
    assert.deepEqual(old.conversation.map((t) => turnedDown(old, t)), [true, false, true, false, false, false, false]);
    assert.deepEqual(waitingTurns(old).map((t) => t.id), ["o5", "o6"]);
    // Marks without a word answered nothing.
    const dots: DeviceCase = newCase("예전 대화");
    dots.conversation = [offer("o8", TURN), answer("o9", "...")];
    assert.deepEqual(waitingTurns(dots).map((t) => t.id), ["o8"]);
    // The yes still stands while its record is on the timeline.
    recordTurn(old, "o3", file, recordable(old.conversation[2].reply!.inspection).map((v) => v.id));
    assert.equal(turnedDown(old, old.conversation[2]), false);
    c.conversation![0].declined = "네" as unknown as boolean;
    assert.throws(() => validateState({ version: 1, cases: [c] }), /보관함 구조/);
    c.conversation![0].declined = true;
    c.locked = true;
    assert.throws(() => declineTurn(c, "turn-1"), /잠긴 사건/);
  });
  it("does not list a time or a place the record already holds among what to settle", () => {
    const SHOVE = "김민수가 저를 밀쳤어요.";
    const documents = [{ id: "turn-1", name: "글 기록", text: SHOVE, date: DATE, analysis: inspect(SHOVE) }];
    const open = caseBrief({ title: "테스트", events: [{ quote: SHOVE, datetime: null, approximate: true, textOnly: true, supports: [] }], documents });
    assert.ok(open.gaps.some((g) => g.startsWith("시점")) && open.gaps.some((g) => g.startsWith("장소")), open.gaps.join(" / "));
    const answered = caseBrief({
      title: "테스트",
      events: [{ quote: SHOVE, datetime: "2026-11-29T00:00:00+09:00", approximate: true, location: "회사 주차장", textOnly: true, supports: [] }],
      documents,
    });
    assert.ok(!answered.gaps.some((g) => g.startsWith("시점") || g.startsWith("장소")), answered.gaps.join(" / "));
  });
  it("puts unbacked text records first among what to settle before a consultation", () => {
    const analysis = inspect(TURN);
    const brief = caseBrief({
      title: "테스트",
      events: [
        { quote: TURN, datetime: "2026-11-29T00:00:00+09:00", approximate: true, textOnly: true, supports: [] },
        { quote: "김민수가 저를 밀쳤어요.", datetime: null, approximate: true, textOnly: true, supports: [{ name: "녹취.txt", label: "다른 부분 있음" }] },
      ],
      documents: [{ id: "turn-1", name: "글 기록", text: TURN, date: DATE, analysis }],
    });
    assert.ok(brief.gaps[0].startsWith("근거 자료 미연결"));
    assert.ok(brief.gaps[1].startsWith("자료와 다른 부분"));
    assert.ok(brief.overview.includes("근거 자료 연결 1개, 글 기록만 1개"));
    assert.ok(brief.timeline.some((row) => row.note.includes("글 기록") && row.note.includes("근거 자료 미연결")));
    assert.ok(brief.timeline.some((row) => row.note.includes("연결 자료 · 녹취.txt(다른 부분 있음)")));
  });
});

/** The reply type is what the screen stores; keep the two in step. */
const _stored: NonNullable<InterviewTurn["reply"]>["ask"] = undefined as InterviewReply["ask"];
void _stored;
