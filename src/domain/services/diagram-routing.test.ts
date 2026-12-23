import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyDiagram } from "./DiagramDocument";
import { arrangeDiagram, composeBoard, type BoardEdge, type BoardNode } from "./DiagramLayout";
import { meCentredDocument } from "./DiagramRoles";
import { boardRoutes, cardBox, type Rect, type Route } from "./DiagramRouting";
import type { RelationshipMap } from "./RelationshipGraph";

const card = (id: string, x: number, y: number, more: Partial<BoardNode> = {}): BoardNode =>
  ({ id, x, y, label: id, originalLabel: id, subtitle: "", kind: "person", color: "mint", manual: false, ...more }) as BoardNode;
const said = (id: string, source: string, target: string, label: string, more: Partial<BoardEdge> = {}): BoardEdge =>
  ({ id, source, target, label, action: label, detail: "", kind: "other", relation: "other", color: "slate", amount: null, polarity: "reported", directed: true,
    confirmed: false, manual: false, dashed: true, route: "straight", quote: label, evidenceId: "f", candidateId: id, score: 0.9, ...more }) as BoardEdge;
const box = (route: Route): Rect => ({ left: route.label.x - route.caption.width / 2, right: route.label.x + route.caption.width / 2, top: route.label.y - route.caption.height / 2, bottom: route.label.y + route.caption.height / 2 });
const apart = (a: Rect, b: Rect) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
const through = (route: Route, rect: Rect) => route.segments.some(({ a, b }) => [...Array(201)].some((_, i) => {
  const x = a.x + ((b.x - a.x) * i) / 200, y = a.y + ((b.y - a.y) * i) / 200;
  return x > rect.left && x < rect.right && y > rect.top && y < rect.bottom;
}));

test("statements of one direction share a line whose caption lists them", () => {
  const nodes = [card("a", 0, 0), card("b", 600, 0)];
  const edges = [said("1", "a", "b", "밀쳤어요", { color: "rose" }), said("2", "b", "a", "사과했어요"), said("3", "a", "b", "돈을 가져갔어요", { color: "amber", detail: "30만 원" })];
  const [there, back, ...rest] = boardRoutes(nodes, edges, emptyDiagram());
  assert.equal(rest.length, 0);
  assert.deepEqual([there.edges.map((edge) => edge.id), back.edges.map((edge) => edge.id)], [["1", "3"], ["2"]]);
  assert.deepEqual(there.caption.rows.map((row) => [row.lines.join(" "), row.note]), [["밀쳤어요", ""], ["돈을 가져갔어요", "30만 원"]]);
  // Two kinds of act on one line: the rows carry the colours, the line none.
  assert.deepEqual([there.color, back.color], ["slate", "slate"]);
  // The two directions run side by side and both captions sit on their own line.
  assert.notEqual(there.points[0].y, back.points.at(-1)!.y);
  assert.deepEqual([there.anchor, back.anchor], [null, null]);
  assert.ok(apart(box(there), box(back)));
});

test("a statement kept apart, or put in its place by hand, has a line of its own", () => {
  const nodes = [card("a", 0, 0), card("b", 600, 0)], edges = [said("1", "a", "b", "밀쳤어요"), said("2", "a", "b", "욕했어요"), said("3", "a", "b", "전화했어요")];
  const document = emptyDiagram();
  document.edges["2"] = { apart: true };
  assert.deepEqual(boardRoutes(nodes, edges, document).map((route) => route.edges.map((edge) => edge.id)), [["1", "3"], ["2"]]);
  document.edges["2"] = {};
  document.edges["1"] = { labelX: 300, labelY: -120 };
  document.edges["3"] = { labelX: 300, labelY: 120 };
  const placed = boardRoutes(nodes, edges, document);
  assert.deepEqual(placed.map((route) => route.edges.map((edge) => edge.id)), [["1", "2"], ["3"]]);
  assert.deepEqual(placed.map((route) => route.label), [{ x: 300, y: -120 }, { x: 300, y: 120 }]);
});

test("a long list of statements is cut and counted", () => {
  const nodes = [card("a", 0, 0), card("b", 700, 0)], edges = [..."1234567"].map((id) => said(id, "a", "b", id + "번 전화했어요"));
  const [route] = boardRoutes(nodes, edges, emptyDiagram());
  assert.deepEqual([route.caption.rows.length, route.caption.more, route.edges.length], [4, 3, 7]);
});

test("a straight line goes round a card that stands in its way", () => {
  const nodes = [card("a", 0, 0), card("b", 400, 0), card("c", 800, 0)];
  const [route] = boardRoutes(nodes, [said("1", "a", "c", "전화했어요")], emptyDiagram());
  assert.ok(route.points.length > 2);
  assert.ok(!through(route, cardBox(nodes[1])));
  assert.ok(apart(box(route), cardBox(nodes[1])));
});

test("where two lines cross, the dashed one is broken under the solid one", () => {
  const nodes = [card("a", 0, 0), card("b", 700, 500), card("c", 700, 0), card("d", 0, 500)];
  const breaks = (route: Route) => route.path.split("M").length - 2;
  const routes = (first: boolean, second: boolean) => boardRoutes(nodes, [said("1", "a", "b", "전화했어요", { dashed: first }), said("2", "c", "d", "말했어요", { dashed: second })], emptyDiagram()).map(breaks);
  assert.deepEqual(routes(true, false), [1, 0]);
  assert.deepEqual(routes(false, true), [0, 1]);
  assert.deepEqual(routes(true, true), [1, 0]);
});

test("hearsay has an empty arrowhead and a denied act is struck through", () => {
  const nodes = [card("a", 0, 0), card("b", 600, 0), card("c", 0, 400)];
  const [heard, denied] = boardRoutes(nodes, [said("1", "a", "b", "때렸대요", { polarity: "uncertain" }), said("2", "a", "c", "안 때렸어요", { polarity: "denied" })], emptyDiagram());
  assert.deepEqual([heard.open, heard.struck, denied.open], [true, null, false]);
  assert.ok(denied.struck && apart({ left: denied.struck.x - 1, right: denied.struck.x + 1, top: denied.struck.y - 1, bottom: denied.struck.y + 1 }, box(denied)));
  assert.deepEqual([heard.caption.rows[0].note, denied.caption.rows[0].note], ["전언·불확실", "부인 진술"]);
  // One line for an act both told and denied keeps its plain look; the rows tell the two apart.
  const [mixed] = boardRoutes(nodes, [said("1", "a", "b", "때렸어요"), said("2", "a", "b", "안 때렸어요", { polarity: "denied" })], emptyDiagram());
  assert.deepEqual([mixed.open, mixed.struck, mixed.caption.rows.map((row) => row.note)], [false, null, ["", "부인 진술"]]);
});

// People and acts of three made-up cases, drawn both ways the app draws them.
const people = ["나", "선호", "유진", "경비실", "도윤", "은서", "태호"];
const cases: Array<Array<[number, number, string]>> = [
  [[1, 0, "멱살을 잡았어요"], [1, 0, "욕을 했어요"], [0, 1, "그만하라고 했어요"], [0, 3, "신고했어요"], [2, 1, "말렸어요"], [4, 5, "사진을 보냈어요"]],
  [[1, 2, "돈을 빌렸어요"], [2, 1, "갚으라고 했어요"], [2, 3, "상담했어요"], [3, 1, "불렀어요"], [4, 1, "같이 있었어요"], [5, 4, "들었다고 했어요"], [6, 0, "전화했어요"]],
  [[0, 1, "문자를 보냈어요"], [0, 2, "말했어요"], [0, 3, "신고했어요"], [0, 4, "부탁했어요"], [0, 5, "물어봤어요"], [0, 6, "사과했어요"], [1, 2, "협박했어요"], [3, 4, "연락했어요"], [5, 6, "따졌어요"]],
];
for (const [index, acts] of cases.entries()) for (const way of ["me", "structure"] as const) test(`an arranged map is clear to read: case ${index + 1}, ${way}`, () => {
  const names = people.filter((_, i) => acts.some(([a, b]) => a === i || b === i));
  const graph: RelationshipMap = {
    nodes: names.map((label) => ({ id: "person:" + label, label, kind: "person", evidenceIds: ["f"], self: label === "나" })),
    edges: acts.map(([a, b, action], i) => ({ id: "r" + i, source: "person:" + people[a], target: "person:" + people[b], action, kind: "other", amount: null, polarity: "reported", directed: true, confirmed: false, quote: action, evidenceId: "f" + (i % 2), candidateId: String(i), score: 0.9 })),
    totalRelations: acts.length, shownRelations: acts.length,
  };
  const start = emptyDiagram(), document = way === "me" ? meCentredDocument(composeBoard(graph, start), start) : arrangeDiagram(graph, start);
  const board = composeBoard(graph, document), cards = board.nodes.map(cardBox), routes = boardRoutes(board.nodes, board.edges, document);
  cards.forEach((one, i) => cards.slice(i + 1).forEach((other) => assert.ok(apart(one, other), "cards keep apart")));
  for (const route of routes) {
    for (const one of cards) {
      assert.ok(!through(route, one), "a line passes no card");
      assert.ok(apart(box(route), one), "a caption hides no card");
    }
    for (const other of routes) if (other !== route) assert.ok(apart(box(route), box(other)), "captions keep apart");
    assert.equal(route.anchor, null, "every caption touches its line");
  }
  // Drawing the same map again gives the same picture.
  assert.deepEqual(boardRoutes(board.nodes, board.edges, document), routes);
  assert.deepEqual(way === "me" ? meCentredDocument(composeBoard(graph, start), start) : arrangeDiagram(graph, start), document);
});
