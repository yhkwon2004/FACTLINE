/** Conversations saved from a messenger or typed out: whose word is whose, and which of the two did what the messages tell of. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectText } from "./inspect";
import { relationshipGraph } from "../services/RelationshipGraph";
import { relationLabel, relationPeople } from "./labels";
import { sixW } from "./sixw";

const read = (text: string, self?: string | null) => inspectText(text, { referenceDate: "2026-12-21", own: false, ...(self === undefined ? {} : { self }) });
const told = (text: string, self?: string | null) => read(text, self).relations!.map((r) => `${relationPeople(r).replace(/ \((?:대화 상대|보낸 사람)\)/g, "")} ${r.kind} ${r.polarity}`);
const PC = (title: string, ...lines: string[]) => [`${title} 님과 카카오톡 대화`, "저장한 날짜 : 2026-12-21 09:10:02", "", "--------------- 2026년 12월 20일 일요일 ---------------", ...lines].join("\n");

describe("a conversation saved from a messenger", () => {
  it("is of whoever sent each message, to whoever it went to", () => {
    const text = PC("박지훈", "[박지훈] [오후 3:15] 너 내일 안 나오면 가만 안 둔다", "[정하윤] [오후 3:16] 저 내일 휴무예요", "[박지훈] [오후 3:17] 이 멍청한 게 어디서 말대꾸야");
    assert.deepEqual(read(text).talk, { speakers: ["박지훈", "정하윤"], me: "정하윤" });
    assert.deepEqual(told(text), ["박지훈 → 나 threat reported", "박지훈 → 나 threat reported"]);
    // Every relation stands on its line, and is called by words of it.
    for (const relation of read(text).relations!) assert.ok(text.slice(relation.sourceSpan.start, relation.sourceSpan.end) === relation.quote && relation.quote.includes(relationLabel(relation)));
    // What the messenger itself writes is nothing anyone did.
    assert.equal(read(text).candidates.length, 3);
  });
  it("turns 너 and 나 into the two of them, whoever asks and whoever answers", () => {
    assert.deepEqual(told(PC("박지훈", "[정하윤] [오후 3:15] 어제 네가 나 밀쳤잖아", "[박지훈] [오후 3:16] 미안")), ["박지훈 → 나 violence reported"]);
    assert.deepEqual(told(PC("박지훈", "[박지훈] [오후 3:15] 네가 먼저 내 의자 걷어찼잖아", "[정하윤] [오후 3:16] 아니야")), ["나 → 박지훈 violence uncertain"]);
    assert.deepEqual(told(PC("박지훈", "[박지훈] [오후 3:15] 홧김에 네 우산 던진 건 미안", "[정하윤] [오후 3:16] 알았어")), ["박지훈 → 나 violence reported"]);
    assert.deepEqual(told(PC("박지훈", "[정하윤] [오후 3:15] 왜 내 팔 꼬집었어?", "[박지훈] [오후 3:16] 장난이었어")), ["박지훈 → 나 violence uncertain"]);
  });
  it("is kept by whoever it says, or whoever the user says", () => {
    const phone = "2026년 12월 20일 오후 3:15, 고모부 : 두고 보자 가만 안 둔다\n2026년 12월 20일 오후 3:16, 회원님 : 그만하세요";
    assert.deepEqual([read(phone).talk?.me, told(phone)], ["회원님", ["고모부 → 나 threat reported"]]);
    const apple = "2026. 12. 20. 오후 3:15, 고모부 : 두고 보자 가만 안 둔다\n2026. 12. 20. 오후 3:16, 이서연 : 그만하세요";
    assert.deepEqual([read(apple).talk?.me, told(apple), told(apple, "이서연"), told(apple, null)], [null, ["고모부 → 이서연 threat reported"], ["고모부 → 나 threat reported"], ["고모부 → 이서연 threat reported"]]);
    // Of one's own messages and the other's, whichever the user says is theirs.
    assert.deepEqual(told(apple, "고모부"), ["나 → 이서연 threat reported"]);
    // Only what came to the one who keeps it.
    assert.deepEqual(told("[고모부] [오후 3:15] 두고 보자 가만 안 둔다"), ["고모부 → 나 threat reported"]);
  });
  it("says no more than jokes, hard words by right and ordinary talk do", () => {
    for (const lines of [
      ["[박지훈] [오후 3:15] 배고파 죽겠다 밥 먹자", "[정하윤] [오후 3:16] ㅋㅋㅋ 나도"], ["[박지훈] [오후 3:15] 늦으면 죽는다ㅋㅋㅋ", "[정하윤] [오후 3:16] ㅋㅋㅋ 알겠어"],
      ["[정하윤] [오후 3:15] 이번 주까지 안 주시면 노동청에 신고하겠습니다", "[박지훈] [오후 3:16] 다음 주에 드릴게요"], ["[박지훈] [오후 3:15] 오늘 몇 시에 끝나?", "[정하윤] [오후 3:16] 여섯 시요"],
    ]) assert.deepEqual(told(PC("박지훈", ...lines)), [], lines[0]);
  });
  it("is drawn on the map and laid out on the timeline, whoever its words leave out", () => {
    const text = PC("박지훈", "[정하윤] [오후 3:15] 어제 네가 나 밀쳤잖아", "[박지훈] [오후 3:16] 야", "너 내일 학교에서 가만 안 둔다"), analysis = read(text);
    const map = relationshipGraph([{ id: "talk", name: "대화.txt", writer: { me: true, name: "정하윤" }, analysis }], []);
    assert.deepEqual(map.edges.map((edge) => [edge.label, !!edge.sourceImplied, !!edge.targetImplied]), [["어제 네가 나 밀쳤잖아", false, false], ["너 내일 학교에서 가만 안 둔다", false, false]]);
    assert.deepEqual(map.nodes.map((node) => [node.label, !!node.self]).sort(), [["나", true], ["박지훈", false]]);
    // The one it is said to, and the one who sent it on a line before.
    assert.deepEqual(analysis.relations!.map(relationPeople), ["박지훈 (대화 상대) → 나", "박지훈 (보낸 사람) → 나"]);
    assert.deepEqual(analysis.relations!.map((relation) => { const { who, whom, how } = sixW(relation.quote, relation); return [who, whom, how]; }), [["박지훈", "나", "어제 네가 나 밀쳤잖아"], ["박지훈", "나", "너 내일 학교에서 가만 안 둔다"]]);
    // Between two others, both of them by name.
    const apple = read("2026. 12. 20. 오후 3:15, 고모부 : 두고 보자 가만 안 둔다\n2026. 12. 20. 오후 3:16, 이서연 : 그만하세요");
    assert.deepEqual(relationshipGraph([{ id: "talk", name: "대화.txt", analysis: apple }], []).nodes.map((node) => node.label).sort(), ["고모부", "이서연"]);
  });
  it("is said in a room to whoever is called, or wrote right before", () => {
    const room = (...lines: string[]) => ["주방팀 카카오톡 대화", "--------------- 2026년 12월 20일 일요일 ---------------", ...lines].join("\n");
    assert.deepEqual(told(room("[정하윤] [오후 3:15] 재료를 다 썼어요", "[조리장] [오후 3:16] 이 멍청아 주문을 했어야지", "[홀 서담] [오후 3:17] 조리장님 진정하세요"), "정하윤"), ["조리장 → 나 (추정) threat reported"]);
    assert.deepEqual(told(room("[정하윤] [오후 3:15] 재료를 다 썼어요", "[홀 서담] [오후 3:16] 제가 사 올게요", "[조리장] [오후 3:17] 하윤아 너 내일도 이러면 가만 안 둔다"), "정하윤"), ["조리장 → 나 threat reported"]);
  });
});

describe("a conversation typed out by hand", () => {
  it("is one where its lines are headed by those who speak, whatever they are called", () => {
    const text = "12월 3일 저녁에 집주인과 나눈 문자입니다.\n집주인: 방 안 빼면 짐 다 밖에 던져 버린다\n나: 계약이 내년까지예요\n집주인: 어린 게 어디서 따박따박 말대꾸야";
    assert.deepEqual(told(text).slice(-2), ["집주인 → 나 threat reported", "집주인 → 나 threat reported"]);
    assert.deepEqual(read("박 실장 (20:31): 네가 내 컵 깼지?\n나 (20:32): 저 아니에요").talk, { speakers: ["박 실장", "나"], me: "나" });
  });
  it("is not a form, or a note headed by what it is of", () => {
    for (const text of ["가해자: 박지훈\n피해자: 정하윤\n내용: 복도에서 밀쳤습니다.", "장소: 학교 운동장\n시간: 오후 3시\n참고: 비가 왔어요", "저는 박지훈한테 맞았어요. 이모가 봤어요."]) assert.equal(read(text).talk, undefined, text);
  });
});
