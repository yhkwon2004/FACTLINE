import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { caseRecordStatuses, coveredTopics, lastFiledTurn, openQuestion, recordableCandidates } from "../../presentation/components/case-ai";
import { declineTurn, detailTurn, heldDetail, newCase, recordTurn, unrecordTurn, validateState, type DeviceCase } from "../services/DeviceWorkspaceState";
import { interviewTurn } from "./interview";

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
    assert.ok(offer.answer.includes("앞에서 말씀하신 시점을 함께 적어 둘게요: 2026년 12월 31일."), offer.answer);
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
  });

  it("puts what was held on the record when it is filed from its card", async () => {
    const talk = await chat(HIT, "어제요", "학교에서요", "직접 겪었어요");
    assert.deepEqual(heldDetail(talk.c, "t1"), { datetime: "2026-12-31T00:00:00+09:00", approximate: true, location: "학교", basis: "직접 경험" });
    assert.deepEqual(heldDetail(talk.c, "t2"), {});
    recordTurn(talk.c, "t1", file, recordableCandidates(talk.c.conversation![0].reply!.inspection).map((v) => v.id));
    assert.deepEqual(talk.records, [`${HIT} | 2026-12-31 | 학교 | 직접 경험`]);
  });
});
