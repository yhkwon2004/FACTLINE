import assert from "node:assert/strict";
import {
  anonymize,
  redactInterview,
  suspectedNames,
  residualIdentifiers,
  restoreInspection,
} from "./PrivateData";
import {
  createTransfer,
  openTransfer,
  passwordKey,
  encrypt,
  decrypt,
} from "../../infrastructure/storage/DeviceVault";
import {
  newCase,
  validateState,
  confirmCandidate,
  orderedEvents,
} from "./DeviceWorkspaceState";
import type {
  Inspection,
  Candidate,
} from "../../infrastructure/ai/local-worker";
const source =
  "🙂 인물A는 김민수에게 연락했다. 김민수의 연락처는 010-1234-5678, x@example.test이다.";
const redacted = anonymize(source, ["김민수"]);
const conversation = redactInterview("김민수는 인물A를 만났다.", "🙂 김민수에게 전화했다.", ["김민수"]);
assert(!suspectedNames("김민수에게 7만원을 보냈어요.").includes("만원"));
assert(suspectedNames("김민수에게 7만원을 보냈어요.").includes("김민수"));
const alias = conversation.message.mappings[0].token;
assert.equal(conversation.context, alias + "는 인물A를 만났다.");
assert.equal(conversation.message.text, "🙂 " + alias + "에게 전화했다.");
assert.equal(conversation.message.spans.find(s => s.from === 3)?.start, 3);
assert(!redacted.text.includes("김민수"));
assert(!redacted.text.includes("010-1234-5678"));
assert(!redacted.text.includes("x@example.test"));
assert(redacted.text.includes("인물A"));
assert.equal(residualIdentifiers(redacted.text).length, 0);
const repeated = anonymize("김민수가 김민수에게 연락했다.", ["김민수"]);
assert.equal(repeated.mappings.length, 1);
const tokenized = redacted.text.split(".")[0] + ".";
const actor = redacted.mappings.find((m) => m.original === "김민수")!.token;
const result = {
  text: redacted.text,
  relations: [
    {
      id: "r0",
      candidateId: "0",
      actor: "인물A",
      target: actor,
      actorKind: "person",
      targetKind: "person",
      action: "연락했다",
      kind: "communication",
      score: 0.9,
      polarity: "reported",
      directed: true,
      quote: tokenized,
      sourceSpan: { start: 0, end: tokenized.length },
      mentions: [],
    },
  ],
  candidates: [
    {
      id: "0",
      quote: tokenized,
      title: "",
      datetime: null,
      isApproximateTime: true,
      location: null,
      actor: "인물A",
      action: "연락했다",
      damage: null,
      approximateTimeText: null,
    },
  ],
  keywords: [],
  associations: [],
  tokens: [],
} as unknown as Inspection;
const restored = restoreInspection(result, source, redacted);
assert.equal(restored.relations![0].target, "김민수");
assert.equal(
  restored.relations![0].quote,
  source.slice(0, restored.relations![0].sourceSpan.end),
);
assert.equal(
  restoreInspection(
    { ...result, relations: [{ ...result.relations![0], quote: "없는 문장" }] },
    source,
    redacted,
  ).relations!.length,
  0,
);
{
  // Whoever a sentence leaves out is not looked for in it, and where the act stands is counted again in the names restored.
  const told = "김민수가 문을 찼어요. 어제도 이서연을 밀쳤어요.";
  const hidden = anonymize(told, ["김민수", "이서연"]);
  const token = (name: string) => hidden.mappings.find((m) => m.original === name)!.token;
  const start = hidden.text.indexOf("어제도"), quote = hidden.text.slice(start), action = `${token("이서연")}을 밀쳤어요`;
  const [relation] = restoreInspection(
    {
      ...result,
      text: hidden.text,
      candidates: [],
      relations: [
        {
          ...result.relations![0],
          actor: token("김민수"), actorImplied: true, target: token("이서연"),
          quote, action, actionAt: quote.indexOf(action), clause: { start: 0, end: quote.length - 1 },
          sourceSpan: { start, end: hidden.text.length },
        },
      ],
    },
    told,
    hidden,
  ).relations!;
  assert.deepEqual([relation.actor, relation.target, relation.action], ["김민수", "이서연", "이서연을 밀쳤어요"]);
  assert.equal(relation.quote.slice(relation.actionAt!), "이서연을 밀쳤어요.");
  assert.equal(relation.quote.slice(relation.clause!.start, relation.clause!.end), "어제도 이서연을 밀쳤어요");
}
const secret = { records: [{ name: "선택한 자료", text: "민감 원문" }] };
const transfer = await createTransfer(secret);
assert.equal(transfer.token.length, 43);
assert(!JSON.stringify(transfer.file).includes("민감 원문"));
assert.deepEqual(await openTransfer(transfer.file, transfer.token), secret);
await assert.rejects(openTransfer(transfer.file, "A".repeat(43)));
await assert.rejects(
  openTransfer(
    { ...transfer.file, data: transfer.file.data.slice(0, -4) + "AAAA" },
    transfer.token,
  ),
);
const salt = crypto.getRandomValues(new Uint8Array(16)),
  key = await passwordKey("synthetic-test-passphrase", salt),
  box = await encrypt(key, new TextEncoder().encode("private"), "one");
await assert.rejects(decrypt(key, box, "two"));
const wrong = await passwordKey("wrong-test-passphrase", salt);
await assert.rejects(decrypt(wrong, box, "one"));
const c = newCase("합성 검사");
c.evidence.push({
  id: "e",
  name: "합성",
  type: "text/plain",
  hash: "",
  size: 1,
  text: "먼저 연락했다. 나중에 송금했다.",
  date: "2026-11-19",
  createdAt: new Date().toISOString(),
  analysis: {
    ...result,
    candidates: [
      {
        ...result.candidates[0],
        id: "a",
        quote: "나중에 송금했다.",
        datetime: "2026-11-19T14:00:00+09:00",
      },
      {
        ...result.candidates[0],
        id: "b",
        quote: "먼저 연락했다.",
        datetime: "2026-11-19T10:00:00+09:00",
      },
    ],
  },
});
const a = c.evidence[0].analysis!.candidates[0],
  b = c.evidence[0].analysis!.candidates[1];
confirmCandidate(c, "e", a);
confirmCandidate(c, "e", a);
confirmCandidate(c, "e", b);
assert.equal(c.events.length, 2);
assert.doesNotThrow(() => validateState({version:1,cases:[c]}));
assert.throws(() => validateState({version:1,cases:[c,c]}));
// A map this version cannot read does not close the case: it is kept as it is beside an empty one.
{
  const odd={revision:3,updatedAt:null,document:{schemaVersion:2,cards:["다음 판의 관계도"]}};
  const [opened]=validateState({version:1,cases:[{...c,diagram:odd}]}).cases;
  assert.deepEqual([opened.id,opened.diagram.document.nodes,opened.diagram.unread],[c.id,{},odd]);
  assert.deepEqual(validateState({version:1,cases:[opened]}).cases[0].diagram,opened.diagram);
}
assert.equal(orderedEvents(c)[0].quote, b.quote);
assert.throws(() => confirmCandidate(c, "e", { ...a, quote: "없는 원문" }));
c.locked = true;
assert.throws(() => confirmCandidate(c, "e", b));
console.log(
  "PASS local redaction/collision/Unicode provenance, token-only transfer/tamper/wrong token, authenticated encryption and idempotent chronological source links",
);
