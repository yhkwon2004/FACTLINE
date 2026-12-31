import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectText } from "./inspect";
import { relationLabel, relationPeople } from "./labels";

/** Who to whom, in which words, and how it is told. */
const told = (text: string) => inspectText(text, { referenceDate: "2026-12-20", own: true }).relations.map((r) => [relationPeople(r), relationLabel(r), r.polarity]);
const people = (text: string) => told(text).map(([who, , how]) => `${who} ${how}`);

describe("whoever is told that something was done", () => {
  it("did none of it", () => {
    assert.deepEqual(told("경찰에 가방을 빼앗겼다고 신고했어요."), [["나 (추정) → 경찰", "가방을 빼앗겼다고 신고했어요", "reported"]]);
    assert.deepEqual(told("넘어졌다고 할머니한테 둘러댔어요."), [["나 (추정) → 할머니", "넘어졌다고 할머니한테 둘러댔어요", "reported"]]);
    assert.deepEqual(told("상담 선생님한테 따돌림당한다고 털어놨어요."), [["나 (추정) → 상담 선생님", "따돌림당한다고 털어놨어요", "reported"]]);
  });

  it("is told apart from whoever did it, wherever they stand", () => {
    for (const text of ["고모한테 삼촌이 저를 밀쳤다고 말했어요.", "삼촌이 저를 밀쳤다고 고모한테 말했어요.", "저는 고모한테 삼촌이 저를 밀쳤다고 말했어요."])
      assert.deepEqual(people(text).filter((who) => !/고모/.test(who)), ["삼촌 → 저 reported"], text);
    assert.deepEqual(people("경찰에 최유나한테 밀쳐졌다고 신고했어요.").filter((who) => /^경찰/.test(who)), []);
    assert.deepEqual(told("경찰에 삼촌한테 맞았다고 신고했어요."), [["삼촌 → 나 (추정)", "삼촌한테 맞았다고 신고했어요", "reported"], ["나 (추정) → 경찰", "삼촌한테 맞았다고 신고했어요", "reported"]]);
    // To the one who reports it, and by whom it was done.
    assert.deepEqual(people("삼촌한테 지갑을 빼앗겼다고 신고했어요."), ["삼촌 → 나 (추정) reported"]);
  });

  it("is only uncertain where the sentence may as well say that they did it", () => {
    assert.deepEqual(people("고모한테 맞았다고 말했어요."), ["고모 → 나 (추정) uncertain"]);
  });

  it("hears what others say of the one who writes, which is no account of what they did", () => {
    for (const text of ["교장한테 제가 밀쳤다고 일렀어요.", "제가 밀쳤다고 경찰에 신고했어요.", "이모들한테 제가 돈을 훔쳤다고 소문냈어요.", "교장한테 제가 밀쳤다고 말했대요."]) assert.deepEqual(told(text), [], text);
    // What they own up to is theirs.
    assert.deepEqual(people("경찰에 제가 밀쳤다고 자백했어요."), ["저 → 경찰 reported"]);
  });

  it("may hear it from the one who did it, or only from someone else", () => {
    assert.deepEqual(people("삼촌이 고모한테 저를 밀쳤다고 말했어요."), ["삼촌 → 저 reported", "삼촌 → 고모 reported"]);
    const [one, ...more] = people("최유나가 저를 할퀴고는 언니가 먼저 밀쳤다고 고모한테 일렀어요.").filter((who) => /^언니/.test(who));
    assert.match(one, / uncertain$/);
    assert.deepEqual(more, []);
  });

  it("is not whoever it was done to, or got from", () => {
    assert.deepEqual(people("요양사한테 할머니가 맞았다고 해요."), ["요양사 → 할머니 uncertain"]);
    assert.deepEqual(people("할머니가 요양사한테 맞았다고 말했어요."), ["요양사 → 할머니 uncertain"]);
    assert.deepEqual(people("병장이 휴가를 자른다고 후임들한테 말했어요."), ["병장 → 후임들 reported"]);
  });
});

describe("whom it is told, called by a word that begins as 하다 does", () => {
  it("is no part of the verb of saying", () => {
    for (const who of ["할아버지께", "할머니한테", "한 과장님한테", "하 대리한테"]) assert.deepEqual(people(`삼촌이 저를 밀쳤다고 ${who} 말했어요.`), ["삼촌 → 저 reported"], who);
  });

  it("is the one who said it, where that is what 한 tells of them", () => {
    assert.ok(people("저한테 한심하다고 한 과장이 전화를 했어요.").every((who) => /^(?:한 )?과장 → 저/.test(who)));
  });
});
