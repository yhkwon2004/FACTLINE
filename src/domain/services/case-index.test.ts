import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fictionalCase, type FictionalScenario } from "./DeviceWorkspaceState";
import { consultationRecord, indexCase, selectCaseRows } from "./CaseIndex";
import { anonymize, restoreInspection } from "./PrivateData";
import { arrangeDiagram, composeBoard } from "./DiagramLayout";
import { inspectText } from "../ai/inspect";

const demo: FictionalScenario = JSON.parse(
  readFileSync(
    new URL("../../../public/demo/scenario.json", import.meta.url),
    "utf8",
  ),
);

test("confirmed statements share a scene and retain only traceable audio offsets", () => {
  const sample = fictionalCase(demo);
  const [first, second] = sample.events;
  first.sceneId = second.sceneId = "scene1";
  first.basis = "직접 경험";
  const unconfirmed = sample.events.pop()!;
  const file = sample.evidence.find(f=>f.id===first.evidenceId)!;
  file.segments = [{start:2,end:7,text:file.text}];
  first.datetime = null;
  const arrow = indexCase(sample).graph.edges.find(v=>v.evidenceId===first.evidenceId && v.candidateId===first.candidateId)!;
  assert.equal(arrow.when,undefined);
  assert.deepEqual(arrow.audioRange,{start:2,end:7});
  const record = consultationRecord(indexCase(sample));
  assert.deepEqual(selectCaseRows(indexCase(sample),"","","scene1",false).map(r=>r.reviewedId).sort(),[first.id,second.id].sort());
  assert.equal(record.scenes.length, sample.events.length - 1);
  assert.deepEqual(record.timeline.find(e=>e.id===first.id)?.basis,"직접 경험");
  assert.deepEqual(record.sources.find(s=>s.recordId===first.id)?.audioRange, {start:2,end:7});
  assert.ok(!record.sources.some(s=>s.recordId===unconfirmed.id));
  for (const {at:[p,t,s],records} of record.cells) {
    assert.ok(record.people[p] && t in record.times && s in record.scenes);
    for (const id of records) assert.equal(record.scenes[s], sample.events.find(e=>e.id===id)?.sceneId ?? id);
  }
  file.text = "바꾼 문장 " + file.text;
  assert.equal(consultationRecord(indexCase(sample)).sources.find(s=>s.recordId===first.id)?.audioRange,null);
});

test("the public sample uses generated positions and labels derived from its six source statements", () => {
  const sample = fictionalCase(demo);
  const original = sample.diagram.document;
  assert.deepEqual(original.nodes, {});
  assert.deepEqual(original.edges, {});
  const {graph} = indexCase(sample);
  const arranged = arrangeDiagram(graph, original);
  const board = composeBoard(graph, arranged);
  assert.equal(board.nodes.length, graph.nodes.length);
  assert.deepEqual(board.edges.map(e => [e.id, e.quote]), graph.edges.map(e => [e.id, e.quote]));
  const transfer = board.edges.find(e => e.amount === "5만원");
  assert.match(transfer?.detail ?? "", /5만원/);
  assert.match(transfer?.detail ?? "", /11-17 10:20/);
  assert.ok(arranged.groups.length > 0);
  assert.deepEqual(original.nodes, {});
});

test("the three case axes return original, scoped statements in chronological order", () => {
  const sample = fictionalCase(demo),
    index = indexCase(sample);
  assert.equal(index.rows.length, 6);
  assert.equal(index.people.length, 4);
  assert.equal(index.graph.edges.length, 6);
  assert.equal(index.times.length, 6);
  assert.equal(index.cells.length, 12);
  for (const row of index.rows) {
    assert(row.span && row.sourceText);
    assert.equal(row.sourceText.slice(row.span.start, row.span.end), row.quote);
  }
  const paid = index.rows.find((r) => r.quote.includes("5만원"))!;
  const sender = index.people.find((p) => p.name === "김민수")!;
  assert.deepEqual(
    selectCaseRows(index, sender.id, paid.datetime!, paid.id, false),
    [paid],
  );
  assert.equal(selectCaseRows(index, "", "", "", true).length, 1);
  const hearsay = index.rows.find((r) => r.quote.includes("들었다"))!;
  assert.equal(hearsay.relations[0].target, null);
  assert.deepEqual(hearsay.missing, ["상대방", "금액"]);
  assert(
    index.rows.some((r) => r.relations.some((e) => e.polarity === "denied")),
  );
  assert(
    index.rows.some((r) => r.relations.some((e) => e.polarity === "planned")),
  );
  assert(index.graph.edges.every((e) => e.confirmed));
  assert.deepEqual(
    index.timeline.map((e) => e.quote),
    selectCaseRows(index, "", "", "", false).map((r) => r.quote),
  );
  sample.id = "another-case";
  assert(
    !indexCase(sample).rows.some((r) =>
      index.rows.some((original) => r.id === original.id),
    ),
  );
  sample.events[0].datetime = null;
  assert.equal(
    selectCaseRows(indexCase(sample), "", "unknown", "", true)[0].quote,
    sample.events[0].quote,
  );
});

test("distinct occurrences, uncertain identities and archived text keep their own provenance", () => {
  const sample = fictionalCase(demo),
    f = sample.evidence[1],
    analysis = f.analysis!;
  sample.evidence = [f];
  sample.events = [sample.events[1]];
  const c = analysis.candidates[0],
    r = analysis.relations![0];
  f.text = [c.quote, c.quote].join("\n");
  const second = { start: c.quote.length + 1, end: f.text.length };
  analysis.candidates = [
    { ...c, sourceSpan: r.sourceSpan },
    { ...c, id: "1", sourceSpan: second },
  ];
  analysis.relations = [
    r,
    { ...r, id: "r1", candidateId: "1", sourceSpan: second },
  ];
  const index = indexCase(sample);
  assert.deepEqual(
    index.graph.edges.map((e) => e.confirmed),
    [true, false],
  );
  assert.deepEqual(
    index.rows.map((row) => row.span?.start),
    [0, second.start],
  );
  const extra = structuredClone(f);
  extra.id = "another-file";
  for (const file of [f, extra])
    for (const relation of file.analysis!.relations!) {
      relation.actorAmbiguous = true;
      const mention = relation.mentions.find((m) => m.text === relation.actor);
      if (mention) mention.ambiguous = true;
    }
  sample.evidence.push(extra);
  assert.equal(
    indexCase(sample).people.filter((p) => p.name === r.actor).length,
    2,
  );
  f.versions = [{ text: f.text, analysis, createdAt: sample.createdAt }];
  f.text = "수정된 진술입니다.";
  f.analysis = undefined;
  const archived = indexCase(sample);
  const previous = archived.rows.find(
    (row) => row.reviewedId === sample.events[0].id,
  )!;
  assert(
    previous.previousVersion && previous.missing.includes("현재 원문 대조"),
  );
  assert.equal(previous.sourceText, f.versions[0].text);
  assert(archived.graph.edges.every((e) => e.evidenceId !== f.id));
  assert.equal(archived.timeline.length, 1);
});

test("masked UTF-16 candidate offsets are checked and restored before indexing", () => {
  const text = "🙂 김민수에게 연락했다. 🙂 김민수에게 연락했다.";
  const masked = anonymize(text, ["김민수"]),
    quote = masked.text.split(". ")[1];
  const offset = masked.text.lastIndexOf(quote);
  const base = demo.files[0].analysis;
  const result = {
    ...base,
    relations: [],
    candidates: [
      {
        ...base.candidates[0],
        quote,
        sourceSpan: { start: offset, end: masked.text.length },
      },
    ],
  };
  const candidate = restoreInspection(result, text, masked).candidates[0];
  assert.equal(candidate.sourceSpan?.start, text.lastIndexOf("🙂"));
  assert.equal(
    text.slice(candidate.sourceSpan!.start, candidate.sourceSpan!.end),
    candidate.quote,
  );
  result.candidates[0].sourceSpan.start++;
  assert.equal(restoreInspection(result, text, masked).candidates.length, 0);
});

test("one person of the case is one entry; a guessed name says so, and an old reading of a thing is no person", () => {
  const sample = fictionalCase(demo);
  const base = sample.evidence[0];
  const file = (id: string, text: string, knownNames: string[] = []) => ({
    ...structuredClone(base), id, name: id, text, segments: undefined, versions: undefined,
    analysis: inspectText(text, { referenceDate: "2026-12-07", knownNames }) as unknown as typeof base.analysis,
  });
  sample.evidence = [
    file("f1", "김도하 대리가 저를 불렀어요."),
    file("f2", "도하는 그날 제 가방을 던졌어요.", ["김도하"]),
    file("f3", "노아는 못 봤다고 했어요."),
  ];
  sample.events = [];
  const named = (index: ReturnType<typeof indexCase>) =>
    index.people.filter((p) => !p.ambiguous).map((p) => [p.name, p.tentative]).sort();
  assert.deepEqual(named(indexCase(sample)), [["김도하", false], ["노아", true]]);
  // A sentence that shows a person settles the guess for the whole case.
  sample.evidence.push(file("f4", "노아가 저를 밀쳤어요."));
  assert.deepEqual(named(indexCase(sample)), [["김도하", false], ["노아", false]]);
  // An earlier engine read 하늘 in this sentence as a person; it is read again and dropped.
  const old = file("f5", "민수가 하늘이 흐려서 우산을 챙겼어요.");
  const relation = old.analysis!.relations![0];
  relation.mentions = [...relation.mentions, { text: "하늘", kind: "person", ambiguous: false }];
  sample.evidence = [old];
  assert.deepEqual(named(indexCase(sample)), [["민수", false]]);
});
