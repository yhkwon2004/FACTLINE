import assert from "node:assert/strict";
import { test } from "node:test";
import { diagramColors, diagramSchema, emptyDiagram, type DiagramDocument } from "./DiagramDocument";
import { DRAWIO_FACTS, drawioFile, drawioTags, readNote } from "./DiagramDrawio";
import { carriedOver, drawioNotice, kindOfCard, mergeDrawio, nearestColour } from "./DiagramDrawioMerge";
import { labelRows, readDrawio } from "./DiagramDrawioRead";
import { boardPalette, composeBoard, lineInk } from "./DiagramLayout";
import { boardRoutes } from "./DiagramRouting";
import type { RelationshipMap } from "./RelationshipGraph";
import { TOLD_AS } from "../ai/labels";

const CASE = "6b1c0a52-7a0e-4f5e-9d53-0f5a1f0a9b11";
const person = (id: string, label: string, more = {}) => ({ id, label, kind: "person" as const, evidenceIds: ["f1"], ...more });
const statement = (id: string, source: string, target: string, action: string, more = {}) => ({
  id, source, target, action, kind: "other", amount: null, polarity: "reported" as const, directed: true, confirmed: false,
  quote: `${action}라고 적힌 원문`, evidenceId: "f1", candidateId: id, score: 0.9, ...more,
});
const graph = {
  nodes: [person("p:나", "나", { self: true }), person("p:서하", "윤서하"), person("p:이안", "강이안")],
  edges: [statement("r0", "p:서하", "p:나", "밀쳤어요"), statement("r1", "p:이안", "p:서하", "말렸어요", { polarity: "denied" }), statement("r2", "p:서하", "p:나", "욕했어요", { amount: "30만 원" })],
  totalRelations: 3, shownRelations: 3,
} as unknown as RelationshipMap;
const start = (): DiagramDocument => ({
  ...emptyDiagram(), title: "3월 일",
  nodes: { "p:나": { x: 0, y: 0 }, "p:서하": { x: 600, y: 0 }, "p:이안": { x: 600, y: 400, subtitle: "그날 복도에 같이 있었던 옆 반 친구이고 처음부터 끝까지 보았다고 말해 준 사람" }, "manual:비고": { x: 0, y: 400, groupId: "group:곁" } },
  manualNodes: [{ id: "manual:비고", label: "담임에게 알린 날", kind: "note" }],
  manualEdges: [{ id: "manual:줄", source: "p:나", target: "manual:비고", label: "알림", directed: false }],
  groups: [{ id: "group:곁", label: "학교", x: -160, y: 280, width: 320, height: 260, color: "blue" }],
});
const now = (document: DiagramDocument, map = graph) => { const board = composeBoard(map, document); return { caseId: CASE, ...board, routes: boardRoutes(board.nodes, board.edges, document), document }; };
const save = (document: DiagramDocument, map = graph) => drawioFile({ ...now(document, map), pictures: new Map() });
const names = await drawioTags(CASE, ["p:나", "p:서하", "p:이안", "manual:비고", "manual:줄", "group:곁", "r0", "r1", "r2"]);
const cell = (kind: string, id: string) => `${kind}-${names.get(id)}`;

/** The XML of one cell, changed as draw.io would. */
function change(file: string, id: string, revise: (xml: string) => string) {
  const at = file.search(new RegExp(`<(?:mxCell|object)[^>]* id="${id}"`)), object = file.startsWith("<object", at);
  assert.ok(at >= 0, id);
  const end = object ? file.indexOf("</object>", at) + 9 : file.indexOf("</mxCell>", at) + 9;
  return file.slice(0, at) + revise(file.slice(at, end)) + file.slice(end);
}
const without = (file: string, ...ids: string[]) => ids.reduce((text, id) => change(text, id, () => ""), file);
const slide = (xml: string, dx: number, dy: number) => xml.replace(/<mxGeometry x="([^"]*)" y="([^"]*)"/, (_, x, y) => `<mxGeometry x="${Number(x) + dx}" y="${Number(y) + dy}"`);
const draw = (file: string, cells: string) => file.replace("</root>", cells + "</root>");
const shape = (id: string, value: string, style: string, x: number, y: number, width = 120, height = 60, parent = "1") =>
  `<mxCell id="${id}" value="${value}" style="${style}" vertex="1" parent="${parent}"><mxGeometry x="${x}" y="${y}" width="${width}" height="${height}" as="geometry"/></mxCell>`;
const line = (id: string, source: string, target: string, value = "", style = "edgeStyle=orthogonalEdgeStyle;html=1;", inner = "") =>
  `<mxCell id="${id}" value="${value}" style="${style}" edge="1" parent="1" source="${source}" target="${target}"><mxGeometry relative="1" as="geometry">${inner}</mxGeometry></mxCell>`;
const places = (document: DiagramDocument) => Object.fromEntries(composeBoard(graph, document).nodes.map((node) => [node.label, [node.x, node.y]]));

test("a saved file holds the drawing and nothing that tells whose it is", async () => {
  const document = start();
  document.nodes["p:이안"].hidden = true;
  const file = await save(document), [page] = await readDrawio(file), kinds = page.cells.map((one) => one.id.split("-")[0]);
  assert.equal(kinds.filter((kind) => kind === "card").length, 3);
  assert.equal(kinds.filter((kind) => kind === "frame").length, 1);
  assert.equal(kinds.filter((kind) => kind === "line").length, 2);
  // Neither what a record says, nor a card that is hidden, nor any id of the case or its people.
  for (const secret of ["적힌 원문", "강이안", CASE, "p:서하", "manual:비고", "group:곁", "f1"]) assert.ok(!file.includes(secret), secret);
  const note = atob(/eumlog="([^"]+)"/.exec(file)![1]);
  for (const word of ["윤서하", "밀쳤어요", "학교", CASE]) assert.ok(!note.includes(word) && !note.includes(encodeURIComponent(word)));
});

test("every line keeps its corners and its two ends in the file", async () => {
  const document = start(), { routes } = now(document), [page] = await readDrawio(await save(document)), tags = names;
  for (const route of routes) {
    const drawn = page.cells.find((one) => one.id === "line-" + tags.get(route.id))!, lead = route.edges.find((edge) => edge.id === route.id)!;
    assert.deepEqual([drawn.source, drawn.target], ["card-" + tags.get(lead.source), "card-" + tags.get(lead.target)]);
    assert.equal(drawn.points.length, route.points.length - 2);
  }
});

test("a file nobody changed changes nothing", async () => {
  const document = start();
  document.edges.r0 = { points: [{ x: 300, y: -120 }], label: "세게 밀쳤어요" };
  document.edges.r1 = { labelX: 700, labelY: 230 };
  const result = await mergeDrawio(await save(document), now(document));
  assert.deepEqual(result.document, document);
  assert.equal(drawioNotice(result.changes), "파일에서 바뀐 내용이 없어요.");
});

test("what the map draws of itself comes back as it was", async () => {
  // Two kinds on one line, lines both ways between two cards that stand taller for them, and a grey frame.
  const told = { ...graph, edges: [
    statement("r0", "p:서하", "p:나", "밀쳤어요", { kind: "violence" }), statement("r2", "p:서하", "p:나", "돈을 빌려 갔어요", { kind: "payment", amount: "30만 원" }),
    statement("r3", "p:서하", "p:나", "휴대폰을 가져갔어요", { when: "3월 2일" }), statement("r1", "p:나", "p:서하", "그만하라고 했어요", { kind: "communication", polarity: "uncertain" }),
  ] } as unknown as RelationshipMap;
  const document = start(), facts = ["2026년 3월 4일에 만듦", "진술 4개 모두 원문 확인 전"];
  document.groups[0].color = "slate";
  const at = now(document, told), file = await drawioFile({ ...at, pictures: new Map(), facts });
  assert.ok(at.nodes.filter((node) => node.spare).length === 2 && at.routes.some((route) => route.edges.length === 3));
  assert.deepEqual((await mergeDrawio(file, at)).document, document);
  // The words under the title are the map's own: written over or taken away, they say nothing about the case.
  for (const revise of [(xml: string) => xml.replace("3월 4일", "5월 5일"), () => ""])
    assert.deepEqual((await mergeDrawio(change(file, DRAWIO_FACTS, revise), at)).document, document);
  // A card that stands taller lies where its middle was put.
  const moved = await mergeDrawio(change(file, cell("card", "p:서하"), (xml) => slide(xml, 120, 40)), at);
  assert.deepEqual([moved.document.nodes["p:서하"].x, moved.document.nodes["p:서하"].y], [720, 40]);
});

test("cards go where they were put, and moving everything moves nothing", async () => {
  const document = start(), file = await save(document);
  const moved = await mergeDrawio(change(file, cell("card", "p:서하"), (xml) => slide(xml, 140, -60)), now(document));
  assert.deepEqual(places(moved.document), { ...places(document), 윤서하: [740, -60] });
  assert.equal(drawioNotice(moved.changes), "draw.io 파일을 반영했어요. 자리 1곳을 바꾸었어요.");
  // A card in a frame is written from the frame's corner.
  const framed = await mergeDrawio(change(file, cell("frame", "group:곁"), (xml) => slide(xml, 0, 200)), now(document));
  assert.deepEqual([framed.document.groups[0].y, framed.document.nodes["manual:비고"].y], [480, 600]);
  let all = file;
  for (const id of ["p:나", "p:서하", "p:이안"]) all = change(all, cell("card", id), (xml) => slide(xml, 500, 300));
  all = change(all, cell("frame", "group:곁"), (xml) => slide(xml, 500, 300));
  assert.deepEqual((await mergeDrawio(all, now(document))).document, document);
});

test("a name and a description are taken over, whole even where the drawing had cut them", async () => {
  const document = start(), file = await save(document);
  const renamed = change(file, cell("card", "p:서하"), (xml) => xml.replace("윤서하", "윤서하 학생"));
  assert.equal((await mergeDrawio(renamed, now(document))).document.nodes["p:서하"].label, "윤서하 학생");
  // The description on the card ends in "…"; what it stands for is not lost.
  const edited = change(file, cell("card", "p:이안"), (xml) => { assert.match(xml, /…/); return xml.replace("그날", "그때"); });
  assert.equal((await mergeDrawio(edited, now(document))).document.nodes["p:이안"].subtitle, document.nodes["p:이안"].subtitle!.replace("그날", "그때"));
  // Typed anew: the first line is the name.
  const typed = change(file, cell("card", "p:이안"), (xml) => xml.replace(/label="[^"]*"/, 'label="강이안&lt;br&gt;같은 반 친구"'));
  const { label, subtitle } = (await mergeDrawio(typed, now(document))).document.nodes["p:이안"];
  assert.deepEqual([label, subtitle], ["강이안", "같은 반 친구"].map((text, index) => (index ? text : undefined)));
  assert.equal((await mergeDrawio(change(file, "map-title", (xml) => xml.replace("3월 일", "3월 2일 복도")), now(document))).document.title, "3월 2일 복도");
});

test("what the case learnt after the file was saved stays", async () => {
  const document = start(), file = await save(document), later = structuredClone(document);
  later.nodes["p:서하"].label = "윤서하(3반)";
  later.edges.r1 = { label: "말리려 했어요", color: "teal" };
  const known = { ...graph, nodes: [...graph.nodes, person("p:도윤", "한도윤")] } as RelationshipMap;
  later.nodes["p:도윤"] = { x: 760, y: 60 };
  const { document: merged } = await mergeDrawio(change(file, cell("card", "p:서하"), (xml) => slide(xml, 100, 0)), now(later, known));
  assert.deepEqual([merged.nodes["p:서하"].label, merged.nodes["p:서하"].x, merged.edges.r1], ["윤서하(3반)", 700, { label: "말리려 했어요", color: "teal" }]);
  // A card the file does not know gives way to the drawing.
  const board = composeBoard(known, merged).nodes, newer = board.find((node) => node.id === "p:도윤")!;
  assert.ok(board.every((node) => node === newer || Math.abs(node.x - newer.x) >= 180 || Math.abs(node.y - newer.y) >= 100));
});

test("a line bent by hand stays bent, and one whose card only moved is drawn anew", async () => {
  const document = start(), file = await save(document), id = cell("line", "r1");
  const [page] = await readDrawio(file), [dx, dy] = readNote(page)!.at;
  const bend = (xml: string) => xml.replace(/<mxGeometry relative="1" as="geometry"(?:\/>|>.*?<\/mxGeometry>)/, `<mxGeometry relative="1" as="geometry"><Array as="points"><mxPoint x="${900 + dx}" y="${400 + dy}"/><mxPoint x="${900 + dx}" y="${10 + dy}"/></Array></mxGeometry>`);
  const { document: bent, changes } = await mergeDrawio(change(file, id, bend), now(document));
  assert.deepEqual([bent.edges.r1, changes.bent], [{ points: [{ x: 900, y: 400 }, { x: 900, y: 10 }] }, 1]);
  const route = now(bent).routes.find((one) => one.id === "r1")!;
  assert.ok(route.points.some((p) => p.x === 900 && p.y === 400) && route.points.some((p) => p.x === 900 && p.y === 10));
  const straight = await mergeDrawio(change(file, id, (xml) => xml.replace("edgeStyle=orthogonalEdgeStyle", "edgeStyle=none")), now(document));
  assert.equal(straight.document.edges.r1.route, "straight");
  const moved = await mergeDrawio(change(file, cell("card", "p:이안"), (xml) => slide(xml, 300, 0)), now(document));
  assert.deepEqual(moved.document.edges, {});
});

test("a caption can be moved and reworded, each statement in it for itself", async () => {
  const document = start(), file = await save(document), { routes } = now(document), text = cell("text", "r0"), route = routes.find((one) => one.id === "r0")!;
  const moved = await mergeDrawio(change(file, text, (xml) => xml.replace(/<mxPoint x="([^"]*)" y="([^"]*)" as="offset"/, (_, x, y) => `<mxPoint x="${Number(x) + 40}" y="${Number(y) - 70}" as="offset"`)), now(document));
  assert.deepEqual([moved.document.edges.r0.labelX! - route.label.x, moved.document.edges.r0.labelY! - route.label.y].map(Math.round), [40, -70]);
  const reworded = await mergeDrawio(change(file, text, (xml) => xml.replace("욕했어요", "욕을 했어요").replace("30만 원", "50만 원")), now(document));
  assert.deepEqual(reworded.document.edges, { r2: { label: "욕을 했어요", detail: "50만 원" } });
  // How a statement was made, written under it, comes from the record; only what stands before it is a detail.
  const noted = await mergeDrawio(change(file, cell("text", "r1"), (xml) => xml.replace(TOLD_AS.denied, "종례 뒤 · " + TOLD_AS.denied)), now(document));
  assert.deepEqual(noted.document.edges, { r1: { detail: "종례 뒤" } });
});

test("colours and strokes follow the drawing", async () => {
  const document = start(), file = await save(document);
  const painted = change(change(change(file, cell("card", "p:서하"), (xml) => xml.replace("fillColor=#ffffff", "fillColor=#f8cecc").replace(/strokeColor=#\w+/, "strokeColor=#b85450")),
    cell("line", "r1"), (xml) => xml.replace(/strokeColor=#\w+/, "strokeColor=#6c8ebf").replace("dashed=1;", "")), cell("frame", "group:곁"), (xml) => xml.replace(/;fillColor=#\w+/, ";fillColor=#d5e8d4"));
  const { document: merged, changes } = await mergeDrawio(painted, now(document));
  assert.deepEqual([merged.nodes["p:서하"].color, merged.edges.r1, merged.groups[0].color], ["rose", { color: "blue" }, "mint"]);
  // A solid line would say that the statement was checked: that is not for a drawing to say.
  assert.equal(changes.strokes, 1);
  assert.match(drawioNotice(changes), /원문을 확인했는지/);
  for (const color of diagramColors) assert.deepEqual([boardPalette[color].fill, boardPalette[color].stroke, lineInk[color]].map(nearestColour), [color, color, color]);
  assert.deepEqual(["#dae8fc", "#d5e8d4", "#ffe6cc", "#fff2cc", "#f8cecc", "#e1d5e7", "#f5f5f5", "#ffffff", "none", "default", "light-dark(#dae8fc, #1d293b)", "rgb(204, 0, 0)"].map(nearestColour),
    ["blue", "mint", "orange", "amber", "rose", "violet", "slate", undefined, undefined, undefined, "blue", "rose"]);
});

test("new shapes and lines come in as drawn by hand", async () => {
  const document = start(), file = await save(document), me = cell("card", "p:나");
  const added = draw(file, shape("n1", "김 팀장", "rounded=0;whiteSpace=wrap;html=1;", 1000, 80) + shape("n2", "3월 2일 진단서", "shape=note;html=1;fillColor=#ffe6cc;strokeColor=#d79b00;", 1000, 400) + shape("n3", "", "ellipse;html=1;", 1400, 80) +
    line("l1", "n1", me, "", "edgeStyle=orthogonalEdgeStyle;startArrow=classic;endArrow=none;strokeColor=#b85450;") + shape("t1", "야단쳤어요", "edgeLabel;html=1;", 0, 0, 0, 0, "l1").replace(' as="geometry"', ' relative="1" as="geometry"') + line("l2", me, "n2", "증거", "endArrow=none;dashed=1;html=1;") + line("l3", me, "없음"));
  const { document: merged, changes } = await mergeDrawio(added, now(document));
  assert.ok(diagramSchema.safeParse(merged).success);
  const [boss, paper] = merged.manualNodes.slice(1);
  assert.deepEqual([boss.label, boss.kind, paper.label, paper.kind, merged.nodes[paper.id].color], ["김 팀장", "person", "3월 2일 진단서", "note", "orange"]);
  // An arrowhead at the start alone: the line runs the other way.
  const [, scolded, proof] = merged.manualEdges;
  assert.deepEqual([scolded.source, scolded.target, scolded.label, scolded.directed, merged.edges[scolded.id].color], ["p:나", boss.id, "야단쳤어요", true, "rose"]);
  assert.deepEqual([proof.target, proof.label, proof.directed, merged.edges[proof.id].route], [paper.id, "증거", false, "straight"]);
  assert.equal(drawioNotice(changes), "draw.io 파일을 반영했어요. 카드 2장과 선 2개를 새로 넣었어요. 옮길 수 없는 도형이나 선 2개는 가져오지 않았어요.");
  // Smaller shapes become cards of the map's size, which lie clear of the others.
  const crowded = await mergeDrawio(draw(file, shape("n1", "박지후", "html=1;", 120, 90) + shape("n2", "최유나", "html=1;", 250, 90)), now(document));
  const at = composeBoard(graph, crowded.document).nodes;
  for (const a of at) for (const b of at) assert.ok(a === b || Math.abs(a.x - b.x) >= 180 || Math.abs(a.y - b.y) >= 100, a.label + b.label);
});

test("a card copied in draw.io is a card of the same kind", async () => {
  const document = start(), file = await save(document), [, copied] = /(<(?:mxCell|object)[^>]* id="card-[^"]*"[^>]*style="[^"]*eumlogCard=note.*?<\/mxCell>)/.exec(file) ?? [];
  const { document: merged } = await mergeDrawio(draw(file, copied.replace(/ id="[^"]*"/, ' id="copy-1"').replace(/parent="[^"]*"/, 'parent="1"')), now(document));
  assert.deepEqual([merged.manualNodes[1].label, merged.manualNodes[1].kind], ["담임에게 알린 날", "note"]);
});

test("what is gone from the file is hidden when a record has it, and removed when a hand drew it", async () => {
  const document = start(), file = await save(document);
  // draw.io deletes the lines of a card with it.
  const fewer = await mergeDrawio(without(file, cell("card", "p:이안"), cell("line", "r1"), cell("text", "r1"), cell("card", "manual:비고"), cell("line", "manual:줄"), cell("text", "manual:줄")), now(document));
  assert.deepEqual([fewer.document.nodes["p:이안"].hidden, fewer.document.edges, fewer.document.manualNodes, fewer.document.manualEdges], [true, {}, [], []]);
  assert.equal(drawioNotice(fewer.changes), "draw.io 파일을 반영했어요. 파일에서 지운 기록 요소 1개는 숨겼어요. ‘정렬·버전’에서 다시 표시할 수 있어요. 직접 그린 요소 1개를 지웠어요.");
  const unlined = await mergeDrawio(without(file, cell("line", "r0"), cell("text", "r0")), now(document));
  assert.deepEqual(unlined.document.edges, { r0: { hidden: true }, r2: { hidden: true } });
  // Without the app's note nothing says that a card was ever there.
  const bare = without(file, cell("card", "p:이안"), cell("line", "r1"), cell("text", "r1")).replace(/ eumlog="[^"]*"/, "");
  assert.equal((await mergeDrawio(bare, now(document))).document.nodes["p:이안"].hidden, undefined);
});

test("a statement keeps the two it is about; a line drawn by hand can be tied anew", async () => {
  const document = start(), file = await save(document), to = (id: string) => (xml: string) => xml.replace(/ target="[^"]*"/, ` target="${cell("card", id)}"`);
  const kept = await mergeDrawio(change(file, cell("line", "r1"), to("p:나")), now(document));
  assert.deepEqual([kept.document.edges, kept.changes.kept], [{}, 1]);
  const tied = await mergeDrawio(change(file, cell("line", "manual:줄"), to("p:이안")), now(document));
  assert.equal(tied.document.manualEdges[0].target, "p:이안");
});

test("frames can be renamed, filled, drawn and taken away", async () => {
  const document = start(), file = await save(document), [page] = await readDrawio(file), [dx, dy] = readNote(page)!.at;
  const renamed = await mergeDrawio(change(file, cell("frame", "group:곁"), (xml) => xml.replace("학교", "학교에서")), now(document));
  assert.equal(renamed.document.groups[0].label, "학교에서");
  // draw.io writes a card that was dropped into a frame from the frame's corner.
  const dropped = change(file, cell("card", "p:이안"), (xml) => xml.replace(/parent="1"/, `parent="${cell("frame", "group:곁")}"`).replace(/<mxGeometry x="[^"]*" y="[^"]*"/, '<mxGeometry x="10" y="70"'));
  assert.equal((await mergeDrawio(dropped, now(document))).document.nodes["p:이안"].groupId, "group:곁");
  const lifted = change(file, cell("card", "manual:비고"), (xml) => xml.replace(/parent="[^"]*"/, 'parent="1"'));
  assert.equal((await mergeDrawio(lifted, now(document))).document.nodes["manual:비고"].groupId, null);
  const drawn = await mergeDrawio(change(draw(file, shape("box", "우리 반", "swimlane;html=1;startSize=30;", 480 + dx, -120 + dy, 300, 300)), cell("card", "p:서하"), (xml) => xml.replace('parent="1"', 'parent="box"').replace(/<mxGeometry x="[^"]*" y="[^"]*"/, '<mxGeometry x="30" y="80"')), now(document));
  assert.deepEqual([drawn.document.groups[1].label, drawn.document.nodes["p:서하"].groupId], ["우리 반", drawn.document.groups[1].id]);
  // A rectangle laid behind cards is a frame round them, though draw.io does not tie them to it.
  const behind = await mergeDrawio(draw(file, shape("box", "우리 반", "rounded=1;html=1;fillColor=#d5e8d4;strokeColor=#82b366;", 480 + dx, -120 + dy, 300, 700)), now(document)), group = behind.document.groups[1];
  assert.deepEqual([group.label, group.color, behind.document.nodes["p:서하"].groupId, behind.document.nodes["p:이안"].groupId, behind.document.nodes["p:나"].groupId], ["우리 반", "mint", group.id, group.id, undefined]);
  const freed = await mergeDrawio(without(change(file, cell("card", "manual:비고"), (xml) => xml.replace(/parent="[^"]*"/, 'parent="1"')), cell("frame", "group:곁")), now(document));
  assert.deepEqual([freed.document.groups, freed.document.nodes["manual:비고"].groupId], [[], null]);
});

test("a drawing from elsewhere is put beside the map, one of another case is refused", async () => {
  const document = start(), model = (cells: string) => `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`;
  const drawing = model(shape("a", "정다온", "html=1;", 40, 40) + shape("b", "한빛상사", "html=1;", 240, 40) + shape("c", "계약서", "shape=document;html=1;", 140, 160) + line("d", "a", "b", "계약함") + line("e", "b", "c"));
  const { document: merged, changes } = await mergeDrawio(`<mxfile><diagram name="1">${drawing}</diagram></mxfile>`, now(document));
  assert.deepEqual([changes.cards, changes.lines, changes.hidden], [3, 2, 0]);
  assert.deepEqual(merged.manualNodes.slice(1).map((node) => [node.label, node.kind]), [["정다온", "person"], ["한빛상사", "organization"], ["계약서", "note"]]);
  const at = composeBoard(graph, merged).nodes, [mine, theirs] = [at.slice(0, 4), at.slice(4)];
  assert.ok(Math.min(...theirs.map((node) => node.x)) - 90 > Math.max(...mine.map((node) => node.x)) + 90);
  for (const a of theirs) for (const b of theirs) assert.ok(a === b || Math.abs(a.x - b.x) >= 180 || Math.abs(a.y - b.y) >= 110);
  // A map with nothing on it yet takes the drawing as it lies.
  const none = { nodes: [], edges: [], totalRelations: 0, shownRelations: 0 } as unknown as RelationshipMap, first = await mergeDrawio(drawing, now(emptyDiagram(), none));
  assert.deepEqual([first.document.manualNodes.length, first.document.manualEdges.length], [3, 2]);
  assert.ok(diagramSchema.safeParse(first.document).success && composeBoard(none, first.document).nodes.every((node) => Math.abs(node.x) < 700 && Math.abs(node.y) < 700));
  await assert.rejects(mergeDrawio(await drawioFile({ ...now(document), caseId: "다른 사건", pictures: new Map() }), now(document)), /이 사건의 관계도에서 저장한 파일이 아니에요/);
  await assert.rejects(mergeDrawio(model(""), now(document)), /그려진 내용이 없어요/);
});

test("packed pages and drawings kept in a picture are read, anything else is refused", async () => {
  const model = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${shape("a", "가&lt;br&gt;나", "html=1;", 10, 20)}</root></mxGraphModel>`;
  const bytes = new Uint8Array(await new Response(new Blob([encodeURIComponent(model)]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()), packed = btoa(String.fromCharCode(...bytes));
  for (const file of [`<mxfile><diagram>${packed}</diagram></mxfile>`, `<?xml version="1.0"?><!-- 저장 --><svg content="${model.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;")}"><g/></svg>`]) {
    const [page] = await readDrawio(file);
    assert.deepEqual(page.cells.find((one) => one.id === "a")!.rows.map((row) => row.text), ["가", "나"]);
  }
  for (const file of ["PNG", "<svg><g/></svg>", "<html></html>", "<mxfile><diagram>", "<mxfile><diagram>!!</diagram></mxfile>", "<mxfile></mxfile>"]) await assert.rejects(readDrawio(file), /draw\.io/);
  // An entity of the file's own making stands as it is written, however often it is used.
  const [page] = await readDrawio(`<!DOCTYPE mxGraphModel [<!ENTITY a "aaaaaaaaaa">]>${model.replace("가&lt;br&gt;나", "&a;&a;")}`);
  assert.equal(page.cells.at(-1)!.rows[0].text, "&a;&a;");
});

test("a label is read line by line, without its markup", () => {
  assert.deepEqual(labelRows("<b>이름</b><br><font style=\"font-size: 12px\">설명 &amp; 더</font><div>다음</div><script>x()</script>", true), [{ text: "이름", small: false }, { text: "설명 & 더", small: true }, { text: "다음", small: false }]);
  assert.deepEqual(labelRows("가나다\u200b<br>라마 바사\u200b\u200b<br>아자", true), [{ text: "가나다라마 바사 아자", small: false }]);
  assert.deepEqual(labelRows("가 < 나\n다", false).map((row) => row.text), ["가 < 나", "다"]);
  assert.equal(carriedOver("그날 복도에 있…", "그때 복도에 있…", "그날 복도에 있었던 친구"), "그때 복도에 있었던 친구");
  assert.equal(carriedOver("그날 복도에 있…", "새 설명", "그날 복도에 있었던 친구"), "새 설명");
});

test("a new card is a person, an organization or an account by what it says", () => {
  assert.deepEqual(["나", "정다온", "김 팀장", "엄마", "담임 선생님", "한빛상사", "주식회사 한빛", "중앙경찰서", "계약서", "송금 내역", "3월 2일 복도에서 밀침"].map(kindOfCard),
    ["person", "person", "person", "person", "person", "organization", "organization", "organization", "note", "note", "note"]);
});
