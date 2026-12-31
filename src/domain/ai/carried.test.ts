import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectText } from "./inspect";
import { relationLabel, relationPeople } from "./labels";

const relations = (text: string) => inspectText(text, { referenceDate: "2026-12-20", own: true }).relations;
/** Who to whom, in which words, what sort of act it is and how it is told. */
const told = (text: string) => relations(text).map((r) => [relationPeople(r), relationLabel(r), r.kind, r.polarity]);
const people = (text: string) => relations(text).map((r) => `${relationPeople(r)} ${r.polarity}`);

describe("words heard, received and sent", () => {
  it("are of whoever said them, and a threat where they threaten", () => {
    assert.deepEqual(told("저는 삼촌한테 가만두지 않겠다는 말을 들었어요."), [["삼촌 → 저", "가만두지 않겠다는 말을 들었어요", "threat", "reported"]]);
    assert.deepEqual(told("삼촌한테서 불을 지르겠다는 문자를 받았어요."), [["삼촌 → 나 (추정)", "불을 지르겠다는 문자를 받았어요", "threat", "reported"]]);
    assert.deepEqual(told("삼촌한테 신고하면 죽여 버리겠다는 카톡을 받았어요."), [["삼촌 → 나 (추정)", "신고하면 죽여 버리겠다는 카톡을 받았어요", "threat", "reported"]]);
    assert.deepEqual(told("원장님한테 이번 주까지 나가라는 말을 들었어요."), [["원장님 → 나 (추정)", "나가라는 말을 들었어요", "communication", "reported"]]);
    assert.deepEqual(people("고객센터에서 환불이 안 된다는 연락을 받았어요."), ["고객센터 → 나 (추정) reported"]);
    assert.deepEqual(people("서준이가 선배들한테 돈을 빌려 달라는 소리를 들었어요."), ["선배들 → 서준 reported"]);
  });

  it("go to whoever they are sent to", () => {
    assert.deepEqual(told("삼촌이 저한테 가만두지 않겠다는 말을 했어요."), [["삼촌 → 저", "가만두지 않겠다는 말을 했어요", "threat", "reported"]]);
    assert.deepEqual(told("지훈이한테 그만 만나자는 문자를 보냈어요."), [["나 (추정) → 지훈", "그만 만나자는 문자를 보냈어요", "communication", "reported"]]);
  });

  it("bring news of what others did, which is only heard, and not of whoever brings it", () => {
    assert.deepEqual(told("교감한테서 딸이 최유나를 밀쳤다는 전화를 받았어요."), [
      ["딸 → 최유나", "밀쳤다는 전화를 받았어요", "violence", "uncertain"],
      ["교감 → 나 (추정)", "밀쳤다는 전화를 받았어요", "communication", "reported"],
    ]);
    assert.deepEqual(people("동생이 군대에서 병장한테 맞았다는 연락을 받았어요."), ["병장 → 동생 uncertain"]);
    assert.deepEqual(people("박지훈이 이모 돈을 가져갔다는 얘기를 고모한테 들었어요.").filter((who) => /^고모/.test(who)), ["고모 → 나 (추정) reported"]);
  });
});

describe("harm that comes of what the one who writes does", () => {
  it("is not done by whoever they were with", () => {
    for (const text of ["제가 여자 동료랑 통화만 해도 때려요.", "제가 최유나를 만나면 화를 내요.", "제가 경찰에 신고하면 더 때려요.", "경찰에 신고하면 더 때릴까 봐 무서워요."])
      assert.deepEqual(relations(text).filter((r) => /^(?:violence|threat)$/.test(r.kind)), [], text);
    assert.deepEqual(people("삼촌은 제가 최유나를 만나면 저를 때려요."), ["삼촌 → 저 reported"]);
    // Whoever they turn to may well be the one who then does it.
    assert.deepEqual(people("제가 삼촌한테 말하면 화를 내요."), ["삼촌 → 저 reported"]);
  });

  it("is not threatened by them, nor by whoever it is to be done to as well", () => {
    for (const text of ["제가 나가겠다고 하면 죽어 버리겠다고 해요.", "제가 그만두면 가만 안 둔다는 말을 해요.", "고모도 가만 안 두겠다고 했어요.", "경찰에 신고하면 죽이겠다고 했어요."]) assert.deepEqual(told(text), [], text);
    assert.deepEqual(people("삼촌이 가족들까지 다 죽이겠다고 했어요."), ["삼촌 → 나 (추정) reported"]);
  });
});

describe("a message named for the harm in it, and words said in harm", () => {
  it("is a threat, whichever way it went and whatever was said", () => {
    const kinds = (text: string) => relations(text).map((r) => r.kind);
    for (const text of ["박지훈한테 욕설 문자를 받았어요.", "박지훈이 저한테 협박 전화를 했어요.", "박지훈이 제 글에 악성 댓글을 달았어요.", "박지훈은 연락을 받았다고 저를 욕했어요."]) assert.deepEqual(kinds(text), ["threat"], text);
    assert.deepEqual(kinds("박지훈한테 안부 문자를 받았어요."), ["communication"]);
  });
});
