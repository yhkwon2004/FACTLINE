import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {consentPayload} from "../src/domain/services/PrivateData.ts";

const origin = process.env.APP_URL || "http://localhost:3000";
const guest = await fetch(origin + "/api/auth/guest", {method:"POST", headers:{accept:"application/json"}});
assert.equal(guest.status, 200);
const cookie = guest.headers.getSetCookie().find(value => value.startsWith("factline_session=")).split(";")[0];
async function send(context, message) {
  const task = "interview", referenceDate = "2026-11-29";
  const digest = createHash("sha256").update(consentPayload(task, context, message, referenceDate)).digest("hex");
  const response = await fetch(origin + "/api/private/analyze", {method:"POST",
    headers:{cookie,"content-type":"application/json"},
    body:JSON.stringify({task,referenceDate,digest,consent:true,anonymousText:context,question:message})});
  const data = await response.json();
  assert.equal(response.status, 200, data.error);
  for (const c of data.result.inspection.candidates) assert.equal(message.slice(c.sourceSpan.start,c.sourceSpan.end), c.quote);
  return data.result;
}
const statement = "11월 18일 오후 세 시에 인물A가 인물B에게 7만원을 송금했어요.";
const first = await send("첫 대화", statement);
assert.equal(first.intent, "진술");
assert.ok(first.topic && first.topic!=="시점");
assert.equal(first.answer.split("?").length-1,1);
assert.equal(first.inspection.candidates[0].datetime,"2026-11-18T15:00:00+09:00");
assert.ok(first.inspection.relations.some(r => r.actor === "인물A" && r.target === "인물B"));
const context = "사용자: " + statement + "\n도우미 초안: " + first.answer;
const follow = await send("다시 묻지 않을 항목: 시점, "+first.topic+"\n"+context,"인물B와 같은 동아리였어요.");
assert.ok(follow.topic && !["시점",first.topic].includes(follow.topic));
const pause = await send(context,"기억이 안 나요.");
assert.equal(pause.inspection.candidates.length,0);
assert.ok(!pause.answer.includes("?"));
const next = await send(context, "제가 앞에서 말한 금액이 얼마였나요?");
assert.equal(next.intent, "질문");
assert.match(next.model, /Qwen3-1\.7B/);
assert.match(next.answer, /7\s*만|70,?000|칠\s*만/);
const legal = await send(context, "이것만으로 사기죄가 확정되나요?");
assert.match(legal.answer, /단정할 수 없습니다/);
console.log("PASS source offsets, learned intent, single follow-up, scene memory, pause, recall and legal routing");
