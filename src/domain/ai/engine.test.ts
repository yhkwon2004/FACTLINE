import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { answerQuestion, questionKind } from "./answer";
import { buildIndex, searchIndex } from "./bm25";
import { caseBrief } from "./brief";
import { classifyEvent, classifyIntent, classifyRelation } from "./classifiers";
import { parseDate } from "./dates";
import { featurize } from "./features";
import { amountsIn, guardAnswer, parseWon, verifyGrounding } from "./grounding";
import { compose, decompose, matchStem, particle } from "./hangul";
import { inspectText } from "./inspect";
import { detectIntent, followUpOptions, interviewTurn, parseInterviewContext } from "./interview";
import { relationLabel } from "./labels";
import { isLegalQuestion, legalAnswer, loadLegalCorpus, reviewLegal, searchLegal } from "./legal";
import { conceptCounts, matchVerb } from "./lexicon";
import { findMentions, looksLikeName, participantName, suggestNames } from "./mentions";
import { sixW } from "./sixw";
import { deserialize, predict, serialize, trainSoftmax, vectorize } from "./softmax";
import { createEventParser, encodeEvent } from "./sse";
import { quotedVerb, retrievalTokens, splitJosa, splitSentences, tokenize } from "./text";
import { rankSentences, summarize } from "./textrank";

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

describe("hangul", () => {
  it("decomposes and recomposes syllables", () => {
    assert.deepEqual(decompose("했"), { initial: "ㅎ", vowel: "ㅐ", final: "ㅆ" });
    assert.equal(compose("ㅎ", "ㅐ", "ㅆ"), "했");
    assert.equal(decompose("a"), null);
  });
  it("matches conjugated forms of a stem", () => {
    assert.equal(matchStem("때렸다", "때리"), 2);
    assert.equal(matchStem("송금했습니다", "송금하"), 3);
    assert.equal(matchStem("보냈어요", "보내"), 2);
    assert.equal(matchStem("받았다", "받"), 1);
    assert.equal(matchStem("미는", "밀"), 1);
    assert.equal(matchStem("개나리", "가"), 0);
  });
  it("does not read nouns as one-syllable verbs", () => {
    assert.equal(matchVerb("찼다", "차"), true);
    assert.equal(matchVerb("차는", "차"), false);
    assert.equal(matchVerb("친구", "치"), false);
    assert.equal(matchVerb("치료를", "치"), false);
    assert.equal(matchVerb("밀었다", "밀"), true);
  });
});

describe("segmentation", () => {
  it("keeps offsets and does not split dates written with dots", () => {
    const text = "2026. 11. 18. 오후 3시에 만났다. 그 뒤 연락이 없었다!";
    const sentences = splitSentences(text);
    assert.equal(sentences.length, 2);
    for (const s of sentences) assert.equal(text.slice(s.start, s.end), s.text);
    assert.equal(sentences[0].text, "2026. 11. 18. 오후 3시에 만났다.");
  });
  it("keeps a quotation in the sentence that says who said it", () => {
    const texts = (text: string) => splitSentences(text).map((sentence) => sentence.text);
    assert.deepEqual(texts('로하가 "꺼져!" 하고 소리쳤어요.'), ['로하가 "꺼져!" 하고 소리쳤어요.']);
    assert.deepEqual(texts("로하가 “너 죽을래?”라고 했어요. 그래서 울었어요."), ["로하가 “너 죽을래?”라고 했어요.", "그래서 울었어요."]);
    // Several sentences of someone's words stay with who says them.
    assert.deepEqual(texts('고모가 “밥은 먹었니? 국 데워 줄게”라고 하셨어요. 저는 괜찮다고 했어요.'), ['고모가 “밥은 먹었니? 국 데워 줄게”라고 하셨어요.', '저는 괜찮다고 했어요.']);
    assert.deepEqual(texts('제목은 “바다. 그리고 섬”입니다. 다 읽었어요.'), ['제목은 “바다.', '그리고 섬”입니다.', '다 읽었어요.']);
    // With no quotation marks, an exclamation still ends its sentence.
    assert.deepEqual(texts("그만해! 내가 말했잖아."), ["그만해!", "내가 말했잖아."]);
  });
  it("splits an unpunctuated transcript at spoken endings", () => {
    const text = "어제 민수가 저한테 돈을 빌려달라고 했어요 그래서 제가 계좌로 보냈습니다 그런데 아직도 갚지 않았어요 연락도 받지 않아요";
    assert.ok(splitSentences(text).length >= 3);
  });
  it("separates particles with agreement", () => {
    assert.deepEqual(splitJosa("이서연에게는"), { stem: "이서연", josa: "에게는", role: "dative", agrees: true });
    assert.equal(splitJosa("김민수가").role, "subject");
    // 효+과 could be a split, but a dictionary word stays whole; a split whose particle disagrees with the final sound is marked as doubtful.
    assert.deepEqual(splitJosa("효과"), { stem: "효과", josa: "", role: null, agrees: true });
    assert.equal(splitJosa("로하과").agrees, false);
    assert.equal(splitJosa("학교").josa, "");
    // As people say 한테 and 에, and 께 with what follows it.
    for (const [word, stem, josa, role] of [
      ["언니한테다가", "언니", "한테다가", "dative"], ["교수님께는", "교수님", "께는", "dative"], ["이모껜", "이모", "껜", "dative"],
      ["학원에다가", "학원", "에다가", "locative"], ["은행에다", "은행", "에다", "locative"], ["총무팀엔", "총무팀", "엔", "locative"],
      ["교무실에는", "교무실", "에는", "locative"], ["병원에도", "병원", "에도", "locative"], ["부장님과는", "부장님", "과는", "comitative"],
    ] as const)
      assert.deepEqual(splitJosa(word), { stem, josa, role, agrees: true }, word);
    // 함께 and 결과 are words of their own, and 5천엔 is money.
    for (const [word, stem] of [["함께는", "함께"], ["결과는", "결과"], ["5천엔", "5천엔"]] as const) assert.equal(splitJosa(word).stem, stem, word);
    // 괴롭히는 애들, 전화하는 사람: the verb before the noun it describes, not a word and its 는.
    for (const word of ["괴롭히는", "밀치는", "모르는"]) assert.deepEqual(splitJosa(word), { stem: word, josa: "", role: null, agrees: true }, word);
  });
});

describe("dates", () => {
  const d = (text: string, reference?: string) => parseDate(text, reference);
  it("matches the reference parser", () => {
    assert.equal(d("11월 18일 오후 세 시에 7만원을 송금했어요.", "2026-11-29").datetime, "2026-11-18T15:00:00+09:00");
    assert.equal(d("오늘 오후 열한 시 반에 연락", "2026-11-29").datetime, "2026-11-29T23:30:00+09:00");
    assert.equal(d("오늘 3시 7만원을 보냈다", "2026-11-29").datetime, "2026-11-29T03:00:00+09:00");
    assert.equal(d("오늘오후3시 연락", "2026-11-29").datetime, "2026-11-29T15:00:00+09:00");
    assert.equal(d("2026년 11월 18일 오후 3시 20분 연락했다.").datetime, "2026-11-18T15:20:00+09:00");
    assert.ok(d("지난주 화요일에 만났다.", "2026-11-19").datetime!.startsWith("2026-11-10"));
    assert.equal(d("11월 2일 오전 9시 연락했다.", "2026-11-19").dateSource, "year-from-reference");
    assert.equal(d("오늘 오전 12시 15분", "2026-11-19").datetime, "2026-11-19T00:15:00+09:00");
  });
  it("refuses impossible or unanchored values", () => {
    assert.equal(d("2026년 2월 30일 연락했다.").datetime, null);
    assert.equal(d("오후 3시 연락했다.").datetime, null);
    assert.equal(d("어제 오후 15시 만났다.", "2026-11-19").datetime, null);
    assert.equal(d("어제 만났다.", "not-a-date").datetime, null);
  });
  it("resolves further relative wording against the user's date", () => {
    assert.ok(d("그저께 전화가 왔다", "2026-11-19").datetime!.startsWith("2026-11-17"));
    assert.ok(d("3일 전에 만났어요", "2026-11-19").datetime!.startsWith("2026-11-16"));
    assert.ok(d("지난달 28일에 보냈어요", "2026-11-19").datetime!.startsWith("2026-10-28"));
    assert.ok(d("작년 12월 31일이었어요", "2026-01-05").datetime!.startsWith("2025-12-31"));
    assert.equal(d("3일 전부터 연락이 없다", "2026-11-19").datetime, null);
    // Days, weeks and months counted in words.
    assert.ok(d("이틀 전에 만났어요", "2026-11-19").datetime!.startsWith("2026-11-17"));
    assert.ok(d("열흘 전쯤이었어요", "2026-11-19").datetime!.startsWith("2026-11-09"));
    assert.ok(d("일주일 전에 보냈어요", "2026-11-19").datetime!.startsWith("2026-11-12"));
    assert.ok(d("두 주 전이요", "2026-11-19").datetime!.startsWith("2026-11-05"));
    assert.ok(d("한 달 전쯤이요", "2026-03-31").datetime!.startsWith("2026-02-28"));
    assert.ok(d("3개월 전에 빌려 갔어요", "2026-11-19").datetime!.startsWith("2026-08-19"));
    assert.equal(d("두 달 전부터 연락이 없다", "2026-11-19").datetime, null);
  });
  it("reads the hour after a part of the day", () => {
    assert.equal(d("어제 저녁 7시쯤", "2026-11-19").datetime, "2026-11-18T19:00:00+09:00");
    assert.equal(d("어제 밤 11시에 전화가 왔어요", "2026-11-19").datetime, "2026-11-18T23:00:00+09:00");
    assert.equal(d("어제 밤 1시", "2026-11-19").datetime, "2026-11-18T01:00:00+09:00");
    assert.equal(d("어제 낮 2시", "2026-11-19").datetime, "2026-11-18T14:00:00+09:00");
    assert.equal(d("어제 새벽 3시", "2026-11-19").datetime, "2026-11-18T03:00:00+09:00");
    assert.equal(d("어제 아침 8시", "2026-11-19").datetime, "2026-11-18T08:00:00+09:00");
    assert.equal(d("어제 저녁 7시쯤", "2026-11-19").approximateTimeText, "어제 저녁 7시쯤");
  });
});

describe("participants", () => {
  const names = (text: string) => findMentions(text).map((m) => `${m.text}/${m.role}${m.ambiguous ? "*" : ""}`);
  it("finds names, aliases, roles and organisations by their particles", () => {
    assert.deepEqual(names("김민수는 이서연에게 5만원을 송금했다."), ["김민수/subject", "이서연/dative"]);
    assert.deepEqual(names("인물A는 인물B를 때리지 않았다고 말했다."), ["인물A/subject", "인물B/object"]);
    assert.deepEqual(names("한빛상사는 이서연을 해고했다."), ["한빛상사/subject", "이서연/object"]);
    assert.deepEqual(names("팀장이 저에게 소리를 질렀습니다."), ["팀장/subject*", "저/dative*"]);
  });
  it("handles the linking vowel, titles and possessives", () => {
    assert.deepEqual(names("지훈이가 서연이를 밀쳤다."), ["지훈/subject", "서연/object"]);
    assert.deepEqual(names("김 팀장이 박서준 대리에게 말했다."), ["김 팀장/subject*", "박서준 대리/dative"]);
    assert.deepEqual(names("지훈이 엄마가 학교에 전화했다."), ["지훈이 엄마/subject", "학교/locative*"]);
    assert.deepEqual(names("그 사람이 사진을 올렸어요."), ["그 사람/subject*"]);
  });
  it("reads who someone is to the speaker, written bare in a chat message, by what the message tells of them", () => {
    assert.deepEqual(names("엄마 또 화냄"), ["엄마/subject*"]);
    assert.deepEqual(names("김 팀장 오늘 또 야근 시킴"), ["김 팀장/subject*"]);
    assert.deepEqual(names("팀장님 오늘 또 야근 시킴"), ["팀장님/subject*"]);
    assert.deepEqual(names("형 내 방 맘대로 들어옴"), ["형/subject*"]);
    assert.deepEqual(names("선배 일 다 나한테 떠넘김"), ["선배/subject*", "나/dative*"]);
    assert.deepEqual(names("엄마도 화냄"), ["엄마/subject*"]);
    assert.deepEqual(names("엄마 또 소리 지름"), ["엄마/subject*"]);
    assert.deepEqual(names("아빠 술 마시고 늦게 옴"), ["아빠/subject*"]);
    assert.deepEqual(names("부장 주말에 업무 지시함"), ["부장/subject*"]);
    // Whose doing, call or word it is.
    assert.deepEqual(names("엄마 때문에 울었어"), ["엄마/genitive*"]);
    assert.deepEqual(names("팀장 카톡 또 옴"), ["팀장/genitive*"]);
    assert.deepEqual(names("엄마 보고 싶다"), ["엄마/object*"]);
    // Finding fault, as chat says it; a chore left undone, an adverb between.
    assert.deepEqual(names("시어머니 또 반찬 가지고 뭐라 함"), ["시어머니/subject*"]);
    assert.deepEqual(names("룸메 설거지 또 안 함"), ["룸메/subject*"]);
    // Two of a kind named side by side: the first with the second.
    assert.deepEqual(names("엄마 아빠 또 싸움"), ["엄마/comitative*", "아빠/subject*"]);
    assert.deepEqual(names("엄마 아빠가 또 싸웠어요"), ["엄마/comitative*", "아빠/subject*"]);
    assert.deepEqual(names("부장님 과장님 둘 다 퇴근함"), ["부장님/comitative*", "과장님/subject*"]);
    // Whose occasion it is; the time of a meeting, which no one did.
    assert.deepEqual(names("친구 결혼식 감"), ["친구/genitive*"]);
    // What the speaker does to or about them, whose friend someone is, and what no one did: no one is read as acting.
    for (const text of ["경찰 신고함", "선생님 상담함", "아빠 기다림", "팀장 차단함", "팀장 또 바뀜", "친구도 없음", "이사 또 감", "기사 또 남", "엄마 친구 딸 결혼함", "부장 회의 시간 바뀜"])
      assert.deepEqual(names(text), [], text);
  });
  it("does not mistake everyday nouns for people", () => {
    for (const text of ["문제가 생겼어요.", "날씨가 좋았다.", "연락이 없습니다.", "결과를 기다렸다.", "기분이 나아졌다.", "수정이 필요합니다."])
      assert.deepEqual(names(text), [], text);
    assert.equal(looksLikeName("사원"), false);
    assert.equal(looksLikeName("이서연"), true);
  });
  it("accepts names the user confirmed", () => {
    const context = { knownNames: new Set(["꽃님"]) };
    assert.deepEqual(findMentions("꽃님이 말했다.", undefined, context).map((m) => m.text), ["꽃님"]);
  });
  it("suggests names to mask", () => {
    assert.deepEqual(suggestNames("김민수는 이서연에게 송금했다.\n팀장이 박서준 대리를 불렀다."), ["김민수", "이서연", "박서준"]);
  });
});

describe("analysis", () => {
  it("reproduces the reviewed demo scenario", () => {
    const demo = json("../../../public/demo/scenario.json");
    const fields = ["candidateId", "actor", "target", "actorKind", "targetKind", "action", "polarity", "directed", "amount", "quote", "sourceSpan"];
    for (const file of demo.files) {
      const mine = inspectText(file.text, { referenceDate: file.date });
      assert.equal(mine.candidates.length, file.analysis.candidates.length);
      file.analysis.candidates.forEach((gold: Record<string, unknown>, i: number) => {
        const got = mine.candidates[i] as unknown as Record<string, unknown>;
        for (const key of ["quote", "sourceSpan", "datetime", "isApproximateTime", "dateSource", "approximateTimeText", "actor", "action"])
          assert.deepEqual(got[key], gold[key], `${file.name} candidate ${i} ${key}`);
      });
      file.analysis.relations.forEach((gold: Record<string, unknown>, i: number) => {
        const got = mine.relations![i] as unknown as Record<string, unknown>;
        for (const key of fields) assert.deepEqual(got[key], gold[key], `${file.name} relation ${i} ${key}`);
      });
    }
  });
  it("keeps every span verbatim and reads direction from wording", () => {
    const text = "인물A는 인물B에게 7만원을 송금했다. 인물A는 인물B를 때리지 않았다고 말했다. 인물B는 인물A에게서 5만 5천원을 받았다. 사원이 왔다.";
    const result = inspectText(text, { referenceDate: "2026-11-19" });
    for (const r of result.relations!) {
      assert.equal(text.slice(r.sourceSpan.start, r.sourceSpan.end), r.quote);
      assert.ok(r.quote.includes(r.actor) && r.quote.includes(r.action));
    }
    const [paid, denied, received] = result.relations!;
    assert.deepEqual([paid.actor, paid.target, paid.amount, paid.kind], ["인물A", "인물B", "7만원", "payment"]);
    assert.deepEqual([denied.polarity, denied.target], ["denied", "인물B"]);
    assert.deepEqual([received.actor, received.target, received.amount], ["인물A", "인물B", "5만 5천원"]);
    assert.equal(result.relations!.some((r) => r.amount === "사원"), false);
  });
  it("marks hearsay, plans and uncertainty", () => {
    const result = inspectText("한수빈은 이서연이 돈을 돌려줬다는 이야기를 들었다. 이서연은 김민수에게 내일 자료를 보내겠다고 말했다.");
    assert.deepEqual([result.relations![0].actor, result.relations![0].target, result.relations![0].polarity], ["한수빈", null, "uncertain"]);
    assert.equal(result.relations![1].polarity, "planned");
  });
  it("links transcript sentences to audio segments", () => {
    const segments = [{ start: 0, end: 4.2, text: "김민수는 이서연에게 전화했다." }, { start: 4.2, end: 9, text: "이서연은 받지 않았다." }];
    const text = segments.map((s) => s.text).join(" ");
    const result = inspectText(text, { segments });
    assert.deepEqual(result.candidates[1].audioRange, { start: 4.2, end: 9, approximate: true });
  });
});

describe("softmax", () => {
  it("learns a separable problem and survives serialisation", () => {
    const rows = [
      ["돈을 보냈다", "money"], ["계좌로 입금했다", "money"], ["현금을 줬다", "money"],
      ["전화했다", "talk"], ["문자를 남겼다", "talk"], ["이야기를 나눴다", "talk"],
    ];
    const examples = rows.map(([text, label]) => ({ vector: vectorize([...text].map((c) => [c, 1] as [string, number]), 4096), label }));
    const { model, trace } = trainSoftmax(examples, { dimension: 4096, epochs: 40 });
    assert.ok(trace.at(-1)!.loss < trace[0].loss);
    const restored = deserialize(JSON.parse(JSON.stringify(serialize(model))));
    for (const example of examples) {
      const p = predict(restored, example.vector);
      assert.equal(restored.labels[p.indexOf(Math.max(...p))], example.label);
    }
  });
  it("is deterministic", () => {
    assert.deepEqual(featurize("김민수는 이서연에게 5만원을 송금했다."), featurize("김민수는 이서연에게 5만원을 송금했다."));
  });
  it("cuts 대로 off as a particle after a word or a verb, not out of a name with 로", () => {
    const cut = (word: string) => tokenize(word).map((token) => token.stem + (token.josa ? "·" + token.josa : "")).join(" ");
    for (const [word, read] of [
      ["예정대로", "예정·대로"], ["약속대로는", "약속·대로는"], ["법대로", "법·대로"], ["말한대로", "말한·대로"], ["시키는대로", "시키는·대로"],
      // 제대로, 그대로: words of their own. 상대로, 침대로: 로 after 상대 and 침대. 김영대로: 로 after a name.
      ["제대로", "제대로"], ["그대로", "그대로"], ["상대로", "상대·로"], ["침대로", "침대·로"], ["김영대로", "김영대·로"],
    ])
      assert.equal(cut(word), read, word);
  });
  it("counts a verb quoted before a noun as the verb it quotes", () => {
    // 밀쳤다는 말을 들었어요: the word the classifier weighs is 밀쳤다, as in 밀쳤다 itself, not a word of its own.
    assert.equal(quotedVerb("밀쳤다는"), "밀쳤다");
    assert.equal(quotedVerb("온다는"), "온다");
    assert.equal(quotedVerb("싫어한다는"), "싫어한다");
    for (const word of ["돌아온다", "떠난다", "그만둔다", "산다"]) assert.equal(quotedVerb(`${word}는`), word);
    for (const word of ["바다는", "판다는", "수다는", "캐나다는", "밀쳤다", "밀쳤다는데", "학교는"]) assert.equal(quotedVerb(word), null, word);
  });
  it("holds its measured accuracy on the held-out splits", () => {
    const relation = json("../../../ai/data/relation-supervision.json").filter((r: { split: string }) => r.split === "test");
    const right = relation.filter((r: { text: string; label: string }) => classifyRelation(r.text)[0].label === r.label).length;
    assert.ok(right / relation.length >= 0.95, `relation ${right}/${relation.length}`);
    const intents = json("../../../ai/data/interview-intents.json").test as Record<string, string[]>;
    const pairs = Object.entries(intents).flatMap(([label, texts]) => texts.map((text) => [label, text]));
    const correct = pairs.filter(([label, text]) => classifyIntent(text)[0].label === label).length;
    assert.ok(correct / pairs.length >= 0.85, `intent ${correct}/${pairs.length}`);
    const report = json("../../../ai/training/engine-run.json");
    assert.deepEqual(report.runs.map((run: { name: string }) => run.name), ["event", "relation", "intent", "reply"]);
    // The report is what the documentation quotes; it must describe the shipped weights.
    for (const run of report.runs) {
      assert.ok(run.crossValidation.folds === 5 && run.crossValidation.tried.length >= 6, run.name);
      assert.ok(run.calibration.errorAfter <= run.calibration.errorBefore, run.name);
    }
  });
});

describe("retrieval and summarisation", () => {
  it("ranks the matching document first", () => {
    const index = buildIndex(["보증금을 돌려받지 못했다", "단체방에 사진을 올렸다", "회의실에서 소리를 질렀다"], (d) => d);
    const hits = searchIndex(index, "보증금 반환");
    assert.equal(hits[0].document, "보증금을 돌려받지 못했다");
    assert.ok(hits[0].coverage > 0 && hits[0].coverage <= 1);
    assert.deepEqual(searchIndex(index, "우주선"), []);
  });
  it("selects central sentences in their original order", () => {
    const text = "김민수는 이서연에게 돈을 빌려줬다. 이서연은 김민수에게 돈을 갚겠다고 약속했다. 오늘 점심은 국수였다. 김민수는 이서연이 돈을 갚지 않았다고 말했다.";
    const picked = summarize(text, 2).map((s) => s.text);
    assert.equal(picked.length, 2);
    assert.ok(!picked.includes("오늘 점심은 국수였다."));
    const scores = rankSentences(["보증금 반환 약속", "보증금 반환 요청", "점심 국수 메뉴"]);
    assert.ok(scores[0] > scores[2]);
  });
  it("finds curated statutes for an issue and never returns a conclusion", async () => {
    const hits = await searchLegal("김민수는 이서연에게 5만원을 송금했다. 갚겠다고 했지만 돌려주지 않았다.");
    assert.ok(hits.some((h) => h.citation.startsWith("형법 제347조")));
    assert.ok(hits.every((h) => /아님/.test(h.description)));
    const review = reviewLegal("김민수가 이서연에게 5만원을 송금했다.");
    assert.equal(review.issues[0].checks[0].status, "mentioned");
    assert.equal(review.issues[0].checks[1].status, "missing");
    assert.equal(reviewLegal("도서관에서 공부했다.").issues.length, 0);
    assert.equal(isLegalQuestion("방법을 알려 주세요"), false);
    const reply = await legalAnswer("이 송금만으로 사기죄가 확정되나요?", "인물A는 인물B에게 7만원을 송금했다.");
    assert.equal(reply.method, "legal-checklist");
    assert.ok(reply.answer.includes("단정할 수 없습니다"));
  });
  it("indexes the articles themselves, not only their supplementary provisions", async () => {
    const corpus = await loadLegalCorpus();
    // Statutes saved one article per line carry their opening article, and say which entries are supplementary.
    for (const law of ["근로기준법", "근로자퇴직급여보장법", "스토킹범죄의처벌등에관한법률", "정보통신망이용촉진및정보보호등에관한법률", "통신비밀보호법", "성폭력범죄의처벌등에관한특례법"]) {
      const entries = corpus.filter((entry) => entry.title === law);
      assert.ok(entries.some((entry) => entry.part === "main" && entry.citation.startsWith(`${law} 제1조(목적)`)), law);
      assert.ok(entries.filter((entry) => entry.part === "main").length >= 20, law);
      assert.ok(entries.every((entry) => (entry.part === "supplementary") === entry.citation.startsWith(`${law} 부칙`)), law);
    }
    // Each article the checklist names is found as that article.
    const cited = (text: string) => reviewLegal(text, corpus).issues.flatMap((issue) => issue.references.map((reference) => reference.citation));
    const work = cited("회사에서 석 달째 임금을 받지 못했다.");
    assert.ok(work.some((citation) => citation.startsWith("근로기준법 제43조(임금 지급)")), work.join(" / "));
    assert.ok(work.some((citation) => citation.startsWith("근로기준법 제76조의2(직장 내 괴롭힘의 금지)")), work.join(" / "));
    const stalking = cited("헤어진 뒤에도 원치 않는 방문과 반복되는 연락이 이어졌다. 스토킹 같다.");
    assert.ok(stalking.some((citation) => citation.startsWith("스토킹범죄의처벌등에관한법률 제2조(정의)")), stalking.join(" / "));
    assert.ok(stalking.some((citation) => citation.startsWith("스토킹범죄의처벌등에관한법률 제18조(")), stalking.join(" / "));
    assert.ok(cited("통화를 녹음해 두었다.").some((citation) => citation.startsWith("통신비밀보호법 제3조(")));
    assert.ok(cited("단체방에 허위 사실을 유포해 명예훼손을 당했다.").some((citation) => citation.startsWith("정보통신망이용촉진및정보보호등에관한법률 제70조(")));
    assert.ok(cited("임금을 받지 못했고 스토킹과 녹음, 명예훼손 문제도 있다.").every((citation) => !citation.includes("부칙")));
    // And search returns the article for an everyday description of the issue.
    const harassment = await searchLegal("팀장이 회의 때마다 폭언을 하고 업무에서 배제한다. 직장 내 괴롭힘 같다.");
    assert.ok(harassment.some((hit) => hit.citation.startsWith("근로기준법 제76조의2")), harassment.map((hit) => hit.citation).join(" / "));
    const followed = await searchLegal("헤어진 사람이 계속 전화하고 집 앞에서 기다린다. 스토킹 같다.");
    assert.ok(followed.some((hit) => hit.citation.startsWith("스토킹범죄의처벌등에관한법률 제2조(정의)")), followed.map((hit) => hit.citation).join(" / "));
  });
});

describe("grounded answers", () => {
  const documents = [{
    id: "a", name: "메모", date: "2026-11-19",
    text: "2026년 11월 18일 오후 3시 20분 인물A는 인물B에게 7만원을 송금했다. 인물A는 인물B를 때리지 않았다고 말했다.",
  }];
  it("answers from the record and quotes it", () => {
    const reply = answerQuestion("인물A가 보낸 금액이 얼마였나요?", documents);
    assert.equal(reply.method, "extractive");
    assert.ok(reply.answer.includes("7만원"));
    assert.equal(reply.evidenceQuotes[0].text, "2026년 11월 18일 오후 3시 20분 인물A는 인물B에게 7만원을 송금했다.");
    assert.ok(documents[0].text.includes(reply.evidenceQuotes[0].text));
  });
  it("answers who did it with the act the question speaks of", () => {
    const two = [{ id: "b", name: "메모", text: "김민수가 저를 밀쳤고 이서연은 제 가방을 던졌어요." }];
    assert.ok(answerQuestion("누가 가방을 던졌어요?", two).answer.includes("이서연 → 저 · 제 가방을 던졌어요"));
    assert.ok(answerQuestion("누가 저를 밀쳤어요?", two).answer.includes("김민수 → 저 · 밀쳤고"));
  });
  it("orders a summary by time and labels denials", () => {
    const reply = answerQuestion("지금까지의 일을 정리해 주세요", documents);
    assert.equal(reply.method, "timeline");
    assert.ok(reply.answer.includes("하지 않았다는 진술"));
  });
  it("says so when the record has no answer", () => {
    assert.equal(answerQuestion("점심 메뉴가 뭐였나요?", documents).method, "no-evidence");
    assert.equal(answerQuestion("무엇이든", []).method, "no-evidence");
  });
  it("types questions and agrees particles", () => {
    assert.equal(questionKind("얼마를 보냈죠?"), "amount");
    assert.equal(questionKind("제가 더 확인할 부분이 있을까요?"), "gaps");
    assert.equal(questionKind("무슨 일이 있었나요?"), "summary");
    assert.equal(particle("이서연", "이/가"), "이");
    assert.equal(particle("김민수", "이/가"), "가");
    assert.equal(particle("인물A", "은/는"), "는");
    assert.equal(particle("‘학교 친구’", "은/는"), "는");
    assert.equal(particle("‘반장’", "을/를"), "을");
    assert.deepEqual(["서울", "부산", "제주"].map((place) => particle(place, "으로/로")), ["로", "으로", "로"]);
  });
  it("builds a brief from confirmed records only", () => {
    const analysed = documents.map((d) => ({ ...d, analysis: inspectText(d.text, { referenceDate: d.date }) }));
    const brief = caseBrief({
      title: "합성 사건",
      events: [{ quote: analysed[0].analysis.candidates[0].quote, datetime: analysed[0].analysis.candidates[0].datetime, approximate: false }],
      documents: analysed,
    });
    assert.equal(brief.timeline.length, 1);
    assert.deepEqual(brief.people.map((p) => p.name), ["인물A", "인물B"]);
    assert.ok(brief.gaps.some((g) => g.startsWith("서로 다른 진술")));
  });
});

describe("dialogue", () => {
  it("classifies turns", () => {
    assert.equal(detectIntent("어제 그 사람에게 돈을 보냈어요"), "진술");
    assert.equal(detectIntent("누가 송금했죠?"), "질문");
    assert.equal(detectIntent("아니요, 사실은 5만 원이었어요"), "정정");
  });
  it("asks one new thing and never repeats a covered topic", async () => {
    const first = await interviewTurn({ message: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요", referenceDate: "2026-11-29" });
    assert.equal(first.intent, "진술");
    assert.equal(first.inspection.candidates[0].datetime, "2026-11-18T00:00:00+09:00");
    assert.ok(first.topic && first.topic !== "시점");
    const second = await interviewTurn({
      message: "그 뒤로 연락이 없었어요", referenceDate: "2026-11-29",
      history: [{ text: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요", reply: first.answer }],
      covered: ["시점", first.topic!],
    });
    assert.ok(second.topic !== first.topic && second.topic !== "시점");
    const options = followUpOptions(first.inspection, ["시점", "인물 관계", "장소", "알게 된 경위", "자료", "이후 변화", "상담 목표"], "");
    assert.deepEqual(options, []);
  });
  it("answers a question from earlier turns without filing it", async () => {
    const reply = await interviewTurn({
      message: "제가 말한 금액이 얼마였나요?", referenceDate: "2026-11-29",
      history: [{ text: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요" }],
    });
    assert.equal(reply.intent, "질문");
    assert.ok(reply.answer.includes("7만 원"));
    assert.equal(reply.inspection.candidates.length, 0);
  });
  it("respects a wish to stop and never judges liability", async () => {
    const pause = await interviewTurn({ message: "잘 모르겠어요", referenceDate: "2026-11-29" });
    assert.equal(pause.inspection.candidates.length, 0);
    assert.ok(pause.answer.startsWith("괜찮아요"));
    const legal = await interviewTurn({ message: "이 송금만으로 사기죄가 되나요?", referenceDate: "2026-11-29", history: [{ text: "인물A가 인물B에게 7만 원을 보냈어요" }] });
    assert.ok(legal.answer.includes("단정할 수 없습니다"));
  });
  it("restores structure from the reviewed context text", () => {
    const parsed = parseInterviewContext("다시 묻지 않을 항목: 시점, 장소\n\n이 장면에서 확인한 원문: 인물A가 보냈다\n\n참고 자료 발췌\n계약서 내용\n\n사용자: 처음 말\n도우미 초안: 답변");
    assert.deepEqual(parsed.covered, ["시점", "장소"]);
    assert.deepEqual(parsed.confirmed, ["인물A가 보냈다"]);
    assert.equal(parsed.source?.text, "계약서 내용");
    assert.deepEqual(parsed.history, [{ text: "처음 말", reply: "답변" }]);
  });
});

describe("grounding guard", () => {
  const sources = ["2026년 11월 18일 오후 3시 20분 인물A는 인물B에게 7만원을 송금했다."];
  it("reads Korean amounts", () => {
    assert.equal(parseWon("7만원"), 70000);
    assert.equal(parseWon("5만 5천원"), 55000);
    assert.equal(parseWon("삼십만 원"), 300000);
    assert.equal(parseWon("1억 2천만원"), 120000000);
    assert.equal(parseWon("70,000원"), 70000);
    assert.deepEqual([...amountsIn("사원이 7만 원을 냈다").keys()], [70000]);
  });
  it("accepts a faithful reply in different notation", () => {
    const report = verifyGrounding("인물A가 인물B에게 70,000원을 보냈어요. ‘인물A는 인물B에게 7만원을 송금했다’고 적혀 있어요.", sources);
    assert.equal(report.grounded, true);
  });
  it("reports invented quotes, amounts, dates and people", () => {
    const report = verifyGrounding("인물A가 인물C에게 70만원을 11월 20일에 보냈어요. “인물A는 돈을 빼앗았다”고 해요.", sources);
    assert.deepEqual(report.issues.map((i) => i.type).sort(), ["amount", "date", "name", "quote"]);
    assert.ok(report.score < 0.5);
  });
  it("removes legal conclusions but keeps hedged statements", () => {
    const guarded = guardAnswer("인물A가 7만원을 보냈어요. 이는 사기죄에 해당합니다.", sources);
    assert.ok(!guarded.answer.includes("해당합니다"));
    assert.equal(guarded.verification.removedLegalConclusions, 1);
    const hedged = guardAnswer("사기죄에 해당하는지는 이 기록만으로 판단할 수 없습니다.", sources);
    assert.equal(hedged.verification.removedLegalConclusions, 0);
  });
});

describe("server-sent events", () => {
  it("parses events split at arbitrary positions", () => {
    const wire = encodeEvent("delta", { text: "안녕" }) + encodeEvent("result", "두 줄\n입니다") + ": comment\n\n";
    for (const size of [1, 2, 3, 7, wire.length]) {
      const events: Array<{ event: string; data: string }> = [];
      const parser = createEventParser((e) => events.push(e));
      for (let i = 0; i < wire.length; i += size) parser.push(wire.slice(i, i + size));
      parser.end();
      assert.deepEqual(events, [{ event: "delta", data: '{"text":"안녕"}' }, { event: "result", data: "두 줄\n입니다" }], "chunk " + size);
    }
  });
  it("accepts CRLF line endings", () => {
    const events: Array<{ event: string; data: string }> = [];
    const parser = createEventParser((e) => events.push(e));
    parser.push("event: a\r\ndata: 1\r");
    parser.push("\n\r\n");
    parser.end();
    assert.deepEqual(events, [{ event: "a", data: "1" }]);
  });
});

describe("everyday words are not people", () => {
  const people = (text: string) => findMentions(text).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => m.text);
  it("does not take a noun made of name syllables for a name", () => {
    for (const text of [
      "출근길에 회사 건물만 보여도 심장이 두근거립니다.", "관리인이 문자로 공사 일정을 알려 줬습니다.", "친구와 영화를 봤어.", "저녁에 운동을 했어요.",
      "팔을 꺾여서 인대가 다쳤어요.", "카드 명세서를 확인했어.", "교관이 훈련생의 정강이를 걷어찼다.", "강제로 계약서에 도장을 찍게 했어요.",
      "친구가 SNS에 댓글을 달았어.", "올린 영상은 주차장 CCTV를 휴대폰으로 찍은 겁니다.", "텔레비전을 보다가 잠들었습니다.", "증거가 하나도 없어요.",
    ]) assert.deepEqual(people(text), [], text);
  });
  it("still finds full names, listed given names and names with a title", () => {
    assert.deepEqual(people("정태윤이 표지안에게 문자를 보냈어요."), ["정태윤", "표지안"]);
    assert.deepEqual(people("김지원이 이수정에게 사과했어요."), ["김지원", "이수정"]);
    assert.deepEqual(people("하람이가 민우를 때렸어요."), ["하람", "민우"]);
    assert.deepEqual(people("지원 씨가 그렇게 말했어요."), ["지원"]);
    // A kind of person is a participant, but not a name.
    assert.deepEqual(findMentions("고용주가 최저임금보다 적게 줬어요.").map((m) => [m.text, m.ambiguous]), [["고용주", true]]);
  });
});

describe("names at their boundaries", () => {
  const relationsOf = (text: string, knownNames?: string[]) => inspectText(text, { referenceDate: "2026-12-02", knownNames }).relations;
  it("reads a quoted or introduced name without the tail of 라고", () => {
    assert.equal(looksLikeName("성윤서"), true);
    assert.equal(looksLikeName("성윤서라"), false);
    assert.equal(looksLikeName("남궁민수"), true);
    const introduced = relationsOf("2025년 7월 20일 성윤서라는 학생이 성적표를 전달했고 성윤서로부터 해당 사실을 전달받아 인지했습니다.");
    assert.equal(introduced.length, 1);
    assert.equal(introduced[0].actor, "성윤서");
    // Whom the paper was handed to is not written: the one who tells it, marked as inferred.
    assert.deepEqual([introduced[0].target, introduced[0].targetImplied], ["나", true]);
    for (const text of ["성윤서란 애가 박지훈한테 성적표를 보여 줬어요.", "성윤서라고 하는 학생이 박지훈한테 성적표를 줬어요.", "성윤서라가 박지훈한테 성적표를 줬다."]) {
      const [relation] = relationsOf(text);
      assert.equal(relation?.actor, "성윤서", text);
      assert.equal(relation?.target, "박지훈", text);
    }
    assert.equal(relationsOf("박서준이라는 선배가 이서연을 밀쳤어요.")[0]?.actor, "박서준");
  });
  it("never takes a document or a belonging for a person, even when an earlier analysis did", () => {
    for (const word of ["성적표", "이력서", "진단서", "계약서", "신분증"]) assert.equal(looksLikeName(word), false, word);
    const relations = relationsOf("성윤서가 성적표를 박지훈에게 전달했다.", ["성적표", "성윤서"]);
    assert.equal(relations[0].actor, "성윤서");
    assert.equal(relations[0].target, "박지훈");
    assert.ok(relations[0].mentions.every((mention) => mention.text !== "성적표"));
    assert.equal(participantName("성윤서라"), "성윤서");
    assert.equal(participantName("성적표"), null);
    assert.equal(participantName("성윤서"), "성윤서");
    assert.equal(participantName("남궁민수"), "남궁민수");
    assert.equal(participantName("엄마"), "엄마");
    assert.equal(participantName("인물A"), "인물A");
  });
});

describe("the wording of an act", () => {
  // Every wording shown for a relation is a piece of its sentence, unchanged.
  const read = (text: string) => {
    const relations = inspectText(text, { referenceDate: "2026-12-07" }).relations;
    for (const relation of relations) {
      for (const shown of [relation.action, relationLabel(relation), ...Object.entries(sixW(text, relation)).flatMap(([part, value]) => (part === "implied" ? [] : (value as string | string[] | null)))])
        if (shown) assert.ok(text.includes(shown), `${text} → ${shown}`);
    }
    assert.ok(relations[0], text);
    return relations[0];
  };
  it("keeps the noun that names the act, not a count, a time or a place marked with 도 or 만", () => {
    for (const [text, action] of [
      ["김민수가 저한테 연락을 한 번도 안 했어요.", "연락을 한 번도 안 했어요"],
      ["김민수가 저한테 사과를 한 마디도 안 했어요.", "사과를 한 마디도 안 했어요"],
      ["최유나는 저한테 사과를 아직도 안 했어요.", "사과를 아직도 안 했어요"],
      ["박지훈이 저한테 전화를 밤에도 걸었어요.", "걸었어요"],
      ["이서연이 저한테 전화를 새벽에도 걸었어요.", "걸었어요"],
      ["박지훈이 저한테 욕을 이번에도 했어요.", "욕을 이번에도 했어요"],
      ["박지훈이 저한테 한 번만 해달라고 했어요.", "해달라고 했어요"],
      ["김민수가 저한테 사과를 두 번만 했어요.", "사과를 두 번만 했어요"],
      // The noun of the act itself stays, whichever particle marks it.
      ["김민수는 사과도 안 했어요.", "사과도 안 했어요"],
      ["김민수는 저한테 연락조차 안 했어요.", "연락조차 안 했어요"],
      ["김민수가 이서연과 계약도 맺었어요.", "계약도 맺었어요"],
    ]) assert.equal(read(text).action, action, text);
  });
  it("leaves a contract made with each other undirected, whatever words come before its verb", () => {
    for (const text of [
      "김민수가 이서연과 계약도 맺었어요.", "김민수가 이서연과 계약만 체결했어요.", "김민수가 이서연과 계약조차 맺지 않았어요.",
      "김민수가 이서연과 계약을 올해도 맺었어요.", "김민수가 이서연과 계약을 한 번도 안 맺었어요.", "김민수가 이서연과 계약도 맺지 않았어요.",
      "박지훈은 최유나와 계약마저 체결했어요.", "최유나는 박지훈과 계약을 작년에도 체결했어요.",
    ]) assert.equal(read(text).directed, false, text);
    assert.equal(read("김민수가 이서연에게 계약서를 보냈어요.").directed, true);
  });
  it("finds how and the label where the relation's own act stands, not in an earlier clause", () => {
    const given = "처음에는 돈을 안 줬어요 나중에 박지훈이 저한테 줬어요.";
    // Not paid at first and then paid, both by the one the sentence names only later.
    assert.deepEqual(inspectText(given, { referenceDate: "2026-12-20" }).relations!.map((one) => [one.actor, one.target, one.polarity, sixW(given, one).how]), [["박지훈", "저", "denied", "안 줬어요"], ["박지훈", "저", "reported", "줬어요"]]);
    const received = "처음엔 돈을 못 받았어요 나중에 김민수가 저한테 받았어요.";
    // Who was not paid at first is not written, and may be left open; what is shown of it has its own words.
    const both = inspectText(received, { referenceDate: "2026-12-20" }).relations!;
    assert.deepEqual(both.filter((one) => one.polarity !== "denied").map((one) => [one.actor, one.target, sixW(received, one).how]), [["저", "김민수", "받았어요"]]);
    assert.ok(both.filter((one) => one.polarity === "denied").every((one) => sixW(received, one).how === "못 받았어요" && sixW(received, both).how === "못 받았어요"));
    const sent = inspectText("문자를 보냈어요 그 뒤에 박지훈이 저한테 사진을 보냈어요.", { referenceDate: "2026-12-20" }).relations!;
    assert.deepEqual(sent.filter((one) => one.actor === "박지훈").map((one) => [one.target, relationLabel(one)]), [["저", "사진을 보냈어요"]]);
    // Who sent the text is worked out, and may be left open; whoever it is given to, the words are its own.
    assert.ok(sent.filter((one) => one.actor !== "박지훈").every((one) => one.actor === "저" && one.target === "박지훈" && relationLabel(one) === "문자를 보냈어요"));
    // The arrow runs from the one who paid, against the sentence, so the caption says who received from whom.
    assert.equal(relationLabel(read("사과를 받았어요 그리고 박지훈이 저한테 돈을 받았어요.")), "박지훈이 저한테 돈을 받았어요");
    // A long pasted line is read once, not once for every word in it.
    const long = Array.from({ length: 16000 }, (_, i) => (i % 7 === 0 ? "안" : "그리고")).join(" ") + " 돈을 안 갚았어요.";
    const started = performance.now();
    assert.equal(sixW(long).how, "안 갚았어요");
    assert.ok(performance.now() - started < 1500, "sixW on a long line");
  });
  it("keeps the denial and the noun of an idiom with a chat ending, and the bare thing in the label", () => {
    for (const [text, action, label] of [
      ["민수 숙제 안 함", "안 함", "숙제 안 함"],
      ["민수 또 잠수 탐", "잠수 탐", "또 잠수 탐"],
      ["민수 사고 또 침", "사고 또 침", "사고 또 침"],
      ["민수 고집 계속 부림", "고집 계속 부림", "고집 계속 부림"],
      ["민수 돈 안 갚음", "안 갚음", "돈 안 갚음"],
      ["민수가 내 폰 뺏었어요", "뺏었어요", "내 폰 뺏었어요"],
      ["김민수가 사고를 쳤어요.", "사고를 쳤어요", "사고를 쳤어요"],
    ]) {
      const relation = read(text);
      assert.equal(relation.action, action, text);
      assert.equal(relationLabel(relation), label, text);
      assert.equal(sixW(text, relation).how, action, text);
    }
    const thing = "민수 가방 던짐";
    assert.deepEqual(sixW(thing, read(thing)).what, ["가방"]);
    assert.equal(read("김민수가 사고 났어요.").action, "사고 났어요");
  });
  it("ends the act where a chat message closes it before the speaker's feeling, and reads who sent a message that came", () => {
    for (const [text, action, label] of [
      ["민수 또 전화 옴 받기 싫음", "전화 옴", "또 전화 옴"],
      ["민수 가방 던짐 진짜 어이없음", "던짐", "가방 던짐"],
      ["민수 숙제 안 함 짜증남", "안 함", "숙제 안 함"],
      ["민수가 또 전화했어요 받기 싫어요", "전화했어요", "또 전화했어요"],
      ["민수가 저를 때렸어요ㅠㅠ", "때렸어요", "때렸어요"],
      // What follows tells more of the act, not a feeling: the wording goes on with the sentence.
      ["민수가 저를 때리고 욕하고 나갔어요", "때리고 욕하고 나갔어요", "때리고 욕하고 나갔어요"],
      ["민수 문자 옴", "문자 옴", "문자 옴"],
      ["민수 카톡 계속 옴", "카톡 계속 옴", "카톡 계속 옴"],
      ["민수 답장 아직 안 옴", "답장 아직 안 옴", "답장 아직 안 옴"],
      // Whoever took the call is the one who writes.
      ["민수 전화 와서 받았어", "전화 와서", "전화 와서"],
      ["민수 오늘 또 야근 시킴", "야근 시킴", "또 야근 시킴"],
      // The noun of a light verb goes with 하고, 하며 or 하면서 as with 했다.
      ["민수가 제 험담을 하고 다녀요", "험담을 하고 다녀요", "제 험담을 하고 다녀요"],
    ]) {
      const relation = read(text);
      assert.equal(relation.actor, "민수", text);
      assert.equal(relation.action, action, text);
      assert.equal(relationLabel(relation), label, text);
    }
    // Whose mother came, not a message from 민수.
    assert.deepEqual(inspectText("민수 엄마 옴", { referenceDate: "2026-12-07" }).relations.map((relation) => [relation.actor, relation.action]), [["엄마", "옴"]]);
  });
  it("reads the act after a verb quoted in the present, not the quoted verb", () => {
    // 온다는 걸, 갚는다는 걸: what was promised or told. What happened is the predicate after it, with its denial.
    const unsaid = read("최도윤이 내일 온다는 걸 안알려줬어요.");
    assert.deepEqual([unsaid.polarity, unsaid.action], ["denied", "안알려줬어요"]);
    // That 정하윤 is moving is what no one told: the wording keeps both.
    assert.equal(read("정하윤이 이사 간다는 것을 못들었어요.").action, "간다는 것을 못들었어요");
    assert.equal(read("한서준이 빌린 돈을 갚는다는 약속을 안지켰어요.").polarity, "denied");
    // 온다는 문자 옴: the message that came is the act, and the feeling after it is not.
    assert.equal(read("서준이가 돈 준다는 말 함 어이없음").action, "준다는 말 함");
    // 같이 산다는 계약을 맺었어요: a contract two people made is theirs both, whatever it holds.
    const contract = read("최도윤은 한서준과 같이 산다는 계약을 맺었어요.");
    assert.equal(contract.action, "계약을 맺었어요");
    assert.equal(contract.directed, false);
    // The reason it was done for holds a quoted verb too: the act keeps its object.
    const scolded = "집주인이 제가 월세를 늦게 낸다는 이유로 소리를 질렀어요.";
    assert.equal(sixW(scolded, read(scolded)).how, "소리를 질렀어요");
    // With no person to tie the act to, the act still starts after the quoted verb.
    assert.equal(sixW("보증금을 돌려준다는 연락을 받았어요.").how, "받았어요");
    assert.equal(sixW("계약이 끝났다는 문자를 받았어요.").how, "받았어요");
  });
  it("looks a quoted verb up as the verb it quotes", () => {
    assert.ok(retrievalTokens("던졌다는 기록 보여줘").includes("던졌다"));
    assert.ok(retrievalTokens("내일 온다는 얘기 있었나요?").includes("온다"));
    assert.ok(!retrievalTokens("던졌다는 기록 보여줘").includes("던졌다는"));
    // A word that only ends like one keeps its particle rule: 바다는 is 바다.
    assert.ok(retrievalTokens("바다는 넓어요").includes("바다"));
  });
  it("reads the 지 of 까지 as a particle, not as a long negation", () => {
    assert.equal(read("김민수가 숙제를 어제까지 못했어요.").action, "못했어요");
    for (const [text, action] of [["김민수가 저한테 돈을 어제까지 못 갚았어요.", "못 갚았어요"], ["박지훈은 저한테 보고서를 오늘까지 안 보냈어요.", "안 보냈어요"]]) {
      const relation = read(text);
      assert.equal(relation.action, action, text);
      assert.equal(sixW(text, relation).how, action, text);
    }
  });
  it("does not let 도, 만 or 조차 in the wording lift the denial of a threat", () => {
    for (const text of [
      "박지훈이 저한테 협박도 했다는 건 아니에요.", "박지훈이 저한테 위협만 했다는 건 아니에요.", "박지훈이 저한테 협박조차 했다는 건 아니에요.",
      "김민수가 저한테 협박을 한 번도 안 했어요.", "김민수는 저한테 위협도 했다고는 안 했어요.",
    ]) assert.equal(read(text).polarity, "denied", text);
    assert.equal(read("박지훈이 저한테 협박도 했어요.").polarity, "reported");
    assert.notEqual(read("김민수가 돈을 안 주면 가만두지 않겠다고 협박했어요.").polarity, "denied");
  });
  it("reads 맞고소 as an act of its own, not as the passive 맞고", () => {
    for (const text of ["박지훈이 저를 맞고소했어요.", "박지훈이 저한테 맞고소도 했어요.", "박지훈이 저한테 맞고소를 안 했어요.", "최유나가 김민수를 맞고발했어요."]) {
      const relation = read(text);
      assert.deepEqual([relation.actor, relation.target], text.startsWith("최유나") ? ["최유나", "김민수"] : ["박지훈", "저"], text);
    }
    const hit = read("박지훈이 김민수한테 맞았어요.");
    assert.deepEqual([hit.actor, hit.target], ["김민수", "박지훈"]);
  });
  it("takes the predicate when the people are named after it", () => {
    for (const [text, verb] of [["저를 밀쳤어요 박지훈이.", "밀쳤어요"], ["안 갚았어요 김민수가.", "안 갚았어요"], ["돈을 보냈어요 이서연한테 김민수가.", "보냈어요"]]) {
      const { action } = read(text);
      assert.ok(action.startsWith(verb), `${text} → ${action}`);
    }
  });
  it("reads a denial written with 지는, 지도, 진, 못했다 or 적이 없다", () => {
    for (const text of [
      "박지훈이 저를 때리지는 않았어요.", "박지훈이 저를 때리지도 않았어요.", "박지훈이 저를 밀치진 않았어요.", "김민수가 저한테 사과를 못했어요.",
      "박지훈이 저를 때린 적이 한 번도 없어요.", "박지훈이 저한테 협박하지는 않았어요.", "박지훈이 저한테 협박한 건 아니에요.", "이서연은 저를 꼬집지도 않았어요.",
      "최유나는 저를 밀치지는 못했어요.", "김민수가 저한테 돈을 준 적이 아직 없어요.",
    ]) assert.equal(read(text).polarity, "denied", text);
    const relation = read("박지훈이 저를 때리지는 않았어요.");
    assert.equal(relation.action, "때리지는 않았어요");
    assert.equal(sixW("박지훈이 저를 때리지는 않았어요.", relation).how, "때리지는 않았어요");
    // Words that only contain 안 or 못 deny nothing.
    for (const text of [
      "김민수가 저한테 잘못했어요.", "박지훈이 안경을 던졌어요.", "김민수가 안부를 물었어요.", "박지훈이 저를 안쪽으로 밀었어요.",
      "박지훈이 저한테 못생겼다고 했어요.", "김민수가 연못에 제 휴대폰을 던졌어요.", "박지훈이 저한테 우리 아버지는 못생겼다고 했어요.",
      "박지훈은 저와 적이 많았지만 문제는 없었어요.", "박지훈이 저를 때린 적이 있는데 지금은 연락이 없어요.",
    ]) assert.notEqual(read(text).polarity, "denied", text);
  });
  it("reads 적이 … 없다 across any words of its clause, and not across a clause that says the act happened", () => {
    for (const text of [
      "최유나가 저를 때린 적이 지금까지 단 한 번도 없어요.", "김민수가 저한테 돈을 갚은 적은 이번 달까지 한 번도 없어요.",
      "박지훈이 저한테 사과한 적이 여태껏 없어요.", "박지훈이 저를 때린 적이 한 번도 없어요.",
    ]) assert.equal(read(text).polarity, "denied", text);
    // The act happened; what is missing is in another clause, or 적은 is "little".
    for (const text of [
      "박지훈이 저를 때린 적이 있는데도 사과 한마디 없어요.", "최유나가 저를 밀친 적이 있는데도 사과 한마디 없어요.",
      "김민수가 저한테 욕한 적이 있지만 반성은 없어요.", "박지훈이 저한테 연락한 적이 있어서 이번엔 문자가 없어요.",
      "김민수가 저한테 빌려준 적은 돈이 없어졌다고 화를 냈어요.",
      "김민수가 저를 때린 적이 있어요 사과는 없어요.", "이서연이 저한테 적은 돈을 보냈어요 답장은 없어요.",
      // A person named before 적 is a topic: she has no enemies.
      "이서연은 적이 한 명도 없어요.",
    ]) assert.equal(read(text).polarity, "reported", text);
    // Whether she ever did is asked, and told neither way.
    for (const text of ["이서연이 저를 꼬집은 적이 있는지 아는 사람이 없어요.", "김민수가 저를 때렸는지 아무도 몰라요."])
      assert.ok(!inspectText(text, { referenceDate: "2026-12-07" }).relations.some((r) => r.actor !== "나" && !r.actorImplied && r.target), text);
  });
  it("reads 못하다 written as one word as a denial only when it closes the act's own clause", () => {
    for (const text of [
      "이서연이 저한테 연락을 한 번도 못했어요.", "박지훈은 저한테 사과도 못했어요.", "김민수는 저한테 사과를 못합니다.",
      "김민수는 저한테 돈을 갚지도 못했어요.", "최유나는 저를 때리지는 못했어요.", "최유나가 저한테 협박을 못했어요.",
      "박지훈이 저한테 그동안 못한 사과를 끝내 못했어요.",
    ]) assert.equal(read(text).polarity, "denied", text);
    for (const text of [
      // Another clause ends before it: the speaker is the one who could not.
      "박지훈이 저를 때려서 말도 못했어요.", "최유나가 저를 밀쳐서 아무 말도 못했어요.", "김민수가 저한테 고함을 질러서 대꾸도 못했어요.",
      "박지훈이 저를 때릴 줄은 꿈에도 생각 못했어요.",
      // Its ending puts it inside another clause: what was said, a noun it describes, a purpose.
      "박지훈이 저한테 계약을 못한다고 했어요.", "박지훈이 저한테 아무도 못한 일을 했어요.", "김민수가 저한테 아버지도 못한 일을 해냈다고 했어요.",
      "최유나가 저한테 연락을 못하게 했어요.",
      // 잘 못하다 is doing badly or wrong.
      "김민수가 저한테 잘 못했어요.", "이서연이 저한테 잘 못했다고 했어요.",
    ]) assert.equal(read(text).polarity, "reported", text);
  });
  it("reads 못하다 after a long negation with any linking ending, and not when 잘, a quote or a condition takes it", () => {
    // 못하고 and 못해서 still close the act's own clause.
    for (const text of [
      "박지훈이 저를 때리지도 못하고 도망갔어요.", "최유나가 저를 밀치진 못하고 돌아섰어요.", "김민수가 저한테 돈을 갚지는 못해서 미안하다고 했어요.",
    ]) assert.equal(read(text).polarity, "denied", text);
    for (const text of [
      // 잘 is read even when the people are named after the verb.
      "잘 못했어요 김민수가 저한테.",
      // -다며, -다면서, -다고: what was said. -ㄴ 채로, -면: a clause inside the act's own.
      "김민수가 저한테 사과를 못한다며 화를 냈어요.", "최유나가 저한테 연락을 못한다면서 전화를 끊었어요.",
      "박지훈이 저한테 돈을 갚지도 못했다고 했어요.", "김민수가 저한테 돈을 갚지도 못한 채로 또 빌려 갔어요.",
      "박지훈이 저를 때리지도 못하면 그만두라고 했어요.",
    ]) assert.equal(read(text).polarity, "reported", text);
  });
  it("reads 안 or 못 written together with the verb it denies, and not words that only begin like one", () => {
    for (const text of [
      "이태이가 저한테 빌린 돈을 안갚았어요.", "최해솔이 저한테 돈을 한 번도 못갚았어요.", "정라온이 저한테 돈이 없어서 월세를 못냈어요.",
      "김채율이 저한테 아파서 약속을 못지켰어요.", "박로하가 저한테 사과도 안했어요.", "박로하가 저한테 연락을 안함",
      "이태이가 저한테 돈을 안돌려줬어요.", "최해솔이 저한테 사진을 안보냈어요.", "정라온이 저한테 월세를 안내요.",
      "김채율이 저를 안만나줘요.", "박로하가 저한테 협박을 안했어요.", "김채율이 저한테 안사과했어요.",
    ]) assert.equal(read(text).polarity, "denied", text);
    assert.equal(read("박로하가 저한테 사과를 안했어요.").action, "사과를 안했어요");
    for (const text of [
      // Words of their own: to hug, to guide, to harass, to be mean, to ruin; 안부, 안주, 안방.
      "박로하가 저를 꽉 안아줬어요.", "이태이가 저를 출구까지 안내했어요.", "김채율이 저를 못살게 굴었어요.", "김채율이 저한테 못되게 굴었어요.",
      "정라온이 제 폰을 못쓰게 만들었어요.", "이태이가 저한테 안부를 물었어요.", "박로하가 저한테 안주를 사줬어요.", "이태이가 저를 안방에 가뒀어요.",
      // A denial inside another clause, in a clause before the act's own, or of what the speaker could not do.
      "박로하가 저한테 못받은 돈이 있다고 했어요.", "이태이가 저한테 안갚으면 고소한다고 했어요.", "박로하가 저를 계속 때리는 통에 잠도 못잤어요.",
      // The act inside a noun clause, which someone else did not see or think of.
      "박로하가 저를 때린 걸 아무도 못봤어요.", "이태이가 저를 때릴 거라고는 상상도 못했어요.",
    ]) assert.equal(read(text).polarity, "reported", text);
    // Two acts of one sentence, each told by its own clause.
    assert.deepEqual([read("박로하가 저한테 사과를 안하고 도망갔어요.")].map((r) => [r.action, r.polarity]), [["사과를 안하고 도망갔어요", "denied"]]);
    assert.deepEqual(inspectText("최해솔이 저한테 돈을 안갚아서 제가 고소했어요.", { referenceDate: "2026-12-07" }).relations.map((r) => [r.actor, r.target, r.action, r.polarity]), [
      ["최해솔", "저", "안갚아서", "denied"], ["제", "최해솔", "고소했어요", "reported"],
    ]);
  });
  it("reads 적이 … 없다 past a topic-marked adverb, and not past a clause whose ending the vocabulary does not know", () => {
    for (const text of [
      "김채율이 저를 때린 적이 아직은 없어요.", "박로하가 저한테 돈을 갚은 적이 지금까지는 없어요.", "이태이가 저를 밀친 적은 그 뒤로는 없었어요.",
    ]) assert.equal(read(text).polarity, "denied", text);
    for (const text of [
      "정라온이 저를 밀친 적이 수십 번인데 사과 한마디 없어요.", "최해솔이 저를 때린 적이 여러 번이라 사과 한마디 없어요.",
      "김채율이 저한테 소리를 지른 적이 많다 보니 이제 무서울 것도 없어요.", "박로하가 저한테 욕한 적이 많거든요 근데 사과 한마디 없어요.",
      // 셀 수도 없다 and 한두 번이 아니다 are "many times", and a place with 엔 is a topic.
      "김채율이 저를 때린 적이 셀 수도 없어요.", "김채율이 저를 때린 게 한두 번이 아니에요.",
      "이태이가 저한테 그 동네엔 적이 한 명도 없다고 했어요.",
    ]) assert.equal(read(text).polarity, "reported", text);
  });
  it("reads 못하다 in the act's own clause after a reason, and not in the speaker's clause before what was done to them", () => {
    for (const text of [
      "김채율이 저한테 바빠서 연락을 못했어요.", "이태이가 저한테 무서워서 사과도 못했어요.", "최해솔이 저한테 일하느라 연락을 못했어요.",
      "정라온이 저한테 사정이 생겨서 돈을 갚지도 못했어요.",
    ]) assert.equal(read(text).polarity, "denied", text);
    for (const text of [
      "제가 박로하한테 반항을 못해서 폭행을 당했어요.", "제가 정라온한테 거절을 못해서 돈을 뺏겼어요.",
      // A clause that tells an event of its own.
      "박로하가 저한테 인사했는데 대답을 못했어요.",
    ]) assert.equal(read(text).polarity, "reported", text);
  });
  it("lets the last threat word decide whether the threat is denied", () => {
    assert.equal(read("김민수가 저를 위협한 게 아니라고 하는데 분명히 위협했어요.").polarity, "reported");
    assert.equal(read("박지훈이 저를 협박한 게 아니라고 우기는데 분명히 협박했어요.").polarity, "reported");
    assert.equal(read("박지훈이 저한테 협박을 했다고들 하는데 협박한 건 아니에요.").polarity, "denied");
    for (const text of ["박지훈이 저를 협박한 건 아니에요.", "박지훈이 저를 협박하지 못했어요.", "박지훈이 저한테 위협하지도 못했어요.", "박지훈이 저한테 안 협박했어요."])
      assert.equal(read(text).polarity, "denied", text);
    assert.notEqual(read("박지훈이 저한테 다시는 못 걷게 해주겠다고 협박했어요.").polarity, "denied");
    // 적이 … 없다 denies the threat in every form the sentence's own reading takes, and not past a clause that affirms it.
    for (const text of [
      "최유나가 저를 위협했던 적은 지금까지 없어요.", "이서연이 저한테 협박을 했던 적이 한 번도 없어요.",
      "김민수가 저를 협박한 적이 회사에서는 단 한 번도 없어요.",
    ]) assert.equal(read(text).polarity, "denied", text);
    assert.equal(read("최유나가 저한테 위협을 했던 적이 있는데 사과는 없어요.").polarity, "reported");
  });
  it("starts the wording in the act's own clause, at the noun of the act, and keeps its verb within the cut", () => {
    for (const [text, action] of [
      // What was done to the speaker, not what the speaker could not do after it.
      ["김민수가 저한테 고함을 질러서 대꾸도 못 했어요.", "고함을 질러서"],
      // 로 after a final consonant other than ㄹ is part of the noun; 으로, and 로 after a vowel or ㄹ, mark the means.
      ["김민수가 저한테 근로도 안 했어요.", "근로도 안 했어요"],
      ["김민수가 저한테 사과를 서면으로도 안 했어요.", "사과를 서면으로도 안 했어요"],
      ["김민수가 저한테 사과를 말로도 안 했어요.", "사과를 말로도 안 했어요"],
      // Compound numbers count the word after them.
      ["박지훈이 저한테 두세 번도 안 했어요.", "안 했어요"],
      ["최유나가 저한테 수백 번만 했어요.", "했어요"],
      ["김민수가 저한테 연락을 열두 번도 안 했어요.", "연락을 열두 번도 안 했어요"],
      // A time with 도 says when.
      ["박지훈이 저한테 사과도 오늘도 했어요.", "사과도 오늘도 했어요"],
      ["김민수가 저한테 연락도 그날도 안 했어요.", "연락도 그날도 안 했어요"],
      ["김민수가 저한테 사과도 안 했어요.", "사과도 안 했어요"],
    ]) assert.equal(read(text).action, action, text);
    const long = "이서연이 저한테 " + "정말".repeat(26) + "사과를 한 번도 안 했어요.";
    const { action } = read(long);
    assert.ok(action.endsWith("안 했어요") && action.length <= 60, action);
    // What follows the verb is cut, not the noun of the act.
    const tail = read("김민수가 저한테 사과를 한 번도 안 했어요 그 뒤로 몇 달 동안 연락도 없었고 회사에서 마주쳐도 모른 척하고 지나갔어요.");
    assert.ok(tail.action.startsWith("사과를 한 번도 안 했어요"), tail.action);
  });
  it("never starts the wording at a counted word or an adverb, however the number is written", () => {
    for (const [text, action] of [
      // Native, Sino-Korean and approximate numbers all count the word after them.
      ["이서연이 저한테 한두 마디도 안 했어요.", "안 했어요"],
      ["최유나가 저한테 스무 번도 안 했어요.", "안 했어요"],
      ["이서연이 저한테 몇십 번도 안 했어요.", "안 했어요"],
      ["김민수가 저한테 서너 번만 했어요.", "했어요"],
      ["최유나가 저한테 이백 번만 했어요.", "했어요"],
      ["김민수가 저한테 연락을 대여섯 번도 안 했어요.", "연락을 대여섯 번도 안 했어요"],
      ["이서연이 저한테 사과를 스물한 번도 안 했어요.", "사과를 스물한 번도 안 했어요"],
      // 아직도 and 오늘도 say when or how; the denial still covers the noun of the act before them.
      ["최유나가 저한테 연락도 아직도 안 했어요.", "연락도 아직도 안 했어요"],
      ["김민수가 저한테 연락도 오늘도 못 했어요.", "연락도 오늘도 못 했어요"],
    ]) assert.equal(read(text).action, action, text);
    const made = read("박지훈이 이서연과 계약도 아직도 맺었어요.");
    assert.deepEqual([made.action, made.directed], ["맺었어요", false]);
    assert.equal(read("최유나가 박지훈과 계약도 여러 번도 안 맺었어요.").directed, false);
  });
  it("leaves any agreement made with a 과/와 partner undirected, whatever its noun", () => {
    for (const text of [
      "최유나가 박지훈과 약속을 안 맺었어요.", "최유나가 박지훈과 약속을 맺지는 않았어요.", "이서연이 김민수와 합의를 체결했어요.",
      "김민수가 이서연과 계약도 지난주에도 맺었어요.", "김민수가 박지훈과 계약 체결을 안 했어요.",
    ]) assert.equal(read(text).directed, false, text);
    // Fighting is done by both as well.
    assert.equal(read("김민수가 이서연과 싸웠어요.").directed, false);
    assert.equal(read("김민수가 이서연에게 합의서를 보냈어요.").directed, true);
  });
});

describe("concept words inside longer words", () => {
  // The same stems the feature extractor passes: the word without its particle.
  const concepts = (text: string) => {
    const words = tokenize(text);
    return [...conceptCounts(words.map((w) => w.text), words.map((w) => (w.josa && w.stem.length >= 1 ? w.stem : w.text))).keys()] as string[];
  };
  it("does not read a concept noun that only spells part of a longer word", () => {
    for (const [text, concept] of [
      ["넘어져서 상처가 났어요.", "family"], // 상처 + 가, not 처가
      ["제가 먼저 알아내서 말했어요.", "family"], // 알아내다, not 아내
      ["저를 깎아내렸어요.", "family"],
      ["이모티콘을 보냈어요.", "family"],
      ["주차장에서 기다렸어요.", "work"],
      ["캡처가 안 돼요.", "family"],
      ["택시비를 냈어요.", "insult"],
      ["제삿날인데 못 갔어요.", "contract"],
      ["까불면 혼난다.", "emotion"],
    ]) assert.ok(!concepts(text).includes(concept), `${text} → ${concept}`);
  });
  it("still reads the noun on its own, after a prefix, a number or a name, and before a copula", () => {
    for (const [text, concept] of [
      ["아내가 화를 냈어요.", "family"], ["처가에 갔어요.", "family"], ["이모가 전화했어요.", "family"], ["남동생이 왔어요.", "family"],
      ["차장님이 시켰어요.", "work"], ["김대리님이 불렀어요.", "work"], ["동업자예요.", "work"], ["거래처가 바뀌었어요.", "work"],
      ["5만원을 보냈어요.", "money"], ["오만원을 줬어요.", "money"], ["택시비를 냈어요.", "money"],
      ["시비를 걸었어요.", "insult"], ["계약서에 날인했어요.", "contract"], ["구둣발로 찼어요.", "physical"], ["넘어져서 상처가 났어요.", "injury"],
    ]) assert.ok(concepts(text).includes(concept), `${text} → ${concept}`);
  });
  it("reads touching without a blow, and a verb with 주다, 버리다 or 놓다 written onto it", () => {
    for (const [text, concept] of [
      ["제 허벅지를 만졌어요.", "touch"], ["성추행을 당했어요.", "touch"], ["어깨를 주물렀어요.", "touch"], ["뒤에서 저를 껴안았어요.", "touch"],
      ["가슴을 움켜잡았어요.", "physical"], ["저를 때려버렸어요.", "physical"], ["저를 모함했어요.", "rumor"],
    ]) assert.ok(concepts(text).includes(concept), `${text} → ${concept}`);
  });
  it("reads taking a thing off with 가다 or 오다 written onto the verb", () => {
    for (const [text, concept] of [
      ["제 지갑을 훔쳐갔어요.", "take"], ["로하가 지갑 훔쳐감", "take"], ["돈을 뺏어갔어요.", "take"], ["제 발을 밟아버렸어요.", "physical"],
    ]) assert.ok(concepts(text).includes(concept), `${text} → ${concept}`);
  });
});

describe("unwanted touching", () => {
  // Sentences of this test only, not of the training or evaluation sets.
  it("is read as harm to the body and as violence between the two", () => {
    for (const text of [
      "체육관 관장이 스트레칭을 도와준다며 제 다리 안쪽을 만졌어요.",
      "삼촌이 명절에 술 마시고 제 몸을 더듬었어요.",
      "점장이 창고에서 저를 뒤에서 껴안았어요.",
      "클럽에서 모르는 사람이 제 가슴을 움켜잡았어요.",
    ]) {
      assert.equal(classifyEvent([text])[0].label, "신체 피해", text);
      assert.equal(classifyRelation(text)[0].label, "violence", text);
    }
    assert.equal(classifyEvent(["아기를 안고 버스를 탔어요."])[0].label, "일반 기록");
  });
});
