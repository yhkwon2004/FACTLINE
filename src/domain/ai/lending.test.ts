/** Who gives back what was lent, and who asks for it: by the clause that tells of the lending, whatever the one after it leaves out. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectText } from "./inspect";
import { relationLabel, relationPeople } from "./labels";

const lines = (text: string) => inspectText(text, { referenceDate: "2026-12-20" }).relations.map((r) => [relationPeople(r).replace(/ \(추정\)/g, "").replace("나", "저"), relationLabel(r), r.polarity]);
/** Who gives it back to whom, or does not: the line that tells of more than the lending. */
const back = (text: string) => {
  const [who, , polarity] = lines(text).find(([, label]) => /(?:갚|돌려|받았)[가-힣]*(?: 했어요)?$/.test(label)) ?? [];
  return `${who} ${polarity}`;
};

describe("what is lent and given back", () => {
  it("is given back by whoever has it, and not by whoever lent it", () => {
    assert.equal(back("제가 고모한테 빌려준 돈을 안 갚아요."), "고모 → 저 denied");
    assert.equal(back("고모가 저한테 빌려간 돈을 안 갚았어요."), "고모 → 저 denied");
    assert.equal(back("고모한테 빌려준 노트북을 아직도 안 돌려줘요."), "고모 → 저 denied");
    assert.equal(back("고모가 빌려준 돈을 아직 못 갚았어요."), "저 → 고모 denied");
    assert.equal(back("제가 고모한테 꾼 돈을 못 갚았어요."), "저 → 고모 denied");
  });

  it("is known from the clause or the sentence before as well", () => {
    assert.equal(back("고모한테 돈을 빌려줬는데 안 갚아요."), "고모 → 저 denied");
    assert.equal(back("고모한테 돈을 빌려줬어요. 아직도 안 갚아요."), "고모 → 저 denied");
    assert.equal(back("고모한테 돈을 빌렸는데 아직 못 갚았어요."), "저 → 고모 denied");
    assert.equal(back("고모한테 삼백만 원을 빌려줬는데 아직 못 받았어요."), "고모 → 저 denied");
  });

  it("is asked for by whoever lent it", () => {
    assert.equal(back("고모한테 빌려준 돈을 갚으라고 했어요."), "저 → 고모 reported");
    // 화를 냈어요 is of whoever was asked.
    assert.deepEqual(lines("고모한테 카메라를 빌려줬는데 돌려 달라니까 화를 냈어요.").map(([who]) => who), ["저 → 고모", "고모 → 저"]);
  });

  it("leaves it to the clause where that names someone of its own", () => {
    assert.equal(back("제가 고모한테 빌린 돈을 남편이 갚았어요."), "남편 → 고모 reported");
    assert.match(back("고모가 빌려간 돈을 고모부가 대신 갚았어요."), /^고모부/);
  });

  it("keeps an amount written as two words whole", () => {
    assert.ok(lines("제가 고모한테 빌려준 삼백만 원을 안 갚아요.").some(([, label]) => label === "빌려준 삼백만 원"));
  });
});
