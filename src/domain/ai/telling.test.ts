import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { framesOf, participantsOf } from "./acts";
import { inspectText } from "./inspect";
import { findMentions } from "./mentions";
import { tellsBy, type TellsBy } from "./telling";
import { tokenize } from "./text";

/** What the ending of the last act of a sentence, or of the act before it, tells it to be. */
const ending = (sentence: string, back = 1) => {
  const tokens = tokenize(sentence);
  return tellsBy(tokens, framesOf(tokens, participantsOf(tokens, findMentions(sentence, tokens))).filter((frame) => !frame.aside).at(-back)!.predicate);
};
const every = (tells: TellsBy, sentences: string[]) => { for (const text of sentences) assert.equal(ending(text), tells, text); };

describe("what the ending of a clause tells its act to be", () => {
  it("parts what is meant, promised or to come from what was done", () => {
    every("past", ["이서연이 제 우산을 부쉈어요.", "민수가 어제 저를 밀쳤다."]);
    every("promised", ["이서연이 토요일까지 갚기로 했어요.", "사장님이 월급을 올려 주기로 하셨어요."]);
    every("meant", ["저는 이 일을 신고할 생각이에요.", "답변서를 곧 낼 예정입니다.", "저는 그 집에서 나오려고 해요.", "언니를 고소하고 싶어요."]);
    every("will", ["내일 경찰서에 갈 거예요.", "녹음 파일을 제출하겠습니다."]);
    every("must", ["이번 주에 답을 줘야 해요."]);
    // 려 of a noun, or of another verb, means nothing.
    every("past", ["담당자가 서류를 반려했어요.", "아버지가 저를 학교에 데려다줬어요."]);
  });

  it("parts what others say from what someone said", () => {
    every("said", ["민수가 이서연을 때렸대요.", "민수가 이서연을 때렸다고 하더라고요."]);
    every("speaks", ["사장님이 다음 달에 주겠대요.", "팀장님이 저보고 나가라고 해요."]);
  });

  it("parts what may be from what is", () => {
    every("seems", ["민수가 제 가방을 뒤진 것 같아요."]);
    every("may", ["민수가 가져갔을지도 몰라요."]);
    every("feels", ["너무 무서워서 못 가겠어요."]);
    assert.equal(ending("민수가 또 때리면 저는 신고할 거예요.", 2), "if");
  });
});

describe("how relations tell it", () => {
  const polarity = (text: string) => inspectText(text, { referenceDate: "2026-12-20" }).relations.map((r) => r.polarity);
  it("shows no act that only a condition tells", () => {
    assert.ok(!inspectText("민수가 저를 또 때리면 신고할 거예요.", { referenceDate: "2026-12-20" }).relations.some((r) => r.actor === "민수"));
  });
  it("shows what was promised as still to come", () => {
    assert.deepEqual(polarity("이서연이 저한테 돈을 갚기로 했어요."), ["planned"]);
    assert.deepEqual(polarity("이서연이 저한테 돈을 갚았어요."), ["reported"]);
  });
  it("shows what others say as heard, and what one says one did not do as denied", () => {
    assert.deepEqual(polarity("민수가 이서연을 때렸다고 들었어요."), ["uncertain"]);
    assert.deepEqual(polarity("김민수는 저를 협박한 적이 없다고 했어요."), ["denied"]);
    assert.deepEqual(polarity("김민수는 저를 가만두지 않겠다고 했어요."), ["reported"]);
  });
});
