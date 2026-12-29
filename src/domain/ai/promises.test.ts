/** Whether what someone is told to have said is a promise or a threat. The sentences are not among those it learned from. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { framesOf, participantsOf } from "./acts";
import { inspectText } from "./inspect";
import { findMentions } from "./mentions";
import { wordsSaid } from "./promises";
import { tellsBy } from "./telling";
import { tokenize } from "./text";

const told = (text: string) => { const r = inspectText(text, { referenceDate: "2026-12-20" }).relations.at(-1)!; return `${r.kind} ${r.polarity}`; };
const cues = (text: string) => {
  const tokens = tokenize(text), frame = framesOf(tokens, participantsOf(tokens, findMentions(text, tokens))).filter((f) => !f.aside).at(-1)!;
  return wordsSaid(frame, tokens, tellsBy(tokens, frame.predicate))?.cues.join("+") ?? null;
};

describe("what someone said they would do", () => {
  it("is a promise where nothing in it frightens", () => {
    for (const text of [
      "고모가 서류를 내일까지 보내겠다고 했어요.", "고모가 저한테 가족사진을 보내 주겠다고 했어요.", "고모가 저녁에 들르겠다고 했어요.", "고모가 제 가방을 맡아 주겠다고 했어요.",
      "고모가 다시는 저를 때리지 않겠다고 했어요.", "고모가 세탁기를 고쳐 놓겠다고 했어요.", "고모가 학교에 같이 가겠다고 했어요.",
    ]) assert.equal(told(text), "communication planned", text);
  });

  it("is a threat by what is shown to whom, by the harm it means, or by a phrase only a threat uses", () => {
    for (const text of [
      "고모가 제 사진을 회사에 보내겠다고 했어요.", "고모가 제 일기를 단톡방에 올리겠다고 했어요.", "고모가 시댁에 다 말하겠다고 했어요.", "고모가 저를 걷어차 버리겠다고 했어요.",
      "고모가 저를 가만두지 않겠다고 했어요.", "고모가 두고 보자고 했어요.", "고모가 저를 이 동네에 못 살게 하겠다고 했어요.", "고모가 저희 집으로 쫓아오겠다고 했어요.", "고모가 안 만나 주면 소문내겠다고 했어요.",
    ]) assert.equal(told(text), "threat reported", text);
  });

  it("frightens no one where the one who writes says what they will do", () => {
    for (const text of ["제가 고모를 신고하겠다고 했어요.", "제가 선생님한테 말하겠다고 했어요."]) assert.doesNotMatch(told(text), /^threat/, text);
    // Unless it is a threat, whoever made it.
    assert.match(told("제가 고모를 가만두지 않겠다고 했어요."), /^threat/);
  });

  it("names what makes a threat of it", () => {
    assert.equal(cues("고모가 제 사진을 회사에 보내겠다고 했어요."), "shows");
    assert.equal(cues("고모가 서류를 내일까지 보내겠다고 했어요."), "");
    assert.equal(cues("고모가 저한테 사진을 보내 주겠다고 했어요."), "");
    assert.equal(cues("고모가 월세를 올리겠다고 했어요."), "");
    // Why, and not what was said.
    assert.equal(cues("고모가 자꾸 놀리길래"), null);
  });
});
