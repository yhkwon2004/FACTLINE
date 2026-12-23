import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectText } from "../ai/inspect";
import type { Inspection } from "../../infrastructure/ai/local-worker";
import { indexCase, settleDiagrams } from "./CaseIndex";
import { confirmCandidate, newCase, type DeviceCase } from "./DeviceWorkspaceState";
import { confirmedSentences, sentenceNames, sentenceOf } from "./Sentences";

const rows = (...quotes: string[]) => quotes.map((quote, index) => ({ id: String(index), quote }));
const read = (text: string) => inspectText(text, { referenceDate: "2026-12-07" }) as Inspection;
function caseOf(text: string): DeviceCase {
  const item = newCase("시험");
  item.evidence.push({ id: "memo", name: "메모.txt", type: "text/plain", hash: "h", size: 1, text, date: "2026-12-07", createdAt: "2026-12-07T00:00:00.000Z", analysis: read(text) });
  return item;
}

test("a sentence has the same name wherever it stands, and one told twice has two", () => {
  const before = rows("돈을 보냈어요.", "문을 닫았어요."), after = rows("먼저 전화했어요.", "돈을  보냈어요.", "문을 닫았어요.", "돈을 보냈어요.");
  const [first, then] = [sentenceNames(before), sentenceNames(after)];
  assert.equal(first(before[0]), then(after[1]));
  assert.equal(first(before[1]), then(after[2]));
  assert.equal(then(after[3]), then(after[1]) + "~1");
  assert.ok(!first(before[0]).includes("돈"));
});

test("what was confirmed is found by its words when the sentences are numbered anew", () => {
  const confirmed = [{ candidateId: "0", quote: "돈을 보냈어요." }, { candidateId: "2", quote: "돈을 보냈어요." }, { candidateId: "legacy:7", quote: "문을 닫았어요." }, { candidateId: "1", quote: "지운 문장이에요." }];
  const now = rows("새로 쓴 문장이에요.", "돈을 보냈어요.", "문을 닫았어요.", "돈을 보냈어요.");
  assert.deepEqual([...confirmedSentences(confirmed, now)].sort().map(([id, one]) => [id, one.candidateId]), [["1", "0"], ["2", "legacy:7"], ["3", "2"]]);
  assert.equal(sentenceOf(now, confirmed[0])?.id, "1");
  assert.equal(sentenceOf(now, confirmed[3]), undefined);
});

test("a sentence written above does not take the place of one that was confirmed", () => {
  const item = caseOf("민수가 저를 밀었어요. 엄마가 저를 병원에 데려갔어요."), [pushed] = item.evidence[0].analysis!.candidates;
  confirmCandidate(item, "memo", pushed);
  const edited = "지훈이가 민수를 불렀어요. " + item.evidence[0].text;
  Object.assign(item.evidence[0], { text: edited, analysis: read(edited) });
  const reviewed = () => indexCase(item).rows.filter((row) => row.reviewedId).map((row) => row.quote);
  assert.deepEqual(reviewed(), [pushed.quote]);
  // The new first sentence goes by the number of the confirmed one, and can still be confirmed.
  confirmCandidate(item, "memo", item.evidence[0].analysis!.candidates[0]);
  confirmCandidate(item, "memo", item.evidence[0].analysis!.candidates[1]);
  assert.equal(item.events.length, 2);
  assert.deepEqual(reviewed().sort(), ["지훈이가 민수를 불렀어요.", pushed.quote].sort());
});

test("a vault opened with a map of numbered statements has it fitted before the record is read anew", () => {
  const item = caseOf("민수가 저를 밀었어요. 엄마가 저를 병원에 데려갔어요.");
  item.diagram.document.edges = { "memo:r0": { label: "계단에서 밀침" } };
  const { cases: [settled] } = settleDiagrams({ version: 1, cases: [item] });
  const text = "지훈이가 민수를 불렀어요. " + settled.evidence[0].text, edited = { ...settled, evidence: [{ ...settled.evidence[0], text, analysis: read(text) }] };
  const { graph } = indexCase(edited), named = graph.edges.filter(({ id }) => edited.diagram.document.edges[id]).map((edge) => edge.quote);
  assert.deepEqual(named, ["민수가 저를 밀었어요."]);
  // Nothing to fit: the state is the one that was read.
  const state = { version: 1 as const, cases: [settled] };
  assert.equal(settleDiagrams(state), state);
});

test("an event keeps what an earlier version of its record read of it, by whatever number that version had it", () => {
  const item = caseOf("민수가 저를 밀었어요."), [file] = item.evidence;
  confirmCandidate(item, "memo", file.analysis!.candidates[0]);
  // Then a sentence was put before it, and later the confirmed one was taken out.
  const longer = "아침에 비가 왔어요. " + file.text;
  file.versions = [{ text: longer, analysis: read(longer), createdAt: file.createdAt }];
  Object.assign(file, { text: "아침에 비가 왔어요.", analysis: read("아침에 비가 왔어요.") });
  const row = indexCase(item).rows.find((one) => one.reviewedId)!;
  assert.deepEqual([row.previousVersion, row.quote, row.relations.length], [true, "민수가 저를 밀었어요.", 1]);
});
