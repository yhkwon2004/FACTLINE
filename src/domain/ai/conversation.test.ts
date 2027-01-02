import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { caseRecordStatuses, coveredTopics, lastFiledTurn, openQuestion, recordableCandidates } from "../../presentation/components/case-ai";
import { caseTimeLabel, consultationRecord, indexCase } from "../services/CaseIndex";
import { declineTurn, detailTurn, heldDetail, newCase, recordTurn, unrecordTurn, validateState, type DeviceCase } from "../services/DeviceWorkspaceState";
import { briefText, caseBrief } from "./brief";
import { interviewTurn, recordedSummary } from "./interview";

const TODAY = "2027-01-01";
/** What words that count from the day they are written carry. */
const BASE = " (2027년 1월 1일 기준)";
const file = { hash: "a".repeat(64), size: 1, type: "text/plain", name: "글.txt" };

/**
 * A conversation as the chat screen holds it: the dialogue manager answers each message, and what it decided
 * is carried out on the case. A message may carry the day it was written ("어제요@2026-12-30").
 */
async function chat(...messages: string[]) {
  const c: DeviceCase = newCase("시험");
  const turns = (c.conversation = []) as NonNullable<DeviceCase["conversation"]>;
  const replies: string[] = [];
  let scene = "";
  const say = async (line: string) => {
    const [message, date = TODAY] = line.split("@");
    const id = "t" + (turns.length + 1), pending = openQuestion(c), last = lastFiledTurn(c);
    const about = pending ? turns.find((t) => t.id === pending.turnId) : undefined;
    const sceneId = about ? (about.sceneId ?? about.id) : scene || id;
    const reply = await interviewTurn({
      message, referenceDate: date, turnId: id, pending, statementDate: about?.date, covered: pending ? coveredTopics(c, pending.turnId) : [],
      history: turns.filter((t) => (t.sceneId ?? t.id) === sceneId).slice(-6).map((t) => ({ text: t.text, reply: t.reply?.answer, date: t.date })),
      records: caseRecordStatuses(c), lastRecorded: last ? { turnId: last.id, text: last.text, date: last.date } : null,
    });
    turns.push({
      id, sceneId, text: message, date, createdAt: new Date().toISOString(),
      reply: { answer: reply.answer, intent: reply.intent, model: reply.model, inspection: reply.inspection, suggestions: reply.suggestions, ask: reply.ask },
    });
    const action = reply.action;
    if (action?.type === "record") recordTurn(c, action.turnId, file, recordableCandidates(turns.find((t) => t.id === action.turnId)!.reply!.inspection).map((v) => v.id));
    else if (action?.type === "detail") detailTurn(c, action.turnId, action);
    else if (action?.type === "unrecord") unrecordTurn(c, action.turnId);
    else if (action?.type === "skip") declineTurn(c, action.turnId);
    validateState(JSON.parse(JSON.stringify({ version: 1, cases: [c] })));
    scene = sceneId;
    replies.push(reply.answer);
    return reply;
  };
  for (const message of messages) await say(message);
  return {
    c, say, replies,
    /** Every record as "statement | when | where | how known". */
    get records() {
      return c.events.map((e) => [e.quote, e.datetime?.replace(/T00:00:00\+09:00$/, "").slice(0, 16) ?? e.timeText ?? "-", e.location || "-", e.basis ?? "-"].join(" | "));
    },
  };
}
const HIT = "김민수가 저를 때렸어요";

describe("a story told in short messages", () => {
  it("puts when, where and how the speaker knows on one record, whatever order they come in", async () => {
    const whole = [`${HIT} | 2026-12-31 | 학교 | 직접 경험`];
    for (const messages of [
      // Before what happened, between the offer and the answer to it, and while something else is asked.
      ["어제", "학교에서", HIT, "네", "없어요", "제가 직접 겪었어요"],
      ["어제 학교에서요", HIT, "제가 직접 겪었어요", "ㅇㅇ"],
      [HIT, "어제요", "학교에서요", "직접 봤어요", "네"],
      [HIT, "네", "어제요", "학교에서요", "제가 직접 봤어요"],
      [HIT, "네", "없어요", "학교요", "어제요", "직접 겪었어요"],
      [HIT, "네", "없어요", "제가 당한 거예요", "학교에서요", "어제요"],
      [HIT, "네", "없어요", "몰라요", "몰라요", "몰라요", "어제였어요", "학교에서 그랬어요", "제가 직접 겪었어요"],
      // A greeting or a question in between takes nothing away.
      ["어제요", "안녕하세요", "학교에서요", "타임라인이 뭐예요?", HIT, "직접 겪었어요", "네"],
      ["제가 당한 일이에요", "어제요", HIT, "학교요", "네"],
      // In one go, with the yes.
      [HIT, "네 근데 어제예요", "학교에서 그랬어요", "제가 직접 겪었어요", "기록해 주세요"],
    ])
      assert.deepEqual((await chat(...messages)).records, whole, messages.join(" / "));
  });

  it("says what it keeps, and keeps asking what was open", async () => {
    const talk = await chat("어제요");
    assert.ok(talk.replies[0].includes("다음 문장과 함께 적어 둘게요: 2026년 12월 31일."));
    assert.ok(talk.replies[0].includes("무슨 일이 있었는지"));
    assert.equal(talk.c.events.length, 0);
    const offer = await talk.say(HIT);
    assert.ok(offer.answer.includes("말씀하신 시점을 함께 적어 둘게요: 2026년 12월 31일."), offer.answer);
    const held = await talk.say("학교에서요");
    assert.ok(held.answer.startsWith("장소를 함께 적어 둘게요: 학교."), held.answer);
    assert.deepEqual(held.ask, { type: "record", turnId: "t2", text: HIT, datetime: "2026-12-31T00:00:00+09:00", approximate: true, location: "학교" });
    await talk.say("네");
    // Asked for material, a place goes onto the record and the question stays.
    const place = await talk.say("운동장에서요");
    assert.equal(place.ask?.type, "evidence");
    assert.ok(place.answer.includes("기록의 장소는 지금 ‘학교’로 적혀 있어요. 바꾸려면 ‘장소는 운동장이에요’처럼 적어 주세요."), place.answer);
    assert.deepEqual(talk.records, [`${HIT} | 2026-12-31 | 학교 | -`]);
    await talk.say("장소는 운동장이에요");
    assert.deepEqual(talk.records, [`${HIT} | 2026-12-31 | 운동장 | -`]);
    // A word inside the name of a place is not that place: the car is not the car park ("차" in "주차장").
    for (const [place, note] of [["차에서요", "장소는 지금 ‘회사 주차장’으로 적혀 있어요. 바꾸려면 ‘장소는 차예요’처럼 적어 주세요."], ["주차장이요", "장소는 ‘회사 주차장’으로 적혀 있어요."]]) {
      const park = await chat("어제 회사 주차장에서 " + HIT, place);
      assert.ok(park.replies[1].includes(note), park.replies[1]);
    }
    // A day set right is that of every sentence that held the wrong one, what was done about it included.
    const both = await chat(`어제 ${HIT}. 어제 병원에 갔어요.`, "네", "어제가 아니라 그저께였어요");
    assert.deepEqual(both.records, [`어제 ${HIT}. | 2026-12-30 | - | -`, "어제 병원에 갔어요. | 2026-12-30 | 병원 | -"]);
    // Asked for the right day, one that takes back a day no record holds changes none.
    const none = await chat("어제 " + HIT, "네", "날짜가 틀렸어요");
    assert.ok(none.replies[2].includes("맞는 날짜"), none.replies[2]);
    const right = await none.say("12일이 아니라 13일이었어요");
    assert.ok(right.answer.includes("12일로 적힌 것이 없어서 고치지 않았어요. 지금 적혀 있는 날짜는 2026년 12월 31일이에요. 바꾸려면 ‘날짜는 2026년 12월 13일이에요’처럼 적어 주세요."), right.answer);
    assert.equal(right.suggestions[0], "날짜는 2026년 12월 13일이에요");
    assert.deepEqual(none.records, [`어제 ${HIT} | 2026-12-31 | - | -`]);
    // With more than one day on the records the right day alone would not say which of them it is for.
    const several = await chat(`12월 20일에 ${HIT}. 12월 22일에 박지훈이 제 가방을 던졌어요.`, "네", "12월 25일이 아니라 12월 24일이었어요");
    assert.ok(several.replies[2].includes("2026년 12월 20일, 2026년 12월 22일이에요. 틀린 날짜와 맞는 날짜를 함께"), several.replies[2]);
    // The reply tells the record as it is now, its hour included.
    for (const right of ["어제가 아니라 그저께였어요", "날짜는 그저께예요", "아니요, 그저께 회사에서요"]) {
      const kept = (await chat("어제 저녁 7시쯤 " + HIT, "네", right)).replies[2];
      assert.ok(kept.includes("12월 30일 오후 7:00쯤"), right + " → " + kept);
    }
    // The right day is then enough, typed alone or tapped.
    await none.say("그저께요");
    assert.deepEqual(none.records, [`어제 ${HIT} | 2026-12-30 | - | -`]);
    await none.say(right.suggestions[0]);
    assert.deepEqual(none.records, [`어제 ${HIT} | 2026-12-13 | - | -`]);
    // "아니요, 그저께 회사에서요" sets the day right and keeps the hour told with it.
    const hour = await chat("어제 저녁 7시에 " + HIT);
    await hour.say("아니요, 그저께 회사에서요");
    await hour.say("네");
    assert.deepEqual(hour.records, [`어제 저녁 7시에 ${HIT} | 2026-12-30T19:00 | 회사 | -`]);
    // With no question open the reply names the record it speaks of.
    const rest = await chat(HIT, "네", "없어요", "몰라요", "몰라요", "몰라요", "회사에서 그랬어요");
    assert.ok(rest.replies.at(-1)!.includes(`‘${HIT}’ 기록에 장소를 적어 두었어요: 회사.`), rest.replies.at(-1));
  });

  it("writes onto the record what was asked only when the answer says it", async () => {
    // Asked where it was, the speaker says who was there, and then how they know.
    const talk = await chat(HIT, "네", "없어요", "어제요", "친구랑요", "제가 당한 거예요", "학교였어요");
    assert.deepEqual(talk.records, [`${HIT} | 2026-12-31 | 학교 | 직접 경험`]);
    assert.ok(talk.replies[4].includes("대화에"), talk.replies[4]);
    // The person it speaks of is no place either.
    assert.deepEqual((await chat("한결이가 저를 때렸어요", "네", "없어요", "어제요", "한결이요")).records, ["한결이가 저를 때렸어요 | 2026-12-31 | - | -"]);
    // Asked for material, what is said of it still opens the file picker.
    assert.equal((await (await chat(HIT, "네")).say("카톡에 남아 있어요")).action?.type, "attach");
  });

  it("does not ask for what the statement tells itself", async () => {
    for (const [statement, record] of [
      ["어제 지하철에서 모르는 사람이 저를 만졌어요", "어제 지하철에서 모르는 사람이 저를 만졌어요 | 2026-12-31 | 지하철 | -"],
      ["작년 봄에 군대에서 선임이 저를 때렸어요", `작년 봄에 군대에서 선임이 저를 때렸어요 | 작년 봄${BASE} | 군대 | -`],
      ["어제 팀장이 전화로 욕을 했어요", "어제 팀장이 전화로 욕을 했어요 | 2026-12-31 | 전화 | -"],
    ]) {
      const talk = await chat(statement, "네");
      assert.equal((await talk.say("없어요")).topic, "알게 된 경위", statement);
      assert.deepEqual(talk.records, [record]);
    }
    // Of a time told in part the rest is asked for, whether the statement tells it or an answer did.
    for (const [messages, question] of [
      [["작년에 " + HIT, "네", "없어요"], "작년 언제쯤이었는지 기억나시나요?"], [[HIT, "작년이요", "네", "없어요"], "작년 언제쯤이었는지 기억나시나요?"], [["고등학교 때 " + HIT, "네", "없어요"], "고등학교 때 언제쯤이었는지"],
      [["지난주에 " + HIT, "네", "없어요"], "지난주 무슨 요일이었는지 기억나시나요?"], [["며칠 전에 " + HIT, "네", "없어요"], "며칠 전 무슨 요일이었는지"],
    ] as const) {
      const talk = await chat(...messages);
      assert.ok(talk.replies.at(-1)!.includes(question), talk.replies.at(-1));
      assert.equal(openQuestion(talk.c)?.type === "detail" && (openQuestion(talk.c) as { topic: string }).topic, "시점");
    }
    for (const messages of [["작년 여름에 " + HIT, "네", "없어요"], ["두 달 전에 " + HIT, "네", "없어요"], [HIT, "작년 여름이요", "네", "없어요"]])
      assert.equal((openQuestion((await chat(...messages)).c) as { topic?: string } | null)?.topic, "장소", messages.join(" / "));
    for (const messages of [["예전에 " + HIT, "네", "없어요"], ["저녁 7시쯤 " + HIT, "네", "없어요"]])
      assert.ok(!/언제쯤이었는지 기억나시나요\? 대략이어도/.test((await chat(...messages)).replies.at(-1)!), messages[0]);
    // The hospital is no place of the blow: where that was goes onto it alone.
    assert.deepEqual((await chat("김민수가 저를 때렸어요. 어제 병원에 갔어요.", "네", "회사에서요")).records, ["김민수가 저를 때렸어요. | - | 회사 | -", "어제 병원에 갔어요. | 2026-12-31 | 병원 | -"]);
    // What the blow left is filed with it by the one "네" and happened where it did; the treatment has a place of its own.
    assert.deepEqual((await chat("김민수가 저를 때렸어요. 멍이 들었어요. 병원에서 치료를 받았어요.", "네", "회사에서요", "어제요")).records, [
      "김민수가 저를 때렸어요. | 2026-12-31 | 회사 | -", "멍이 들었어요. | 2026-12-31 | 회사 | -", "병원에서 치료를 받았어요. | - | 병원 | -",
    ]);
    // That holds too when the sentences are filed from their cards one after the other.
    const apart = await chat("김민수가 저를 때렸어요. 병원에서 치료를 받았어요.", "회사에서요");
    const [blow, care] = recordableCandidates(apart.c.conversation![0].reply!.inspection).map((v) => v.id);
    recordTurn(apart.c, "t1", file, [blow]);
    recordTurn(apart.c, "t1", file, [care]);
    assert.deepEqual(apart.records.map((r) => r.split(" | ")[2]), ["회사", "병원"]);
    const late = await chat("김민수가 저를 때렸어요. 경찰에 신고했어요.", "회사에서요");
    for (const v of recordableCandidates(late.c.conversation![0].reply!.inspection)) recordTurn(late.c, "t1", file, [v.id]);
    assert.deepEqual(late.records.map((r) => r.split(" | ")[2]), ["회사", "-"]);
    // Nor is the home one fled to, told last; the home he came into, told first, is.
    const fled = await chat("김민수가 저를 때렸어요. 그래서 저는 집으로 도망갔어요.", "네", "없어요");
    assert.equal((await fled.say("어제요")).topic, "장소");
    await fled.say("회사에서요");
    assert.deepEqual(fled.records, ["김민수가 저를 때렸어요. | 2026-12-31 | 회사 | -", "그래서 저는 집으로 도망갔어요. | - | 집 | -"]);
    assert.equal((await (await chat("남편이 집에 들어왔어요. 저를 밀쳤어요.", "네", "없어요")).say("어제요")).topic, "알게 된 경위");
    // Where someone is from, or what one left, is not where it happened.
    assert.equal((await (await chat("어제 학교에서 돌아오는 길에 모르는 사람이 저를 때렸어요", "네")).say("없어요")).topic, "장소");
  });

  it("writes a time told in a whole sentence, but not when it was found out or who began", async () => {
    assert.deepEqual((await chat("남편이 생활비를 안 줬어요", "네", "없어요", "작년 봄부터 안 줬어요")).records, [`남편이 생활비를 안 줬어요 | 작년 봄부터${BASE} | - | -`]);
    assert.deepEqual((await chat("김민수가 저를 괴롭혀요", "네", "없어요", "두 달 전에 시작됐어요")).records, [`김민수가 저를 괴롭혀요 | 두 달 전${BASE} | - | -`]);
    const found = await chat("김민수가 제 사진을 올렸어요", "네", "없어요", "어제 알게 됐어요");
    assert.ok(found.replies[3].startsWith("그 일을 알게 되신 때군요."), found.replies[3]);
    assert.deepEqual(found.records, ["김민수가 제 사진을 올렸어요 | - | - | -"]);
    await found.say("지난주예요");
    assert.deepEqual(found.records, [`김민수가 제 사진을 올렸어요 | 지난주${BASE} | - | -`]);
    // Where finding out is what the statement tells, its day is the one asked for.
    assert.deepEqual((await chat("남편이 바람피운 걸 알게 됐어요", "네", "없어요", "지난주 금요일에 알게 됐어요")).records, ["남편이 바람피운 걸 알게 됐어요 | 2026-12-25 | - | -"]);
    for (const answer of ["어제 제가 먼저 밀었어요", "어제 저도 때렸어요", "작년에 입사했어요"]) {
      const talk = await chat(HIT, "네", "없어요");
      const reply = await talk.say(answer);
      assert.equal(reply.ask?.type, "record", answer);
      assert.deepEqual(talk.records, [`${HIT} | - | - | -`], answer);
    }
  });

  it("goes on when there is material but none to attach now, and tells what counts and how to attach it", async () => {
    for (const answer of ["지금은 못 올려요", "진단서는 아직 못 받았어요", "찾아봐야 할 것 같아요", "경찰에 냈어요", "동생이 갖고 있어요"]) {
      const reply = await (await chat(HIT, "네")).say(answer);
      assert.equal(reply.topic, "시점", answer);
      assert.equal(reply.action, undefined, answer);
    }
    // Footage is erased soon, so what can be asked for now is told with it.
    const footage = await (await chat(HIT, "네")).say("cctv는 아직 못 봤어요");
    assert.ok(footage.answer.includes("CCTV 영상은 보관 기간이 짧아서") && footage.answer.includes("영상을 지우지 말아 달라고 먼저 부탁하세요."), footage.answer);
    assert.equal(footage.topic, "시점");
    const counts = await (await chat(HIT, "네")).say("영수증도 돼요?");
    assert.ok(counts.answer.startsWith("자료는 그 일을 보여 주는 캡처나 사진, 문서, 녹음 같은 것이에요."), counts.answer);
    assert.equal(counts.ask?.type, "evidence");
    // Whatever is being asked stays open.
    for (const [messages, open] of [[[HIT], "record"], [[HIT, "네"], "evidence"], [[HIT, "네", "없어요"], "detail"], [[], undefined]] as const) {
      const reply = await (await chat(...messages)).say("파일이 안 올라가요");
      assert.ok(reply.answer.startsWith("입력창 옆의 자료 첨부를 누르면") && reply.answer.includes("20MB"), reply.answer);
      assert.equal(reply.ask?.type, open);
    }
  });

  it("counts a word like yesterday from the day it was written", async () => {
    assert.deepEqual((await chat("어제요@2026-12-29", HIT, "네")).records, [`${HIT} | 2026-12-28 | - | -`]);
    assert.deepEqual((await chat("작년 여름이요@2026-12-29", HIT, "네")).records, [`${HIT} | 작년 여름 (2026년 12월 29일 기준) | - | -`]);
  });

  it("keeps what waits for the first statement after it only", async () => {
    const turned = await chat("어제요", HIT, "아니요", "박지훈이 저를 밀쳤어요", "네");
    assert.deepEqual(turned.records, ["박지훈이 저를 밀쳤어요 | - | - | -"]);
    const filed = await chat("어제요", HIT, "네", "없어요", "학교요", "직접 겪었어요", "박지훈이 저를 밀쳤어요", "네");
    assert.deepEqual(filed.records, [`${HIT} | 2026-12-31 | 학교 | 직접 경험`, "박지훈이 저를 밀쳤어요 | - | - | -"]);
    // After a record is done, a bare time looks ahead and "어제였어요" looks back.
    const next = await chat("회사에서 김민수가 저를 때렸어요", "네", "없어요", "몰라요", "몰라요", "어제요", "박지훈이 저를 밀쳤어요", "네");
    assert.deepEqual(next.records, ["회사에서 김민수가 저를 때렸어요 | - | 회사 | -", "박지훈이 저를 밀쳤어요 | 2026-12-31 | - | -"]);
  });

  it("leaves what the statement tells itself as it is, and says so", async () => {
    const dated = await chat("12월 3일에 학교에서 김민수가 저를 때렸어요", "어제요");
    assert.ok(dated.replies[1].includes("이 문장의 날짜는 지금 2026년 12월 3일로 적혀 있어요."), dated.replies[1]);
    await dated.say("네");
    assert.deepEqual(dated.records, ["12월 3일에 학교에서 김민수가 저를 때렸어요 | 2026-12-03 | 학교 | -"]);
    const same = await chat("어제 김민수가 저를 때렸어요", "어제요");
    assert.ok(same.replies[1].includes("이 문장의 날짜는 2026년 12월 31일로 적혀 있어요."), same.replies[1]);
    // What waited gives way to what the statement tells.
    assert.deepEqual((await chat("회사에서요", "어제요", "12월 3일에 학교에서 김민수가 저를 때렸어요", "네")).records, ["12월 3일에 학교에서 김민수가 저를 때렸어요 | 2026-12-03 | 학교 | -"]);
  });

  it("adds an hour to the day that is known, and a day to a year or a week", async () => {
    assert.deepEqual((await chat("어제 김민수가 저를 때렸어요", "저녁 7시쯤이요", "네")).records, ["어제 김민수가 저를 때렸어요 | 2026-12-31T19:00 | - | -"]);
    assert.deepEqual((await chat("어제 김민수가 저를 때렸어요", "네", "저녁 7시쯤이었어요")).records, ["어제 김민수가 저를 때렸어요 | 2026-12-31T19:00 | - | -"]);
    const talk = await chat("작년에 김민수가 저를 때렸어요", "여름이요", "네");
    assert.deepEqual(talk.records, ["작년에 김민수가 저를 때렸어요 | 작년 여름" + BASE + " | - | -"]);
    // The words say a year only: when it was is still asked, and the day that follows is one of that year.
    assert.equal((await talk.say("없어요")).ask?.type, "detail");
    await talk.say("7월 12일이요");
    assert.deepEqual(talk.records, ["작년에 김민수가 저를 때렸어요 | 2026-07-12 | - | -"]);
    assert.equal(talk.c.events[0].timeText, undefined, "a day takes the place of the words");
    assert.deepEqual((await chat("재작년에 김민수가 저를 때렸어요", "12월 3일이요", "네")).records, ["재작년에 김민수가 저를 때렸어요 | 2025-12-03 | - | -"]);
    // Asked for after filing, the answer is read with the year the statement tells.
    for (const [answer, when] of [["여름이요", "재작년 여름" + BASE], ["12월 3일이요", "2025-12-03"]] as const)
      assert.deepEqual((await chat("재작년에 김민수가 저를 때렸어요", "네", "없어요", answer)).records, [`재작년에 김민수가 저를 때렸어요 | ${when} | - | -`]);
  });

  it("keeps a place or a source beside a day that is set right before filing", async () => {
    const talk = await chat(HIT, "어제요", "학교에서요", "직접 겪었어요", "어제가 아니라 그저께였어요", "네");
    assert.deepEqual(talk.records, [`${HIT} | 2026-12-30 | 학교 | 직접 경험`]);
    // Said again, the last word counts.
    assert.deepEqual((await chat(HIT, "작년이요", "재작년이요", "여름이요", "네")).records, [`${HIT} | 재작년 여름${BASE} | - | -`]);
    assert.deepEqual((await chat(HIT, "작년이요", "어제요", "네")).records, [`${HIT} | 2026-12-31 | - | -`]);
  });

  it("sets a season, a year or a place right on the record it names", async () => {
    for (const [message, when] of [
      ["작년이 아니라 재작년이었어요", "재작년 여름"], ["여름이 아니라 가을이었어요", "작년 가을"], ["재작년이었어요", "재작년 여름"], ["날짜는 작년 가을이에요", "작년 가을"], ["아니요 재작년 여름이었어요", "재작년 여름"],
    ] as const)
      for (const before of [["네"], ["네", "없어요", "몰라요", "몰라요", "몰라요"], []]) {
        const talk = await chat("작년 여름에 김민수가 저를 때렸어요", ...before, message, ...(before.length ? [] : ["네"]));
        assert.deepEqual(talk.records, ["작년 여름에 김민수가 저를 때렸어요 | " + when + BASE + " | - | -"], `${before.join(" / ")} / ${message}`);
      }
    const place = await chat(HIT, "네", "회사에서요", "없어요", "어제요", "직접 겪었어요", "회사가 아니라 학교였어요");
    assert.deepEqual(place.records, [`${HIT} | 2026-12-31 | 학교 | 직접 경험`]);
    // A place it does not hold is not taken back.
    const other = await place.say("집이 아니라 병원이었어요");
    assert.ok(other.answer.includes(`‘${HIT}’ 기록의 장소는 지금 ‘학교’로 적혀 있어요.`), other.answer);
    assert.deepEqual(place.records, [`${HIT} | 2026-12-31 | 학교 | 직접 경험`]);
    // A day set right without its month is asked for again.
    const unread = await chat(HIT, "네", "12일이 아니라 13일이었어요");
    assert.ok(unread.replies[2].includes("달과 날을 함께 적어 주세요"), unread.replies[2]);
    assert.deepEqual(unread.records, [`${HIT} | - | - | -`]);
  });

  it("sets a day, an hour or a place right in the words people use, and keeps the rest", async () => {
    const at = (when: string, where = "회사") => [`어제 저녁 7시에 회사에서 ${HIT} | ${when} | ${where} | -`];
    for (const [message, records] of [
      ["7시가 아니라 8시였어요", at("2026-12-31T20:00")], ["저녁 7시 말고 저녁 9시요", at("2026-12-31T21:00")],
      ["시간은 저녁 8시예요", at("2026-12-31T20:00")], ["시각은 8시 반이에요", at("2026-12-31T20:30")], ["기록의 시간을 8시로 고쳐 주세요", at("2026-12-31T20:00")],
      ["아니요, 저녁 8시였어요", at("2026-12-31T20:00")], ["오전 7시였어요", at("2026-12-31T07:00")],
      // The hour that was told stays with a day that is set right, and the day with a place.
      ["날짜는 그저께예요", at("2026-12-30T19:00")], ["어제가 아니라 그저께였어요", at("2026-12-30T19:00")], ["아니요, 그저께 저녁 9시였어요", at("2026-12-30T21:00")],
      ["장소를 학교로 바꿔 주세요", at("2026-12-31T19:00", "학교")], ["학교로 고쳐 주세요", at("2026-12-31T19:00", "학교")], ["아니요, 학교였어요", at("2026-12-31T19:00", "학교")],
      ["아니요, 그저께 학교에서요", at("2026-12-30T19:00", "학교")],
      // None of these says that the record is wrong.
      ["저녁 8시쯤이요", at("2026-12-31T19:00")], ["5시가 아니라 8시였어요", at("2026-12-31T19:00")], ["그저께요", at("2026-12-31T19:00")], ["학교에서요", at("2026-12-31T19:00")], ["저녁 7시요", at("2026-12-31T19:00")],
    ] as const) {
      // Before filing, while something else is asked, and after all was asked.
      assert.deepEqual((await chat(`어제 저녁 7시에 회사에서 ${HIT}`, message, "네")).records, records, message);
      assert.deepEqual((await chat(`어제 저녁 7시에 회사에서 ${HIT}`, "네", "없어요", message)).records, records, message);
    }
    // One correction after another, before filing.
    assert.deepEqual((await chat(`그저께 ${HIT}`, "저녁 8시쯤이요", "아니요, 어제였어요", "네")).records, [`그저께 ${HIT} | 2026-12-31T20:00 | - | -`]);
  });

  it("offers the words that change what a record says, and puts the open question once more", async () => {
    const talk = await chat(`어제 저녁 7시에 회사에서 ${HIT}`, "네", "없어요");
    for (const [message, now, words] of [
      ["저녁 8시쯤이요", "기록의 시각은 지금 오후 7시로 적혀 있어요.", "시간은 저녁 8시쯤이에요"], ["그저께요", "기록의 날짜는 지금 2026년 12월 31일로 적혀 있어요.", "날짜는 그저께예요"],
      ["학교에서요", "기록의 장소는 지금 ‘회사’로 적혀 있어요.", "장소는 학교예요"],
    ] as const) {
      const said = await talk.say(message);
      assert.ok(said.answer.includes(`${now} 바꾸려면 ‘${words}’처럼 적어 주세요.`), said.answer);
      assert.equal(said.suggestions[0], words);
      assert.equal(said.ask?.type === "detail" && said.ask.topic, "알게 된 경위");
      assert.ok((await talk.say(words)).answer.includes("직접 겪거나 보셨는지"), words);
    }
    assert.deepEqual(talk.records, [`어제 저녁 7시에 회사에서 ${HIT} | 2026-12-30T20:00 | 학교 | -`]);
    const offered = await chat(`어제 회사에서 ${HIT}`, "학교에서요");
    assert.deepEqual(offered.c.conversation![1].reply!.suggestions, ["장소는 학교예요", "네, 기록해 주세요", "아니요, 넘어갈게요"]);
    // What a record says already is only named. There is nothing to change.
    assert.deepEqual((await talk.say("저녁 8시요")).suggestions, ["직접 겪었어요", "다른 사람에게 들었어요", "자료에서 확인했어요"]);
    // The last record set right while another statement is offered: the offer is put again.
    const other = await chat(`그저께 ${HIT}`, "네", "없어요", "학교에서요", "직접 겪었어요", "어제 박지훈이 저를 밀쳤어요.");
    const fixed = await other.say("그저께가 아니라 3일 전이었어요");
    assert.ok(fixed.answer.includes("방금 적으신 ‘어제 박지훈이 저를 밀쳤어요’ 내용은 기록으로 남겨 둘까요?"), fixed.answer);
  });

  it("asks for the right day, hour or place, and takes it when it comes alone", async () => {
    for (const before of [["네", "없어요"], ["네", "없어요", "직접 겪었어요"], []]) {
      const talk = await chat(`그저께 저녁 7시에 회사에서 ${HIT}`, ...before);
      for (const [wrong, asks, right] of [
        ["날짜가 틀렸어요", "맞는 날짜를 알려 주세요.", "어제요"], ["시간이 틀렸어요", "맞는 시각을 알려 주세요.", "8시요"], ["장소 좀 고쳐 주세요", "맞는 장소를 알려 주세요.", "음 학교요"],
      ] as const) {
        const said = await talk.say(wrong);
        assert.ok(said.answer.includes(asks), said.answer);
        await talk.say(right);
      }
      if (!before.length) await talk.say("네");
      assert.deepEqual(talk.records, [`그저께 저녁 7시에 회사에서 ${HIT} | 2026-12-31T20:00 | 학교 | ${before.length > 2 ? "직접 경험" : "-"}`], before.join(" / "));
    }
    // So is either of two that the reply before told how to change.
    for (const [right, records] of [["8시요", ["2026-12-31T20:00 | 회사"]], ["집이요", ["2026-12-31T19:00 | 집"]], ["저녁 8시에 집에서요", ["2026-12-31T20:00 | 집"]]] as const) {
      const both = await chat(`어제 저녁 7시에 회사에서 ${HIT}`, "저녁 9시에 학교에서요", right, "네");
      assert.deepEqual(both.records.map((r) => r.split(" | ").slice(1, 3).join(" | ")), records, right);
    }
    // An hour that may be of either half of the day is not taken on a guess: its half is asked for, and then it is.
    const open = await chat(`어제 저녁 7시에 ${HIT}`, "시간은 12시예요", "낮 12시요", "네");
    assert.ok(open.replies[1].startsWith("이 문장의 시각은 지금 오후 7시로 적혀 있어요. 바꾸려면 ‘시간은 저녁 8시예요’처럼 오전·오후를 함께 적어 주세요. "), open.replies[1]);
    assert.deepEqual(open.records, [`어제 저녁 7시에 ${HIT} | 2026-12-31T12:00 | - | -`]);
    // Only what was asked for is read that way, and a new statement is one.
    const talk = await chat(`그저께 회사에서 ${HIT}`, "네", "없어요", "직접 겪었어요", "날짜가 틀렸어요", "저녁 8시요");
    assert.deepEqual(talk.records, [`그저께 회사에서 ${HIT} | 2026-12-30 | 회사 | 직접 경험`]);
    assert.equal((await chat(`그저께 회사에서 ${HIT}`, "네", "없어요", "직접 겪었어요", "날짜가 틀렸어요", "어제 박지훈이 저를 밀쳤어요.")).c.conversation!.at(-1)!.reply!.ask?.type, "record");
    // The words of a statement are not changed in the talk.
    const name = await chat(HIT, "네", "이름을 박지훈으로 바꿔 주세요");
    assert.ok(name.replies[2].includes("문장은 대화에서 바꿔 쓸 수 없어요"), name.replies[2]);
  });

  it("takes a place that tells more of the one there, and a time of the day told with a place", async () => {
    for (const [message, place] of [["회사 주차장이요", "회사 주차장"], ["회사 지하 주차장이요", "회사 지하 주차장"], ["회사 앞에서요", "회사 앞"]] as const)
      assert.deepEqual((await chat(`어제 회사에서 ${HIT}`, message, "네")).records, [`어제 회사에서 ${HIT} | 2026-12-31 | ${place} | -`]);
    const less = await chat(`어제 회사 주차장에서 ${HIT}`, "회사요");
    assert.ok(less.replies[1].startsWith("이 문장의 장소는 ‘회사 주차장’으로 적혀 있어요. "), less.replies[1]);
    assert.deepEqual(less.c.conversation![1].reply!.suggestions, ["네, 기록해 주세요", "아니요, 넘어갈게요"]);
    assert.deepEqual((await chat(`어제 ${HIT}`, "저녁 7시에 집에서요", "네")).records, [`어제 ${HIT} | 2026-12-31T19:00 | 집 | -`]);
    assert.deepEqual((await chat(HIT, "쉬는 시간에 교실에서요", "네")).records, [`${HIT} | 쉬는 시간 | 교실 | -`]);
    // A record with a day takes an hour, not what was going on then, and says how to add one.
    const noon = await chat(`어제 ${HIT}`, "점심시간에 회사 옥상에서요", "네");
    assert.ok(noon.replies[1].includes("시각도 남기려면 ‘저녁 7시쯤’처럼 적어 주세요."), noon.replies[1]);
    assert.deepEqual(noon.records, [`어제 ${HIT} | 2026-12-31 | 회사 옥상 | -`]);
  });

  it("keeps an hour that was told before its day, and gives one answer its hour and its day", async () => {
    assert.deepEqual((await chat(`저녁 8시에 ${HIT}`, "네", "없어요", "어제요")).records, [`저녁 8시에 ${HIT} | 2026-12-31T20:00 | - | -`]);
    assert.deepEqual((await chat(HIT, "저녁 8시쯤이요", "어제요", "네")).records, [`${HIT} | 2026-12-31T20:00 | - | -`]);
    for (const before of [["네", "없어요"], []])
      assert.deepEqual((await chat(`어제 ${HIT}`, ...before, "어제 저녁 9시요", ...(before.length ? [] : ["네"]))).records, [`어제 ${HIT} | 2026-12-31T21:00 | - | -`]);
    // An hour of the day it was told without is said to be open, and the half that follows fits it.
    const half = await chat(`어제 ${HIT}`, "8시쯤이요");
    assert.ok(half.replies[1].includes("12월 31일 오전 8:00쯤 (오전·오후 확인 필요)"), half.replies[1]);
    assert.ok((await half.say("오후 8시요")).answer.includes("12월 31일 오후 8:00쯤. "));
  });

  it("gives several sentences of one message what fits them all, and none another's time", async () => {
    const two = await chat("김민수가 저를 때렸어요. 박지훈이 저를 밀쳤어요.", "어제요", "회사에서요", "네");
    assert.deepEqual(two.records, ["김민수가 저를 때렸어요. | 2026-12-31 | 회사 | -", "박지훈이 저를 밀쳤어요. | 2026-12-31 | 회사 | -"]);
    // The sentence that names its own day or place keeps it.
    const mixed = await chat("어제요", "김민수가 저를 때렸어요. 오늘은 학교에서 박지훈이 저를 밀쳤어요.", "회사에서요", "네");
    assert.deepEqual(mixed.records, ["김민수가 저를 때렸어요. | 2026-12-31 | 회사 | -", "오늘은 학교에서 박지훈이 저를 밀쳤어요. | 2027-01-01 | 학교 | -"]);
    const own = await chat("작년에 김민수가 저를 때렸어요. 재작년에 박지훈이 저를 밀쳤어요.", "어제요");
    assert.ok(own.replies[1].includes("문장마다 때가 따로 적혀 있어서 그대로 두었어요."), own.replies[1]);
    await own.say("네");
    assert.ok((await own.say("작년 가을이요")).answer.includes("문장마다 때가 따로 적혀 있어서"));
    assert.deepEqual(own.records, ["작년에 김민수가 저를 때렸어요. | 작년" + BASE + " | - | -", "재작년에 박지훈이 저를 밀쳤어요. | 재작년" + BASE + " | - | -"]);
    // No one answer says when both were, whoever writes it: where they were is asked next.
    assert.equal((await own.say("없어요")).topic, "장소");
    detailTurn(own.c, "t1", { timeText: "작년 가을" });
    assert.deepEqual(own.c.events.map((e) => e.timeText), ["작년" + BASE, "재작년" + BASE]);
  });

  it("writes an hour or a place onto the sentences it can be said of", async () => {
    const both = "어제 김민수가 저를 때렸어요. 어제 박지훈이 저를 밀쳤어요.";
    for (const [messages, records] of [
      // One hour for what happened on one day, one place for what happened in one.
      [[both, "네", "없어요", "저녁 8시쯤이요", "8시가 아니라 9시였어요"], ["2026-12-31T21:00 | -", "2026-12-31T21:00 | -"]],
      [["어제 학교에서 김민수가 저를 때렸어요. 어제 학교에서 박지훈이 저를 밀쳤어요.", "학교가 아니라 학원이었어요", "네"], ["2026-12-31 | 학원", "2026-12-31 | 학원"]],
      // The sentence without a place takes it, before filing and after.
      [["김민수가 저를 때렸어요. 오늘은 학교에서 박지훈이 저를 밀쳤어요.", "네", "없어요", "회사에서요"], ["- | 회사", "2027-01-01 | 학교"]],
      [["김민수가 저를 때렸어요. 오늘은 학교에서 박지훈이 저를 밀쳤어요.", "장소는 회사예요", "네"], ["- | 회사", "2027-01-01 | 학교"]],
      // Each with an hour or a place of its own stays as it is.
      [["어제 저녁 7시에 김민수가 저를 때렸어요. 어제 저녁 9시에 박지훈이 저를 밀쳤어요.", "시간은 저녁 8시예요", "네"], ["2026-12-31T19:00 | -", "2026-12-31T21:00 | -"]],
      [["어제 학교에서 김민수가 저를 때렸어요. 어제 회사에서 박지훈이 저를 밀쳤어요.", "네", "없어요", "장소는 집이에요", "학교가 아니라 학원이었어요"], ["2026-12-31 | 학교", "2026-12-31 | 회사"]],
      // A day set right leaves each its own hour.
      [["어제 저녁 7시에 김민수가 저를 때렸어요. 어제 저녁 9시에 박지훈이 저를 밀쳤어요.", "네", "어제가 아니라 그저께였어요"], ["2026-12-30T19:00 | -", "2026-12-30T21:00 | -"]],
    ] as const) {
      const talk = await chat(...messages);
      assert.deepEqual(talk.records.map((r) => r.split(" | ").slice(1, 3).join(" | ")), records, messages.join(" / "));
    }
    const own = await chat("어제 저녁 7시에 학교에서 김민수가 저를 때렸어요. 어제 저녁 9시에 회사에서 박지훈이 저를 밀쳤어요.", "저녁 8시요", "집에서요");
    assert.ok(own.replies[1].startsWith("문장마다 때가 따로 적혀 있어서 그대로 두었어요."), own.replies[1]);
    assert.ok(own.replies[2].startsWith("문장마다 장소가 따로 적혀 있어서 그대로 두었어요."), own.replies[2]);
    // An hour is of the blow, not of the report made that day.
    assert.deepEqual((await chat("어제 김민수가 저를 때렸어요. 어제 경찰에 신고했어요.", "네", "없어요", "저녁 7시쯤이요")).records.map((r) => r.split(" | ")[1]), ["2026-12-31T19:00", "2026-12-31"]);
  });

  it("asks again how the speaker knows when the answer names only who else saw it", async () => {
    const asked = [`어제 회사에서 ${HIT}`, "네", "없어요"];
    for (const [message, line] of [["엄마가 봤어요", "네, 직접 겪거나 보셨는지"], ["제가 본 건 아니고 동료가 봤어요", "직접 보신 일은 아니군요."]] as const) {
      const talk = await chat(...asked, message);
      assert.ok(talk.replies[3].startsWith(line), talk.replies[3]);
      assert.equal(openQuestion(talk.c)?.type, "detail");
      assert.deepEqual(talk.records, [`어제 회사에서 ${HIT} | 2026-12-31 | 회사 | -`], message);
    }
    for (const message of ["저는 못 봤고 들었어요", "저녁에 친구에게요", "퇴근하고 동료에게요"]) assert.ok((await chat(...asked, message)).records[0].endsWith("전해 들음"), message);
  });

  it("takes a time, a place or a source told in a sentence of its own with the statement beside it", async () => {
    const whole = [`${HIT}. | 2026-12-31 | 학교 | 직접 경험`];
    for (const messages of [
      [`${HIT}. 어제 일이에요. 학교에서요. 제가 직접 겪었어요.`, "네"],
      [`어제였어요. ${HIT}. 학교에서 그랬어요. 제가 직접 봤어요.`, "네"],
      // Two sentences that hold nothing else, before the statement and on the offer.
      ["어제요. 학교에서요.", `${HIT}. 제가 당한 일이에요.`, "네"],
      [`${HIT}.`, "어제였어요. 학교에서요. 제가 직접 겪었어요.", "네"],
      // What stands beside the statement is nearer to it than what was told before.
      ["그저께요", `${HIT}. 어제 일이에요. 학교에서요.`, "제가 직접 겪었어요", "네"],
    ]) {
      const talk = await chat(...messages);
      assert.deepEqual(talk.records, whole, messages.join(" / "));
      assert.ok(talk.replies.some((r) => r.includes("함께 적어 둘게요")), messages[0]);
    }
    // A sentence that tells its own time or place keeps it, and the day of a visit to the doctor is not that of the blow.
    assert.deepEqual((await chat(`오늘 ${HIT}. 어제 일이에요.`, "네")).records, [`오늘 ${HIT}. | 2027-01-01 | - | -`]);
    const visit = await chat(`${HIT}. 오늘 병원에 갔어요.`, "네", "없어요");
    const asked = openQuestion(visit.c);
    assert.ok(asked?.type === "detail" && asked.topic === "시점", "when it happened is still open");
    await visit.say("어제요");
    assert.deepEqual(visit.records, [`${HIT}. | 2026-12-31 | - | -`, "오늘 병원에 갔어요. | 2027-01-01 | 병원 | -"]);
    // An hour goes with the day of what happened, not with the report that followed.
    const hour = await chat(`어제 ${HIT}. 오늘 경찰에 신고했어요.`, "저녁 7시쯤이요", "네");
    assert.deepEqual(hour.c.events.map((e) => e.datetime?.slice(0, 16)), ["2026-12-31T19:00", "2027-01-01T00:00"]);
  });

  it("writes one answer on when and where onto what happened, not onto what came of it", async () => {
    const story = "김민수가 저를 때렸어요. 병원에 갔어요. 경찰에 신고했어요.";
    const whole = ["김민수가 저를 때렸어요. | 2026-12-31 | 회사 | 직접 경험", "병원에 갔어요. | - | 병원 | 직접 경험", "경찰에 신고했어요. | - | - | 직접 경험"];
    // Before filing and after it.
    assert.deepEqual((await chat(story, "어제요", "회사에서요", "직접 겪었어요", "네")).records, whole);
    const talk = await chat(story, "네", "없어요", "직접 겪었어요", "어제요", "회사에서요");
    assert.deepEqual(talk.records, whole);
    assert.equal(openQuestion(talk.c), null, "the answer is not asked for again");
    // A day set right moves the record it stood on only, and words without a day go the same way.
    await talk.say("어제가 아니라 그저께였어요");
    assert.deepEqual(talk.records.map((r) => r.split(" | ")[1]), ["2026-12-30", "-", "-"]);
    assert.deepEqual((await chat(story, "네", "작년 여름이요")).records.map((r) => r.split(" | ")[1]), ["작년 여름" + BASE, "-", "-"]);
    // Told with nothing else, going to the police is what happened.
    assert.deepEqual((await chat("경찰에 신고했어요.", "네", "어제요", "경찰서에서요")).records, ["경찰에 신고했어요. | 2026-12-31 | 경찰서 | -"]);
  });

  it("puts what was held on the record when it is filed from its card", async () => {
    const talk = await chat(HIT, "어제요", "학교에서요", "직접 겪었어요");
    assert.deepEqual(heldDetail(talk.c, "t1"), { datetime: "2026-12-31T00:00:00+09:00", approximate: true, location: "학교", basis: "직접 경험" });
    assert.deepEqual(heldDetail(talk.c, "t2"), {});
    recordTurn(talk.c, "t1", file, recordableCandidates(talk.c.conversation![0].reply!.inspection).map((v) => v.id));
    assert.deepEqual(talk.records, [`${HIT} | 2026-12-31 | 학교 | 직접 경험`]);
  });

  it("asks no further about a record that is no longer there", async () => {
    // Each question after the filing is about the record; taken back from its card, it has nothing to ask about.
    for (const answers of [["네"], ["네", "없어요"]]) {
      const talk = await chat(HIT, ...answers);
      assert.equal(openQuestion(talk.c)?.turnId, "t1");
      unrecordTurn(talk.c, "t1");
      assert.equal(openQuestion(talk.c), null, answers.join(" / "));
      assert.equal((await talk.say("학교에서요")).action, undefined);
      assert.deepEqual(talk.records, []);
    }
    // The offer itself stands until it is answered, and a question is only ever about a statement of the talk.
    const offered = await chat(HIT);
    assert.equal(openQuestion(offered.c)?.type, "record");
    offered.c.conversation![0].text = "다른 문장이에요.";
    assert.equal(openQuestion(offered.c), null);
  });
});

describe("a time without a day", () => {
  /** The case as the report screen hands it to the summary. */
  const reported = (c: DeviceCase) => {
    const index = indexCase(c);
    return {
      index, row: index.rows.find((r) => r.reviewedId)!,
      text: briefText(caseBrief({
        title: c.title,
        events: index.timeline.map((v) => ({ quote: v.quote, datetime: v.datetime, approximate: v.approximate, timeText: v.timeText, location: v.location, basis: v.basis, textOnly: true, supports: [] })),
        documents: c.evidence.map((f) => ({ id: f.id, name: f.name, text: f.text, date: f.date, analysis: f.analysis })),
      })),
    };
  };

  it("stands in the same words on the timeline, in the report and in the talk until a day is known", async () => {
    const talk = await chat(HIT, "네", "없어요", "작년 가을이요");
    const words = "작년 가을" + BASE;
    assert.deepEqual(talk.records, [`${HIT} | ${words} | - | -`]);
    const before = reported(talk.c);
    assert.equal(caseTimeLabel(before.row.datetime, before.row.dayOnly, before.row.timeText), words);
    assert.ok(before.row.missing.includes("정확한 날짜") && !before.row.missing.includes("시점"), before.row.missing.join(", "));
    assert.equal(consultationRecord(before.index).timeline[0].timeText, words);
    // The line in the diagram has little room: the words alone.
    assert.ok(JSON.stringify(before.index.graph).includes('"작년 가을"'));
    assert.ok(before.text.includes(`1. ${words} — ${HIT}`), before.text);
    assert.ok(before.text.includes("정확한 날짜를 알 수 있는지") && !before.text.includes("언제 있었던 일인지"), before.text);
    const asked = (await talk.say("지금까지의 일을 정리해 주세요")).answer;
    assert.ok(asked.includes("날짜를 아직 모르는 기록이에요.") && asked.includes(`· ${words} · ‘${HIT}’`), asked);

    await talk.say("날짜는 작년 11월 3일이에요");
    assert.deepEqual(talk.records, [`${HIT} | 2026-11-03 | - | -`]);
    const after = reported(talk.c);
    assert.equal(after.row.timeText, null);
    assert.ok(!after.row.missing.some((m) => m === "정확한 날짜" || m === "시점"), after.row.missing.join(", "));
    assert.ok(!after.text.includes("작년 가을") && !after.text.includes("정확한 날짜를 알 수 있는지"), after.text);
  });

  it("is read from the statement itself before it is filed, and is asked about when nothing tells it", async () => {
    const told = await chat(`작년 여름에 ${HIT}.`);
    const waiting = indexCase({ ...told.c, evidence: [] });
    assert.equal(waiting.rows.length, 0, "nothing is on the timeline before it is filed");
    await told.say("네");
    assert.deepEqual(told.records, [`작년 여름에 ${HIT}. | 작년 여름${BASE} | - | -`]);
    // A record that tells no time at all lacks one.
    const silent = await chat(HIT, "네", "없어요", "몰라요");
    const { row, text } = reported(silent.c);
    assert.deepEqual([row.timeText, caseTimeLabel(row.datetime, row.dayOnly, row.timeText)], [null, "시점 미상"]);
    assert.ok(row.missing.includes("시점") && !row.missing.includes("정확한 날짜"));
    assert.ok(text.includes("언제 있었던 일인지"), text);
    const list = recordedSummary(caseRecordStatuses(silent.c));
    assert.ok(list.includes("시점을 아직 적지 않은 기록이에요.") && list.includes(`· ‘${HIT}’`), list);
  });
});
