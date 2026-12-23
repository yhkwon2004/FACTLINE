import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  detailTurn, linkSupport, newCase, recordTurn, setEventSupport, turnEvents, unrecordTurn, validateState, isChatRecord,
  type DeviceCase, type InterviewTurn,
} from "../services/DeviceWorkspaceState";
import { relationshipGraph } from "../services/RelationshipGraph";
import { answerQuestion } from "./answer";
import { caseBrief } from "./brief";
import { classifyEvent, classifyIntent, classifyRelation, classifyReply } from "./classifiers";
import { corroborate } from "./corroborate";
import { inspectText } from "./inspect";
import { attachmentTurn, interviewTurn, readDetail, recordable, replyAct, type InterviewReply, type Pending } from "./interview";
import { relationLabel } from "./labels";
import { sixW } from "./sixw";
import { pickedDateText } from "./dates";
import weights from "./models/generator.json";
import { sentencesOf, createGenerator, realize, wellFormed, type SerializedGenerator } from "./nn/generator";
import { ACTS, UTTERANCES, requiredSlots } from "./nn/utterances";
import { logits, mulberry32, predict, trainSoftmax, vectorize, withTemperature } from "./softmax";
import { styleVariants } from "./style";

const DATE = "2026-11-30";
const inspect = (text: string) => inspectText(text, { referenceDate: DATE });

describe("육하원칙 layout", () => {
  const laid = (text: string) => {
    const inspection = inspect(text), candidate = inspection.candidates[0];
    const relation = inspection.relations?.find((r) => r.candidateId === candidate.id);
    return sixW(candidate.quote, relation, { timeText: candidate.approximateTimeText, location: candidate.location });
  };
  it("lays a sentence out by who, when, where, what, how and why", () => {
    assert.deepEqual(laid("어제 오후 3시쯤 회사 회의실에서 김민수가 이서연에게 30만 원을 송금했어요."), {
      who: "김민수", whom: "이서연", when: "어제 오후 3시쯤", where: "회사 회의실", what: ["30만 원을"], how: "송금했어요", why: null,
    });
    assert.deepEqual(laid("지난주 금요일 밤 11시에 박지훈이 집 앞에서 저를 밀쳤어요."), {
      who: "박지훈", whom: "저", when: "지난주 금요일 밤 11시", where: "집 앞", what: [], how: "밀쳤어요", why: null,
    });
  });
  it("gives the reason only when the sentence gives one", () => {
    const because = laid("이서연이 약속을 어겼기 때문에 김민수가 화를 냈다.");
    assert.equal(because.who, "김민수");
    assert.equal(because.why, "이서연이 약속을 어겼기 때문에");
    assert.equal(laid("사장님이 늦었다는 이유로 저를 해고했어요.").why, "늦었다는 이유로");
    assert.equal(laid("김민수가 이서연에게 30만 원을 송금했어요.").why, null);
  });
  it("uses only the sentence's own words", () => {
    const sentences = [
      "2025년 7월 20일 성윤서라는 학생이 성적표를 전달했고 성윤서로부터 해당 사실을 전달받아 인지했습니다.",
      "저는 3월부터 월급을 받지 못했어요.",
      "그날 저녁 식당에서 이서연이 김민수에게 계약서를 보여 줬다.",
      "남궁민수가 카카오톡으로 죽이겠다고 협박 메시지를 보냈어요.",
      "11월 3일 학교 복도에서 최유나가 제 가방을 던졌습니다.",
    ];
    for (const sentence of sentences) {
      const six = laid(sentence);
      for (const piece of [six.who, six.whom, six.when, six.where, six.how, six.why, ...six.what])
        if (piece) assert.ok(sentence.includes(piece), `${piece} ← ${sentence}`);
    }
    assert.equal(laid(sentences[0]).who, "성윤서");
    assert.equal(laid(sentences[1]).how, "받지 못했어요");
    assert.deepEqual([laid(sentences[2]).when, laid(sentences[2]).where], ["그날 저녁", "식당"]);
  });
  it("leaves a part the sentence does not state empty", () => {
    const six = laid("팀장이 저한테 욕설을 했어요.");
    assert.deepEqual([six.when, six.where, six.why], [null, null, null]);
  });
});

describe("a date picked on the calendar", () => {
  it("is written out as a date the engine reads back exactly", () => {
    assert.equal(pickedDateText("2025-07-20"), "2025년 7월 20일");
    assert.equal(pickedDateText("2025-07-20", "15:30"), "2025년 7월 20일 오후 3시 30분");
    assert.equal(pickedDateText("2025-07-20", "00:00"), "2025년 7월 20일 오전 12시");
    assert.equal(pickedDateText("2025-07-20", "", true), "2025년 7월 20일이었어요");
    assert.equal(pickedDateText("2025-07-20", "09:00", true), "2025년 7월 20일 오전 9시였어요");
    assert.equal(pickedDateText("7월 20일"), "");
    const read = readDetail("시점", pickedDateText("2025-07-20", "15:30", true), DATE);
    assert.equal(read?.datetime && new Date(read.datetime).toISOString(), new Date("2025-07-20T15:30:00+09:00").toISOString());
  });
});

describe("action wording", () => {
  const label = (text: string) => relationLabel(inspect(text).relations![0]);
  it("shows an act exactly as it was written", () => {
    assert.equal(label("김민수가 이서연에게 30만 원을 송금했어요."), "송금했어요");
    assert.equal(label("어제 김민수가 저를 때렸어요."), "때렸어요");
    assert.equal(label("박지훈이 최유나를 밀치지 않았다고 말했어요."), "밀치지 않았다고 말했어요");
    assert.equal(label("2026년 11월 16일 오후 2시 10분 김민수는 이서연과 행사 제작 계약을 맺었다."), "행사 제작 계약을 맺었다");
  });
  it("keeps the object with a bare verb, as it stands in the sentence", () => {
    assert.equal(label("12월 1일에 김민수가 저한테 욕설 문자를 보냈어요."), "욕설 문자를 보냈어요");
    assert.equal(label("박지훈이 제 지갑을 가져갔어요."), "제 지갑을 가져갔어요");
    // Beside an arrow from 김민수, who lent it, 돈을 빌렸다 alone would say that 김민수 borrowed.
    assert.equal(label("이서연이 김민수에게 돈을 빌렸다."), "이서연이 김민수에게 돈을 빌렸다");
  });
  it("keeps the word that denies an act with the act", () => {
    const told = (text: string) => {
      const [relation] = inspect(text).relations!;
      return [relation.action, relationLabel(relation), relation.polarity];
    };
    assert.deepEqual(told("김민수가 돈을 안 갚았어요."), ["안 갚았어요", "돈을 안 갚았어요", "denied"]);
    assert.deepEqual(told("박지훈은 못 봤다고 했어요."), ["못 봤다고 했어요", "못 봤다고 했어요", "denied"]);
    assert.deepEqual(told("김민수가 약속을 지키지 못했어요."), ["지키지 못했어요", "약속을 지키지 못했어요", "denied"]);
    // A verb that says little alone keeps its noun, whichever particle marks it.
    assert.deepEqual(told("김민수가 저한테 연락을 안 했어요."), ["연락을 안 했어요", "연락을 안 했어요", "denied"]);
    assert.deepEqual(told("김민수는 사과도 안 했어요."), ["사과도 안 했어요", "사과도 안 했어요", "denied"]);
    // The amount is shown on its own, as it is for an act that is not denied.
    assert.deepEqual(told("김민수가 이서연에게 30만 원을 안 보냈어요."), ["안 보냈어요", "안 보냈어요", "denied"]);
    // Denying a threat is a denial; a threat that states a condition is not.
    assert.equal(told("김민수가 저한테 협박을 안 했어요.")[2], "denied");
    assert.notEqual(told("김민수가 돈을 안 주면 가만두지 않겠다고 협박했어요.")[2], "denied");
    // 안경 and 못 are things here, not the words that deny.
    assert.deepEqual(told("김민수가 안경을 던졌어요."), ["던졌어요", "안경을 던졌어요", "reported"]);
    assert.deepEqual(told("김민수가 못을 박았어요.").slice(0, 1), ["박았어요"]);
    // The same in the 육하원칙 layout, with or without someone named.
    for (const [sentence, how] of [["김민수가 돈을 안 갚았어요.", "안 갚았어요"], ["월급을 못 받았어요.", "못 받았어요"], ["아무도 안 도와줬어요.", "안 도와줬어요"]]) {
      const relation = inspect(sentence).relations?.[0];
      assert.equal(sixW(sentence, relation).how, how, sentence);
    }
  });
  it("labels the graph with pieces of the source text", () => {
    const text = "김민수는 이서연에게 7만원을 송금했다. 박지훈은 최유나를 밀치지 않았다고 말했다.";
    const analysis = inspect(text);
    const graph = relationshipGraph([{ id: "f1", name: "기록", analysis }], []);
    const labels = graph.edges.map((e) => e.label);
    assert.deepEqual(labels, ["송금했다", "밀치지 않았다고 말했다"]);
    for (const edge of graph.edges) {
      assert.ok(text.includes(edge.label!), "the label is a span of the source: " + edge.label);
      assert.ok(text.includes(edge.action), "the stored action stays a span of the source: " + edge.action);
    }
  });
});

describe("corroboration", () => {
  const statement = (text: string) => {
    const analysis = inspect(text);
    const candidate = recordable(analysis)[0];
    return { candidate, relations: analysis.relations?.filter((r) => r.candidateId === candidate.id) };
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
    assert.ok(match.differs.includes("한쪽은 하지 않았다는 내용"));
  });
  it("compares each act of a sentence by the people of its own clause", () => {
    const two = statement("김민수가 저를 밀쳤고 이서연은 제 가방을 던졌어요.");
    const [thrown] = corroborate(two, [material("이서연이 가방을 던졌다.", "목격자 메모.txt")], inspect);
    assert.deepEqual([thrown.status, thrown.agrees], ["supports", ["인물 일치", "같은 종류의 행위"]]);
    const [denied] = corroborate(two, [material("이서연은 가방을 던지지 않았다고 말했다.", "녹취.txt")], inspect);
    assert.deepEqual([denied.status, denied.differs], ["conflict", ["한쪽은 하지 않았다는 내용"]]);
    // Whoever did something else in the sentence is not missing from what tells of this act.
    const [pushed] = corroborate(statement("이서연은 울었고 김민수가 저를 밀쳤어요."), [material("김민수가 신고자를 밀쳤다.", "경위서.txt")], inspect);
    assert.ok(pushed?.agrees.includes("인물 일치"));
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
    // No evaluation sentence may also be a training sentence.
    for (const task of ["relation", "intent", "event"] as const) {
      const held = new Set(Object.values(evaluation[task] as Record<string, string[]>).flat());
      for (const text of Object.values(training[task] as Record<string, string[]>).flat()) assert.ok(!held.has(text), text);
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
    assert.equal(declined.action, undefined);
    assert.equal(declined.ask, undefined);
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
  it("takes what someone else did as a new statement, not as the answer to an open question", async () => {
    const text = "김도하가 제 가방을 던졌어요.";
    const evidence: Pending = { type: "evidence", turnId: "s1", text };
    // The endings sound like "there is none", "later" and "there is"; the sentences say what a person did.
    for (const message of ["도하는 사과도 안 했어요.", "서연이는 사과도 안 했어요.", "루아는 못 봤다고 했어요.", "서연이가 나중에 사과했어요.", "채율이가 옆에 있어요."]) {
      const reply = await turn(message, evidence, { knownNames: ["김도하"] });
      assert.equal(reply.ask?.type, "record", message);
      assert.notEqual(reply.ask?.turnId, "s1", message);
      assert.equal(reply.action, undefined, message);
      assert.ok(reply.answer.includes(message.replace(/\.$/, "")), message);
    }
    // Answers stay answers: what the speaker has or lacks, a no said outright, and material that is named.
    for (const message of ["지금은 없어요", "아니요 없어요", "제가 지웠어요", "못 찾았어요", "아니요, 박지훈이 가져갔어요."])
      assert.deepEqual((await turn(message, evidence)).action, { type: "text-only", turnId: "s1" }, message);
    for (const message of ["친구가 찍은 영상이 있어요", "서연이가 자료를 갖고 있어요."])
      assert.deepEqual((await turn(message, evidence)).action, { type: "attach", turnId: "s1" }, message);
    const later = await turn("나중에 할게요", evidence);
    assert.deepEqual([later.ask?.type, later.action], ["detail", undefined]);

    // While the place is asked, such a sentence is not written onto the record as the place.
    const place: Pending = { type: "detail", topic: "장소", turnId: "s1", text };
    for (const message of ["채율이가 웃었어요.", "도하는 나중에 사과했어요.", "김민수가 범인이에요"]) {
      const reply = await turn(message, place, { knownNames: ["김도하"] });
      assert.equal(reply.action, undefined, message);
      assert.equal(reply.ask?.type, "record", message);
    }
    // The place it names is still read, and so is a place described by who goes there.
    assert.deepEqual((await turn("학교에서 김민수가 그랬어요", place)).action, { type: "detail", turnId: "s1", location: "학교" });
    assert.deepEqual((await turn("김민수가 다니는 학원이요", place)).action, { type: "detail", turnId: "s1", location: "김민수가 다니는 학원" });
    assert.deepEqual((await turn("제가 다니는 학원이요", place)).action, { type: "detail", turnId: "s1", location: "제가 다니는 학원" });
    assert.equal(readDetail("장소", "민수가 웃었어요", DATE, true), null);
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
    // How the body tells it, while material is asked for: felt with, not asked again as an answer it could not read.
    const evidence: Pending = { type: "evidence", turnId: "s1", text: pending.text };
    for (const message of ["민수 보면 숨이 턱 막혀요", "그냥 숨이 막혀요", "생각만 해도 손이 떨려요", "요즘 잠을 못 자요"]) {
      const felt = await turn(message, evidence);
      assert.equal(felt.action, undefined, message);
      assert.deepEqual(felt.ask, evidence, message);
      assert.ok(!/이해하지 못했|다시 한 번/.test(felt.answer), `${message} → ${felt.answer}`);
      assert.ok(/겠어요|으셨을|드실 만해요|힘드시죠|그럴 수 있어요/.test(felt.answer), `${message} → ${felt.answer}`);
    }
    // What to do with panic or fear: pointed to help in fixed wording, not refused as a task or read as a legal question.
    for (const message of ["공황이 오면 어떻게 해요?", "너무 무서운데 어떻게 해야 돼요?"]) {
      const coping = await turn(message, evidence);
      assert.equal(coping.action, undefined, message);
      assert.deepEqual(coping.ask, evidence, message);
      assert.ok(coping.answer.includes("1577-0199") && coping.answer.includes("112"), `${message} → ${coping.answer}`);
      assert.ok(!/할 수 없어요|법적 책임/.test(coping.answer), `${message} → ${coping.answer}`);
    }
    const thanks = await turn("고마워요", { type: "evidence", turnId: "s1", text: pending.text });
    assert.equal(thanks.ask?.type, "evidence");
    assert.ok(/다행이에요|별말씀을요/.test(thanks.answer));
    const crisis = await turn("다 그만두고 죽고 싶어요");
    assert.ok(crisis.answer.includes("109") && crisis.answer.includes("112"));
    assert.equal(crisis.ask, undefined);
    assert.equal(crisis.inspection.candidates.length, 0);
    // Nor is it lost where the sentence tells what brought it on.
    const caused = await turn("남편이 계속 때려서 죽고 싶어요");
    assert.ok(caused.answer.includes("109") && caused.answer.includes("112"));
    assert.ok(!(await turn("김민수가 저 때문에 죽고 싶다고 했어요")).answer.includes("109"));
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
    assert.deepEqual((await turn("방금 기록 취소해 주세요", asking, { lastRecorded })).action, { type: "unrecord", turnId: "s2" });
    // Before anything is filed, it only means "don't record this".
    const proposed = await turn("기록 취소해 주세요", { type: "record", turnId: "s3", text: "박지훈이 저한테 전화했어요." }, { lastRecorded });
    assert.equal(proposed.action, undefined);
    assert.equal(proposed.ask, undefined);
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

describe("answers and statements while a question is open", () => {
  const text = "김도하가 제 가방을 던졌어요.";
  const ask = {
    record: { type: "record", turnId: "s1", text },
    link: { type: "link", turnId: "s1", text, evidenceId: "m1", evidenceName: "메모.txt", quote: "김도하가 가방을 던졌다.", status: "supports", notes: [] },
    evidence: { type: "evidence", turnId: "s1", text },
    시점: { type: "detail", topic: "시점", turnId: "s1", text },
    장소: { type: "detail", topic: "장소", turnId: "s1", text },
    경위: { type: "detail", topic: "알게 된 경위", turnId: "s1", text },
  } satisfies Record<string, Pending>;
  const turn = (message: string, pending: Pending) =>
    interviewTurn({ message, referenceDate: DATE, turnId: "t2", pending, knownNames: ["김도하"] });

  it("reads a place described by who lives, works or sits there as the place", async () => {
    for (const message of ["준서가 사는 빌라요", "코치님이 계신 탈의실이요", "친구가 사는 빌라에서요", "하윤이가 사는 오피스텔이요", "삼촌이 운영하는 세탁소요"]) {
      const reply = await turn(message, ask.장소);
      const location = message.replace(/(?:에서요|이요|요)$/, "");
      assert.deepEqual(reply.action, { type: "detail", turnId: "s1", location }, message);
      assert.notEqual(reply.ask?.type, "record", message);
    }
    // A sentence that says what the person did or is stays a statement of its own.
    for (const message of ["하윤이가 웃었어요", "김민수가 범인이에요", "하윤이가 저를 밀쳤어요"])
      assert.equal((await turn(message, ask.장소)).ask?.type, "record", message);
  });
  it("keeps an answer about the material an answer when a clause names who made it", async () => {
    for (const message of ["언니가 찍은 영상은 없어요", "코치님이 준 문서는 못 찾았어요", "박준서가 보낸 카톡은 지웠어요", "삼촌이 보낸 문자는 없어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "text-only", turnId: "s1" }, message);
    for (const message of ["언니가 찍은 사진은 나중에 올릴게요", "하윤이가 녹음한 파일은 다음에 보낼게요"]) {
      const reply = await turn(message, ask.evidence);
      assert.deepEqual([reply.action, reply.ask?.type, reply.ask?.turnId], [undefined, "detail", "s1"], message);
    }
    // Material that exists, named by what it is or only by who made it.
    for (const message of ["준서가 준 게 있어요", "저랑 언니가 같이 찍은 게 있어요", "준서가 보낸 톡이 있어요", "준서가 쓴 쪽지가 있어요", "준서가 찍힌 CCTV가 있어요", "하윤이가 남긴 방명록이 있어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
    // A refusal to link that says who wrote the file is still a refusal.
    for (const message of ["언니가 쓴 거라 연결 안 할래요", "그건 엄마가 쓴 거라 됐어요", "동생이 쓴 거라 연결 안 할래요"]) {
      const reply = await turn(message, ask.link);
      assert.deepEqual([reply.action, reply.ask?.type, reply.ask?.turnId], [undefined, "evidence", "s1"], message);
    }
    // Someone named as the subject after the material is the one the sentence is about.
    assert.equal((await turn("언니가 찍은 영상은 준서가 지웠어요", ask.evidence)).ask?.type, "record");
  });
  it("takes who keeps or looks for the material as an answer about it", async () => {
    for (const message of ["언니가 갖고 있어요", "이모가 보관하고 있어요", "삼촌이 가지고 있어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
    for (const message of ["엄마가 찾아 보고 있어요", "아빠가 천천히 찾아 본대요"]) {
      const reply = await turn(message, ask.evidence);
      assert.deepEqual([reply.action, reply.ask?.type, reply.ask?.turnId], [undefined, "detail", "s1"], message);
    }
    // What is kept is not the material, or the person is not keeping anything: a statement.
    for (const message of ["준서가 제 지갑을 갖고 있어요", "준서가 울고 있어요"])
      assert.equal((await turn(message, ask.evidence)).ask?.type, "record", message);
  });
  it("answers with the first sentence when the rest explains it", async () => {
    assert.deepEqual((await turn("없어요. 그 애가 전부 삭제했어요", ask.evidence)).action, { type: "text-only", turnId: "s1" });
    assert.deepEqual((await turn("없어요. 삼촌이 버렸어요", ask.evidence)).action, { type: "text-only", turnId: "s1" });
    assert.deepEqual((await turn("있어요. 언니가 찍었어요", ask.evidence)).action, { type: "attach", turnId: "s1" });
    const later = await turn("다음에 올릴게요. 준서가 갖고 있어요", ask.evidence);
    assert.deepEqual([later.action, later.ask?.type, later.ask?.turnId], [undefined, "detail", "s1"]);
    const unsure = await turn("모르겠어요. 이모가 알 거예요", ask.시점);
    assert.deepEqual([unsure.action, unsure.ask?.type, unsure.ask?.type === "detail" && unsure.ask.topic], [undefined, "detail", "장소"]);
    // A first sentence that is itself about someone else is not an answer.
    assert.equal((await turn("준서가 다 지웠어요. 그래서 없어요", ask.evidence)).ask?.type, "record");
  });
  it("still takes what someone else did as a new statement", async () => {
    for (const message of ["서연이는 사과도 안 했어요", "민수가 나중에 사과했어요", "박준서가 저를 또 밀쳤어요", "그 뒤로 김도하가 제 가방을 던졌어요"])
      for (const pending of [ask.record, ask.evidence, ask.link]) {
        const reply = await turn(message, pending);
        assert.deepEqual([reply.action, reply.ask?.type, reply.ask?.turnId], [undefined, "record", "t2"], message + " / " + pending.type);
      }
    assert.deepEqual((await turn("아니요. 준서가 다 지웠어요", ask.evidence)).action, { type: "text-only", turnId: "s1" });
  });
  it("does not file what someone else saw or said as the speaker's own experience", async () => {
    for (const message of ["이모가 봤어요", "준서가 봤어요", "코치님이 직접 말씀하셨어요", "채율이가 직접 봤대요", "언니가 말해 줬어요", "언니가 봤다고 했어요", "삼촌이 알려 줬어요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "전해 들음" }, message);
    // The speaker saw it, alone or with someone, or saw what someone did.
    for (const message of ["제가 직접 봤어요", "저랑 언니가 같이 봤어요", "준서가 때리는 걸 직접 봤어요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "직접 경험" }, message);
    assert.equal(readDetail("알게 된 경위", "이모가 봤어요", DATE, true)?.basis, "전해 들음");
    // Someone called by a word for people or a role is someone else, whether or not the sentence was read as theirs.
    for (const message of ["이모가 봤어요", "경비 아저씨가 목격하셨어요", "옆집 아저씨가 봤대요", "다른 사람이 봤어요"])
      assert.equal(readDetail("알게 된 경위", message, DATE)?.basis, "전해 들음", message);
  });
  it("does not read a statement that starts with the syllable of a yes as a yes", async () => {
    for (const message of ["예준이가 저를 때리고 욕해요", "예린이가 저한테 욕해요", "예준이가 매일 돈을 달라고 해요", "응급실에 실려 갔다고 해요", "예서가 저를 놀리고 욕해요"]) {
      assert.notEqual(replyAct(message), "affirm", message);
      for (const pending of [ask.record, ask.link, ask.evidence]) assert.equal((await turn(message, pending)).action, undefined, message + " / " + pending.type);
    }
    for (const message of ["네, 기록해 주세요", "네네 기록해 주세요", "응 그렇게 해요", "예, 부탁할게요", "응응 해 줘", "네기록해주세요", "예부탁해요", "응해줘"]) assert.equal(replyAct(message), "affirm", message);
  });
  it("keeps a clause that says what the person did or will do as a statement", async () => {
    for (const message of ["준서가 저를 때린 적이 있어요", "하윤이가 내일 또 올 거예요", "삼촌이 저를 밀친 적이 있어요"])
      for (const pending of [ask.record, ask.evidence]) assert.equal((await turn(message, pending)).ask?.turnId, "t2", message + " / " + pending.type);
  });
  it("takes what someone else said will happen as a statement, not as how the speaker knows", async () => {
    for (const message of ["도하가 다음에 또 때린다고 했어요", "하윤이가 나중에 돈을 준대요"]) {
      const reply = await turn(message, ask.경위);
      assert.deepEqual([reply.action, reply.ask?.type, reply.ask?.turnId], [undefined, "record", "t2"], message);
    }
  });
  // What a turn did: [action, next question, the turn that question is about]. A new statement is asked to be filed as
  // the new turn; an answer to come later moves on to the open statement's details.
  const outcome = async (message: string, pending: Pending) => {
    const reply = await turn(message, pending);
    return [reply.action, reply.ask?.type, reply.ask?.turnId];
  };
  const STATEMENT = [undefined, "record", "t2"];
  const LATER = [undefined, "detail", "s1"];
  const RECORD_LINK_EVIDENCE = [ask.record, ask.link, ask.evidence];

  it("files what was done to the speaker, or in front of them, as the speaker's own experience", async () => {
    for (const message of ["하윤이가 저를 직접 밀쳤어요", "팀장님이 저한테 직접 욕했어요", "민수가 제 앞에서 직접 소리를 질렀어요", "도윤이가 내게 직접 침을 뱉었어요", "김도하가 저를 미는 걸 삼촌이 봤어요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "직접 경험" }, message);
    assert.equal(readDetail("알게 된 경위", "하윤이가 저를 직접 밀쳤어요", DATE, true)?.basis, "직접 경험");
    // Being told of it is still hearing it from someone.
    for (const message of ["삼촌이 저한테 말해 줬어요", "이모가 봤는데 저한테 알려 줬어요", "도윤이가 저한테 봤다고 했어요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "전해 들음" }, message);
  });
  it("files what others saw together, or witnessed, as heard from them", async () => {
    for (const message of ["삼촌이랑 이모가 같이 봤어요", "아빠가 엄마랑 함께 봤어요", "담임 선생님이 보셨어요", "학원 친구가 목격했어요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "전해 들음" }, message);
    // 같이 or 함께 with the speaker among them: the speaker saw it.
    for (const message of ["삼촌이랑 같이 봤어요", "저도 이모랑 같이 봤어요", "이모가 저랑 함께 봤어요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "직접 경험" }, message);
  });
  it("does not take seeing that is denied, done to the speaker's things or only leading on as how the speaker knows", async () => {
    for (const message of ["하윤이가 안 봤대요", "도윤이는 못 봤다고 했어요", "민수는 못봤대요", "민수가 제 휴대폰을 몰래 봤어요", "하윤이가 제 메모를 봤어요"])
      assert.deepEqual(await outcome(message, ask.경위), STATEMENT, message);
    for (const message of ["삼촌이 찾아 봤는데 없대요", "이모는 안 봤어요"])
      assert.notDeepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "전해 들음" }, message);
    // Nobody else saw it, or the speaker went through it: the speaker's own experience, as before.
    for (const message of ["아무도 못 봤어요", "제가 직접 겪었어요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "직접 경험" }, message);
  });
  it("keeps 'not even once' said of someone a statement", async () => {
    for (const message of ["하윤이는 한 번도 사과한 적 없어요", "민수는 단 한 번도 연락이 없어요", "도윤이는 한 마디도 미안하다는 말이 없어요", "하윤이가 한 번도 사과한 적이 없어요"])
      for (const pending of RECORD_LINK_EVIDENCE) assert.deepEqual(await outcome(message, pending), STATEMENT, message + " / " + pending.type);
    // 한 as the verb 하다 before a noun still describes the material.
    assert.deepEqual((await turn("언니가 한 캡처가 있어요", ask.evidence)).action, { type: "attach", turnId: "s1" });
  });
  it("takes a first sentence that answers nothing as no answer, and the statement after it as a statement", async () => {
    for (const message of ["드릴 말씀이 있어요. 하윤이가 저를 또 밀쳤어요", "부탁이 있어요. 도윤이가 제 폰을 부쉈어요", "나중에 깨달았어요. 민수가 제 가방을 버렸어요"])
      for (const pending of RECORD_LINK_EVIDENCE) assert.deepEqual(await outcome(message, pending), STATEMENT, message + " / " + pending.type);
    for (const message of ["사진이 있어요. 삼촌이 찍었어요", "있어요. 이모가 녹음했어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
    assert.deepEqual(await outcome("나중에 보낼게요. 삼촌이 갖고 있어요", ask.evidence), LATER);
  });
  it("answers with a first sentence run on after a comma or a space", async () => {
    for (const message of ["없어요, 하윤이가 전부 지웠어요", "없어요 민수가 다 버렸어요", "없습니다 도윤이가 지웠습니다"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "text-only", turnId: "s1" }, message);
    assert.deepEqual(await outcome("하윤이가 다 지웠어요 그래서 없어요", ask.evidence), STATEMENT);
  });
  it("takes a person described by what someone did, or named after the material, as someone the sentence is about", async () => {
    for (const message of ["하윤이가 때린 애가 또 있어요", "민수가 괴롭힌 사람이 더 있어요", "삼촌이 찍은 영상은 그 애들이 지웠어요"])
      for (const pending of RECORD_LINK_EVIDENCE) assert.deepEqual(await outcome(message, pending), STATEMENT, message + " / " + pending.type);
    for (const message of ["삼촌이 찍은 영상은 없어요", "하윤이가 보낸 문자는 지웠어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "text-only", turnId: "s1" }, message);
  });
  it("reads 것 after a clause that has its own object as another thing the person did", async () => {
    for (const message of ["하윤이가 저를 밀친 것도 있어요", "민수가 제 지갑을 가져간 것도 있어요", "도윤이가 제 동생을 때린 게 또 있어요"])
      for (const pending of RECORD_LINK_EVIDENCE) assert.deepEqual(await outcome(message, pending), STATEMENT, message + " / " + pending.type);
    for (const message of ["하윤이가 준 게 있어요", "이모가 찍어 둔 게 있어요", "삼촌이 영상을 찍은 게 있어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
  });
  it("does not take a sentence that ends in 것 and the copula as a place", async () => {
    for (const message of ["하윤이가 때릴 거래요", "민수가 지운 거죠", "도윤이가 할 거야", "하윤이가 찢은 거잖아요", "민수가 버린 거였어요"])
      assert.deepEqual(await outcome(message, ask.장소), STATEMENT, message);
    for (const message of ["하윤이가 사는 빌라요", "도윤이가 일하는 편의점이요"])
      assert.deepEqual((await turn(message, ask.장소)).action, { type: "detail", turnId: "s1", location: message.replace(/(?:이요|요)$/, "") }, message);
  });
  it("reads a place named in the past of the copula as the place", async () => {
    for (const message of ["도윤이가 사는 오피스텔이었어요", "삼촌이 하는 세탁소였어요", "하윤이가 다니던 독서실이었어요"])
      assert.deepEqual((await turn(message, ask.장소)).action, { type: "detail", turnId: "s1", location: message.replace(/(?:이었어요|였어요)$/, "") }, message);
  });
  it("answers about the material with a reason clause, or a noun without its particle before 없어요 or 있어요", async () => {
    for (const message of ["삼촌이 찍은 영상 없어요", "하윤이가 지워서 사진이 없어요", "민수가 버려서 없어요", "도윤이가 부숴서 자료가 없어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "text-only", turnId: "s1" }, message);
    for (const message of ["하윤이가 보낸 문자 있어요", "도윤이가 올린 글 있어요", "민수가 쓴 반성문이랑 편지가 있어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
    // What follows the reason, or a bare noun before another verb, still says what someone did.
    for (const message of ["삼촌이 찍은 영상을 하윤이가 지웠어요", "하윤이가 때려서 제가 울었어요", "삼촌이 찍은 영상 지웠어요"])
      assert.deepEqual(await outcome(message, ask.evidence), STATEMENT, message);
  });
  it("takes someone keeping any material, or still looking for it, as an answer about it", async () => {
    for (const message of ["삼촌이 원본을 갖고 있어요", "이모가 그 쪽지를 보관하고 있어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
    for (const message of ["아빠가 찾고 있어요", "삼촌이 아직 찾고 있어요", "찾고 있어요"])
      assert.deepEqual(await outcome(message, ask.evidence), LATER, message);
    // Keeping the speaker's things, or looking for a person, is what someone did.
    for (const message of ["하윤이가 제 휴대폰을 갖고 있어요", "민수가 제 동생을 찾고 있어요", "도윤이가 저를 찾고 있어요"])
      assert.deepEqual(await outcome(message, ask.evidence), STATEMENT, message);
    // Asked whether to file the statement, it is still no answer.
    for (const message of ["찾고 있어요", "언니가 사진을 갖고 있어요"])
      assert.deepEqual(await outcome(message, ask.record), [undefined, "record", "s1"], message);
  });
  it("does not read a first word that only begins like a yes as a yes", async () => {
    for (const message of ["응급차 불렀다고 해요", "예민하다고 욕해요", "예담 매일 저한테 욕해요", "예약 바꿔 주세요", "응원 좀 해 주세요"]) {
      assert.notEqual(replyAct(message), "affirm", message);
      for (const pending of RECORD_LINK_EVIDENCE) assert.equal((await turn(message, pending)).action, undefined, message + " / " + pending.type);
    }
    for (const message of ["네그렇게 해 주세요", "네기록 해주세요", "응응 기록해 줘", "예예 해 주세요", "네 연결해 주세요", "네네 남겨 주세요", "응 그렇게 해", "네가 해 주세요"])
      assert.equal(replyAct(message), "affirm", message);
  });
  it("takes what follows the material an answer names as what the material holds", async () => {
    for (const message of ["쪽지가 있어요. 채율이가 저한테 욕을 썼어요", "톡이 있어요. 로하가 저한테 욕을 보냈어요", "CCTV가 있어요. 태이가 제 자전거를 가져갔어요", "반성문이 있어요. 해솔이가 저를 때린 걸 인정했어요"]) {
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
      for (const pending of [ask.record, ask.link]) assert.notEqual((await turn(message, pending)).ask?.turnId, "t2", message + " / " + pending.type);
    }
    // Something new after the answer, or after a turn away from it, is a statement of its own.
    for (const message of ["사진이 있어요. 근데 라온이가 어제 또 때렸어요", "없어요 근데 채율이가 어제 또 때렸어요", "있어요 로하가 저를 때렸어요", "아니에요, 태이가 저를 때렸어요"])
      for (const pending of RECORD_LINK_EVIDENCE) assert.equal((await turn(message, pending)).ask?.turnId, "t2", message + " / " + pending.type);
    // Keeping something is no incident: it says where the material is.
    assert.deepEqual(await outcome("나중에 올릴게요. 해솔이가 제 폰을 갖고 있어요", ask.evidence), LATER);
  });
  it("reads what was filmed or recorded as material, whoever is in it", async () => {
    for (const message of ["언니가 채율이를 찍은 게 있어요", "삼촌이 영상을 찍은 게 있어요", "언니가 저를 몰래 찍은 게 있어요", "이모가 로하를 녹음한 게 있어요", "친구가 태이를 찍어 둔 게 있어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
  });
  it("takes what someone else says they have, lack or will send as an answer about the material", async () => {
    for (const message of ["언니는 찍은 거 없대요", "언니는 없대요", "삼촌은 원본이 없다고 했어요", "엄마는 찍은 게 없어요", "동생은 녹음한 파일이 없어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "text-only", turnId: "s1" }, message);
    for (const message of ["언니는 찍은 사진이 있대요", "이모는 사진이 있대요", "언니는 찍은 게 있어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
    for (const message of ["친구가 보내 준다고 했어요", "언니가 원본을 보내 준대요", "언니가 찾아 본대요"])
      assert.deepEqual(await outcome(message, ask.evidence), LATER, message);
    // Something other than the material, or more than whether there is any, is what the person did or said.
    for (const message of ["채율이는 돈이 없대요", "로하는 사과가 없대요", "태이가 돈을 보내 준대요", "라온이가 칼이 있다고 했어요"])
      assert.deepEqual(await outcome(message, ask.evidence), STATEMENT, message);
  });
  it("takes harm that is more than the reason for the answer, and keeping a thing that is no material, as statements", async () => {
    for (const message of ["채율이가 때려서 지금 병원에 있어요", "로하가 밀어서 다리에 멍이 있어요", "태이가 협박해서 학교에 갈 수 없어요", "해솔이가 돈을 뺏어서 돈이 없어요", "라온이가 괴롭혀서 정신과 치료를 받고 있어요"])
      for (const pending of RECORD_LINK_EVIDENCE) assert.deepEqual(await outcome(message, pending), STATEMENT, message + " / " + pending.type);
    for (const message of ["채율이가 칼을 갖고 있어요", "로하가 우리 집 주소를 갖고 있어요", "태이가 제 동생 번호를 갖고 있어요", "해솔이가 우리 집 주소를 알고 있어요"])
      assert.deepEqual(await outcome(message, ask.evidence), STATEMENT, message);
  });
  it("hears what someone told the speaker after calling them, and reads no place in what someone did", async () => {
    for (const message of ["선생님이 저를 불러서 말해 줬어요", "언니가 저를 깨워서 알려 줬어요", "친구가 저를 찾아와서 얘기해 줬어요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "전해 들음" }, message);
    for (const message of ["채율이가 한 행동이었어요", "로하가 때린 이유였어요", "태이가 보낸 문자였어요"]) {
      const action = (await turn(message, ask.장소)).action;
      assert.ok(!(action && "location" in action), message);
    }
    for (const message of ["해솔이가 사는 곳이었어요", "라온이가 일하는 데였어요"])
      assert.deepEqual((await turn(message, ask.장소)).action, { type: "detail", turnId: "s1", location: message.replace(/였어요$/, "").replace(/이었어요$/, "") }, message);
  });
  it("reads a yes run together with what follows it, or followed by thanks", async () => {
    for (const message of ["네알겠어요 해 주세요", "네당연하죠 기록해주세요", "네엡 해주세요", "네기록 남겨 주세요", "응그럼요 해 주세요", "네 감사합니다", "기록 ㄱㄱ"])
      assert.equal(replyAct(message), "affirm", message);
    assert.notEqual(replyAct("감사합니다"), "affirm");
  });
  it("reads an answer about material that has some, puts it off or says it was there", async () => {
    for (const message of ["사진은 있는데 영상은 없어요", "카톡은 지웠는데 캡처해 둔 게 있어요", "없어요 근데 사진은 있어요", "백업해 둔 게 있을 거예요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
    for (const message of ["찾으면 올릴게요", "내일 올릴게요", "있는지 확인해 볼게요", "있긴 한데 지금은 못 올려요", "아니요 나중에 할게요", "없어요 나중에 찾아볼게요"])
      assert.deepEqual(await outcome(message, ask.evidence), LATER, message);
    for (const message of ["사진은 있었는데 지금은 없어요", "있었는데 지웠어요", "나중에 보니까 다 지워졌어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "text-only", turnId: "s1" }, message);
  });
  it("reads a date with a slash, counted days and the hour of a part of the day as when", async () => {
    const when = async (message: string) => {
      const action = (await turn(message, ask.시점)).action;
      return action && "datetime" in action ? action.datetime : null;
    };
    // DATE is 2026-11-30.
    assert.equal(await when("12/3"), "2026-12-03T00:00:00+09:00");
    assert.equal(await when("어제 저녁 7시쯤이요"), "2026-11-29T19:00:00+09:00");
    assert.equal(await when("이틀 전이요"), "2026-11-28T00:00:00+09:00");
    assert.equal(await when("일주일 전쯤이요"), "2026-11-23T00:00:00+09:00");
  });
  it("reads a place of one syllable, on the way somewhere or the channel used as where", async () => {
    const where = async (message: string) => {
      const action = (await turn(message, ask.장소)).action;
      return action && "location" in action ? action.location : null;
    };
    for (const [message, place] of [["집이요", "집"], ["길에서요", "길"], ["학교 가는 길에요", "학교 가는 길"], ["학원 끝나고 집에 가는 길이요", "집에 가는 길"],
      ["인스타 디엠으로요", "인스타 디엠"], ["카톡으로 보냈어요", "카톡"], ["준서가 다니던 학원이었습니다", "준서가 다니던 학원"]])
      assert.equal(await where(message), place, message);
    // Someone else's sentence about how they sent it is not where it happened.
    assert.deepEqual(await outcome("준서가 카톡으로 보냈어요", ask.장소), STATEMENT);
  });
  it("reads being there, witnessing or seeing a post as how the speaker knows", async () => {
    const basis = async (message: string) => {
      const action = (await turn(message, ask.경위)).action;
      return action && "basis" in action ? action.basis : null;
    };
    for (const message of ["현장에 있었어요", "제가 그 자리에 있었어요", "목격했어요", "저도 같이 있었어요"]) assert.equal(await basis(message), "직접 경험", message);
    for (const message of ["다른 애가 말해줬어요", "나중에 들었어요"]) assert.equal(await basis(message), "전해 들음", message);
    assert.equal(await basis("인스타에 올라온 걸 보고 알았어요"), "자료에서 확인");
    // Someone else being there is what they did, not how the speaker knows.
    assert.deepEqual(await outcome("준서가 옆에 있었어요", ask.경위), STATEMENT);
  });
  it("hears what another saw, keeps what follows an opener a statement, and reads material only as the way of knowing", async () => {
    // With the topic marker the person is the one who saw it, not the one in the clause before 것.
    for (const message of ["태이는 때리는 걸 봤어요", "해솔이는 미는 거 봤대요", "경비 아저씨가 목격하셨어요", "옆집 아주머니가 봤어요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "전해 들음" }, message);
    // Something to tell, a witness, or someone else's act that names material or other people, is no way of knowing.
    for (const message of [
      "드릴 말씀이 있어요. 로하가 저를 밀쳤어요",
      "말씀드릴 게 있어요! 라온이가 저를 또 때렸어요",
      "목격자가 있어요. 채율이가 저를 때렸어요",
      "해솔이가 다른 애들 앞에서 제 사진을 지웠어요",
      "태이가 제 카톡을 몰래 봤어요",
    ])
      assert.deepEqual(await outcome(message, ask.경위), STATEMENT, message);
    for (const message of ["언니가 캡처해서 보내 줬어요", "단톡방에 올라온 거요", "카톡이요"])
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "자료에서 확인" }, message);
  });
  it("hears that someone else keeps it as a no, and reads a yes run together with a request", async () => {
    for (const message of ["없어요 로하가 갖고 있어요", "없어요! 엄마가 보관하고 있어요", "지금은 없어요 라온이가 갖고 있대요"]) {
      assert.equal(replyAct(message), "lack", message);
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "text-only", turnId: "s1" }, message);
    }
    for (const message of ["없어요 근데 사진은 있어요", "카톡은 지웠고 캡처는 있어요", "원본은 없고 캡처는 갖고 있어요"])
      assert.deepEqual((await turn(message, ask.evidence)).action, { type: "attach", turnId: "s1" }, message);
    for (const message of ["네그렇게 남겨 주세요", "응그렇게 기록해 주세요", "네연결 기록해 주세요", "그대로 저장해 주세요"]) {
      assert.equal(replyAct(message), "affirm", message);
      assert.deepEqual((await turn(message, ask.record)).action, { type: "record", turnId: "s1" }, message);
    }
    assert.notEqual(replyAct("응원 부탁해요"), "affirm");
    // What someone did or said is their act, not material there is.
    for (const message of ["로하가 한 짓이 있어요", "태이는 한 말이 있어요", "해솔이가 한 행동이 있어요"])
      for (const pending of [ask.record, ask.evidence]) assert.deepEqual(await outcome(message, pending), STATEMENT, message + " / " + pending.type);
    assert.deepEqual((await turn("라온이가 한 욕이 녹음돼 있어요", ask.evidence)).action, { type: "attach", turnId: "s1" });
  });
  it("puts no yes and no bare verb on the record as a place", async () => {
    for (const message of ["네 당연하죠", "넵 물론이죠", "알겠어요", "네 알겠어요"]) {
      const action = (await turn(message, ask.장소)).action;
      assert.ok(!(action && "location" in action), message);
    }
    for (const [message, location] of [["네, 학교에서요", "학교"], ["응 집 앞이요", "집 앞"], ["예술의전당이요", "예술의전당"], ["응급실이요", "응급실"]])
      assert.deepEqual((await turn(message, ask.장소)).action, { type: "detail", turnId: "s1", location }, message);
    // What goes on with a yes is no place either; a place after a yes still is.
    for (const message of ["응 기록", "네 그렇게", "예 연결해", "넹 저장", "네 좋아요", "예 확인해 주세요"]) {
      const action = (await turn(message, ask.장소)).action;
      assert.ok(!(action && "location" in action), message);
    }
    assert.deepEqual((await turn("네 기록실이요", ask.장소)).action, { type: "detail", turnId: "s1", location: "기록실" });
  });
  it("reads material someone else made or keeps as the way of knowing, but not what is gone or was used to harm", async () => {
    for (const message of [
      "로하가 녹음했어요",
      "해솔이가 찍은 영상이 있어요",
      "녹음 파일이 있는데 태이가 갖고 있어요",
      "라온이가 캡처해 둔 게 있어요",
      "채율이가 저를 때린 날 사진을 찍었어요",
      "로하가 욕한 캡처가 있어요",
      "CCTV가 있어요",
      // Words someone wrote or sent, then kept: the recording or capture is the material.
      "해솔이가 욕하는 말을 녹음했어요",
      "태이가 협박하는 문자를 캡처해 뒀어요",
    ]) {
      assert.deepEqual((await turn(message, ask.경위)).action, { type: "detail", turnId: "s1", basis: "자료에서 확인" }, message);
      assert.equal(readDetail("알게 된 경위", message, DATE, true)?.basis, "자료에서 확인", message);
    }
    // Someone else's harm with material, or to what is the speaker's, is a statement of its own.
    // So are threatening words someone wrote or sent: they are the harm itself.
    for (const message of [
      "로하가 문자로 협박한 적이 있어요",
      "태이가 제 사진을 퍼뜨렸어요",
      "채율이가 이상한 사진을 보냈어요",
      "라온이가 지워서 사진이 없어요",
      "쪽지가 있어요. 해솔이가 저한테 협박하는 말을 썼어요",
    ]) {
      assert.equal(readDetail("알게 된 경위", message, DATE, true), null, message);
      assert.deepEqual(await outcome(message, ask.경위), STATEMENT, message);
    }
    // Material that is not there is no way of knowing, and a clause about it is no statement to file.
    for (const message of ["CCTV는 없어요", "해솔이가 찍은 영상은 없어요"]) {
      const reply = await turn(message, ask.경위);
      assert.equal(reply.action, undefined, message);
      assert.notEqual(reply.ask?.turnId, "t2", message);
    }
    // Who keeps it, after a no, is talk of material whatever was asked.
    assert.deepEqual(await outcome("로하가 갖고 있어요. 없어요.", ask.record), [undefined, "record", "s1"]);
    assert.deepEqual((await turn("로하가 갖고 있어요. 없어요.", ask.evidence)).action, { type: "text-only", turnId: "s1" });
    // A bare name before what is theirs and the copula is whose it is, not someone who did something.
    for (const pending of [ask.record, ask.시점]) assert.notDeepEqual(await outcome("로하 생일날이었어요", pending), STATEMENT, pending.type);
  });
  it("reads odd input without failing", async () => {
    for (const message of [".", "😀", "ㅋㅋㅋ", "는 은 을 던 ".repeat(20).trim(), "준서가 사는 ".repeat(15) + "빌라요"])
      for (const pending of Object.values(ask)) await turn(message, pending);
  });
});
