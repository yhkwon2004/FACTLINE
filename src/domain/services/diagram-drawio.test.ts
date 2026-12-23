import assert from "node:assert/strict";
import { test } from "node:test";
import { diagramColors, diagramSchema, emptyDiagram, rememberingGone, type DiagramDocument } from "./DiagramDocument";
import { DRAWIO_FACTS, drawioFile, drawioTags, readNote } from "./DiagramDrawio";
import { drawioNotice, mergeDrawio } from "./DiagramDrawioMerge";
import { labelRows, readDrawio } from "./DiagramDrawioRead";
import { carriedOver, kindOfCard, nearestColour } from "./DiagramDrawioShapes";
import { boardPalette, composeBoard, lineInk } from "./DiagramLayout";
import { boardRoutes } from "./DiagramRouting";
import type { RelationshipMap } from "./RelationshipGraph";
import { TOLD_AS } from "../ai/labels";

const CASE = "6b1c0a52-7a0e-4f5e-9d53-0f5a1f0a9b11";
const person = (id: string, label: string, more = {}) => ({ id, label, kind: "person" as const, evidenceIds: ["file:one"], ...more });
const statement = (id: string, source: string, target: string, action: string, more = {}) => ({
  id, source, target, action, kind: "other", amount: null, polarity: "reported" as const, directed: true, confirmed: false,
  quote: `${action}라고 적힌 원문`, evidenceId: "file:one", candidateId: id, score: 0.9, ...more,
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
  for (const secret of ["적힌 원문", "강이안", CASE, "p:서하", "manual:비고", "group:곁", "file:one"]) assert.ok(!file.includes(secret), secret);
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

test("a file read again adds only what is new in it, and what was changed in the app since stays", async () => {
  const start1 = start(), file = await save(start1), me = cell("card", "p:나"), [page] = await readDrawio(file), [dx, dy] = readNote(page)!.at;
  const first = draw(change(file, cell("card", "p:이안"), (xml) => slide(xml, 60, 0)), shape("n1", "오지후", "html=1;fillColor=#d5e8d4;", 1000, 80) + line("l1", "n1", me, "지켜봄") + shape("box", "같은 반", "swimlane;html=1;startSize=30;", 900 + dx, 500 + dy, 320, 280));
  const once = await mergeDrawio(first, now(start1)), [, boss] = once.document.manualNodes, [, seen] = once.document.manualEdges, [, box] = once.document.groups;
  assert.deepEqual([once.changes.cards, once.changes.lines, once.changes.frames, boss.label, seen.label, box.label], [1, 1, 1, "오지후", "지켜봄", "같은 반"]);
  // The same file: nothing. Another change in it: that one alone, though the file still shows what was read before.
  const again = await mergeDrawio(first, now(once.document));
  assert.equal(drawioNotice(again.changes), "파일에서 바뀐 내용이 없어요.");
  assert.equal(again.document, once.document);
  const here = structuredClone(once.document);
  here.nodes[boss.id] = { ...here.nodes[boss.id], label: "오지후(3반)", x: -500, y: 700 };
  here.nodes["p:이안"].x = 40;
  here.edges[seen.id] = { ...here.edges[seen.id], label: "멀리서 지켜봄", color: "teal" };
  const second = change(change(first, cell("card", "p:서하"), (xml) => slide(xml, 0, -90)), "n1", (xml) => xml.replace("#d5e8d4", "#f8cecc"));
  const twice = await mergeDrawio(second, now(here));
  assert.equal(drawioNotice(twice.changes), "draw.io 파일을 반영했어요. 자리 1곳과 색·선 종류 1곳을 바꾸었어요.");
  assert.deepEqual([twice.document.manualNodes.length, twice.document.manualEdges.length, twice.document.groups.length], [2, 2, 2]);
  assert.deepEqual(twice.document.nodes[boss.id], { ...here.nodes[boss.id], color: "rose" });
  assert.deepEqual([twice.document.nodes["p:이안"].x, twice.document.nodes["p:서하"].y, twice.document.edges[seen.id].label], [40, -90, "멀리서 지켜봄"]);
  // Its words, its ends and its place, each for itself.
  const third = change(change(second, "n1", (xml) => slide(xml.replace("오지후", "오지후 선배"), 200, 0)), "l1", (xml) => xml.replace("지켜봄", "말리지 않음").replace(`target="${me}"`, `target="${cell("card", "p:서하")}"`));
  const thrice = await mergeDrawio(third, now(twice.document));
  assert.deepEqual([thrice.document.nodes[boss.id].label, thrice.document.edges[seen.id].label, thrice.document.manualEdges[1].target], ["오지후 선배", "말리지 않음", "p:서하"]);
  assert.equal(thrice.document.nodes[boss.id].x - once.document.nodes[boss.id].x, 200);
  // Taken off here it stays off; taken out of the file it goes; put back there it comes again.
  const dropped = rememberingGone(thrice.document, { ...thrice.document, manualNodes: thrice.document.manualNodes.slice(0, 1), manualEdges: thrice.document.manualEdges.slice(0, 1) });
  assert.deepEqual((await mergeDrawio(third, now(dropped))).document.manualNodes.map((node) => node.label), ["담임에게 알린 날"]);
  const cut = await mergeDrawio(without(third, "n1", "l1"), now(thrice.document));
  assert.deepEqual([cut.changes.removed, cut.document.manualNodes.length, cut.document.manualEdges.length], [1, 1, 1]);
  assert.deepEqual((await mergeDrawio(third, now(cut.document))).changes.cards, 1);
});

test("a drawing from elsewhere is known again, one made from the same template is another", async () => {
  const model = (cells: string, id = "tpl") => `<mxfile><diagram id="${id}" name="1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel></diagram></mxfile>`;
  const cells = (one: string, other: string, x = 40) => shape("2", one, "html=1;", x, 40) + shape("3", other, "html=1;", 240, 40) + line("4", "2", "3", "빌려줌"), document = start();
  const once = await mergeDrawio(model(cells("민다경", "서준오")), now(document)), [, a, b] = once.document.manualNodes;
  assert.deepEqual([once.changes.cards, once.changes.lines, once.changes.moved], [2, 1, 0]);
  assert.equal((await mergeDrawio(model(cells("민다경", "서준오")), now(once.document))).document, once.document);
  // Moved in the drawing by 30, it moves by as much as the drawing was spread.
  const moved = await mergeDrawio(model(cells("민다경", "서준오", 10)), now(once.document)), spread = (once.document.nodes[b.id].x - once.document.nodes[a.id].x) / 200;
  assert.deepEqual([moved.changes.moved, moved.changes.cards, Math.round(moved.document.nodes[a.id].x - once.document.nodes[a.id].x)], [1, 0, Math.round(-30 * spread)]);
  const other = await mergeDrawio(model(cells("한빛나", "도윤재")), now(once.document));
  assert.deepEqual([other.changes.cards, other.document.manualNodes.length, other.document.drawings!.length], [2, 5, 2]);
  assert.equal((await mergeDrawio(model(cells("민다경", "서준오")), now(other.document))).document, other.document);
  // With all of it taken off the map it comes in anew.
  const bare = { ...once.document, manualNodes: document.manualNodes, manualEdges: document.manualEdges };
  assert.equal((await mergeDrawio(model(cells("민다경", "서준오")), now(bare))).changes.cards, 2);
  // Another page of the file is not passed over in silence.
  const paged = await mergeDrawio(model(cells("민다경", "서준오")).replace("</mxfile>", model(shape("9", "둘째 쪽", "html=1;", 0, 0), "p2").slice("<mxfile>".length)), now(document));
  assert.match(drawioNotice(paged.changes), /다른 페이지 1쪽은 가져오지 않았어요\.$/);
});

test("what was typed on a line is kept: as its words, or added to what the record says", async () => {
  const document = start(), file = await save(document), typed = (id: string, value: string, parent: string) => shape(id, value, "edgeLabel;html=1;", 0, 0, 0, 0, parent).replace(' as="geometry"', ' relative="1" as="geometry"');
  const noted = draw(file, typed("t1", "3월 4일 밤", cell("line", "r1")) + typed("t2", "이틀 뒤에", cell("line", "manual:줄")));
  const once = await mergeDrawio(noted, now(document));
  assert.deepEqual([once.document.edges, once.changes.texts], [{ r1: { detail: "3월 4일 밤" }, "manual:줄": { detail: "이틀 뒤에" } }, 2]);
  assert.equal((await mergeDrawio(noted, now(once.document))).document, once.document);
  // Corrected there, it takes the place of what stood here for it.
  const later = structuredClone(once.document);
  later.edges.r1.detail = "2층 복도 · 3월 4일 밤";
  assert.equal((await mergeDrawio(change(noted, "t1", (xml) => xml.replace("4일", "5일")), now(later))).document.edges.r1.detail, "2층 복도 · 3월 5일 밤");
  // Without its caption, what is typed on the line is the caption.
  const bare = change(without(file, cell("text", "r1"), cell("text", "manual:줄")), cell("line", "r1"), (xml) => xml.replace('value=""', 'value="붙잡고 말렸어요"'));
  const own = await mergeDrawio(bare, now(document));
  assert.deepEqual([own.document.edges.r1.label, own.document.edges["manual:줄"].label], ["붙잡고 말렸어요", ""]);
  assert.equal((await mergeDrawio(bare, now(own.document))).document, own.document);
});

test("the rows of a caption are told apart by what they say, not by how many there are", async () => {
  const document = start(), file = await save(document), text = cell("text", "r0"), rows = (revise: (rows: string[]) => string[]) => change(file, text, (xml) => {
    const label = / value="([^"]*)"/.exec(xml)![1], parts = label.split(/(?=&lt;div style=&quot;line-height:20px)/);
    assert.equal(parts.length, 2);
    return xml.replace(label, revise(parts).join(""));
  });
  // One corrected and another added: the first is taken over, the second belongs to nobody.
  const more = await mergeDrawio(rows(([a, b]) => [a.replace("밀쳤어요", "세게 밀쳤어요"), b, b.replace("욕했어요", "사과했어요").replace("30만 원", "")]), now(document));
  assert.deepEqual([more.document.edges, more.changes.texts, more.changes.rows], [{ r0: { label: "세게 밀쳤어요" } }, 1, 1]);
  assert.match(drawioNotice(more.changes), /이어진 진술이 없는 글 1줄은 가져오지 않았어요/);
  // The first struck out and the second corrected.
  const fewer = await mergeDrawio(rows(([, b]) => [b.replace("욕했어요", "욕했어요, 여러 번")]), now(document));
  assert.deepEqual(fewer.document.edges, { r0: { hidden: true }, r2: { label: "욕했어요, 여러 번" } });
  assert.equal(fewer.changes.hidden, 1);
  // Shown again here, it is not hidden once more by the same file.
  const shown = { ...fewer.document, edges: { r2: fewer.document.edges.r2 } };
  assert.equal((await mergeDrawio(rows(([, b]) => [b.replace("욕했어요", "욕했어요, 여러 번")]), now(shown))).document, shown);
});

test("an older file does not undo what was arranged here since", async () => {
  const document = start(), file = await save(document), later = structuredClone(document);
  Object.assign(later.nodes["p:이안"], { x: 900, y: 420 });
  later.groups.push({ id: "group:새", label: "가족", x: 440, y: -140, width: 320, height: 260, color: "violet" });
  later.nodes["p:서하"].groupId = "group:새";
  later.nodes["manual:비고"].groupId = null;
  Object.assign(later.groups[0], { x: -200, width: 400 });
  assert.equal((await mergeDrawio(file, now(later))).document, later);
  // A card taken out of a frame there is not taken out of the one it lies in now.
  const lifted = await mergeDrawio(change(file, cell("card", "p:나"), (xml) => slide(xml, 0, -200)), now(later));
  assert.deepEqual(lifted.document.nodes["p:서하"].groupId, "group:새");
  // Put where another card stands by now, a card gives way.
  const crowded = await mergeDrawio(change(file, cell("card", "p:서하"), (xml) => slide(xml, 300, 410)), now(later)), [a, b] = ["p:서하", "p:이안"].map((id) => crowded.document.nodes[id]);
  assert.deepEqual([b.x, b.y], [900, 420]);
  assert.ok(Math.abs(a.x - b.x) >= 180 || Math.abs(a.y - b.y) >= 110);
});

test("what was drawn by hand and lost with an unsaved map comes back from its file", async () => {
  const document = start(), long = "담임 선생님께 처음 알린 날이고 그 자리에서 상담실로 옮겨 이야기한 기록입니다";
  document.nodes["manual:비고"] = { ...document.nodes["manual:비고"], label: long, color: "amber" };
  document.edges["manual:줄"] = { detail: "문자로" };
  const file = await save(document), lost: DiagramDocument = { ...emptyDiagram(), nodes: { "p:나": { x: 0, y: 0 } } };
  const { document: back, changes } = await mergeDrawio(file, now(lost)), [card] = back.manualNodes, [tie] = back.manualEdges, [frame] = back.groups;
  assert.deepEqual([card.label, card.kind, back.nodes[card.id].color, back.nodes[card.id].groupId], [long, "note", "amber", frame.id]);
  assert.deepEqual([tie.source, tie.target, tie.label, back.edges[tie.id].detail, frame.label, frame.color], ["p:나", card.id, "알림", "문자로", "학교", "blue"]);
  assert.match(drawioNotice(changes), /관계도에 없던 직접 그린 요소 3개를 파일에서 되살렸어요/);
  assert.equal((await mergeDrawio(file, now(back))).document, back);
  // Taken off on purpose, they stay off.
  const cleared = rememberingGone(document, { ...document, manualNodes: [], manualEdges: [], groups: [] });
  assert.deepEqual(cleared.dropped!.length, 3);
  const { document: still, changes: none } = await mergeDrawio(file, now(cleared));
  assert.deepEqual([still, none.revived, none.gone], [cleared, 0, 3]);
});

test("a person whose full name was learnt since is still the card of the file", async () => {
  const document = start(), file = await save(document), fuller = structuredClone(document);
  const map = { ...graph, nodes: graph.nodes.map((node) => (node.id === "p:서하" ? person("p:윤서하", "윤서하 학생", { aliases: ["p:서하"] }) : node)), edges: graph.edges.map((edge) => ({ ...edge, source: edge.source === "p:서하" ? "p:윤서하" : edge.source, target: edge.target === "p:서하" ? "p:윤서하" : edge.target })) } as unknown as RelationshipMap;
  fuller.nodes["p:윤서하"] = fuller.nodes["p:서하"];
  delete fuller.nodes["p:서하"];
  assert.equal((await mergeDrawio(file, now(fuller, map))).document, fuller);
  const { document: merged, changes } = await mergeDrawio(change(file, cell("card", "p:서하"), (xml) => slide(xml, 80, 0)), now(fuller, map));
  assert.deepEqual([merged.nodes["p:윤서하"].x, changes.gone, changes.kept, merged.manualNodes.length], [680, 0, 0, 1]);
});

test("a file with more in it than the map can remember is still read", async () => {
  const document = start(), file = await save(document), long = Array.from({ length: 260 }, (_, index) => `<mxPoint x="${index * 9}" y="${(index % 7) * 40}"/>`).join("");
  const wordy = change(file, cell("text", "r0"), (xml) => xml.replace(/ value="([^"]*)"/, (_, label) => ` value="${label}${Array.from({ length: 70 }, (_, index) => `&lt;div&gt;덧붙인 줄 ${index}&lt;/div&gt;`).join("")}"`));
  const full = draw(wordy, shape("n".repeat(300), "아주 긴 이름의 도형", "html=1;", 3e7, -4e7) + line("many", cell("card", "p:나"), cell("card", "manual:비고"), "길게", "edgeStyle=orthogonalEdgeStyle;", `<Array as="points">${long}</Array>`) + Array.from({ length: 700 }, (_, index) => shape("x" + index, "", "html=1;", index, 900)).join(""));
  const { document: read, changes } = await mergeDrawio(full, now(document));
  assert.deepEqual([changes.cards, changes.lines, changes.left], [1, 1, 700]);
  assert.ok(diagramSchema.safeParse(read).success);
});
