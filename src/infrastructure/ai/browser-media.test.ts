import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectText } from "../../domain/ai/inspect";
import { readDeviceFile } from "./browser-media";

test("a text that spells Hangul as separate letters enters the case composed, and its names are read", async () => {
  const written = "김도하가 저를 밀쳤어요. 도하는 사과도 안 했어요.";
  const spelled = written.normalize("NFD");
  assert.notEqual(spelled, written);
  // As separate letters no rule of the engine reads a name.
  assert.deepEqual(inspectText(spelled, { referenceDate: "2026-12-07" }).relations.map((r) => r.actor), []);
  const read = await readDeviceFile(new File([spelled], "기록.txt", { type: "text/plain" }), () => {});
  assert.equal(read.text, written);
  assert.deepEqual(inspectText(read.text, { referenceDate: "2026-12-07" }).relations.map((r) => r.actor), ["김도하", "도하"]);
});
