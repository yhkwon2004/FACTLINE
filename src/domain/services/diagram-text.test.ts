import assert from "node:assert/strict";
import { test } from "node:test";
import { TOLD_AS } from "../ai/labels";
import { inspectText } from "../ai/inspect";
import { emptyDiagram } from "./DiagramDocument";
import { arrangeDiagram, composeBoard, type BoardEdge } from "./DiagramLayout";
import { factsOf, legendOf } from "./DiagramLegend";
import { boardRoutes, cardBox, outlineOf } from "./DiagramRouting";
import { captionLines, DRAWN_NOTE, REWORDED_NOTE, withoutNotes } from "./DiagramText";
import { relationshipGraph, tellsSomething, type RelationshipMap } from "./RelationshipGraph";

test("a caption breaks between words, evenly, and keeps what was done", () => {
  assert.deepEqual(captionLines("전화했어요", 11, 3), ["전화했어요"]);
  assert.deepEqual(captionLines("제 가방을 창문 밖으로 던졌어요", 11, 3), ["제 가방을 창문", "밖으로 던졌어요"]);
  // 제, 안 and 300만 stay with the word they belong to, and what denies an act with the act.
  assert.deepEqual(captionLines("빌려 간 돈을 갚지 않았어요", 9, 3), ["빌려 간 돈을", "갚지 않았어요"]);
  assert.deepEqual(captionLines("사무실에서 제 어깨를 만졌어요", 8, 3), ["사무실에서", "제 어깨를", "만졌어요"]);
  // Too long for its lines, a sentence loses its beginning and not the act at its end.
  const cut = captionLines("지난번에 말한 그 창고 앞에서 여러 사람이 보는데 제 멱살을 잡고 밀쳤어요", 11, 3);
  assert.ok(cut.length === 3 && cut[0].startsWith("…") && cut.at(-1)!.endsWith("밀쳤어요"), cut.join("/"));
  // One word that no line holds is broken where it has to be.
  assert.deepEqual(captionLines("가나다라마바사아자차카타파하", 7, 3), ["가나다라마바사", "아자차카타파하"]);
});

test("the notes of the map come off a line read back, the user's own words stay", () => {
  assert.equal(withoutNotes(`11월 3일 · ${TOLD_AS.denied}`), "11월 3일");
  assert.equal(withoutNotes(`${REWORDED_NOTE} · ${TOLD_AS.uncertain}`), "");
  assert.equal(withoutNotes(DRAWN_NOTE), "");
  // Files saved before the notes were renamed.
  assert.equal(withoutNotes("5만 원 · 부인 진술"), "5만 원");
  assert.equal(withoutNotes("제가 " + DRAWN_NOTE), "제가 " + DRAWN_NOTE);
});

const person = (id: string, label: string, more = {}) => ({ id, label, kind: "person" as const, evidenceIds: ["f"], ...more });
const said = (id: string, source: string, target: string, action: string, more = {}) =>
  ({ id, source, target, action, label: action, kind: "other", amount: null, polarity: "reported" as const, directed: true, confirmed: false, quote: action + ".", evidenceId: "f", candidateId: id, score: 0.9, ...more });
const graph = (edges: ReturnType<typeof said>[], more = {}) => ({ nodes: [person("a", "나", { self: true }), person("b", "윤서하"), person("c", "강이안")], edges, totalRelations: edges.length, shownRelations: edges.length, ...more }) as unknown as RelationshipMap;

test("a line is solid once its statement was checked, whatever a saved map says", () => {
  const document = { ...emptyDiagram(), edges: { "1": { dashed: false } } }, board = composeBoard(graph([said("1", "b", "a", "밀쳤어요"), said("2", "b", "a", "욕했어요", { confirmed: true })]), document);
  assert.deepEqual(board.edges.map((edge) => edge.dashed), [true, false]);
});

test("words that a hand put in the place of the record's are marked, and the record's are kept beside them", () => {
  const document = { ...emptyDiagram(), edges: { "1": { label: "세게 밀쳤어요" }, "2": { label: "욕했어요" } } }, { nodes, edges } = composeBoard(graph([said("1", "b", "a", "밀쳤어요"), said("2", "a", "b", "욕했어요")]), document);
  assert.deepEqual(edges.map((edge) => edge.reworded?.label), ["밀쳤어요", undefined]);
  assert.deepEqual(boardRoutes(nodes, edges, document).map((route) => route.caption.rows[0].note), [REWORDED_NOTE, ""]);
});

test("a person taken from the sentences around is marked until the statement is checked", () => {
  const { nodes, edges } = composeBoard(graph([said("1", "b", "a", "밀쳤어요", { targetImplied: true }), said("2", "c", "a", "말렸어요", { sourceImplied: true, confirmed: true }), said("3", "a", "c", "전화했어요")]), emptyDiagram());
  const routes = boardRoutes(nodes, edges, emptyDiagram());
  assert.deepEqual(routes.map((route) => route.caption.rows[0].guess), [true, false, false]);
  assert.deepEqual(legendOf(nodes, routes, emptyDiagram()).marks.map((mark) => mark.kind), ["solid", "dashed", "guess"]);
});

test("an amount or a day that the words name is not said again under them", () => {
  const { edges } = composeBoard(graph([said("1", "a", "b", "30만원을 보냈어요", { amount: "30만 원", when: "3월 2일" }), said("2", "b", "a", "안 갚았어요", { amount: "30만 원" })]), emptyDiagram());
  assert.deepEqual(edges.map((edge) => edge.detail), ["3월 2일", "30만 원"]);
});

test("the line under the title says when the copy was made and what is not on it", () => {
  const made = new Date("2026-03-04T15:30:00Z"), edges = [said("1", "b", "a", "밀쳤어요"), said("2", "a", "b", "신고했어요", { confirmed: true }), said("3", "c", "a", "말렸어요")];
  const facts = (map: RelationshipMap, document = emptyDiagram()) => factsOf(map, composeBoard(map, document).edges as BoardEdge[], made);
  // The day in Korea, where it is already the fifth.
  assert.deepEqual(facts(graph(edges)), ["2026년 3월 5일에 만듦", "진술 3개 중 1개 원문 확인"]);
  assert.deepEqual(facts(graph(edges.slice(0, 1))).at(-1), "진술 1개 모두 원문 확인 전");
  assert.deepEqual(facts(graph(edges.slice(1, 2))).at(-1), "진술 1개 모두 원문 확인");
  const whole = graph(edges, { totalRelations: 5, shownRelations: 3, offMap: [{ evidenceId: "f", candidateId: "9", quote: "창문이 깨졌어요." }] });
  assert.deepEqual(facts(whole, { ...emptyDiagram(), nodes: { c: { hidden: true } } } as never).slice(2), ["숨긴 진술 1개", "다 그리지 못한 진술 2개", "관계도에 없는 문장 1개"]);
});

test("a sentence that the map cannot draw is listed; questions, wishes and bare feelings are not", () => {
  for (const quote of ["현관문이 부서졌어요.", "3월 2일에 팔을 잡았어요.", "제가 다 봤으니까요."]) assert.ok(tellsSomething(quote), quote);
  for (const quote of ["이제 어떻게 할까요?", "방법을 알려 주세요.", "돈을 돌려받고 싶어요.", "정말 너무 힘들어요.", "아직도 무서워요."]) assert.ok(!tellsSomething(quote), quote);
  const text = "이안이가 저를 밀쳤어요. 현관문이 부서졌어요. 너무 무서웠어요. 이제 어떻게 할까요?";
  const map = relationshipGraph([{ id: "f", own: true, analysis: inspectText(text, { referenceDate: "2026-12-07" }) } as never], []);
  assert.deepEqual(map.offMap?.map((one) => one.quote), ["현관문이 부서졌어요."]);
});

test("a sentence with harm that no one is named for stays listed, whatever else of it is drawn", () => {
  const text = "저는 고3 조카를 키우는 삼촌입니다. 조카는 편의점에서 일합니다. 점장이 월급을 안 줬답니다. 같이 일하는 누나는 그만뒀대요. 조카가 따지자 까분다며 욕을 했답니다.";
  const analysis = inspectText(text, { referenceDate: "2026-12-20", own: true }), map = relationshipGraph([{ id: "f", own: true, analysis } as never], []);
  assert.ok(map.offMap?.some((one) => one.quote.includes("욕을 했답니다")));
  assert.ok(!map.offMap?.some((one) => one.quote.includes("월급을")));
  // Where it is clear who did it, nothing is left out.
  const clear = inspectText("박지훈이 저를 밀쳤어요. 최유나가 말렸어요.", { referenceDate: "2026-12-20", own: true });
  assert.ok(clear.candidates.every((one) => !one.leftOpen));
});

test("cards with several lines between them stand tall enough for the captions, where there is room", () => {
  const edges = [said("1", "b", "a", "사람들 앞에서 밀쳤어요", { when: "3월 2일" }), said("2", "b", "a", "욕했어요"), said("5", "b", "a", "휴대폰을 가져갔어요", { when: "3월 2일" }), said("3", "a", "b", "그만하라고 했어요"), said("4", "a", "b", "사진을 돌려 달라고 했어요")];
  const map = graph(edges), near = { ...emptyDiagram(), nodes: { a: { x: 0, y: 0 }, b: { x: 560, y: 0 }, c: { x: 0, y: 500 } } };
  const { nodes, edges: drawn } = composeBoard(map, near), routes = boardRoutes(nodes, drawn, near);
  assert.ok(nodes[0].spare! > 0 && !nodes[2].spare);
  // Both are drawn equally tall, though "나" has a ring round it.
  assert.deepEqual([outlineOf(nodes[0], 0).top, outlineOf(nodes[0], 0).bottom], [outlineOf(nodes[1], 0).top, outlineOf(nodes[1], 0).bottom]);
  for (const route of routes) assert.ok(Math.abs(route.label.y - route.points[0].y) < 6, "a caption sits on its line");
  // Another card right under them: they keep their height.
  assert.ok(composeBoard(map, { ...near, nodes: { ...near.nodes, c: { x: 0, y: 140 } } }).nodes.every((node) => !node.spare));
  // Arranging starts from the cards as they are and gives the same map again.
  const once = arrangeDiagram(map, near);
  assert.deepEqual(arrangeDiagram(map, once), once);
});

test("lines side by side between two level cards run level", () => {
  const map = graph([said("1", "b", "a", "밀쳤어요"), said("2", "a", "b", "그만하라고 했어요")]), document = { ...emptyDiagram(), nodes: { a: { x: 0, y: 0 }, b: { x: 460, y: 0 }, c: { x: 0, y: 500 } } };
  const { nodes, edges } = composeBoard(map, document);
  assert.notEqual(cardBox(nodes[0]).top, cardBox(nodes[1]).top);
  for (const route of boardRoutes(nodes, edges, document)) assert.equal(route.points.length, 2);
});

test("a frame that the app makes goes round the captions of its lines", () => {
  const long = "아무에게도 말하지 말라고 여러 번 말했어요", edges = [said("1", "a", "b", long), said("2", "b", "a", long), said("3", "a", "b", "사과하라고 했어요"), said("4", "c", "d", "불렀어요", { evidenceId: "g" })];
  const map = { ...graph(edges), nodes: [person("a", "나", { self: true }), person("b", "윤서하"), person("c", "강이안"), person("d", "한도윤")] } as unknown as RelationshipMap;
  const document = arrangeDiagram(map, emptyDiagram()), { nodes, edges: drawn } = composeBoard(map, document);
  assert.equal(document.groups.length, 2);
  for (const { label, caption, edges: [lead] } of boardRoutes(nodes, drawn, document)) {
    const frame = document.groups.find((group) => group.id === document.nodes[lead.source].groupId)!;
    assert.ok(label.x - caption.width / 2 > frame.x && label.x + caption.width / 2 < frame.x + frame.width && label.y - caption.height / 2 > frame.y + 48 && label.y + caption.height / 2 < frame.y + frame.height, lead.label);
  }
});
