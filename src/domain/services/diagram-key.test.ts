import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectText } from "../ai/inspect";
import { indexCase } from "./CaseIndex";
import { confirmCandidate, newCase, type DeviceCase } from "./DeviceWorkspaceState";
import { mapSheet, paperOf } from "./DiagramKey";
import { captionBox, moreText } from "./DiagramRouting";

/** A case of records in the user's own words. */
function caseOf(...texts: string[]): DeviceCase {
  const item = newCase("합성 사건");
  item.evidence = texts.map((text, i) => ({
    id: "e" + i, name: "기록 " + (i + 1), text, date: "2026-12-07", hash: "", size: 0, type: "text/plain", origin: "chat", createdAt: "2026-12-07T09:00:00Z",
    analysis: inspectText(text, { referenceDate: "2026-12-07", own: true }),
  }) as DeviceCase["evidence"][number]);
  return item;
}
const sheetOf = (item: DeviceCase) => mapSheet(indexCase(item), item.diagram.document)!;

test("every sentence with a line has one number, in the order things happened, and its lines carry it", () => {
  const item = caseOf("민수가 저한테 욕을 했어요. 2026년 5월 2일에 지훈이가 저를 밀었어요.", "2026년 3월 1일에 민수가 저를 때렸고 지훈이는 저한테 사과했어요.");
  const { key, routes } = sheetOf(item);
  assert.deepEqual(key.map((row) => [row.number, row.quote.slice(0, 10), row.when, row.record]), [
    [1, "2026년 3월 1", "2026. 3. 1.", "기록 2"], [2, "2026년 5월 2", "2026. 5. 2.", "기록 1"], [3, "민수가 저한테 욕을", "시점 미상", "기록 1"],
  ]);
  assert.deepEqual(key.map((row) => row.people), [["민수 → 나", "지훈 → 나"], ["지훈 → 나"], ["민수 → 나"]]);
  // One sentence tells of two things: both have its number.
  assert.equal(key[0].edges.length, 2);
  const written = routes.flatMap((route) => route.caption.rows.map(({ edge }) => [edge.quote.slice(0, 10), edge.number]));
  assert.deepEqual(written.sort(), [["2026년 3월 1", 1], ["2026년 3월 1", 1], ["2026년 5월 2", 2], ["민수가 저한테 욕을", 3]].sort());
});

test("a number takes the room it needs, and a map without a list has none", () => {
  const item = caseOf("민수가 저를 밀었어요."), { graph } = indexCase(item), [numbered] = sheetOf(item).routes;
  const plain = { ...numbered, edges: numbered.edges.map((edge) => ({ ...edge, number: undefined })) };
  assert.equal(numbered.caption.tab, 20);
  assert.equal(captionBox(numbered).right - captionBox(numbered).left, numbered.caption.width);
  assert.equal(moreText(plain.edges, 0), "외 1건");
  assert.equal(graph.edges.length, 1);
});

test("what the user confirmed says so, and what they hid or drew by hand has no number", () => {
  const item = caseOf("민수가 저를 밀었어요. 지훈이가 저한테 사과했어요."), [first] = item.evidence[0].analysis!.candidates;
  confirmCandidate(item, "e0", first);
  const { graph } = indexCase(item), apology = graph.edges.find((edge) => edge.quote.startsWith("지훈이가"))!, push = graph.edges.find((edge) => edge.quote.startsWith("민수가"))!;
  item.diagram.document.edges[apology.id] = { hidden: true };
  item.diagram.document.manualEdges.push({ id: "manual-1", source: push.source, target: apology.source, label: "친구 사이", directed: false });
  const { key, routes, facts } = sheetOf(item);
  assert.deepEqual(key.map((row) => [row.number, row.quote, row.reviewedId]), [[1, "민수가 저를 밀었어요.", item.events[0].id]]);
  assert.deepEqual(routes.flatMap((route) => route.edges).filter((edge) => edge.manual).map((edge) => edge.number), [undefined]);
  assert.ok(facts.includes("숨긴 진술 1개"));
});

test("a confirmed sentence in which no tie is read any more keeps its line and its number", () => {
  const item = caseOf("민수가 저를 밀었어요."), [first] = item.evidence[0].analysis!.candidates;
  confirmCandidate(item, "e0", first);
  item.evidence[0].analysis = { ...item.evidence[0].analysis!, relations: [] };
  const { key, routes } = sheetOf(item);
  assert.deepEqual(key.map((row) => [row.number, row.quote, row.people, row.reviewedId]), [[1, "민수가 저를 밀었어요.", ["민수"], item.events[0].id]]);
  assert.deepEqual(routes.flatMap((route) => route.edges.map((edge) => [edge.id, edge.number])), [["approved:" + item.events[0].id, 1]]);
});

test("the last row of a long list says which numbers it stands for", () => {
  const edges = [1, 2, 3, 4, 7, 8, 9, 12, 12].map((number) => ({ number })) as Parameters<typeof moreText>[0];
  assert.equal(moreText(edges, 4), "외 5건 · 7~9, 12");
  assert.equal(moreText(edges, 6), "외 3건 · 9, 12");
  assert.equal(moreText(edges.map(() => ({})) as typeof edges, 4), "외 5건");
});

test("a wide map lies on its side, a high or a small one does not", () => {
  const papers = [{ width: 1300, height: 700 }, { width: 900, height: 1300 }, { width: 600, height: 300 }, { width: 1400, height: 1350 }].map(paperOf);
  assert.deepEqual(papers.map(({ flat, scale }) => [flat, scale.toFixed(2)]), [[true, "0.79"], [false, "0.68"], [false, "1.00"], [false, "0.50"]]);
});

test("a case without people has no map to print", () => {
  assert.equal(mapSheet(indexCase(caseOf("비가 왔어요.")), newCase("x").diagram.document), null);
});
