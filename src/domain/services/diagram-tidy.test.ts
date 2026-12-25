import assert from "node:assert/strict";
import test from "node:test";
import { emptyDiagram } from "./DiagramDocument";
import type { BoardNode } from "./DiagramLayout";
import { meCentredDocument, placeAround, placeBeside } from "./DiagramRoles";
import { boardRoutes, cardBox, inside, routesFrom } from "./DiagramRouting";
import { aligned, evenly, frameUnder, freeSpot, moveIntoFrame, settleInFrames } from "./DiagramTidy";

const card = (id: string, x: number, y: number, more: Partial<BoardNode> = {}): BoardNode => ({ id, label: id, subtitle: "", originalSubtitle: "", kind: "person", color: "plain", manual: true, originalLabel: id, silhouette: "plain", x, y, ...more });
const line = (id: string, source: string, target: string) => ({ id, source, target, action: "연락했다", label: "연락했다", detail: "", kind: "communication", amount: null, polarity: "reported" as const, directed: true, confirmed: false, quote: "", evidenceId: null, candidateId: null, score: 0, color: "blue", manual: false, dashed: true, route: "straight" as const, relation: "communication" as const });
const meet = (nodes: BoardNode[]) => nodes.map(cardBox).some((a, i, all) => all.some((b, k) => k > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
const moved = (nodes: BoardNode[], at: Map<string, { x: number; y: number }>) => nodes.map((node) => ({ ...node, ...at.get(node.id) }));

test("cards lined up beside each other do not end up on one another", () => {
  const nodes = [card("이모", 0, 0), card("사촌", 460, 0), card("조카", 460, 240)];
  const row = aligned(nodes, new Set(nodes.map((node) => node.id)), "y"), after = moved(nodes, row.at);
  assert.equal(row.apart, true);
  assert.equal(new Set(after.map((node) => node.y)).size, 1);
  assert.equal(meet(after), false);
  const column = aligned(nodes, new Set(nodes.map((node) => node.id)), "x");
  assert.equal(new Set(moved(nodes, column.at).map((node) => node.x)).size, 1);
  assert.equal(meet(moved(nodes, column.at)), false);
});

test("cards with room between them are only lined up", () => {
  const nodes = [card("가", 0, 0), card("나", 300, 40), card("다", 640, 20)], row = aligned(nodes, new Set(["가", "나", "다"]), "y");
  assert.equal(row.apart, false);
  assert.deepEqual([...row.at.values()], [{ x: 0, y: 20 }, { x: 300, y: 20 }, { x: 640, y: 20 }]);
});

test("a card that is lined up keeps off one that was not chosen", () => {
  const nodes = [card("가", 0, 0), card("나", 300, 200), card("서 있는 카드", 300, 100)], row = aligned(nodes, new Set(["가", "나"]), "y"), after = moved(nodes, row.at);
  assert.equal(row.apart, true);
  assert.equal(meet(after), false);
  assert.deepEqual(row.at.has("서 있는 카드"), false);
});

test("evenly spaced cards move further out where they would lie on each other", () => {
  const roomy = [card("가", 0, 0), card("나", 250, 0), card("다", 800, 0)], tight = [card("가", 0, 0), card("나", 60, 0), card("다", 200, 0)], all = new Set(["가", "나", "다"]);
  assert.deepEqual([...evenly(roomy, all, "x").at.values()].map((p) => p.x), [0, 400, 800]);
  const spread = evenly(tight, all, "x"), after = moved(tight, spread.at);
  assert.equal(spread.apart, true);
  assert.equal(meet(after), false);
  assert.equal(after[1].x - after[0].x, after[2].x - after[1].x);
  assert.equal(after[1].x, 100);
});

test("evenly spaced cards keep off one that was not chosen", () => {
  const nodes = [card("가", 80, -360), card("나", 80, -200), card("다", 80, 280), card("서 있는 카드", 80, -40)], spread = evenly(nodes, new Set(["가", "나", "다"]), "y"), after = moved(nodes, spread.at);
  assert.equal(spread.apart, true);
  assert.equal(meet(after), false);
  assert.equal(after[1].y - after[0].y, after[2].y - after[1].y);
  assert.deepEqual(after[3], nodes[3]);
  // Beside the column it is in nobody's way.
  assert.deepEqual([...evenly([...nodes.slice(0, 3), card("옆 카드", 480, -40)], new Set(["가", "나", "다"]), "y").at.values()].map((p) => p.y), [-360, -40, 280]);
});

const framed = (id: string, x: number, y: number, width: number, height: number) => ({ id: "group:" + id, label: id, x, y, width, height, color: "slate" as const });
test("a card that is given a frame stands in it, and one that is taken out stands outside", () => {
  const nodes = [card("안쪽", 200, 160, { groupId: "group:틀" }), card("먼 카드", 1200, 900)], document = { ...emptyDiagram(), groups: [framed("틀", 0, 0, 560, 380)], nodes: { 안쪽: { x: 200, y: 160, groupId: "group:틀" as string | null }, "먼 카드": { x: 1200, y: 900, color: "rose" as const } } };
  const place = (id: string) => ({ ...nodes.find((node) => node.id === id)!, ...document.nodes[id as "안쪽"] }) as BoardNode;
  moveIntoFrame(document, nodes, "먼 카드", "group:틀");
  assert.equal(frameUnder(document.groups, place("먼 카드"))?.id, "group:틀");
  assert.equal(document.nodes["먼 카드"].color, "rose");
  assert.equal(meet([nodes[0], place("먼 카드")]), false);
  assert.deepEqual(document.groups[0], framed("틀", 0, 0, 560, 380));
  // The next small move does not take it out again.
  settleInFrames(document, [place("먼 카드")], new Set(["먼 카드"]));
  assert.equal((document.nodes["먼 카드"] as { groupId?: string | null }).groupId, "group:틀");
  moveIntoFrame(document, [nodes[0], place("먼 카드")], "안쪽", null);
  assert.equal(document.nodes.안쪽.groupId, null);
  assert.equal(frameUnder(document.groups, place("안쪽")), undefined);
  assert.equal(meet([place("안쪽"), place("먼 카드")]), false);
});

test("a frame that has no room for a card grows round it, away from the cards of others", () => {
  const nodes = [card("안쪽", 130, 140, { groupId: "group:틀" }), card("오른쪽 이웃", 420, 140), card("들어갈 카드", 900, 200)], document = { ...emptyDiagram(), groups: [framed("틀", 0, 0, 260, 240)], nodes: {} as Record<string, { x: number; y: number; groupId?: string | null }> };
  moveIntoFrame(document, nodes, "들어갈 카드", "group:틀");
  const at = { ...nodes[2], ...document.nodes["들어갈 카드"] } as BoardNode;
  assert.equal(frameUnder(document.groups, at)?.id, "group:틀");
  assert.equal(meet([nodes[0], nodes[1], at]), false);
  assert.equal(frameUnder(document.groups, nodes[1]), undefined);
});

test("cards that are laid out anew do not end up in a frame they do not belong to", () => {
  const nodes = [card("나", 0, 0, { role: "me" }), ...["김가", "이나", "박다", "최라", "정마"].map((name, i) => card(name, 700 + 260 * i, 900))], edges = nodes.slice(1).map((node) => line("선 " + node.id, "나", node.id));
  const next = meCentredDocument({ nodes, edges }, { ...emptyDiagram(), groups: [framed("학교 친구", 250, -120, 420, 260), framed("회사 사람", -700, -200, 400, 300)] }), after = nodes.map((node) => ({ ...node, ...next.nodes[node.id] }));
  assert.equal(next.groups.length, 2);
  assert.deepEqual(after.map((node) => frameUnder(next.groups, node)), nodes.map(() => undefined));
  const again = meCentredDocument({ nodes: after, edges }, structuredClone(next));
  assert.deepEqual(again.groups, next.groups);
  // Nor does a card that is added beside "나".
  const at = placeAround({ x: 0, y: 0 }, "perpetrator", [{ x: 0, y: 0 }], [framed("틀", 220, -160, 420, 320)]);
  assert.equal(frameUnder([framed("틀", 220, -160, 420, 320)], card("새 카드", at.x, at.y)), undefined);
});

test("a card belongs to the frame it was put down in, and to none outside of all", () => {
  const frame = (id: string, x: number, y: number, width: number, height: number) => ({ id: "group:" + id, label: id, x, y, width, height, color: "slate" as const });
  const document = { ...emptyDiagram(), groups: [frame("큰 틀", 0, 0, 900, 700), frame("작은 틀", 100, 100, 300, 300), frame("먼 틀", 2000, 0, 400, 400)], nodes: { 나간: { x: 1500, y: 300, groupId: "group:큰 틀" } } };
  const nodes = [card("안쪽", 250, 250), card("걸친", 850, 640), card("나간", 1500, 300), card("그대로", 2200, 200)];
  assert.equal(frameUnder(document.groups, nodes[0])?.id, "group:작은 틀");
  settleInFrames(document, nodes, new Set(["안쪽", "걸친", "나간"]));
  const of = (id: string) => (document.nodes as Record<string, { groupId?: string | null }>)[id]?.groupId;
  assert.equal(of("안쪽"), "group:작은 틀");
  assert.equal(of("걸친"), "group:큰 틀");
  assert.equal(of("나간"), null);
  assert.equal(of("그대로"), undefined);
});

test("a new card is set down where there is room, off the lines and captions if it can be", () => {
  const nodes = [card("왼쪽", 0, 0), card("오른쪽", 700, 0)], routes = boardRoutes(nodes, [line("선", "왼쪽", "오른쪽")], emptyDiagram());
  const on = freeSpot({ x: 40, y: 10 }, nodes, routes);
  assert.equal(meet([...nodes, card("새 카드", on.x, on.y)]), false);
  const between = freeSpot({ x: 350, y: 0 }, nodes, routes), box = cardBox(card("새 카드", between.x, between.y));
  assert.equal(routes[0].segments.some(({ a, b }) => inside(a, b, box) > 0), false);
  assert.deepEqual(freeSpot({ x: 350, y: 600 }, nodes, routes), { x: 350, y: 600 });
});

test("a card made from the arrow of another keeps off the line that is there", () => {
  const nodes = [card("왼쪽", 0, 0), card("오른쪽", 1100, 0)], routes = boardRoutes(nodes, [line("선", "왼쪽", "오른쪽")], emptyDiagram());
  assert.deepEqual(placeBeside(nodes[0], "right", nodes), { x: 360, y: 0 });
  const at = placeBeside(nodes[0], "right", nodes, routes), box = cardBox(card("새 카드", at.x, at.y));
  assert.equal(at.x, 360);
  assert.equal(routes[0].segments.some(({ a, b }) => inside(a, b, box) > 0), false);
});

test("what no line goes by does not have them drawn again", () => {
  const nodes = [card("왼쪽", 0, 0), card("오른쪽", 700, 0)], edges = [line("선", "왼쪽", "오른쪽")], document = emptyDiagram(), before = routesFrom(nodes, edges, document);
  assert.equal(routesFrom([{ ...nodes[0], color: "rose", silhouette: "hood", portrait: "data:image/png;base64,AAAA" }, nodes[1]], edges, { ...document, title: "다른 제목" }), before);
  assert.notEqual(routesFrom([{ ...nodes[0], x: 20 }, nodes[1]], edges, document), before);
  assert.notEqual(routesFrom([{ ...nodes[0], label: "이름이 긴 사람의 카드는 높이가 달라요" }, nodes[1]], edges, document), before);
  assert.notEqual(routesFrom(nodes, [{ ...edges[0], color: "rose" }], document), before);
  assert.notEqual(routesFrom(nodes, edges, { ...document, edges: { 선: { labelX: 5, labelY: 5 } } }), before);
});
