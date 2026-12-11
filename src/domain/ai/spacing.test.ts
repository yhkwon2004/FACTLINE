/**
 * Text typed without spaces ("어제민수가저를밀쳤어요"): the spacing model says where words start, so the readers after
 * the tokenizer see 어제 · 민수가 · 저를 · 밀쳤어요. Text spaced as people space it is left as it is.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findMentions, type MentionContext } from "./mentions";
import { spacingContext, wordStarts } from "./spacing";
import { tokenize } from "./text";

const words = (text: string) => tokenize(text).map((token) => token.text);
const unlisted: MentionContext = { unlistedNames: new Set(["채율", "로하", "해솔"]) };
const people = (text: string, context?: MentionContext) =>
  findMentions(text, undefined, context).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}`);

describe("spacing", () => {
  it("finds the words of a sentence typed without spaces", () => {
    assert.deepEqual(words("어제민수가저를밀쳤어요."), ["어제", "민수가", "저를", "밀쳤어요"]);
    assert.deepEqual(words("걔가나한테욕했어"), ["걔가", "나한테", "욕했어"]);
    assert.deepEqual(words("집주인이보증금을안돌려줘요"), ["집주인이", "보증금을", "안", "돌려줘요"]);
  });

  it("leaves words written correctly as they are", () => {
    for (const text of [
      "학교에서는 선생님한테 혼났어요.",
      "지훈이하고 같이 집에 갔어요.",
      "해솔이하고 예린이는 사이가 안 좋아요.",
      "사장님이 지원을 불렀어요.",
      "아저씨가 경비실에서 나왔어요.",
      "씨름 대회에 나갔어요.",
    ])
      assert.deepEqual(words(text), text.replace(/[.]/g, "").split(" "), text);
  });

  it("keeps a full name and the 씨 after it in one word", () => {
    assert.deepEqual(words("이영애씨가저를불렀어요"), ["이영애씨가", "저를", "불렀어요"]);
    assert.deepEqual(words("어제김민수가저를밀쳤어요"), ["어제", "김민수가", "저를", "밀쳤어요"]);
    assert.deepEqual(words("민수씨한테돈을빌려줬어요"), ["민수씨한테", "돈을", "빌려줬어요"]);
  });

  it("never changes the text: every token is a piece of what was written", () => {
    const text = "“어제민수가저를밀쳤어요”라고 했어요. 그리고5만원을안갚았어요!";
    for (const token of tokenize(text)) assert.equal(text.slice(token.start, token.end), token.text);
  });

  it("weighs how the rest of the text is spaced", () => {
    assert.equal(spacingContext("민수가저를밀쳤어요").density, "s");
    assert.equal(spacingContext("민수가 저를 밀쳤어요").density, "3");
    // A run of five syllables in a sentence spaced as people space is most often one word.
    assert.deepEqual(wordStarts("학교에서는", spacingContext("학교에서는 선생님한테 혼났어요.")), []);
  });

  it("reads names in a sentence typed without spaces", () => {
    assert.deepEqual(people("어제민수가저를밀쳤어요."), ["민수/subject"]);
    assert.deepEqual(people("채율이가저를밀쳤어요.", unlisted), ["채율/subject"]);
    assert.deepEqual(people("선생님이해솔이를불렀어요.", unlisted), ["해솔/object"]);
    assert.deepEqual(people("채율이한테30만원을빌려줬어요", unlisted), ["채율/dative"]);
  });
});
