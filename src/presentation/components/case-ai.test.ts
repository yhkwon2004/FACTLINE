import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectText } from "../../domain/ai/inspect";
import type { DeviceEvidence } from "../../domain/services/DeviceWorkspaceState";
import { caseKnownNames } from "./case-ai";

const file = (id: string, text: string) =>
  ({ id, name: id, text, analysis: inspectText(text, { referenceDate: "2026-12-07" }) }) as unknown as DeviceEvidence;

test("the names a case teaches the next analysis are names, without posts, family words or guesses", () => {
  // 김도하 대리: the name, not the post. 채율이 엄마: 채율, who is someone else than the mother.
  assert.deepEqual(caseKnownNames({ evidence: [file("k1", "김도하 대리가 저를 불렀어요.")], conversation: [], events: [] }), ["김도하"]);
  assert.deepEqual(caseKnownNames({ evidence: [file("k2", "채율이 엄마가 저를 때렸어요.")], conversation: [], events: [] }), ["채율"]);
  // A name read only from how the word looks is read again each time; it does not teach the rest of the case.
  assert.deepEqual(caseKnownNames({ evidence: [file("k3", "노아는 못 봤다고 했어요.")], conversation: [], events: [] }), []);
});
