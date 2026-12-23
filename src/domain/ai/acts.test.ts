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
    assert.deepEqual(acts("저는 때리지만 않으면 참겠다고 했어요.")[0], "때리지만 않으면");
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
    assert.deepEqual(told("저희 엄마가 의사한테 뺨을 맞았어요."), [["의사 → 엄마", "저희 엄마가 의사한테 뺨을 맞았어요", "reported"]]);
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
});
