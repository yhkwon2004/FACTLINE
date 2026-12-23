import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangements } from "./DiagramChoice";
import { adoptDiagram } from "./DiagramAdopt";
import { diagramSchema, emptyDiagram } from "./DiagramDocument";
import { arrangeDiagram, composeBoard } from "./DiagramLayout";
import { placeNewCards } from "./DiagramPlace";
import { meCentredDocument, placeBeside } from "./DiagramRoles";
import { boardRoutes, cardBox, type Rect } from "./DiagramRouting";
import type { RelationshipMap } from "./RelationshipGraph";

const graphOf = (names: string[], ties: Array<[string, string, string?]>, more: Record<string, object> = {}): RelationshipMap => ({
  nodes: names.map((label) => ({ id: "p:" + label, label, kind: "person", evidenceIds: [], ...more[label] })),
  edges: ties.map(([from, to, action = "연락했어요"], i) => ({
    id: "r" + i, source: "p:" + from, target: "p:" + to, evidenceId: "f1", action, kind: "communication", amount: null, polarity: "reported", directed: true,
    confirmed: false, quote: from + " " + to, candidateId: String(i), score: 0.8,
  })),
  totalRelations: ties.length, shownRelations: ties.length,
}) as RelationshipMap;
const without = (graph: RelationshipMap, name: string): RelationshipMap => ({
  ...graph, nodes: graph.nodes.filter((node) => node.label !== name), edges: graph.edges.filter((edge) => edge.source !== "p:" + name && edge.target !== "p:" + name),
});
const meet = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const whole = graphOf(["민수", "서연", "지훈", "수빈", "도윤"], [["민수", "서연"], ["서연", "지훈"], ["지훈", "민수"], ["수빈", "지훈"], ["도윤", "수빈"]]);

test("a card that new evidence adds is placed beside the card it is tied to", () => {
  const saved = arrangeDiagram(without(whole, "도윤"), emptyDiagram()), before = structuredClone(saved), next = placeNewCards(whole, saved);
  assert.deepEqual(saved, before);
  // What was there stays there.
  for (const id of Object.keys(saved.nodes)) assert.deepEqual(next.nodes[id], saved.nodes[id]);
  const { nodes, edges } = composeBoard(whole, next), at = new Map(nodes.map((node) => [node.label, node]));
  const near = Math.hypot(at.get("도윤")!.x - at.get("수빈")!.x, at.get("도윤")!.y - at.get("수빈")!.y);
  assert.ok(near < 420, "도윤 is " + near + " away");
  nodes.forEach((node, i) => nodes.slice(i + 1).forEach((other) => assert.ok(!meet(cardBox(node), cardBox(other)))));
  // Its line is short and its caption has room on it.
  const line = boardRoutes(nodes, edges, next).find((route) => route.id === "r4")!;
  assert.equal(line.anchor, null);
  assert.ok(diagramSchema.safeParse(next).success);
  assert.equal(placeNewCards(whole, next), next);
  assert.deepEqual(placeNewCards(whole, emptyDiagram()), emptyDiagram());
});

test("cards that nobody is tied to wait in a row under the map", () => {
  const saved = arrangeDiagram(whole, emptyDiagram()), more = graphOf(["민수", "서연", "지훈", "수빈", "도윤", "하은", "세진"], [["민수", "서연"], ["서연", "지훈"], ["지훈", "민수"], ["수빈", "지훈"], ["도윤", "수빈"]]);
  const next = placeNewCards(more, saved), { nodes } = composeBoard(more, next), old = nodes.filter((node) => saved.nodes[node.id]), fresh = nodes.filter((node) => !saved.nodes[node.id]);
  assert.equal(fresh.length, 2);
  assert.equal(fresh[0].y, fresh[1].y);
  assert.ok(Math.min(...fresh.map((node) => cardBox(node).top)) > Math.max(...old.map((node) => cardBox(node).bottom), ...saved.groups.map((group) => group.y + group.height)));
  assert.ok(!meet(cardBox(fresh[0]), cardBox(fresh[1])));
});

test("a card saved under an earlier spelling of its name is not new", () => {
  const graph = graphOf(["김도하", "민수"], [["김도하", "민수"]], { 김도하: { aliases: ["p:김도하 대리"] } }), document = emptyDiagram();
  document.nodes = { "p:김도하 대리": { x: 900, y: 700 }, "p:민수": { x: 100, y: 100 } };
  const adopted = adoptDiagram(graph, document);
  assert.deepEqual(adopted.nodes, { "p:김도하": { x: 900, y: 700 }, "p:민수": { x: 100, y: 100 } });
  assert.equal(placeNewCards(graph, adopted), adopted);
});

test("the map is laid out the way that reads best, and a frame drawn by the user is never dropped for it", () => {
  const found = arrangements(whole, emptyDiagram());
  assert.deepEqual(found.map((one) => one.name).sort(), ["구조도", "나 중심"]);
  assert.ok(found[0].cost <= found[1].cost);
  for (const { document } of found) assert.ok(diagramSchema.safeParse(document).success);

  // Two cards of one frame at opposite ends of a chain: round one person they lie apart, so only the chart keeps the frame.
  const chain = graphOf(["가온", "나래", "다솜", "라온", "마루"], [["가온", "나래"], ["나래", "다솜"], ["다솜", "라온"], ["라온", "마루"]]), document = emptyDiagram();
  document.groups.push({ id: "group:mine", label: "가족", color: "rose", x: 0, y: 0, width: 400, height: 300 });
  for (const name of ["가온", "마루"]) document.nodes["p:" + name] = { x: name === "가온" ? 100 : 300, y: 150, groupId: "group:mine" };
  for (const { document: next } of arrangements(chain, document)) assert.ok(next.groups.some((group) => group.id === "group:mine"));
});

test("the map round one person keeps frames tight and lets go of those made for the chart", () => {
  const graph = graphOf(["나", "민수", "서연", "지훈"], [["나", "민수"], ["나", "서연"], ["민수", "서연"], ["지훈", "나"]], { 나: { self: true } }), document = emptyDiagram();
  document.groups.push({ id: "group:source-1", label: "함께 언급된 항목", color: "blue", x: 0, y: 0, width: 900, height: 900 }, { id: "group:mine", label: "같은 반", color: "mint", x: 0, y: 0, width: 900, height: 900 });
  document.nodes = { "p:나": { x: 0, y: 0 }, "p:민수": { x: 300, y: 0, groupId: "group:source-1" }, "p:서연": { x: 300, y: 300, groupId: "group:source-1" }, "p:지훈": { x: 0, y: 300, groupId: "group:mine" } };
  const next = meCentredDocument(composeBoard(graph, document), document), { nodes } = composeBoard(graph, next), box = cardBox(nodes.find((node) => node.label === "지훈")!);
  assert.deepEqual(next.groups.map((group) => group.id), ["group:mine"]);
  // The chart may frame the cards again, so nothing says that the user took them out.
  assert.equal("groupId" in next.nodes["p:민수"], false);
  const [frame] = next.groups;
  assert.ok(frame.x < box.left && frame.y < box.top - 48 && frame.x + frame.width > box.right && frame.y + frame.height > box.bottom && frame.width < 300 && frame.height < 280);
});

test("a card made from a handle goes to that side, past what is already there", () => {
  const from = { x: 0, y: 0 };
  assert.deepEqual(placeBeside(from, "right", [from]), { x: 360, y: 0 });
  assert.deepEqual(placeBeside(from, "top", [from]), { x: 0, y: -240 });
  const next = placeBeside(from, "right", [from, { x: 360, y: 0 }]);
  assert.ok(next.x === 360 && next.y !== 0);
});
