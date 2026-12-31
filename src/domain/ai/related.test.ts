import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectText } from "./inspect";
import { relationLabel, relationPeople } from "./labels";

/** Who and who, in which words, what sort of tie it is and how it is told. */
const told = (text: string) => inspectText(text, { referenceDate: "2026-12-20", own: true }).relations.map((r) => [relationPeople(r), relationLabel(r), r.kind, r.polarity]);

describe("who two people are to each other", () => {
  it("is one line between them, with no direction", () => {
    assert.deepEqual(told("저와 박지훈은 부부예요."), [["저 ↔ 박지훈", "부부예요", "family", "reported"]]);
    assert.deepEqual(told("최유나랑 정하윤은 자매입니다."), [["최유나 ↔ 정하윤", "자매입니다", "family", "reported"]]);
    assert.deepEqual(told("정하윤은 저랑 아는 사이예요."), [["정하윤 ↔ 저", "아는 사이예요", "other", "reported"]]);
    assert.deepEqual(told("박지훈이랑 저는 같은 반 친구예요."), [["박지훈 ↔ 저", "같은 반 친구예요", "other", "reported"]]);
  });

  it("is told by whose they are", () => {
    assert.deepEqual(told("박지훈은 제 전 남자친구예요."), [["박지훈 ↔ 저", "제 전 남자친구예요", "family", "reported"]]);
    assert.deepEqual(told("정하윤은 최유나의 직장 상사예요."), [["정하윤 ↔ 최유나", "최유나의 직장 상사예요", "work", "reported"]]);
    assert.deepEqual(told("저는 한빛전자 직원이에요."), [["저 ↔ 한빛전자", "직원이에요", "work", "reported"]]);
  });

  it("may be only heard, or not be so", () => {
    assert.deepEqual(told("박지훈과 최유나는 부부래요."), [["박지훈 ↔ 최유나", "부부래요", "family", "uncertain"]]);
    assert.deepEqual(told("저와 박지훈은 부부가 아니에요."), [["저 ↔ 박지훈", "부부가 아니에요", "family", "denied"]]);
  });

  it("is not told by who did it, or what someone is like", () => {
    for (const text of ["가해자는 박지훈이에요.", "박지훈은 나쁜 사람이에요.", "저는 피해자예요."]) assert.ok(told(text).every(([who]) => !who.includes("↔")), text);
  });
});

describe("what two people did together", () => {
  it("is one line between them, but for harm done to someone", () => {
    assert.deepEqual(told("최유나랑 저랑 같이 카페를 운영했어요."), [["최유나 ↔ 저", "같이 카페를 운영했어요", "work", "reported"]]);
    assert.deepEqual(told("최유나랑 정하윤이 같이 저를 밀쳤어요.").map(([who]) => who).sort(), ["정하윤 → 저", "최유나 → 저"]);
  });
});
