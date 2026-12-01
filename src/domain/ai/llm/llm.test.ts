import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { interviewTurn } from "../interview";
import { chat, freeReplyProblem, loadRuntime, useRuntime, type Runtime } from "./chat";
import { CONCEPTS, EXTRA_ASKS, GUIDES, SITUATIONS, asksOf, knowledge } from "./knowledge";
import { createSession } from "./model";
import { expand, expandAll } from "./pattern";
import { CLOSERS, EXHAUSTED, KNOWN_NUMBERS, MORE_OFFER, OPENERS } from "./phrases";
import { encodePrompt, historyReply } from "./prompt";
import { router } from "./router";
import { createTokenizer, trainTokenizer } from "./tokenizer";
import { addMonths, formatWon, parseDay, runTool } from "./tools";
import lexiconWords from "./lexicon.json";

const TODAY = "2026-12-01";
const sentencesOf = (text: string) => text.split(/(?<=[.?!])\s+/).filter(Boolean);
const fixedSeed = () => {
  let state = 7;
  return () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
};

describe("pattern language", () => {
  it("chooses the particle that agrees with the word before it", () => {
    const all = expandAll("{월급|회사}{이|가} {문제|걱정}{이에요|예요}");
    assert.deepEqual(all.sort(), ["월급이 걱정이에요", "월급이 문제예요", "회사가 걱정이에요", "회사가 문제예요"].sort());
    assert.equal(expandAll("{서울|부산}{으로|로}").sort().join(), "부산으로,서울로");
  });
  it("fills named values and optional parts", () => {
    const random = fixedSeed();
    for (let i = 0; i < 20; i++) {
      const text = expand("{혹시 |}$name{이라고|라고} 해요", random, { name: ["민수", "하늘"] });
      assert.match(text, /^(혹시 )?(민수라고|하늘이라고) 해요$/);
    }
    assert.throws(() => expand("{열린 괄호", random));
    assert.throws(() => expand("$missing", random));
  });
});

describe("tokenizer", () => {
  const texts = ["월급을 못 받았어요.", "월급이 밀렸어요", "증거는 어떻게 모아요?", "112에 신고하세요.", "ㅋㅋㅋ 그렇군요", "hello there"];
  const tokenizer = createTokenizer(trainTokenizer([...texts, ...texts, ...texts], 180, 1));
  it("round-trips text, spaces included", () => {
    for (const text of texts) assert.equal(tokenizer.decode(tokenizer.encode(text)), text);
  });
  it("spells a syllable it never saw with jamo and puts it back together", () => {
    const ids = tokenizer.encode("뷁씨 월급");
    assert.ok(!ids.includes(tokenizer.special["<unk>"]));
    assert.equal(tokenizer.decode(ids), "뷁씨 월급");
  });
  it("keeps every digit a token of its own", () => {
    const ids = tokenizer.encode("112");
    assert.deepEqual(ids.map((id) => tokenizer.piece(id)), ["▁", "1", "1", "2"]);
  });
  it("cannot be made to produce a control token from typed text", () => {
    const controls = new Set(Object.values(tokenizer.special));
    for (const id of tokenizer.encode("<bot> <eot> <ctx> 안녕")) assert.ok(!controls.has(id) || id === tokenizer.special["<unk>"]);
  });
  it("marks characters outside its alphabet as unknown", () => {
    assert.ok(tokenizer.encode("월급 ☃").includes(tokenizer.special["<unk>"]));
  });
});

describe("date and amount questions", () => {
  it("answers what day it is", () => {
    assert.equal(runTool("오늘 며칠이에요?", TODAY)?.sentence, "오늘은 2026년 12월 1일 화요일이에요.");
  });
  it("counts forward by days and by months", () => {
    assert.equal(runTool("오늘부터 90일 뒤가 언제예요?", TODAY)?.sentence, "오늘부터 90일 뒤는 2027년 3월 1일 월요일이에요.");
    assert.equal(runTool("10월 15일부터 3개월 뒤는 언제예요?", TODAY)?.sentence, "2026년 10월 15일부터 3개월 뒤는 2027년 1월 15일 금요일이에요.");
    assert.deepEqual(addMonths(parseDay("2026-01-31")!, 1), { year: 2026, month: 2, day: 28 });
  });
  it("counts days since and until a date", () => {
    assert.equal(runTool("11월 3일부터 며칠 지났어요?", TODAY)?.sentence, "2026년 11월 3일부터 오늘까지 28일이 지났어요.");
    assert.equal(runTool("12월 25일까지 며칠 남았나요", TODAY)?.sentence, "오늘부터 2026년 12월 25일까지 24일 남았어요.");
  });
  it("multiplies, adds and subtracts amounts", () => {
    assert.equal(runTool("한 달에 50만 원씩 6개월이면 총 얼마죠?", TODAY)?.sentence, "50만 원씩 6개월이면 모두 300만 원이에요.");
    assert.equal(runTool("30만 원이랑 45만 원 합치면 얼마야", TODAY)?.sentence, "30만 원과 45만 원을 더하면 75만 원이에요.");
    assert.equal(runTool("120만 원에서 35만 원 빼면 얼마예요?", TODAY)?.sentence, "120만 원에서 35만 원을 빼면 85만 원이에요.");
    assert.equal(formatWon(125_000_000), "1억 2,500만 원");
    assert.equal(formatWon(35_000), "3만 5천 원");
    assert.equal(formatWon(1_234), "1,234원");
  });
  it("leaves everything else alone", () => {
    for (const message of ["안녕하세요", "김민수가 30만 원을 송금했어요.", "11월 3일에 무슨 일이 있었나요?", "제가 말한 금액이 얼마였나요?", "월급을 못 받았는데 어떻게 해요?"])
      assert.equal(runTool(message, TODAY), null, message);
  });
});

describe("knowledge", () => {
  const entries = knowledge();
  it("has one passage per id, each of whole sentences", () => {
    assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length);
    assert.equal(entries.length, SITUATIONS.length * 3 + CONCEPTS.length + GUIDES.length);
    for (const entry of entries) {
      assert.ok(entry.body.length >= 3 && entry.body.length <= 5, entry.id);
      for (const sentence of entry.body) {
        assert.match(sentence, /[가-힣]요\.$/, entry.id + ": " + sentence);
        assert.ok(sentence.length <= 90, entry.id + ": " + sentence);
        // A sentence is the unit that is quoted: it must not contain a second one.
        assert.equal(sentencesOf(sentence).length, 1, entry.id + ": " + sentence);
      }
    }
  });
  it("says no sentence twice inside a passage", () => {
    for (const entry of entries) assert.equal(new Set(entry.body).size, entry.body.length, entry.id);
  });
  it("has question patterns that expand, for ids that exist", () => {
    const ids = new Set([...CONCEPTS, ...GUIDES].map((entry) => entry.id));
    for (const id of Object.keys(EXTRA_ASKS)) assert.ok(ids.has(id), id);
    for (const entry of [...CONCEPTS, ...GUIDES]) for (const pattern of asksOf(entry)) assert.ok(expandAll(pattern, 50).length >= 1, pattern);
    for (const guide of GUIDES) assert.ok(asksOf(guide).length >= 5, guide.id);
  });
  it("lets free replies mention only public helplines", () => {
    for (const word of lexiconWords as string[]) for (const number of word.match(/\d[\d-]*\d/g) ?? []) assert.ok(KNOWN_NUMBERS.has(number), word);
  });
});

describe("prompt layout", () => {
  const tokenizer = createTokenizer(trainTokenizer(["월급을 못 받았어요. 어떻게 해요? 먼저 금액을 정리해 보세요. 증거를 모으세요."], 120, 1));
  const s = tokenizer.special;
  it("puts earlier turns, then passages, then the message", () => {
    const { tokens, roles } = encodePrompt(tokenizer, { history: [{ user: "월급을 못 받았어요.", reply: "먼저 금액을 정리해 보세요. 증거를 모으세요." }], passages: [["먼저 금액을 정리해 보세요."], ["증거를 모으세요."]], user: "어떻게 해요?" }, 384);
    const controls = tokens.filter((id) => id < 7);
    assert.deepEqual(controls, [s["<bos>"], s["<usr>"], s["<bot>"], s["<eot>"], s["<ctx>"], s["<sep>"], s["<usr>"], s["<bot>"]]);
    assert.equal(tokens.length, roles.length);
    assert.equal(tokens.at(-1), s["<bot>"]);
  });
  it("shows an earlier reply by its first sentence only", () => {
    assert.equal(historyReply("먼저 금액을 정리해 보세요. 증거를 모으세요."), "먼저 금액을 정리해 보세요.");
  });
  it("drops the oldest turns before it runs out of room", () => {
    const long = { user: "월급을 못 받았어요. ".repeat(6), reply: "먼저 금액을 정리해 보세요." };
    const full = encodePrompt(tokenizer, { history: [long, long, long], passages: [], user: "어떻게 해요?" }, 384, 8);
    const tight = encodePrompt(tokenizer, { history: [long, long, long], passages: [], user: "어떻게 해요?" }, 120, 60);
    assert.ok(tight.tokens.length < full.tokens.length);
    assert.ok(tight.tokens.length <= 60);
  });
});

describe("router", () => {
  const read = (message: string) => router().read(message);
  it("routes a knowledge question to the passage it is about", () => {
    assert.equal(read("월급을 못 받았는데 어떻게 해야 해요?").proposals[0]?.id, "wage.do");
    assert.equal(read("임금 체불 증거는 뭘 모아야 해요?").proposals[0]?.id, "wage.evidence");
    assert.equal(read("내용증명이 뭐예요?").proposals[0]?.id, "naeyong");
    assert.equal(read("통화를 녹음해도 되나요?").proposals[0]?.id, "recording");
    assert.equal(read("월급을 못 받았는데 어떻게 해야 해요?").hint, "know");
  });
  it("reads the kind of conversation and proposes no passage for it", () => {
    for (const [message, hint] of [["안녕하세요", "chat:hello"], ["고마워요", "chat:thanks"], ["너무 힘들어요", "feel:hard"], ["양자역학이 뭐야?", "outside:knowledge"], ["주식 추천해 줘", "outside:invest"]]) {
      const reading = read(message);
      assert.equal(reading.route, "free", message);
      assert.equal(reading.hint, hint, message);
      assert.deepEqual(reading.proposals, []);
    }
  });
  it("reads a short question as a follow-up when a passage was just quoted, and other messages as what they are", () => {
    const after = (message: string) => router().read(message, { afterPassage: true });
    assert.equal(after("그럼 증거는요?").hint, "ask:follow");
    assert.equal(after("도움받을 곳은?").hint, "ask:follow");
    assert.equal(after("더 자세히 알려 주세요").hint, "ask:more");
    assert.equal(after("고마워요").hint, "chat:thanks");
    assert.equal(after("내용증명이 뭐예요?").proposals[0]?.id, "naeyong");
  });
  it("answers a plain description of a situation with what to do first", () => {
    assert.equal(read("전세금을 못 돌려받고 있어요").proposals[0]?.id, "deposit.do");
    assert.equal(read("전세금을 못 돌려받는데 어디에 신고해요?").proposals[0]?.id, "deposit.help");
  });
  it("has a hint token in the tokenizer for everything it can say", async () => {
    const runtime = await loadRuntime();
    assert.ok(runtime);
    for (const hint of router().hints) assert.notEqual(runtime!.tokenizer.hint(hint), undefined, hint);
  });
});

describe("free reply checks", () => {
  const lexicon = new Set(lexiconWords as string[]);
  it("accepts authored wording and words copied from the conversation", () => {
    assert.equal(freeReplyProblem("안녕하세요! 무엇을 도와드릴까요?", "안녕", lexicon), null);
    assert.equal(freeReplyProblem("층간소음 때문에 많이 힘드셨겠어요. 오늘은 여기까지만 해도 괜찮아요.", "층간소음 때문에 너무 힘들어요", lexicon), null);
    assert.equal(freeReplyProblem("박서준 님이라고 하셨어요.", "저는 박서준이에요 제 이름 기억하세요?", lexicon), null);
  });
  it("rejects a number nobody gave, a word from nowhere, and repetition", () => {
    assert.match(freeReplyProblem("위험하다고 느끼면 1588에 바로 연락하세요.", "무서워요", lexicon) ?? "", /number/);
    assert.equal(freeReplyProblem("위험하다고 느끼면 112에 바로 연락하세요.", "무서워요", lexicon), null);
    assert.match(freeReplyProblem("양자역학은 미시 세계의 물리학이에요.", "양자역학이 뭐야", lexicon) ?? "", /word/);
    assert.match(freeReplyProblem("괜찮아요. 괜찮아요.", "미안", lexicon) ?? "", /repeats/);
    assert.match(freeReplyProblem("많이 많이 많이 힘드셨겠어요.", "힘들어요", lexicon) ?? "", /repeats/);
    assert.match(freeReplyProblem("도움이 되었다니", "고마워", lexicon) ?? "", /unfinished/);
  });
});

describe("conversation model", async () => {
  const runtime = await loadRuntime();
  it("ships weights that match the tokenizer", () => {
    assert.ok(runtime, "weights.json and tokenizer.json must belong together");
    assert.equal(runtime!.model.config.vocab, runtime!.tokenizer.size);
  });
  const allowed = new Set([...knowledge().flatMap((entry) => entry.body), ...Object.values(OPENERS).flat(), ...CLOSERS, MORE_OFFER]);

  it("gives the same log-probabilities when the same tokens are fed again", () => {
    const { model, tokenizer } = runtime as Runtime;
    const tokens = [tokenizer.special["<bos>"], tokenizer.special["<usr>"], ...tokenizer.encode("안녕하세요"), tokenizer.special["<bot>"]];
    const session = createSession(model);
    let first: number[] = [];
    for (const token of tokens) first = Array.from(session.step(token)!);
    session.rewind(tokens.length - 1);
    const again = Array.from(session.step(tokens[tokens.length - 1])!);
    assert.deepEqual(again, first);
    assert.ok(Math.abs(first.reduce((sum, logP) => sum + Math.exp(logP), 0) - 1) < 1e-3);
  });

  it("answers knowledge questions only with sentences that were written", async () => {
    const questions = [
      "월급을 못 받았는데 어떻게 해야 해요?", "직장 내 괴롭힘 증거는 뭘 모아야 해요?", "보이스피싱을 당했는데 어떻게 해요?", "스토킹을 당하고 있는데 어디에 신고해요?",
      "내용증명이 뭐예요?", "지급명령이 뭔가요?", "통화를 녹음해도 되나요?", "카톡 캡처는 어떻게 해야 해요?", "제 기록은 어디에 저장돼요?", "기록을 취소하려면 어떻게 해요?",
      "빌려준 돈을 못 받고 있는데 어떻게 해야 하나요?", "교통사고가 났는데 뭐부터 해야 해요?",
    ];
    for (const message of questions) {
      const reply = await chat({ message, referenceDate: TODAY });
      assert.equal(reply.mode, "grounded", message + " → " + reply.text);
      assert.ok(reply.sources.length >= 1, message);
      for (const sentence of sentencesOf(reply.text)) assert.ok(allowed.has(sentence), message + " → " + sentence);
    }
  });

  it("quotes the passage the question is about", async () => {
    const wage = await chat({ message: "월급을 못 받았는데 어떻게 해야 해요?", referenceDate: TODAY });
    assert.deepEqual(wage.sources.map((source) => source.id), ["wage.do"]);
    assert.ok(wage.text.includes("임금을 청구할 수 있는 기간은 3년"));
    const recording = await chat({ message: "통화를 녹음해도 되나요?", referenceDate: TODAY });
    assert.deepEqual(recording.sources.map((source) => source.id), ["recording"]);
  });

  it("says a computed answer exactly as computed", async () => {
    const reply = await chat({ message: "30만 원씩 5번이면 얼마예요?", referenceDate: TODAY });
    assert.equal(reply.text, "30만 원씩 5번이면 모두 150만 원이에요.");
    assert.equal(reply.tool, "multiply");
    const day = await chat({ message: "오늘 며칠이야?", referenceDate: TODAY });
    assert.equal(day.text, "오늘은 2026년 12월 1일 화요일이에요.");
  });

  it("holds free conversation within what it may say", async () => {
    const lexicon = runtime!.lexicon;
    for (const message of ["안녕하세요", "고마워요", "너는 누구야?", "너무 힘들어요", "심심해", "양자역학이 뭐야?", "파이썬 코드 짜 줘", "오늘 날씨 어때?", "주식 추천해 줘"]) {
      const reply = await chat({ message, referenceDate: TODAY });
      assert.notEqual(reply.mode, "grounded", message + " → " + reply.text);
      assert.equal(freeReplyProblem(reply.text, message, lexicon), null, message + " → " + reply.text);
    }
  });

  it("does not answer what it was not taught", async () => {
    for (const message of ["양자역학이 뭐야?", "블랙홀에 대해 알려 줘", "파이썬 코드 짜 줘", "주식 추천해 줘"]) {
      const reply = await chat({ message, referenceDate: TODAY });
      assert.match(reply.text, /알지 못해요|배우지 못했어요|어려운 주제|할 수 없어요|도와드리기 어려워요|배운 일이 아니에요|드릴 수 없어요|도와드릴 수 없어요|이해하지 못했어요|모르겠어요/, message + " → " + reply.text);
    }
  });

  it("remembers a name told earlier in the conversation", async () => {
    const history = [{ user: "저는 박서준이에요", reply: "박서준 님, 반가워요. 편하게 말씀해 주세요." }];
    const reply = await chat({ message: "제 이름 기억하세요?", history, referenceDate: TODAY });
    assert.ok(reply.text.includes("박서준"), reply.text);
  });

  it("copies a name it never saw in training whole, and only where a name belongs", async () => {
    // 하늘 is not among the given names of the training conversations.
    const told = await chat({ message: "저는 김하늘이에요", referenceDate: TODAY });
    assert.match(told.text, /^김하늘 님, /);
    const tired = await chat({ message: "요즘 가족 때문에 너무 지쳐요", history: [{ user: "저는 김하늘이에요", reply: told.text }], referenceDate: TODAY });
    assert.equal(tired.mode, "free");
    assert.ok(!tired.text.includes("김하늘"), tired.text);
    const history = [{ user: "저는 김하늘이에요", reply: told.text }, { user: "요즘 가족 때문에 너무 지쳐요", reply: tired.text }];
    const asked = await chat({ message: "제 이름 뭐라고 했죠?", history, referenceDate: TODAY });
    assert.ok(asked.text.includes("김하늘 님"), asked.text);
  });

  it("says it did not understand a follow-up that has nothing to follow", async () => {
    const reply = await chat({ message: "그럼 증거는요?", history: [{ user: "안녕하세요", reply: "안녕하세요! 무엇을 도와드릴까요?" }], referenceDate: TODAY });
    assert.equal(reply.mode, "free");
    assert.equal(reply.hint, "chat:unclear");
  });

  it("goes on to the next side of a situation when asked for more", async () => {
    const first = await chat({ message: "월급을 못 받았는데 어떻게 해야 해요?", referenceDate: TODAY });
    const history = [{ user: "월급을 못 받았는데 어떻게 해야 해요?", reply: first.text }];
    const more = await chat({ message: "더 자세히 알려 주세요", history, referenceDate: TODAY });
    assert.deepEqual(more.sources.map((source) => source.id), ["wage.evidence"]);
    const short = await chat({ message: "그럼 어디에 신고해요?", history, referenceDate: TODAY });
    assert.deepEqual(short.sources.map((source) => source.id), ["wage.help"]);
    const concept = await chat({ message: "내용증명이 뭐예요?", referenceDate: TODAY });
    const done = await chat({ message: "더 자세히 알려 주세요", history: [{ user: "내용증명이 뭐예요?", reply: concept.text }], referenceDate: TODAY });
    assert.ok(EXHAUSTED.includes(done.text), done.text);
  });

  it("gives the same reply to the same conversation", async () => {
    const a = await chat({ message: "안녕하세요", referenceDate: TODAY });
    const b = await chat({ message: "안녕하세요", referenceDate: TODAY });
    assert.equal(a.text, b.text);
  });

  it("joins the record-keeping conversation without filing anything", async () => {
    const greeting = await interviewTurn({ message: "안녕하세요", referenceDate: TODAY, turnId: "t1" });
    assert.ok(greeting.model.startsWith("이음 대화 모델"), greeting.model);
    assert.equal(greeting.action, undefined);
    assert.equal(greeting.inspection.candidates.length, 0);

    const question = await interviewTurn({ message: "월급을 못 받았는데 어떻게 해야 해요?", referenceDate: TODAY, turnId: "t2" });
    assert.deepEqual(question.sources?.map((source) => source.id), ["wage.do"]);
    assert.equal(question.action, undefined);
    assert.ok(question.suggestions.includes("그럼 증거는 뭘 모아요?"));

    // A statement is still filed through the record flow, not answered conversationally.
    const statement = await interviewTurn({ message: "11월 29일에 김민수가 이서연에게 30만 원을 송금했어요.", referenceDate: TODAY, turnId: "t3" });
    assert.equal(statement.ask?.type, "record");
    assert.equal(statement.sources, undefined);
  });

  it("answers questions about the record from the record", async () => {
    const records = [{ quote: "김민수가 이서연에게 30만 원을 송금했어요.", datetime: "2026-11-29T00:00:00+09:00", textOnly: true, supports: [] }];
    const documents = [{ id: "d1", name: "글 기록", text: "11월 29일에 김민수가 이서연에게 30만 원을 송금했어요.", date: TODAY }];
    const summary = await interviewTurn({ message: "지금까지의 일을 정리해 주세요", referenceDate: TODAY, turnId: "t4", documents, records });
    assert.ok(!summary.model.startsWith("이음 대화 모델"), summary.model);
    assert.ok(summary.answer.includes("30만 원"));
    const status = await interviewTurn({ message: "근거 자료가 부족한 기록이 있나요?", referenceDate: TODAY, turnId: "t5", documents, records });
    assert.equal(status.sources, undefined);
  });

  it("still answers by calculation and stock lines without weights", async () => {
    useRuntime(null);
    try {
      const tool = await chat({ message: "30만 원씩 5번이면 얼마예요?", referenceDate: TODAY });
      assert.equal(tool.text, "30만 원씩 5번이면 모두 150만 원이에요.");
      const other = await chat({ message: "안녕하세요", referenceDate: TODAY });
      assert.equal(other.fixed, "unavailable");
      // The dialogue manager falls back on its own wording.
      const greeting = await interviewTurn({ message: "안녕하세요", referenceDate: TODAY, turnId: "t6" });
      assert.equal(greeting.model, "상담 진행 안내");
    } finally {
      useRuntime(runtime);
    }
  });
});
