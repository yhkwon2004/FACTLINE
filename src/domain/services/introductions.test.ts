import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectText } from "../ai/inspect";
import { relationshipGraph, type SourceRelation } from "./RelationshipGraph";

/** The people on the map of records the user wrote, one text to a record, but for the user. */
const cards = (...texts: string[]) =>
  relationshipGraph(texts.map((text, k) => {
    const { relations, candidates } = inspectText(text, { referenceDate: "2026-12-20", own: true });
    return { id: `r${k}`, name: `기록 ${k}`, own: true, analysis: { relations: relations as SourceRelation[], candidates } };
  }), []).nodes.filter((node) => node.kind !== "action" && !node.self).map((node) => node.label).sort();

test("a name goes with the word the writer has for that one", () => {
  assert.deepEqual(cards("남편 한지훈이 저를 밀쳤어요.", "남편이 저한테 욕했어요."), ["한지훈"]);
  assert.deepEqual(cards("한지훈은 제 남편이에요. 한지훈이 저를 밀쳤어요.", "남편이 저한테 욕했어요."), ["한지훈"]);
  assert.deepEqual(cards("저를 밀친 남편 한지훈이 저한테 사과했어요.", "남편이 또 저를 밀쳤어요."), ["한지훈"]);
  assert.deepEqual(cards("임차인 오세준이 월세를 안 냈어요.", "임차인이 저한테 욕했어요."), ["오세준"]);
  assert.deepEqual(cards("장모님 정하윤이 저를 때렸어요.", "장모님이 저한테 욕했어요."), ["정하윤"]);
});

test("someone else's husband is not one's own", () => {
  assert.deepEqual(cards("친구 남편 한지훈이 저를 밀쳤어요.", "남편이 저를 도와줬어요."), ["남편", "한지훈"]);
  assert.deepEqual(cards("언니의 남편 한지훈이 저한테 욕했어요.", "남편이 저를 말렸어요."), ["남편", "한지훈"]);
  assert.deepEqual(cards("한지훈이 제 남편이라고 거짓말했어요.", "남편이 저를 도와줬어요."), ["남편", "한지훈"]);
});

test("a post held somewhere else is not the one where the writer is", () => {
  assert.deepEqual(cards("한지훈 부장이 저한테 욕했어요.", "부장님이 저를 불렀어요."), ["한지훈"]);
  assert.deepEqual(cards("거래처 한지훈 부장이 저한테 욕했어요.", "부장님이 저를 말렸어요."), ["부장님", "한지훈"]);
  assert.deepEqual(cards("전 직장 한지훈 부장이 저한테 전화했어요.", "부장님이 저를 불렀어요."), ["부장님", "한지훈"]);
  assert.deepEqual(cards("한지훈 사장이 저를 속였어요.", "우리 사장님이 저를 도와줬어요."), ["사장님", "한지훈"]);
  // 인사팀 부장 is another one than 부장, and two of a post are nobody's name.
  assert.deepEqual(cards("한지훈 부장이 저를 밀쳤어요.", "인사 부장님이 저를 도와줬어요.", "부장님이 저를 불렀어요."), ["부장님", "인사 부장님", "한지훈"]);
});

test("whoever comes after in the same place goes by the same word", () => {
  assert.deepEqual(cards("집주인 오세준이 저한테 욕했어요.", "집주인이 문을 부쉈어요."), ["오세준"]);
  assert.deepEqual(cards("집주인 오세준이 저한테 욕했어요.", "새 집주인이 월세를 올렸어요.", "집주인이 문을 부쉈어요.").length, 3);
});

test("a note that leaves the particles out is of two people", () => {
  assert.deepEqual(cards("엄마 정하윤한테 돈 빌려줌.", "엄마가 저한테 전화했어요."), ["엄마", "정하윤"]);
  assert.deepEqual(cards("남편 한지훈한테 맞음.", "남편이 또 저를 밀쳤어요."), ["한지훈"]);
});
