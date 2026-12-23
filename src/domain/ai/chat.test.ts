/**
 * Lines of a conversation saved from a messenger, or typed out by hand: the one who wrote each is a person of it,
 * and the I of a message is that person, not the one keeping the record.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chatLine } from "./chat";
import { inspectText } from "./inspect";
import { findMentions, findNames } from "./mentions";
import { splitSentences } from "./text";

const people = (text: string) => findMentions(text).filter((m) => m.kind === "person").map((m) => `${m.text}/${m.role}${m.ambiguous ? "*" : ""}`);
const named = (text: string) => findNames(text).map((name) => name.text);
const shown = (line: string) => {
  const found = chatLine(line);
  if (!found) return null;
  const at = (part: { start: number; end: number } | null) => (part ? line.slice(part.start, part.end) : null);
  return [at(found.speaker), at(found.time), at(found.message), found.typed];
};

describe("lines of a saved conversation", () => {
  it("finds who wrote a line, when, and what, as spans of the line itself", () => {
    assert.deepEqual(shown("[채율] [오후 3:15] 야 너 죽을래?"), ["채율", "오후 3:15", "야 너 죽을래?", false]);
    assert.deepEqual(shown("2026년 12월 7일 오후 3:15, 채율 : 돈 가져와"), ["채율", "2026년 12월 7일 오후 3:15", "돈 가져와", false]);
    assert.deepEqual(shown("2026. 12. 7. 오후 3:17, 김하엘 : 왜 그래"), ["김하엘", "2026. 12. 7. 오후 3:17", "왜 그래", false]);
    assert.deepEqual(shown("채율: 너 죽을래?"), ["채율", null, "너 죽을래?", true]);
    for (const line of ["[채율] [오후 3:15] ", "2026년 12월 7일 오후 3:14, 채율님이 들어왔습니다.", "저장한 날짜 : 2026-12-07 15:20:11", "그냥 메모입니다."])
      assert.equal(chatLine(line), null, line);
  });
  it("keeps a saved line whole, however many sentences its message has", () => {
    assert.deepEqual(
      splitSentences("[채율] [오후 3:15] 야. 너 죽을래? 진짜야\n[하엘] [오후 3:16] 왜? 내가 뭘.\n그냥 메모입니다. 끝.").map((s) => s.text),
      ["[채율] [오후 3:15] 야. 너 죽을래? 진짜야", "[하엘] [오후 3:16] 왜? 내가 뭘.", "그냥 메모입니다.", "끝."],
    );
  });
  it("reads the one who wrote a line as the one who says it, and the I of the message as them", () => {
    assert.deepEqual(people("[채율] [오후 3:15] 야 너 내일 학교 오면 죽을 줄 알아"), ["채율/subject"]);
    assert.deepEqual(people("[채율] [오후 3:15] 내가 너 가만 안 둔다"), ["채율/subject"]);
    assert.deepEqual(people("[채율♥] [오후 3:15] 나한테 왜 그래"), ["채율/dative"]);
    assert.deepEqual(people("2026년 12월 7일 오후 3:15, 채율 : 돈 5만원 내일까지 가져와"), ["채율/subject"]);
    // Someone else acts in the message: the one who wrote it only tells of it, though their name is still a name.
    assert.deepEqual(people("[채율] [오후 3:17] 민수가 너 때렸다며?"), ["민수/subject"]);
    assert.deepEqual(named("[채율] [오후 3:17] 민수가 너 때렸다며?"), ["채율", "민수"]);
    // A nickname with no name in it is someone, but not a name to carry over.
    assert.deepEqual(people("[★★] [오후 3:15] 안녕"), ["★★/subject*"]);
    assert.deepEqual(named("[★★] [오후 3:15] 안녕"), []);
  });
  it("dates a message by when it was sent, not by the day it speaks of", () => {
    const saved = [
      "채율 님과 카카오톡 대화",
      "--------------- 2026년 12월 7일 일요일 ---------------",
      "[채율] [오후 3:15] 야 너 내일 학교 오면 죽을 줄 알아",
      "[김하엘] [오후 3:16] 왜 그래",
      "--------------- 2026년 12월 8일 월요일 ---------------",
      "[채율] [오전 8:02] 돈 5만원 오늘까지 가져와",
      "2026. 12. 9. 오후 9:40, 채율 : 어제 왜 안 왔어",
    ].join("\n");
    const sent = inspectText(saved, { referenceDate: "2026-12-11" }).candidates
      .filter((candidate) => chatLine(candidate.quote))
      .map((candidate) => [candidate.datetime, candidate.approximateTimeText]);
    assert.deepEqual(sent, [
      ["2026-12-07T15:15:00+09:00", "오후 3:15"],
      ["2026-12-07T15:16:00+09:00", "오후 3:16"],
      ["2026-12-08T08:02:00+09:00", "오전 8:02"],
      ["2026-12-09T21:40:00+09:00", "2026. 12. 9. 오후 9:40"],
    ]);
  });
  it("reads a conversation typed out by hand only where the word before the colon is someone", () => {
    assert.deepEqual(people("채율: 너 죽을래?"), ["채율/subject"]);
    assert.deepEqual(people("김민수: 그만해"), ["김민수/subject"]);
    assert.deepEqual(people("엄마: 밥 먹어"), ["엄마/subject*"]);
    assert.deepEqual(people("나: 왜 그래?"), ["나/subject*"]);
    for (const text of ["참고: 이건 메모", "장소: 학교 운동장", "결론: 끝", "날짜: 12월 7일", "A: 질문입니다"]) assert.deepEqual(people(text), [], text);
  });
  it("reads a line typed out by hand with the time in brackets after the name", () => {
    assert.deepEqual(shown("해솔 (21:07): 왜 나 빼고 초대함?"), ["해솔", "21:07", "왜 나 빼고 초대함?", true]);
    assert.deepEqual(shown("로하 [오후 9:07] : 그만해"), ["로하", "오후 9:07", "그만해", true]);
    assert.deepEqual(shown("채율(오후 3:15): 돈 가져와"), ["채율", "오후 3:15", "돈 가져와", true]);
    assert.deepEqual(people("해솔 (21:07): 왜 나 빼고 초대함?"), ["해솔/subject"]);
    assert.deepEqual(people("엄마 (오전 8:02): 밥 먹어"), ["엄마/subject*"]);
    // What a meeting or a note is about at that time, not who wrote it.
    for (const text of ["회의 (14:00): 안건 정리", "참고 (10:30): 자료 첨부", "점심 (12:00): 김밥"]) assert.deepEqual(people(text), [], text);
  });
});
