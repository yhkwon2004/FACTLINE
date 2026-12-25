import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyDiagram } from "./DiagramDocument";
import { arrangeDiagram, composeBoard, type BoardEdge, type BoardNode } from "./DiagramLayout";
import { meCentredDocument } from "./DiagramRoles";
import { bent, boardRoutes, cardBox, cardText, gripsOf, type Rect, type Route } from "./DiagramRouting";
import type { RelationshipMap } from "./RelationshipGraph";
import { TOLD_AS } from "../ai/labels";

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
  assert.deepEqual([there.color, back.color], ["mixed", "slate"]);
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

test("a way is found among cards that stand a rounding error out of line", () => {
  const nodes = [card("a", 545, 820.9999999999999), card("b", 951, 1291), card("c", 545, 1056), card("d", 951, 821), card("e", 951, 586), card("f", 1323, 1056), card("g", 1323, 586), card("h", 950.9999999999999, 1056)];
  const edges = ["ab 전화했어요", "ad 밀쳤어요", "ed 돈을 보냈어요", "hg 도와줬어요", "bd 욕을 했어요", "fa 돈을 보냈어요", "hc 도와줬어요", "gd 신고했어요", "ah 욕을 했어요", "ha 신고했어요"]
    .map((text, i) => said("" + i, text[0], text[1], text.slice(3), { route: "elbow" }));
  const routes = boardRoutes(nodes, edges, emptyDiagram());
  assert.equal(routes.length, 10);
  assert.ok(routes.every((route) => route.points.length >= 2 && route.points.length < 12));
});

test("two lines never run on top of each other", () => {
  const nodes = [card("a", 660, 500), card("b", 330, 0), card("c", 0, 500), card("d", 0, 250)];
  const edges = ["bc 전화했어요", "dc 사과했어요", "ad 욕을 했어요"].map((text, i) => said("" + i, text[0], text[1], text.slice(3), { route: "elbow" }));
  const [one, two, three] = boardRoutes(nodes, edges, emptyDiagram());
  for (const [p, q] of [[one, two], [one, three], [two, three]]) for (const { a, b } of p.segments) for (const { a: c, b: d } of q.segments) for (const [flat, along] of [["x", "y"], ["y", "x"]] as const) {
    if (a[flat] !== b[flat] || c[flat] !== d[flat] || Math.abs(a[flat] - c[flat]) >= 6) continue;
    assert.ok(Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along])) - Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along])) < 6);
  }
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
  // A line breaks at its caption too; the arrowhead stays on its last piece.
  const breaks = (route: Route) => { assert.deepEqual(route.pieces.map((piece) => piece.head), route.pieces.map((_, index) => index === route.pieces.length - 1)); return route.pieces.length - 2; };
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
  assert.deepEqual([heard.caption.rows[0].note, denied.caption.rows[0].note], [TOLD_AS.uncertain, TOLD_AS.denied]);
  // One line for an act both told and denied keeps its plain look; the rows tell the two apart.
  const [mixed] = boardRoutes(nodes, [said("1", "a", "b", "때렸어요"), said("2", "a", "b", "안 때렸어요", { polarity: "denied" })], emptyDiagram());
  assert.deepEqual([mixed.open, mixed.struck, mixed.caption.rows.map((row) => row.note)], [false, null, ["", TOLD_AS.denied]]);
});

test("a line runs through the corners a hand gave it, until a card covers them all", () => {
  const nodes = [card("a", 0, 0), card("b", 700, 0)], edges = [said("1", "a", "b", "전화했어요", { route: "elbow" })], document = emptyDiagram();
  document.edges["1"] = { points: [{ x: 160, y: 300 }, { x: 540, y: 300 }] };
  const [route] = boardRoutes(nodes, edges, document);
  for (const x of [160, 540]) assert.ok(through(route, { left: x - 3, right: x + 3, top: 297, bottom: 303 }));
  assert.ok(route.segments.every(({ a, b }) => a.x === b.x || a.y === b.y), "an elbowed line stays square");
  // With both corners under a card nothing of the line would show: it finds its own way.
  const [covered] = boardRoutes(nodes, edges, { ...emptyDiagram(), edges: { "1": { points: [{ x: 10, y: 10 }, { x: 690, y: 10 }] } } });
  const [free] = boardRoutes(nodes, edges, emptyDiagram());
  assert.deepEqual(covered.points, free.points);
  // A straight line passes its corners as they are.
  const [slanted] = boardRoutes(nodes, [said("1", "a", "b", "전화했어요")], { ...emptyDiagram(), edges: { "1": { points: [{ x: 350, y: 260 }] } } });
  assert.deepEqual(slanted.points.slice(1, -1), [{ x: 350, y: 260 }]);
});

test("dragging a part of a line moves that part and nothing else", () => {
  const nodes = [card("a", 0, 0), card("b", 700, 320)], drawn = (points: Array<{ x: number; y: number }>, route: "elbow" | "straight" = "elbow") =>
    boardRoutes(nodes, [said("1", "a", "b", "전화했어요", { route })], { ...emptyDiagram(), edges: { "1": points.length ? { points } : {} } })[0];
  const route = drawn([{ x: 350, y: 0 }, { x: 350, y: 320 }]), grips = gripsOf(route);
  // No grip lies under the caption, and each sits on its own stretch.
  for (const { at, index, upright } of grips) {
    const { a, b } = route.segments[index];
    assert.equal(upright, a.x === b.x);
    assert.ok(at.x >= Math.min(a.x, b.x) && at.x <= Math.max(a.x, b.x) && at.y >= Math.min(a.y, b.y) && at.y <= Math.max(a.y, b.y));
    assert.ok(apart({ left: at.x, right: at.x, top: at.y, bottom: at.y }, box(route)));
  }
  const upright = grips.find((grip) => grip.upright)!, moved = drawn(bent(route, upright, { x: 450, y: 999 }));
  assert.deepEqual(moved.points.slice(1, -1), [{ x: 450, y: moved.points[0].y }, { x: 450, y: moved.points.at(-1)!.y }]);
  assert.deepEqual([moved.points[0].y, moved.points.at(-1)!.y], [route.points[0].y, route.points.at(-1)!.y]);
  // A stretch at a card moves along the card's side, and past its end leaves by the next side.
  const first = grips.find((grip) => grip.index === 0)!, along = drawn(bent(route, first, { x: 200, y: 30 })), past = drawn(bent(route, first, { x: 200, y: -200 }));
  assert.equal(along.points[0].y, 30);
  assert.deepEqual([past.points[0].x, past.points[1].y], [0, -200]);
  assert.ok([along, past].every((one) => one.segments.every(({ a, b }) => a.x === b.x || a.y === b.y)));
});

/** Whether a line runs back over itself somewhere. */
const doublesBack = ({ points }: Route) => points.some((q, i) => {
  const p = points[i - 1], r = points[i + 1];
  return !!p && !!r && Math.abs((q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x)) < 0.01 && (q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y) < 0;
});

test("a stretch dropped at the edge of its card has no loose end and keeps off the card", () => {
  const nodes = [card("a", 0, 0), card("b", 100, 420)], edges = [said("1", "a", "b", "전화했어요", { route: "elbow" })], [route] = boardRoutes(nodes, edges, emptyDiagram());
  for (const { index, upright, at } of gripsOf(route)) for (let by = -260; by <= 260; by += 4) {
    const to = upright ? { x: at.x + by, y: at.y } : { x: at.x, y: at.y + by }, points = bent(route, { index, corner: false }, to);
    const [moved] = boardRoutes(nodes, edges, { ...emptyDiagram(), edges: { "1": points.length ? { points } : {} } });
    assert.ok(!doublesBack(moved), JSON.stringify([to, moved.points]));
    assert.ok(moved.segments.every(({ a, b }) => a.x === b.x || a.y === b.y));
    for (const node of nodes) { const { left, right, top, bottom } = cardBox(node); assert.ok(!through(moved, { left: left + 2, right: right - 2, top: top + 2, bottom: bottom - 2 }), JSON.stringify([to, moved.points])); }
  }
});

test("a line bent in an earlier version keeps to its row or column without a loose end", () => {
  const nodes = [card("a", 0, 0), card("b", 700, 320)], edges = [said("1", "a", "b", "전화했어요", { route: "elbow" })];
  const drawn = (patch: object) => boardRoutes(nodes, edges, { ...emptyDiagram(), edges: { "1": patch } })[0], free = drawn({});
  for (let viaX = -300; viaX <= 1000; viaX += 50) for (let viaY = -300; viaY <= 620; viaY += 40) {
    const route = drawn({ viaX, viaY });
    assert.ok(!doublesBack(route) && route.segments.every(({ a, b }) => a.x === b.x || a.y === b.y), JSON.stringify([viaX, viaY, route.points]));
    // Where it would have to run over its own cards it finds its own way.
    const kept = route.segments.some(({ a, b }) => (a.x === viaX && b.x === viaX) || (a.y === viaY && b.y === viaY));
    if (!kept) assert.deepEqual(route.points, free.points, JSON.stringify([viaX, viaY, route.points]));
  }
  // One number alone was enough then.
  assert.ok(drawn({ viaX: 420 }).segments.some(({ a, b }) => a.x === 420 && b.x === 420));
});

test("an elbow line leads straight into its arrowhead and never doubles back", () => {
  let seed = 11;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let round = 0; round < 25; round++) {
    const count = 4 + Math.floor(random() * 6), nodes = Array.from({ length: count }, (_, i) => card("p" + i, (i % 3) * 340 + Math.round(random() * 60), Math.floor(i / 3) * 230 + Math.round(random() * 40)));
    const edges = Array.from({ length: count + 3 }, (_, i) => {
      const from = Math.floor(random() * count), to = (from + 1 + Math.floor(random() * (count - 1))) % count;
      return said("e" + i, "p" + from, "p" + to, "전화했어요", { route: "elbow" });
    });
    for (const route of boardRoutes(nodes, edges, emptyDiagram())) {
      const steps = route.segments.map(({ a, b }) => ({ x: b.x - a.x, y: b.y - a.y })), last = steps[steps.length - 1];
      if (steps.length > 1) assert.ok(Math.hypot(last.x, last.y) >= 17.9, route.id + " turns under its arrowhead");
      steps.slice(1).forEach((step, i) => assert.ok(step.x * steps[i].x + step.y * steps[i].y > -1e-6, route.id + " doubles back"));
    }
  }
  // Where there is room, the last turn stands clear of the head.
  const [route] = boardRoutes([card("a", 0, 0), card("b", 520, 420)], [said("1", "a", "b", "전화했어요", { route: "elbow" })], emptyDiagram());
  const { a, b } = route.segments.at(-1)!;
  assert.ok(route.segments.length > 1 && Math.hypot(b.x - a.x, b.y - a.y) >= 40);
});

test("a long name is set in smaller letters before it is cut", () => {
  const text = (label: string, kind: "person" | "note" = "person") => cardText({ label, subtitle: "", kind });
  assert.deepEqual([text("김민수").size, text("김민수").names], [23, ["김민수"]]);
  const long = text("서울동부지방법원 민사 담당 직원"), longest = text("가나다라마바사아자차카타파하".repeat(4));
  assert.ok(long.size < 23 && long.names.join("").replace(/\s/g, "") === "서울동부지방법원민사담당직원");
  assert.ok(longest.size === 17 && longest.names.at(-1)!.endsWith("…"));
  const note = text("계약서를 다시 써 주지 않으면 신고하겠다고 말한 다음 날 연락이 끊겼다", "note");
  assert.ok(note.size < 17 && !note.names.at(-1)!.endsWith("…"));
  // The card grows with its text.
  assert.ok(note.bottom > text("짧은 메모", "note").bottom);
});

test("a corner of a straight line can be pulled out and pushed back in", () => {
  const nodes = [card("a", 0, 0), card("b", 800, 0)], drawn = (points: Array<{ x: number; y: number }>) =>
    boardRoutes(nodes, [said("1", "a", "b", "전화했어요")], { ...emptyDiagram(), edges: { "1": points.length ? { points } : {} } })[0];
  const line = drawn([]), pulled = bent(line, gripsOf(line)[0], { x: 400, y: 180 });
  assert.deepEqual(pulled, [{ x: 400, y: 180 }]);
  const corner = gripsOf(drawn(pulled)).find((grip) => grip.corner)!;
  assert.deepEqual(corner.at, { x: 400, y: 180 });
  assert.deepEqual(bent(drawn(pulled), corner, { x: 500, y: 240 }), [{ x: 500, y: 240 }]);
  const { top, bottom } = cardBox(nodes[0]);
  assert.deepEqual(bent(drawn(pulled), corner, { x: 400, y: (top + bottom) / 2 + 5 }), []);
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
