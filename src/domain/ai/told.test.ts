import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectText } from "./inspect";
import { closesInPast } from "./endings";
import { takesPlace } from "./held";
import { happened, ofScene, ownBlow, pleadsFor, recordable, remark, speaksOf, tells, tellsAct, toldInPast } from "./told";

const inspect = (text: string) => inspectText(text, { referenceDate: "2027-01-01" });
const first = (text: string) => inspect(text).candidates[0];

describe("sentences that tell what happened", () => {
  it("takes what someone went through as an event in a few plain words, whether or not they say who did it", () => {
    for (const text of [
      "맞았어요", "사기당했어요", "알바비 못 받았어요", "왕따 당하고 있어요", "욕 먹었어요", "얼마 전에 이혼했어요", "경찰에 신고했어요", "회사 그만뒀어요",
      "지갑을 잃어버렸어요", "개인정보가 유출됐어요", "돈을 안 갚았어요", "어제 회사에서 넘어졌어요", "지난주에 월급을 못 받았어요",
      // What a blow leaves, what it cost, what was done about it and whom one told.
      "멍이 들었어요", "코피가 났어요", "입술이 찢어졌어요", "얼굴이 부었어요", "안경이 깨졌어요", "휴대폰도 망가졌어요", "도둑이 들었어요", "치료를 받았어요", "전치 2주가 나왔어요", "진단서를 끊었어요", "치료비가 50만 원 들었어요",
      "고소장을 냈어요", "병가를 냈어요", "합의했어요", "경찰 조사를 받았어요", "엄마한테 말했어요", "선생님께 다 말씀드렸어요",
      // Only a place, a day no word above names, or an hour says that it is an event.
      "회사에서 불이 꺼졌어요", "사흘 전에 불이 꺼졌어요", "7시쯤 불이 꺼졌어요",
      // Someone who is not named, and what goes on in the present.
      "누가 제 사진을 올렸어요", "모르는 사람이 따라왔어요", "맨날 욕해요", "계속 전화가 와요", "저만 빼고 놀아요",
    ])
      assert.ok(happened(first(text)), text);
  });

  it("takes what was done to the speaker as an event, whatever the one who did it is called", () => {
    for (const text of [
      "영감이 저를 밀었어요", "아들놈이 저를 밀쳤어요", "손님이 저한테 반말했어요", "업체가 제 전화를 끊었어요", "옆 반 애들이 제 가방을 숨겼어요", "저한테 침을 뱉었어요", "집주인이 우리한테 소리 질렀어요",
      "그 새끼가 때렸어요", "또 협박했어요",
    ])
      assert.ok(happened(first(text)), text);
    for (const text of ["저한테 도움이 됐어요", "저한테 많은 힘이 됐어요", "저한테 너무 힘들었어요", "그게 저한테 상처였어요", "저한테 알려 주세요", "저를 도와주세요", "제 말을 이해했어요"])
      assert.ok(!happened(first(text)), text);
  });

  it("does not take a feeling, a finding, the talk itself or a word that only looks alike for an event", () => {
    for (const text of [
      "너무 힘들어요", "무서워요", "황당했어요", "제가 담당했어요", "제 말이 맞았어요", "잠이 안 왔어요", "어제 알았어요", "인터넷에서 찾아봤어요", "오늘 생각했어요",
      "아까 말했어요", "방금 올렸어요", "이미 다 적었어요", "학교였어요", "그랬어요", "회사에 있었어요", "신고할 거예요", "병원에 가려고요",
      "불이 꺼졌어요", "제 인생이 망가졌어요", "마음이 다 부서졌어요", "눈물이 났어요", "땀이 났어요", "힘이 많이 들었어요", "엄마한테 말할 거예요",
    ])
      assert.ok(!happened(first(text)), text);
  });

  it("tells a past act from a past state and from finding out", () => {
    for (const text of ["넘어졌어요", "월급을 못 받았는데요", "속였어요", "멍이 보였어요", "병원에 갔어요"]) assert.ok(toldInPast(text) && tellsAct(text), text);
    for (const text of ["학교였어요", "회사에 있었어요", "길에서 그랬어요", "꿈 같았어요"]) assert.ok(closesInPast(text) && !toldInPast(text), text);
    for (const text of ["병원에 가요", "재미있어요", "갚겠어요"]) assert.ok(!closesInPast(text), text);
    for (const text of ["나중에 알게 됐어요", "제가 아까 말했어요"]) assert.ok(toldInPast(text) && !tellsAct(text), text);
  });

  it("knows what is said to the assistant or about oneself", () => {
    for (const text of ["안녕하세요", "도와주세요", "저는 중학생이에요", "제 이름은 이서연이에요", "여기 처음 왔어요", "드릴 말씀이 있어요", "궁금한 게 있어요"]) assert.ok(remark(text), text);
    for (const text of ["안녕하세요 어제 맞았어요", "저는 어제 맞았어요", "김민수가 저를 도와줬어요", "요즘 층간소음이 심해요"]) assert.ok(!remark(text), text);
    // A plea written without a full stop before what it is about, and one that says nothing more.
    for (const text of ["살려주세요 김민수가 저를 때리고 있어요", "도와주세요 월급을 못 받았어요", "안녕하세요 저 좀 도와주세요 친구가 돈을 안 갚아요"]) assert.ok(pleadsFor(text), text);
    for (const text of ["도와주세요", "도와주세요 저는 중학생이에요", "도와주세요 오늘 처음 왔어요", "김민수가 저를 도와줬어요"]) assert.ok(!pleadsFor(text), text);
  });

  it("files the sentence that tells what happened, not the greeting, the introduction or the feeling beside it", () => {
    for (const [text, filed] of [
      ["안녕하세요. 어제 길에서 맞았어요.", ["어제 길에서 맞았어요."]],
      ["저는 중학생이에요. 학교에서 왕따를 당하고 있어요.", ["학교에서 왕따를 당하고 있어요."]],
      ["너무 힘들어요. 남편이랑 계속 다퉈요.", ["남편이랑 계속 다퉈요."]],
      ["안녕하세요. 요즘 층간소음이 심해요.", ["요즘 층간소음이 심해요."]],
      // Who did what, with what the speaker went through and did about it. A feeling or a remark beside them is left.
      ["너무 무서워요. 김민수가 저를 때렸어요. 그래서 못 나가고 있어요.", ["김민수가 저를 때렸어요."]],
      ["김민수가 저를 때렸어요. 멍이 들었어요. 병원에서 치료를 받았어요. 너무 놀랐어요.", ["김민수가 저를 때렸어요.", "멍이 들었어요.", "병원에서 치료를 받았어요."]],
      ["김민수가 저를 밀쳤어요. 안경이 깨졌어요. 엄마한테 말했어요. 계속 전화가 와요.", ["김민수가 저를 밀쳤어요.", "안경이 깨졌어요.", "엄마한테 말했어요.", "계속 전화가 와요."]],
      ["남편이 저를 밀쳤어요. 손목을 다쳤어요. 병원에 갔어요. 너무 억울해요.", ["남편이 저를 밀쳤어요.", "손목을 다쳤어요.", "병원에 갔어요."]],
      ["모르는 사람이 전화했어요. 300만 원을 보냈어요. 사기당했어요. 날씨가 추웠어요.", ["모르는 사람이 전화했어요.", "300만 원을 보냈어요.", "사기당했어요."]],
      // What the story goes on with is filed along, not the feeling, the visit to this app or how one knows.
      ["김민수가 저를 때렸어요. 그리고 울었어요. 경찰에 신고했어요.", ["김민수가 저를 때렸어요.", "그리고 울었어요.", "경찰에 신고했어요."]],
      ["김민수가 저를 때렸어요. 너무 무서웠어요. 그래서 집에 갔어요.", ["김민수가 저를 때렸어요.", "그래서 집에 갔어요."]],
      ["김민수가 저를 때렸어요. 그래서 너무 힘들었어요. 그래서 여기 왔어요.", ["김민수가 저를 때렸어요."]],
      ["김민수가 저를 때렸어요. 그리고 어제 친구한테 들었어요.", ["김민수가 저를 때렸어요."]],
      // When, where and how one knows, told in sentences of their own, belong to what happened.
      ["김민수가 저를 때렸어요. 어제 일이에요. 제가 직접 봤어요.", ["김민수가 저를 때렸어요."]],
      ["김민수가 제 욕을 했어요. 친구가 말해 줬어요.", ["김민수가 제 욕을 했어요."]],
      ["지갑을 잃어버렸어요. 어제 그랬어요. 회사에서요.", ["지갑을 잃어버렸어요."]],
      ["어제였어요.", ["어제였어요."]],
      ["어제 일이에요. 요즘 층간소음이 심해요.", ["요즘 층간소음이 심해요."]],
      // Beside who did what, what else there was that day is left.
      ["김민수가 저를 때렸어요. 어제는 비가 많이 왔어요.", ["김민수가 저를 때렸어요."]],
      // Without who did it, every event is kept.
      ["어제 넘어졌어요. 오늘은 지갑을 잃어버렸어요.", ["어제 넘어졌어요.", "오늘은 지갑을 잃어버렸어요."]],
      // Nothing but a feeling is still kept as it was said.
      ["너무 힘들어요.", ["너무 힘들어요."]],
    ] as const)
      assert.deepEqual(recordable(inspect(text)).map((c) => c.quote), filed, text);
    assert.ok(tells(inspect("안녕하세요. 어제 길에서 맞았어요.")) && !tells(inspect("안녕하세요. 너무 힘들어요.")));
  });

  it("takes a short sentence that carries the story on for an event, and how it was for none", () => {
    const events = (text: string) => inspect(text).candidates.filter(happened).length;
    for (const text of [
      "그리고 경찰을 불렀어요", "그 뒤에 이사했어요", "다시 찾아왔어요", "또 연락 왔어요", "그래서 돈을 보냈어요", "그러더니 나갔어요", "결국 그만뒀어요", "그리고 택시가 왔어요",
      "응급실에 실려 갔어요", "112에 전화했어요", "돈을 빌려줬어요", "누가 차를 긁었어요", "모르는 번호에서 전화했어요", "저번에 문을 두드렸어요", "예전에 돈을 빌려줬어요",
    ]) assert.equal(events(text), 1, text);
    for (const text of ["근데 괜찮았어요", "그래서 무서웠어요", "다시 왔어요", "그래서 왔어요", "또 여기 들어왔어요", "그래서 찾아왔어요", "그리고 여쭤봤어요", "그리고 말했어요", "문을 열었어요"]) assert.equal(events(text), 0, text);
  });

  it("knows which sentences one time or place is said of", () => {
    const of = (text: string) => ofScene(recordable(inspect(text))).map((c) => c.quote);
    assert.deepEqual(of("김민수가 저를 때렸어요. 병원에 갔어요. 손목을 다쳤어요."), ["김민수가 저를 때렸어요.", "손목을 다쳤어요."]);
    assert.deepEqual(of("병원에 갔어요. 경찰에 신고했어요."), ["병원에 갔어요.", "경찰에 신고했어요."]);
    assert.deepEqual(of("김민수가 저를 때렸어요. 멍이 들었어요. 병원에서 치료를 받았어요. 엄마한테 말했어요."), ["김민수가 저를 때렸어요.", "멍이 들었어요."]);
    // Where the story moved on to is another place; where it began is where the rest happened.
    assert.deepEqual(of("김민수가 저를 때렸어요. 그리고 울었어요. 저는 집으로 도망갔어요."), ["김민수가 저를 때렸어요.", "그리고 울었어요."]);
    assert.deepEqual(of("남편이 집에 들어왔어요. 저를 밀쳤어요."), ["남편이 집에 들어왔어요.", "저를 밀쳤어요."]);
    assert.deepEqual(of("김민수가 저를 때렸어요. 그리고 도망갔어요."), ["김민수가 저를 때렸어요.", "그리고 도망갔어요."]);
    // Of some sentences, in the light of the whole statement.
    const all = recordable(inspect("김민수가 저를 때렸어요. 병원에 갔어요."));
    assert.deepEqual(ofScene([all[1]], all), []);
    // One place goes to the sentences that tell none, to all that share one, and to none when each tells its own.
    const at = (...places: Array<string | null>) => takesPlace(places.map((location) => ({ location }))).map((s) => s.location);
    assert.deepEqual([at("회사", null), at("회사", "회사"), at("회사", "집")], [[null], ["회사", "회사"], []]);
  });

  it("knows the speaker's own blow or first move", () => {
    for (const text of ["제가 먼저 밀었어요", "어제 저도 때렸어요", "내가 먼저 욕했어요", "저도 밀쳤어요"]) assert.ok(ownBlow(text), text);
    for (const text of ["제가 맞았어요", "저도 맞았어요", "김민수가 먼저 밀었어요", "제가 퇴근할 때요", "제가 먼저 갈게요", "저는 집에 있었어요", "제가 먼저 맞았어요"]) assert.ok(!ownBlow(text), text);
  });

  it("tells more about the thing already told from something new", () => {
    const PUSHED = "김민수가 저를 밀쳤어요.", WAGES = "사장님이 월급을 안 줬어요.", PHONE = "김민수가 제 휴대폰을 가져갔어요.";
    // The same word, the same act, a word that stands for it, or only a time or a place.
    for (const [text, earlier] of [
      ["어제 저녁에 밀쳤어요", PUSHED], ["어제 맞았어요", PUSHED], ["길에서 맞았어요", PUSHED], ["어제 그랬어요", PUSHED], ["지난주에 당했어요", PUSHED],
      ["회사 주차장에서 만났어요", PUSHED], ["학교 끝나고 맞았어요", PUSHED], ["지난달에 월급을 못 받았어요", WAGES], ["작년부터 안 줬어요", WAGES], ["어제 휴대폰을 뺏겼어요", PHONE],
      // However many words say when it was.
      ["작년 봄부터 시작됐어요", PUSHED], ["두 달 전에 시작됐어요", WAGES], ["작년 봄에 가져갔어요", PHONE],
    ])
      assert.ok(speaksOf(text, earlier), text);
    for (const [text, earlier] of [
      ["오늘 회사에서 해고당했어요", PUSHED], ["어제 지갑을 잃어버렸어요", PUSHED], ["오늘 병원에 다녀왔어요", PUSHED], ["지난주에 월급을 못 받았어요", PUSHED],
      ["회사에서 넘어졌어요", PUSHED], ["어제 맞았어요", WAGES], ["어제 신고했어요", PUSHED], ["어제 집에 갔어요", PUSHED],
    ])
      assert.ok(!speaksOf(text, earlier), text);
  });
});
