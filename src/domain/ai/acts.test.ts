import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { framesOf, participantsOf } from "./acts";
import { inspectText } from "./inspect";
import { isDenial, relationLabel, relationPeople } from "./labels";
import { findMentions } from "./mentions";
import { sixW } from "./sixw";
import { tokenize } from "./text";

/** The acts of one sentence, each by the words of its predicate. */
const acts = (sentence: string) => {
  const tokens = tokenize(sentence);
  return framesOf(tokens, participantsOf(tokens, findMentions(sentence, tokens))).filter((frame) => !frame.aside).map((frame) => frame.words.join(" "));
};
const read = (text: string, own = true) => inspectText(text, { referenceDate: "2026-12-20", own });
const relations = (text: string, own = true) => read(text, own).relations;
/** Who to whom, in which words, and how it is told. */
const told = (text: string, own = true) => relations(text, own).map((r) => [relationPeople(r), relationLabel(r), r.polarity]);

describe("the acts a sentence tells", () => {
  it("parts a sentence into its clauses", () => {
    assert.deepEqual(acts("김민수가 저를 밀쳤고 이서연은 제 가방을 던졌어요."), ["밀쳤고", "던졌어요"]);
    assert.deepEqual(acts("언니한테 전화했지만 안 받았어요."), ["전화했지만", "안 받았어요"]);
    assert.deepEqual(acts("사장님이 문을 걸어 잠갔어요."), ["걸어 잠갔어요"]);
  });

  it("keeps a verb and the word that denies it together, whatever noun the verb is written like", () => {
    assert.deepEqual(acts("사장님이 월급을 주지 않았어요."), ["주지 않았어요"]);
    assert.deepEqual(acts("저는 그 집에 가지도 못했어요."), ["가지도 못했어요"]);
    assert.deepEqual(acts("남편이 때리지만 않으면 저는 참을 수 있어요.")[0], "때리지만 않으면");
    // What is said holds its own condition.
    assert.deepEqual(acts("저는 때리지만 않으면 참겠다고 했어요."), ["참겠다고 했어요"]);
    assert.deepEqual(acts("언니가 돈을 내지 말라고 했어요."), ["내지 말라고 했어요"]);
  });

  it("does not take a noun and its particle for a verb", () => {
    assert.deepEqual(acts("김민수가 제 사진도 올렸어요."), ["올렸어요"]);
    assert.deepEqual(acts("보일러가 어제 멈췄어요."), ["멈췄어요"]);
    assert.deepEqual(acts("사물함도 이서연이 뒤졌어요."), ["뒤졌어요"]);
    assert.deepEqual(acts("아버지 말고 엄마가 때렸어요."), ["때렸어요"]);
  });

  it("reads a quotation and who says it as one act", () => {
    assert.deepEqual(acts("이서연이 다음 주에 갚겠다고 했어요."), ["갚겠다고 했어요"]);
    assert.deepEqual(acts("김민수가 제 욕을 하고 다녔다고 하더라고요."), ["하고 다녔다고 하더라고요"]);
  });
});

describe("who did what to whom", () => {
  it("reads each act of a sentence with its own people", () => {
    assert.deepEqual(told("김민수가 저를 밀쳤고 이서연은 제 가방을 던졌어요."), [
      ["김민수 → 저", "밀쳤고", "reported"], ["이서연 → 저", "제 가방을 던졌어요", "reported"],
    ]);
    // What the same one goes on to do to the same one is one line.
    assert.deepEqual(told("김민수가 저를 밀치고 제 휴대폰을 뺏었어요."), [["김민수 → 저", "밀치고 제 휴대폰을 뺏었어요", "reported"]]);
  });

  it("carries on whoever the next sentence leaves out, and marks them as worked out", () => {
    const [, second] = relations("남편이 술에 취해 들어왔어요. 저한테 욕하고 뺨을 때렸어요.");
    assert.deepEqual([second.actor, second.actorImplied, second.target, second.targetImplied], ["남편", true, "저", undefined]);
    assert.equal(relationPeople(second), "남편 (추정) → 저");
    assert.equal(relationPeople(relations("전남편이 양육비를 안 줘요.")[0]), "전남편 → 나 (추정)");
  });

  it("ties a word that points back to whom it points at", () => {
    const second = relations("김도하가 제 가방을 던졌어요. 걔가 어제도 저를 밀쳤어요.").at(-1)!;
    assert.deepEqual([second.actor, second.actorIs, second.actorImplied], ["걔", "김도하", undefined]);
    assert.equal(relationPeople(second), "걔 (김도하 추정) → 저");
  });

  it("points the arrow from who did it when the sentence is told of whom it was done to", () => {
    // The caption keeps who: beside an arrow from 남편, 맞았어요 alone would say that 남편 was hit.
    assert.deepEqual(told("지난주에 남편한테 맞았어요."), [["남편 → 나 (추정)", "남편한테 맞았어요", "reported"]]);
    assert.deepEqual(told("저희 엄마가 의사한테 뺨을 맞았어요."), [["의사 → 저희 엄마", "저희 엄마가 의사한테 뺨을 맞았어요", "reported"]]);
    // Money goes from who gives it, whoever the sentence starts with.
    assert.deepEqual(told("김민수가 저한테 돈을 빌려 갔어요.").map(([who]) => who), ["저 → 김민수"]);
    assert.deepEqual(told("이서연한테 돈을 빌려줬어요.").map(([who]) => who), ["나 (추정) → 이서연"]);
  });

  it("reads an act told inside another clause, and one told by how often it was", () => {
    assert.deepEqual(told("김민수가 저를 때린 걸 선생님께 말씀드렸어요."), [
      ["김민수 → 저", "때린 걸 선생님께 말씀드렸어요", "reported"], ["저 → 선생님", "말씀드렸어요", "reported"],
    ]);
    assert.deepEqual(told("김민수가 저를 때린 장면을 엄마가 봤어요.")[0].slice(0, 1), ["김민수 → 저"]);
    assert.deepEqual(told("남편이 저를 때린 게 한두 번이 아니에요."), [["남편 → 저", "때린 게 한두 번이 아니에요", "reported"]]);
  });

  it("leaves whoever heard of an act out of it", () => {
    assert.deepEqual(told("저는 이서연이 돈을 돌려줬다고 들었어요."), [["이서연", "돈을 돌려줬다고 들었어요", "uncertain"]]);
    assert.deepEqual(told("저는 이서연이 저를 욕했다고 들었어요."), [["이서연 → 저", "욕했다고 들었어요", "uncertain"]]);
  });

  it("reads 나 into a file only where whoever wrote it tells of themselves", () => {
    assert.deepEqual(told("김민수가 욕을 했다. 이서연은 울면서 나갔다.", false).map(([who]) => who), ["김민수", "이서연"]);
    assert.ok(relations("저는 김민수에게 돈을 보냈습니다. 김민수가 받았다고 답했습니다.", false).some((r) => r.targetImplied && r.target === "나"));
  });
});

describe("how an act is told", () => {
  it("does not call a threat or a refusal a denial", () => {
    const polarity = (text: string) => relations(text)[0]?.polarity;
    assert.equal(polarity("집주인이 신고하면 가만두지 않겠다고 문자를 보냈어요."), "reported");
    assert.equal(polarity("사장님이 월급을 못 준다고 했어요."), "reported");
    assert.equal(polarity("집주인이 보증금을 줄 수 없다고 했어요."), "reported");
    assert.equal(polarity("이서연이 돈을 안 갚겠다고 했어요."), "planned");
    // What was not done, and what someone says they did not do.
    assert.equal(polarity("사장님이 월급을 주지 않았어요."), "denied");
    assert.equal(polarity("이서연이 돈을 안 받았다고 했어요."), "denied");
    assert.equal(polarity("이서연이 그런 적 없다고 했어요."), "denied");
  });

  it("tells one's denial from what was left undone", () => {
    const denies = (text: string) => isDenial(relations(text)[0]);
    assert.equal(denies("박지훈은 최유나를 밀치지 않았다고 말했어요."), true);
    assert.equal(denies("저는 이서연을 때리지 않았어요."), true);
    assert.equal(denies("전남편이 양육비를 안 줘요."), false);
    assert.equal(denies("사장님이 월급을 주지 않았어요."), false);
  });
});

describe("육하원칙 of a sentence whose acts were told apart", () => {
  const laid = (text: string, sentence = 0) => {
    const { candidates, relations: found } = read(text), one = candidates[sentence];
    return sixW(one.quote, found.filter((r) => r.candidateId === one.id), { timeText: one.approximateTimeText, location: one.location });
  };
  it("shows whoever the sentence leaves out apart from what it says", () => {
    const six = laid("남편이 술에 취해 들어왔어요. 저한테 욕하고 뺨을 때렸어요.", 1);
    assert.deepEqual([six.who, six.whom, six.implied], [null, "저", { who: "남편" }]);
    assert.equal(laid("김민수가 저를 밀쳤어요.").implied, undefined);
  });

  it("asks what was done of the act and not of its reason", () => {
    const six = laid("김민수가 제 돈을 안 갚았기 때문에 제가 전화를 했어요.");
    assert.equal(six.why, "김민수가 제 돈을 안 갚았기 때문에");
    assert.equal(six.who, "제가");
  });

  it("reads the short and the spoken forms of a verb where the words around them show it", () => {
    assert.deepEqual(acts("팀장이 회의 때마다 생색을 내요."), ["내요"]);
    assert.deepEqual(acts("화장실에서 나와 다시 자리에 앉았어요."), ["나와", "앉았어요"]);
    assert.deepEqual(acts("이서연은 나와 같은 동네에 살아요."), ["살아요"]);
    assert.deepEqual(acts("이모가 중고로 산 건데 이서연이 가져갔어요."), ["산 건데", "가져갔어요"]);
    assert.deepEqual(acts("옆집 사람이 보고 저한테 알려 줬어요."), ["보고", "알려 줬어요"]);
    assert.deepEqual(acts("팀장이 보고 누락을 문제 삼았어요."), ["삼았어요"]);
    assert.deepEqual(acts("이자만 냈을 뿐 원금은 안 갚았어요."), ["냈을 뿐", "안 갚았어요"]);
    assert.deepEqual(acts("끝내 답을 못 들었어요."), ["못 들었어요"]);
  });

  it("reads what someone or something is, however the copula is written", () => {
    for (const [text, last] of [["그 사람을 믿은 제가 바보지.", "바보지"], ["상대는 같은 동호회 여자고요.", "여자고요"], ["벌써 석 달째라니까요.", "달째라니까요"], ["그 번호는 결번이래요.", "결번이래요"], ["그건 친한 친구 얘긴데요.", "얘긴데요"]]) assert.equal(acts(text).at(-1), last, text);
    // Every time it comes, not what it is.
    assert.deepEqual(acts("주말이면 집 앞에 찾아와요."), ["찾아와요"]);
  });

  it("tells a noun with 하고 from the verb by what comes after it", () => {
    assert.deepEqual(acts("경찰에 신고하고 병원에 갔어요."), ["신고하고", "갔어요"]);
    assert.deepEqual(acts("김민수가 송금하고 영수증을 보냈어요."), ["송금하고", "보냈어요"]);
    assert.deepEqual(acts("이서연이 편지하고 꽃을 보냈어요."), ["보냈어요"]);
  });

  it("keeps a condition or a reason inside what is said apart from one before the saying", () => {
    assert.deepEqual(acts("김민수가 신고하면 가만 안 두겠다고 했어요."), ["안 두겠다고 했어요"]);
    assert.deepEqual(acts("이서연은 집안에 일이 생겨서 못 온다고 했어요."), ["못 온다고 했어요"]);
    assert.deepEqual(acts("이유를 물어보니까 모른다고 했어요."), ["물어보니까", "모른다고 했어요"]);
    assert.deepEqual(acts("박지훈이 찾아와서 문을 열라고 했어요."), ["찾아와서", "열라고 했어요"]);
  });

  it("takes no one for someone where the word means a thing, a place or anyone at all", () => {
    const people = (sentence: string) => { const tokens = tokenize(sentence); return participantsOf(tokens, findMentions(sentence, tokens)).map((person) => person.text); };
    for (const text of ["지난달에 이사를 갔어요.", "소지품 검사를 받았대요.", "연인 사이에 무슨 돈 얘기냐고 했어요.", "단톡방에 사진이 올라왔어요.", "택배로 돌려보냈어요.", "누구한테 맞았냐고 물었어요."]) assert.deepEqual(people(text), [], text);
    assert.deepEqual(people("담임이 우리 애만 혼냈어요."), ["담임", "우리 애"]);
    assert.deepEqual(people("이사가 저를 밀쳤어요."), ["이사", "저"]);
    assert.deepEqual(people("검사가 저를 불렀어요."), ["검사", "저"]);
  });

  it("knows whoever the statement names only later", () => {
    const [first] = told("어제 또 맞았어요. 남편이 술만 마시면 그래요.");
    assert.deepEqual(first, ["남편 (추정) → 나 (추정)", "또 맞았어요", "reported"]);
  });

  it("reads a long record of many people in a time that grows with its length", () => {
    const names = ["김민수", "이서연", "박지훈", "최유나", "정하윤", "오세준", "한지민", "윤도현", "강예린", "임준호", "서지우", "조은서", "신동욱", "배수아", "문태오", "권나연"];
    const record = Array.from({ length: 96 }, (_, k) => `${names[k % 16]}이 ${names[(k * 7 + 3) % 16]}한테 전화해서 욕을 하고 돈을 달라고 했어요.`).join(" ");
    const started = performance.now();
    assert.ok(relations(record).length > 60);
    assert.ok(performance.now() - started < 12_000, `${Math.round(performance.now() - started)} ms`);
  });
});
