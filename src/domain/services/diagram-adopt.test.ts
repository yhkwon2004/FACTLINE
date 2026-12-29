import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectText } from "../ai/inspect";
import { adoptDiagram } from "./DiagramAdopt";
import { diagramSchema, emptyDiagram, MOST_KEPT, withLines, type DiagramDocument } from "./DiagramDocument";
import { arrangeDiagram, composeBoard } from "./DiagramLayout";
import { placeNewCards } from "./DiagramPlace";
import { meCentredDocument } from "./DiagramRoles";
import { boardRoutes } from "./DiagramRouting";
import { relationshipGraph, SELF_ID, type RelationshipMap, type SourceRelation } from "./RelationshipGraph";

const read = (id: string, text: string, own = false) => {
  const { relations, candidates } = inspectText(text, { referenceDate: "2026-12-07" });
  return { id, name: id, own, analysis: { relations: relations as SourceRelation[], candidates } };
};
const edgeOf = (graph: RelationshipMap, quote: string) => graph.edges.find((edge) => edge.quote.startsWith(quote))!;
const cardOf = (graph: RelationshipMap, label: string) => graph.nodes.find((node) => node.label === label)!;
/** The map as the version before kept it: every statement under its number. */
const numbered = (graph: RelationshipMap, document: DiagramDocument): DiagramDocument => {
  const old = new Map([...graph.edges.map(({ id, alias }) => [id, alias!] as const), ...graph.nodes.flatMap(({ id, kind, aliases }) => (kind === "action" && aliases ? [[id, aliases[0]] as const] : []))]);
  const renamed = <T>(patches: Record<string, T>) => Object.fromEntries(Object.entries(patches).map(([id, patch]) => [old.get(id) ?? id, patch]));
  return { ...document, nodes: renamed(document.nodes), edges: renamed(document.edges) };
};

test("what was set on a statement stays with its sentence when another one is written above it", () => {
  const text = "민수가 저를 밀었어요. 지훈이가 저한테 사과했어요.", before = relationshipGraph([read("a", text)], []);
  const document = emptyDiagram();
  document.edges[edgeOf(before, "민수가").id] = { label: "복도에서 밀침", color: "violet" };
  document.edges[edgeOf(before, "지훈이가").id] = { hidden: true };
  const after = relationshipGraph([read("a", "수아가 저를 불렀어요. " + text)], []);
  for (const saved of [document, adoptDiagram(before, numbered(before, document))]) {
    const shown = composeBoard(after, adoptDiagram(after, saved)).edges;
    assert.deepEqual(shown.map((edge) => [edge.quote.slice(0, 3), edge.label === "복도에서 밀침"]), [["수아가", false], ["민수가", true]]);
  }
});

test("a map saved under numbers moves to the names of its sentences once, and is left alone after that", () => {
  const graph = relationshipGraph([read("a", "민수가 저를 밀었어요. 지훈이가 울었어요."), read("b", "민수가 저를 또 밀었어요.")], []);
  const arranged = arrangeDiagram(graph, emptyDiagram());
  arranged.edges[graph.edges[0].id] = { detail: "계단 앞" };
  const old = numbered(graph, arranged), adopted = adoptDiagram(graph, old);
  assert.notDeepEqual(old, arranged);
  assert.deepEqual(adopted, arranged);
  assert.equal(adoptDiagram(graph, adopted), adopted);
  // A number left over in a record that was read is nobody's: the sentence it stood for is gone.
  const left = { ...adopted, edges: { ...adopted.edges, "a:r7": { label: "지운 문장" }, "c:r7": { label: "아직 읽지 않은 기록" } } };
  assert.deepEqual(Object.keys(adoptDiagram(graph, left).edges).filter((id) => id.endsWith(":r7")), ["c:r7"]);
});

test("a person keeps card, role and hand-drawn lines when a record gives the full name", () => {
  const early = relationshipGraph([read("a", "도하가 저를 밀었어요.")], []), late = relationshipGraph([read("a", "도하가 저를 밀었어요."), read("b", "김도하 씨가 제 가방을 던졌어요.")], []);
  const document = arrangeDiagram(early, emptyDiagram()), old = cardOf(early, "도하").id, now = cardOf(late, "김도하").id;
  assert.notEqual(old, now);
  Object.assign(document.nodes[old], { label: "옆 반 도하", role: "perpetrator", subtitle: "2학년" });
  document.manualNodes.push({ id: "manual:proof", label: "사진", kind: "note" });
  document.nodes["manual:proof"] = { x: 900, y: 900 };
  document.manualEdges.push({ id: "manual:tie", source: old, target: "manual:proof", label: "찍힘", directed: false });
  // An arrangement made before the settings moved had left them behind under the short name.
  for (const saved of [document, { ...document, nodes: { ...document.nodes, [now]: { x: 5, y: 6 } } }]) {
    const adopted = adoptDiagram(late, saved), board = composeBoard(late, arrangeDiagram(late, placeNewCards(late, adopted))), card = board.nodes.find((node) => node.id === now)!;
    assert.deepEqual([card.label, card.role, card.color, card.subtitle], ["옆 반 도하", "perpetrator", "rose", "2학년"]);
    assert.ok(board.edges.some((edge) => edge.id === "manual:tie" && edge.source === now));
    assert.ok(!(old in adopted.nodes) && diagramSchema.safeParse(adopted).success);
  }
  // Hidden under the short name alone, the person stays hidden; shown under the full one, they are shown.
  const hidden = { ...document, nodes: { ...document.nodes, [old]: { x: 1, y: 2, hidden: true } } };
  assert.equal(adoptDiagram(late, hidden).nodes[now].hidden, true);
  assert.equal(adoptDiagram(late, { ...hidden, nodes: { ...hidden.nodes, [now]: { x: 5, y: 6 } } }).nodes[now].hidden, undefined);
});

test("what one card was given goes back to it when a later record tells the two apart", () => {
  const first = read("a", "부장님이 저를 밀었어요.", true), named = read("b", "한지훈 부장이 저한테 욕했어요.", true), other = read("c", "오 부장이 저를 불렀어요.", true);
  const [early, taken, apart] = [[first], [first, named], [first, named, other]].map((records) => relationshipGraph(records, []));
  const document = arrangeDiagram(early, emptyDiagram()), post = cardOf(early, "부장님").id, person = cardOf(taken, "한지훈").id;
  const portrait = "data:image/png;base64," + "A".repeat(40);
  Object.assign(document.nodes[post], { label: "영업부 상사", role: "perpetrator", subtitle: "3층", portrait });
  document.manualNodes.push({ id: "manual:room", label: "회의실", kind: "note" });
  document.nodes["manual:room"] = { x: 900, y: 900 };
  document.manualEdges.push({ id: "manual:seat", source: post, target: "manual:room", label: "자리", directed: false });
  // Only one 부장 is told of: the card with the name takes what 부장님 had.
  const joined = adoptDiagram(taken, document);
  assert.deepEqual([joined.nodes[person].label, joined.nodes[person].role, joined.nodes[person].portrait], ["영업부 상사", "perpetrator", portrait]);
  assert.equal(joined.manualEdges[0].source, person);
  assert.ok(!(post in joined.nodes));
  // Meanwhile the user gives the card another role: that is his, and the rest was 부장님's.
  const used = structuredClone(joined);
  used.nodes[person].role = "witness";
  // Another 부장 is told of, so that 부장님 may be either.
  assert.ok(cardOf(apart, "부장님") && cardOf(apart, "한지훈"));
  const back = adoptDiagram(apart, diagramSchema.parse(used));
  assert.deepEqual([back.nodes[post].label, back.nodes[post].role, back.nodes[post].subtitle, back.nodes[post].portrait], ["영업부 상사", "perpetrator", "3층", portrait]);
  assert.deepEqual([back.nodes[person].label, back.nodes[person].role, back.nodes[person].portrait], [undefined, "witness", undefined]);
  assert.equal(back.manualEdges[0].source, post);
  assert.ok(diagramSchema.safeParse(back).success && !back.taken?.some(({ from }) => from === post));
  assert.deepEqual(adoptDiagram(apart, back), back);
});

test("what was set on 제 남편 or 우리 stays when the records are told of one 남편 and one ‘나’", () => {
  const graph = relationshipGraph([read("a", "제 남편이 저를 밀었어요.", true), read("b", "우리가 신고했어요. 남편이 저를 때렸어요.", true)], []);
  // The ids maps went by before: 제 남편 of all of the user's records, and 우리 of one.
  const husband = cardOf(graph, "남편"), old = husband.aliases!.find((id) => id.includes("제 남편"))!, we = graph.nodes.find((node) => node.id === SELF_ID)!.aliases!.find((id) => id.includes("우리"))!;
  assert.ok(old && we);
  const document = emptyDiagram();
  document.nodes = { [old]: { x: 40, y: 60, label: "가해자(남편)", role: "perpetrator" }, [we]: { x: 400, y: 60, label: "나와 언니" } };
  document.manualEdges.push({ id: "manual:tie", source: old, target: we, label: "부부", directed: false });
  const adopted = adoptDiagram(graph, document), board = composeBoard(graph, placeNewCards(graph, adopted)), card = (id: string) => board.nodes.find((node) => node.id === id)!;
  assert.deepEqual([card(husband.id).label, card(husband.id).role, card(husband.id).x], ["가해자(남편)", "perpetrator", 40]);
  assert.equal(card(SELF_ID).label, "나와 언니");
  assert.ok(board.edges.some((edge) => edge.id === "manual:tie" && edge.source === husband.id && edge.target === SELF_ID));
});

test("the ‘나’ drawn by hand becomes the one of the user's records", () => {
  const document = emptyDiagram();
  document.manualNodes.push({ id: "manual:me", label: "나", kind: "person" }, { id: "manual:friend", label: "수아", kind: "person" });
  document.nodes = { "manual:me": { x: 40, y: 60, role: "me", label: "나(은하)" }, "manual:friend": { x: 400, y: 60 } };
  document.manualEdges.push({ id: "manual:tie", source: "manual:me", target: "manual:friend", label: "친구", directed: false });
  const graph = relationshipGraph([read("a", "민수가 저를 밀었어요.", true)], []), adopted = adoptDiagram(graph, document), board = composeBoard(graph, placeNewCards(graph, adopted));
  assert.deepEqual(board.nodes.filter((node) => node.role === "me").map(({ id, label, x, y }) => [id, label, x, y]), [[SELF_ID, "나(은하)", 40, 60]]);
  assert.deepEqual(adopted.manualEdges[0].source, SELF_ID);
  assert.ok(diagramSchema.safeParse(adopted).success);
});

test("a statement told later joins the line that is there, however that line is drawn", () => {
  const first = [read("a", "민수가 저를 밀었어요. 지훈이가 민수를 말렸어요.", true)], more = [...first, read("b", "민수가 저를 때렸어요.", true), read("c", "민수가 저한테 욕했어요.", true)];
  const [early, late] = [relationshipGraph(first, []), relationshipGraph(more, [])], linesOf = (document: DiagramDocument) => { const board = composeBoard(late, document); return boardRoutes(board.nodes, board.edges, document); };
  const round = meCentredDocument(composeBoard(early, emptyDiagram()), emptyDiagram());
  assert.equal(round.lines, "straight");
  // Before, every line said for itself that it runs straight.
  const old: DiagramDocument = { ...withLines(round, "elbow"), edges: Object.fromEntries(early.edges.map((edge) => [edge.alias!, { route: "straight" as const }])) };
  delete old.lines;
  for (const saved of [round, old]) {
    const routes = linesOf(placeNewCards(late, adoptDiagram(late, saved)));
    assert.deepEqual(routes.map((route) => [route.edges.length, route.shape]).sort(), [[1, "straight"], [3, "straight"]]);
  }
  // One line the user made straight on a structure chart takes the new statements along, and the others stay as they are.
  const chart = arrangeDiagram(early, emptyDiagram());
  chart.edges[edgeOf(early, "민수가").id] = { route: "straight" };
  const adopted = adoptDiagram(late, chart);
  assert.equal(adopted.lines, undefined);
  assert.deepEqual(linesOf(placeNewCards(late, adopted)).map((route) => [route.edges.length, route.shape]).sort(), [[1, "elbow"], [3, "straight"]]);
  // Laid out as a chart again, the lines run round the cards.
  assert.ok(linesOf(arrangeDiagram(late, adoptDiagram(late, round))).every((route) => route.shape === "elbow"));
});

test("settings nothing goes by make room before the map cannot be saved any more", () => {
  const graph = relationshipGraph([read("a", "민수가 저를 밀었어요.")], []), document = arrangeDiagram(graph, emptyDiagram());
  document.nodes = { ...Object.fromEntries(Array.from({ length: MOST_KEPT.nodes }, (_, index) => ["person:옛 사람 " + index, { x: index, y: 0 }])), ...document.nodes };
  assert.ok(!diagramSchema.safeParse(document).success);
  const adopted = adoptDiagram(graph, document);
  assert.ok(diagramSchema.safeParse(adopted).success);
  assert.ok(graph.nodes.every((node) => adopted.nodes[node.id]) && adopted.nodes["person:옛 사람 " + (MOST_KEPT.nodes - 1)] && !adopted.nodes["person:옛 사람 0"]);
});

test("a map with more statements than it can show draws one of every record, the confirmed and the newest", () => {
  const relation = (id: number, actor: string): SourceRelation => ({ id: "r" + id, candidateId: String(id), actor, target: null, actorKind: "person", action: "말했어요", kind: "communication", typeLabel: "", score: 1, polarity: "reported", directed: true, amount: null, quote: `${actor}가 ${id}번째로 말했어요.`, sourceSpan: { start: 0, end: 1 }, mentions: [], model: "" });
  const file = (id: string, count: number) => { const relations = Array.from({ length: count }, (_, index) => relation(index, "민수")); return { id, name: id, analysis: { relations, candidates: relations.map(({ candidateId, quote }) => ({ id: candidateId, quote })) } }; };
  // One long record first, then twenty short ones.
  const files = [file("long", 200), ...Array.from({ length: 20 }, (_, index) => file("short" + index, 2))];
  const fact = { id: "seen", title: "확인", rawStatement: "민수가 150번째로 말했어요.", actor: "민수", evidenceIds: ["long"], candidateId: "150" }, far = { ...fact, id: "cut", rawStatement: "민수가 10번째로 말했어요.", candidateId: "10" };
  const graph = relationshipGraph(files, [fact]);
  assert.deepEqual([graph.totalRelations, graph.shownRelations, graph.edges.length], [240, 120, 120]);
  assert.equal(new Set(graph.edges.map((edge) => edge.evidenceId)).size, 21);
  assert.ok(graph.edges.some((edge) => edge.confirmed && edge.quote === fact.rawStatement));
  assert.equal(graph.edges.filter((edge) => edge.evidenceId!.startsWith("short")).length, 40);
  assert.ok(!graph.offMap?.length);
  // With more confirmed than fit, one that is left out does not come back as a card of its own.
  const all = Array.from({ length: 200 }, (_, index) => ({ ...far, id: "f" + index, rawStatement: `민수가 ${index}번째로 말했어요.`, candidateId: String(index) }));
  const full = relationshipGraph(files, all);
  assert.deepEqual([full.totalRelations, full.edges.length, full.edges.filter((edge) => edge.id.startsWith("approved:")).length], [240, 120, 0]);
});
