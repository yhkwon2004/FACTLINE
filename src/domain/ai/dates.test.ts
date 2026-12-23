import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mainTime, parseDate, tellsWhen, timesIn } from "./dates";
import { followUpOptions } from "./interview";
import { inspectText } from "./inspect";
import { sixW } from "./sixw";

// 2026-12-20 is a Sunday; a week starts on Monday.
const TODAY = "2026-12-20";
const day = (text: string) => parseDate(text, TODAY).datetime?.slice(0, 10) ?? null;
const times = (text: string) => timesIn(text).map((time) => [time.text, time.role]);

describe("the times a text tells of", () => {
  it("reads a time as long as it is written", () => {
    assert.deepEqual(times("지난주 금요일 저녁 8시쯤 계단에서 밀렸어요."), [["지난주 금요일 저녁 8시쯤", "at"]]);
    assert.deepEqual(times("재작년 가을에 이사를 왔어요."), [["재작년 가을", "at"]]);
    assert.deepEqual(times("11월 말쯤에 문자가 왔어요."), [["11월 말쯤", "at"]]);
    assert.deepEqual(times("고등학교 2학년 때 처음 맞았어요."), [["고등학교 2학년 때", "at"]]);
  });

  it("tells when it began, until when, how long and how often from one another", () => {
    assert.deepEqual(times("작년 여름부터 생활비를 끊었어요."), [["작년 여름부터", "since"]]);
    assert.deepEqual(times("모레까지 나가라고 했어요."), [["모레까지", "until"]]);
    assert.deepEqual(times("다섯 달째 월세가 밀렸어요."), [["다섯 달째", "span"]]);
    assert.deepEqual(times("주말마다 술을 마셔요."), [["주말마다", "often"]]);
    assert.deepEqual(times("하루에도 열 번씩 전화해요."), [["하루에도 열 번씩", "often"]]);
    assert.deepEqual(times("이틀 안에 답을 달래요."), [["이틀 안에", "until"]]);
  });

  it("does not take a meal, a house or an amount for a time", () => {
    assert.deepEqual(times("저녁을 먹다가 다퉜어요."), []);
    assert.deepEqual(times("한 달 치 월급이 없어요."), []);
    assert.deepEqual(times("시댁에서 전화가 왔어요."), []);
    assert.deepEqual(times("성적이 낮은 아이를 놀렸어요."), []);
  });

  it("lays a sentence out with when it was before how long it took or its deadline", () => {
    assert.equal(mainTime("어제 두 시간 동안 소리를 질렀어요.")?.text, "어제");
    assert.equal(mainTime("내일까지 돈을 보내라고 그저께 문자가 왔어요.")?.text, "그저께");
    assert.equal(mainTime("4월 2일부터 4월 6일까지 입원했어요.")?.text, "4월 2일부터 4월 6일까지");
    assert.equal(mainTime("그 사람이 저를 밀었어요."), null);
  });
});

describe("the day of a sentence", () => {
  it("does not take a deadline for the day it happened", () => {
    assert.equal(day("모레까지 방을 비우래요."), null);
    assert.equal(day("어제 전화해서 금요일까지 갚으라고 했어요."), "2026-12-19");
    // The deadline itself, when that is what is asked.
    assert.equal(parseDate("3월 5일까지 며칠 남았어요?", TODAY, null, { deadlines: true }).datetime?.slice(0, 10), "2026-03-05");
  });

  it("reads last night, a slashed date and the last such weekday", () => {
    assert.equal(parseDate("어젯밤 11시에 문을 두드렸어요.", TODAY).datetime, "2026-12-19T23:00:00+09:00");
    assert.equal(parseDate("엊저녁 7시쯤 찾아왔어요.", TODAY).datetime, "2026-12-19T19:00:00+09:00");
    assert.equal(day("11/28에 계약서를 썼어요."), "2026-11-28");
    assert.equal(day("빌린 돈의 1/2만 갚았어요."), null);
    assert.equal(day("지난 수요일에 병원에 갔어요."), "2026-12-16");
    assert.equal(day("지난 일요일에 다녀갔어요."), "2026-12-13");
  });

  it("keeps the words of the time and leaves a month or a season without a day", () => {
    assert.equal(parseDate("어제 새벽 2시쯤 전화가 왔어요.", TODAY).approximateTimeText, "어제 새벽 2시쯤");
    const since = parseDate("작년 여름부터 연락이 없어요.", TODAY);
    assert.deepEqual([since.datetime, since.approximateTimeText], [null, "작년 여름부터"]);
  });
});

describe("a time told already", () => {
  it("is laid out as the sentence has it", () => {
    assert.equal(sixW("올해 초부터 팀장님이 회의 때마다 저를 비웃었어요.").when, "올해 초부터");
    assert.equal(sixW("어젯밤 늦게 남편이 술에 취해 들어왔어요.").when, "어젯밤 늦게");
  });

  it("is not asked for again, however rough it is", () => {
    const asks = (text: string) => followUpOptions(inspectText(text, { referenceDate: TODAY }), [], text).includes("시점");
    assert.equal(asks("재작년 봄부터 과장님이 저를 무시했어요."), false);
    assert.equal(asks("두 달 전에 룸메이트가 제 돈을 가져갔어요."), false);
    assert.equal(asks("저녁에 룸메이트가 제 돈을 가져갔어요."), true);
    assert.equal(asks("룸메이트가 제 돈을 가져갔어요."), true);
  });

  it("is a month, a season or a year at least", () => {
    for (const told of ["작년 3월부터 그랬어요", "지난 겨울에 헤어졌어요", "3년 전에 빌려줬어요", "추석 때 다퉜어요", "중학교 3학년 때 전학 왔어요"]) assert.equal(tellsWhen(told), true, told);
    for (const open of ["그때 맞았어요", "요즘 자꾸 연락해요", "밤 11시쯤 찾아왔어요", "내일까지 달래요", "회식 때 그랬어요", "세 달 동안 그랬어요"]) assert.equal(tellsWhen(open), false, open);
  });
});
