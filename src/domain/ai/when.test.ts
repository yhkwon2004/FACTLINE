import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hourText, keepingHour, parseDate, timeLabel, withHour } from "./dates";
import { anchorOf, answeredWhen, bareAnswer, leftToAsk, onlyWhen, roughly, togetherWhen, toldWhen, WITHIN_DAY, wordsOf, writtenOn } from "./when";

const TODAY = "2027-01-01";
/** What words that count from the day they are written carry. */
const BASE = " (2027년 1월 1일 기준)", EARLIER = " (2026년 12월 28일 기준)";

describe("a time in the user's own words", () => {
  it("takes the time a statement tells when it names no day", () => {
    for (const [quote, words] of [
      ["작년 여름에 김민수가 저를 때렸어요", "작년 여름" + BASE], ["지난주에 김민수가 저를 밀쳤어요", "지난주" + BASE], ["지난달에 월급을 못 받았어요", "지난달" + BASE],
      ["3월에 김민수가 저를 때렸어요", "3월" + BASE], ["작년 11월쯤 김민수가 저를 밀쳤어요.", "작년 11월쯤" + BASE], ["방학 때 맞았어요", "방학 때" + BASE], ["설날에 아버지가 저를 때렸어요", "설날" + BASE],
      ["한 달 전에 맞았어요", "한 달 전" + BASE], ["2시간 전에 맞았어요", "2시간 전" + BASE], ["예전에 맞았어요", "예전" + BASE], ["최근에 연락이 안 돼요", "최근" + BASE],
      // Since then: the word that says so belongs to it.
      ["몇 달 전부터 연락이 와요", "몇 달 전부터" + BASE], ["작년부터 월급을 안 줬어요", "작년부터" + BASE],
      // An hour stands by itself or beside the rest.
      ["3시에 김민수가 저를 때렸어요", "3시"], ["저녁 7시쯤 전화가 왔어요", "저녁 7시쯤"], ["작년 여름 저녁 7시쯤에 맞았어요", "작년 여름 저녁 7시쯤" + BASE],
      // A year in full and a time of one's life mean the same on any day.
      ["2025년 여름에 맞았어요", "2025년 여름"], ["중학교 때 맞았어요", "중학교 때"], ["고1 때 맞았어요", "고1 때"], ["15살 때 맞았어요", "15살 때"],
    ] as const)
      assert.equal(toldWhen(quote, TODAY), words, quote);
  });

  it("tells a time from what only looks like one and from a day still to come", () => {
    for (const quote of [
      "김민수가 저를 때렸어요", "지난달 월급을 못 받았어요", "이번 달 월세를 안 냈어요", "저한테 여름 옷을 던졌어요", "봄이가 저를 때렸어요", "한여름이 저를 때렸어요",
      "3월에 갚겠다고 했어요", "새해에는 갚겠다고 했어요", "이번 달까지 갚겠다고 했어요", "다음 주에 보자고 했어요", "3시까지 오라고 했어요",
    ])
      assert.equal(toldWhen(quote, TODAY), null, quote);
  });

  it("keeps an answer to when it was in the words it was given in", () => {
    for (const [answer, words] of [
      ["작년 여름이요", "작년 여름" + BASE], ["작년", "작년" + BASE], ["저번주", "저번주" + BASE], ["한 달 전쯤", "한 달 전쯤" + BASE], ["작년 이맘때", "작년 이맘때" + BASE], ["추석 때", "추석 때" + BASE],
      ["몇 달 전부터요", "몇 달 전부터" + BASE], ["5월 말", "5월 말" + BASE], ["월요일이요", "월요일" + BASE], ["3일이요", "3일" + BASE], ["요즘 계속요", "요즘 계속" + BASE], ["작년 5월부터 지금까지요", "작년 5월부터 지금까지" + BASE],
      ["작년인 것 같아요", "작년" + BASE], ["작년 가을이었던 걸로 기억해요", "작년 가을" + BASE], ["가을쯤이었나 봐요", "가을쯤" + BASE], ["작년 여름ㅠㅠ", "작년 여름" + BASE],
      ["작년 여름으로 기억해요", "작년 여름" + BASE], ["작년에 그랬던 것 같아요", "작년" + BASE], ["그때가 겨울이었어요", "겨울" + BASE],
      // The matter named after its time.
      ["작년 일이에요", "작년" + BASE], ["며칠 전 거예요", "며칠 전" + BASE], ["작년 여름에 있었던 일이에요", "작년 여름" + BASE],
      // How long ago, and how often.
      ["한참 됐어요", "한참 됐어요" + BASE], ["얼마 안 됐어요", "얼마 안 됐어요" + BASE], ["3년 됐어요", "3년 됐어요" + BASE], ["한 3년 됐어요", "한 3년 됐어요" + BASE], ["일주일 정도 됐어요", "일주일 정도 됐어요" + BASE],
      ["벌써 2년이 넘었어요", "벌써 2년이 넘었어요" + BASE], ["1년 반 됐어요", "1년 반 됐어요" + BASE], ["한 3년 된 것 같아요", "한 3년 된 것 같아요" + BASE], ["3개월이나 됐어요", "3개월이나 됐어요" + BASE], ["두 달 다 돼 가요", "두 달 다 돼 가요" + BASE], ["매일이요", "매일"], ["자주 그래요", "자주"], ["주말마다요", "주말마다"],
      // What was going on then.
      ["퇴근하고요", "퇴근하고"], ["퇴근할 때쯤이었어요", "퇴근할 때쯤"], ["그때 퇴근하는 길이었어요", "퇴근하는 길"], ["수업 끝나고요", "수업 끝나고"], ["점심시간이요", "점심시간"], ["방과 후에요", "방과 후"],
      ["아이 낳고 나서요", "아이 낳고 나서"], ["아이 낳고요", "아이 낳고"], ["시장 갔다 와서요", "시장 갔다 와서"], ["이사 온 뒤부터 쭉이요", "이사 온 뒤부터 쭉"], ["이혼한 뒤로요", "이혼한 뒤로"], ["결혼하고 얼마 안 돼서", "결혼하고 얼마 안 돼서"], ["방학 시작하자마자요", "방학 시작하자마자" + BASE], ["박지훈이 퇴근할 때쯤이었어요", "박지훈이 퇴근할 때쯤"],
      ["3시쯤이요", "3시쯤"], ["밤늦게요", "밤늦게"], ["새벽이었어요", "새벽"], ["2020년", "2020년"], ["초등학교 3학년 때", "초등학교 3학년 때"], ["군대 있을 때요", "군대 있을 때"], ["70년대요", "70년대"],
    ] as const)
      assert.equal(answeredWhen(answer, TODAY), words, answer);
  });

  it("writes nothing down for an answer that tells no time", () => {
    for (const answer of [
      "그때요", "그날이요", "아까 말했잖아요", "저번에 말씀드렸어요", "언젠지 모르겠어요", "기억이 안 나요", "몰라요", "생각해 볼게요", "거짓말이에요", "비밀이에요", "진짜예요",
      "네", "아니요", "회사에서요", "학교요", "전화로요", "엄마요", "김민수하고요", "연설 때문에요", "운전하다가 들었어요", "그때 김민수가 술을 마시고 있었어요", "제가 말했는데요",
      // A plan, not a time it was.
      "주말에 다시 말할게요", "저녁에 적을게요", "주말에 올릴게요", "주말에 보여요", "전에요", "후에요",
      // Something or someone of that time.
      "작년 봄에 산 거예요", "작년에 알게 된 사람이에요",
    ])
      assert.equal(answeredWhen(answer, TODAY), null, answer);
  });

  it("joins what was told before with what was told now, part by part", () => {
    for (const [told, now, joined] of [
      ["작년" + BASE, "여름" + BASE, "작년 여름" + BASE], ["작년 여름" + BASE, "재작년" + BASE, "재작년 여름" + BASE], ["작년 여름" + BASE, "가을" + BASE, "작년 가을" + BASE],
      ["작년 여름" + BASE, "3시쯤", "작년 여름 3시쯤" + BASE], ["3시쯤", "작년" + BASE, "작년 3시쯤" + BASE], ["저녁 7시쯤", "지난주" + BASE, "지난주 저녁 7시쯤" + BASE], ["지난주" + BASE, "금요일" + BASE, "지난주 금요일" + BASE],
      ["고등학교 때", "여름방학 때" + BASE, "고등학교 때 여름방학 때" + BASE], ["중학교 때", "고등학교 때", "고등학교 때"],
      // Words that say it all, or anew, take the place of the others.
      ["작년 여름" + BASE, "작년 여름 7월쯤" + BASE, "작년 여름 7월쯤" + BASE], ["지난달" + BASE, "재작년 겨울" + BASE, "재작년 겨울" + BASE], ["몇 달 전부터" + BASE, "작년 봄" + BASE, "작년 봄" + BASE], [undefined, "작년" + BASE, "작년" + BASE],
      // The day they count from is that of the wider part.
      ["작년" + EARLIER, "여름" + BASE, "작년 여름" + EARLIER], ["작년 여름" + EARLIER, "재작년" + BASE, "재작년 여름" + BASE], ["작년 여름" + EARLIER, "가을" + BASE, "작년 가을" + EARLIER],
    ] as const)
      assert.equal(togetherWhen(told, now), joined, `${told} + ${now}`);
    // Asked about what was told, what was going on then goes after it; told by itself it stands alone.
    for (const [told, now, answered, alone] of [
      ["작년" + BASE, "퇴근할 때쯤", "작년 퇴근할 때쯤" + BASE, "퇴근할 때쯤"], ["작년" + EARLIER, "퇴근할 때쯤", "작년 퇴근할 때쯤" + EARLIER, "퇴근할 때쯤"], ["작년 여름" + BASE, "방과 후", "작년 여름 방과 후" + BASE, "방과 후"],
      // Said anew, it takes the place of what was said of it before.
      ["퇴근할 때", "출근할 때", "출근할 때", "출근할 때"], ["작년 퇴근할 때쯤" + BASE, "출근할 때", "작년 출근할 때" + BASE, "출근할 때"],
    ] as const) {
      assert.equal(togetherWhen(told, now, true), answered, `${told} + ${now}, asked`);
      assert.equal(togetherWhen(told, now), alone, `${told} + ${now}`);
    }
  });

  it("knows what is left to ask of a time told in words", () => {
    for (const [told, left] of [
      ["작년" + BASE, "part"], ["작년쯤" + BASE, "part"], ["2024년", "part"], ["3년 전" + BASE, "part"], ["몇 년 전" + BASE, "part"], ["고등학교 때", "part"],
      ["지난주" + BASE, "weekday"], ["저번 주" + BASE, "weekday"], ["2주 전" + BASE, "weekday"], ["며칠 전" + BASE, "weekday"],
      ["예전" + BASE, "all"], ["얼마 전" + BASE, "all"], ["저녁 7시쯤", "all"], ["3시", "all"], [null, "all"], [undefined, "all"],
      ["작년 봄" + BASE, null], ["두 달 전" + BASE, null], ["지난달" + BASE, null], ["추석 때" + BASE, null], ["작년 3월쯤" + BASE, null], ["고등학교 2학년 여름", null],
    ] as const)
      assert.equal(leftToAsk(told), left, String(told));
    assert.equal(roughly("작년쯤" + BASE), "작년");
  });

  it("knows the words alone, the day they count from and the year, month or week they name", () => {
    assert.equal(wordsOf("작년 여름" + BASE), "작년 여름");
    assert.equal(wordsOf("중학교 때"), "중학교 때");
    assert.equal(writtenOn("작년 여름" + EARLIER), "2026-12-28");
    assert.equal(writtenOn("중학교 때"), null);
    assert.equal(writtenOn(null), null);
    for (const [told, anchor] of [["재작년 겨울" + BASE, "재작년"], ["지난주" + BASE, "지난주"], ["저번 달" + BASE, "저번 달"], ["2024년 여름", "2024년"], ["중학교 때", undefined], [null, undefined]] as const) assert.equal(anchorOf(told), anchor, String(told));
  });

  it("knows a message that holds nothing but a time", () => {
    for (const words of [
      "어제", "어제 저녁", "그저께 밤", "작년 가을", "저녁 7시쯤", "밤늦게", "12월 3일", "3일", "지난주 금요일", "일요일", "주말", "한 달 전쯤", "몇 달 전부터", "중학교 때", "방학 때", "설날", "퇴근할 때", "수업 끝나고",
      "점심시간", "방과 후", "쉬는 시간", "2026년 5월", "크리스마스",
    ])
      assert.ok(onlyWhen(words), words);
    for (const words of ["", "그때", "그날", "회사", "학교 앞", "집에 가다가", "퇴근길", "김민수가 술을 마시고 나서", "술을 마시고 나서", "어제 회사", "어제 맞았어", "말했을 때", "기억 안 날 때", "그림", "엄마"]) assert.ok(!onlyWhen(words), words);
  });
});

describe("how a short answer is closed", () => {
  it("takes off the ending, whatever the speaker closes with", () => {
    for (const [answer, bare] of [
      ["학교요", "학교"], ["학교에요", "학교"], ["학교예요", "학교"], ["집이요", "집"], ["병원이었죠", "병원"], ["사무실이었다", "사무실"], ["마을회관 앞이었지", "마을회관 앞"], ["집에서였어요", "집에서"], ["집에서ㅠㅠ", "집에서"], ["집ㅇㅇ", "집"],
      ["회사 앞이었던 것 같아요", "회사 앞"], ["학교 앞이었던 걸로 기억해요", "학교 앞"], ["겨울이었나", "겨울"],
      // The short endings of a chat, and names that end the same way.
      ["학교임", "학교"], ["집임", "집"], ["학교여", "학교"], ["학교야", "학교"], ["집이야", "집"], ["모임", "모임"], ["동창 모임이요", "동창 모임"], ["부여", "부여"], ["부여요", "부여"], ["급여", "급여"], ["게임", "게임"], ["피시방임", "피시방"],
    ] as const)
      assert.equal(bareAnswer(answer), bare, answer);
  });
});

describe("days in everyday words", () => {
  const day = (text: string) => parseDate(text, TODAY);
  it("counts days and weeks in native words, and takes last night for the day it began", () => {
    for (const [text, datetime, words] of [
      ["사흘 전 회사에서 다쳤어요", "2026-12-29T00:00:00+09:00", "사흘 전"], ["이틀 전에 전화가 왔어요", "2026-12-30T00:00:00+09:00", "이틀 전"], ["열흘 전쯤이요", "2026-12-22T00:00:00+09:00", "열흘 전"], ["보름 전이었어요", "2026-12-17T00:00:00+09:00", "보름 전"],
      ["일주일 전에 김민수가 저를 밀쳤어요", "2026-12-25T00:00:00+09:00", "일주일 전"], ["두 주 전에 맞았어요", "2026-12-18T00:00:00+09:00", "두 주 전"], ["3주 전에 맞았어요", "2026-12-11T00:00:00+09:00", "3주 전"],
      ["어젯밤에 남편이 저를 때렸어요", "2026-12-31T00:00:00+09:00", "어젯밤"], ["간밤에 소리가 났어요", "2026-12-31T00:00:00+09:00", "간밤"], ["지난 밤에 맞았어요", "2026-12-31T00:00:00+09:00", "지난 밤"], ["엊저녁에 전화가 왔어요", "2026-12-31T00:00:00+09:00", "엊저녁"],
      // The hour is read with the night it belongs to, which runs into the next day.
      ["어젯밤 11시에 김민수가 전화했어요", "2026-12-31T23:00:00+09:00", "어젯밤 11시"], ["어젯밤 1시에 전화가 왔어요", "2027-01-01T01:00:00+09:00", "어젯밤 1시"],
    ] as const) {
      assert.equal(day(text).datetime, datetime, text);
      assert.equal(day(text).approximateTimeText, words, text);
    }
  });

  it("names no day for one counted from another day or onward in the story", () => {
    for (const text of [
      "생일 3일 전에 김민수가 저를 때렸어요", "사건 이틀 전에 봤어요", "3일 뒤에 김민수가 다시 찾아왔어요", "이틀 뒤에 또 때렸어요", "3주 뒤에 이사했어요", "다음 날 찾아왔어요",
      "3일 전화를 안 받았어요", "3일 전부터 연락이 와요", "작년 여름에 김민수가 저를 때렸어요", "한 달 전에 맞았어요", "2시간 전에 맞았어요",
    ])
      assert.equal(day(text).datetime, null, text);
    // What is still to come counts onward from today.
    assert.equal(day("3일 뒤에 갚겠다고 했어요").datetime, "2027-01-04T00:00:00+09:00");
  });

  it("puts an hour on a day, and another in its place only when the words say so", () => {
    const bare = "2026-12-31T00:00:00+09:00", seven = "2026-12-31T19:00:00+09:00", three = "2026-12-31T03:00:00+09:00";
    for (const [at, words, wrong, named, hour] of [
      [bare, "저녁 7시쯤", null, false, "19:00"], [bare, "8시", null, false, "08:00"], [bare, "저녁", null, false, null],
      // One is there already.
      [seven, "저녁 8시", null, false, null], [seven, "저녁 8시", null, true, "20:00"], [seven, "저녁 8시", "7시", false, "20:00"], [seven, "저녁 8시", "저녁 7시", false, "20:00"], [seven, "저녁 8시", "5시", false, null], [seven, "저녁 8시", "회사", false, null],
      // Without its half of the day it is the one near the old, and the half alone sets the half right.
      [seven, "8시", null, true, "20:00"], [seven, "11시 반", null, true, "23:30"], [three, "4시", null, true, "04:00"], [three, "오후 3시", null, false, "15:00"], [seven, "저녁 7시", null, false, null], [seven, "7시", null, false, null],
      // Noon and midnight told as such, and "12시" that may be either; an hour that neither half brings near is left open.
      [seven, "낮 12시", null, true, "12:00"], [three, "낮 12시", null, true, "12:00"], [seven, "밤 12시", null, true, "23:59"], [seven, "12시", null, true, null], ["2026-12-31T14:00:00+09:00", "12시 반", null, true, "12:30"], ["2026-12-31T21:00:00+09:00", "1시", null, true, null],
      // Stored in UTC it is the same hour.
      ["2026-12-31T10:00:00.000Z", "8시", null, true, "20:00"],
    ] as const)
      assert.equal(withHour(at, words, wrong, named)?.datetime ?? null, hour && `2026-12-31T${hour}:00+09:00`, `${at} ${words} ${wrong} ${named}`);
    assert.equal(hourText(seven), "오후 7시");
    assert.equal(hourText("2026-12-31T00:30:00+09:00"), "오전 12시 30분");
    for (const at of [bare, null]) assert.equal(hourText(at), "");
    // A day set right keeps the hour, unless it brings its own.
    assert.equal(keepingHour("2026-12-30T00:00:00+09:00", seven), "2026-12-30T19:00:00+09:00");
    for (const told of [bare, null]) assert.equal(keepingHour("2026-12-30T00:00:00+09:00", told), "2026-12-30T00:00:00+09:00");
    assert.equal(keepingHour("2026-12-30T21:00:00+09:00", seven), "2026-12-30T21:00:00+09:00");
  });

  it("tells a part of a day by what was going on in it from a time that names another day", () => {
    for (const words of ["점심시간", "쉬는 시간", "퇴근할 때", "퇴근하고", "학원 끝나고", "출근길", "점심 먹고", "수업 중", "3교시", "방과 후"]) assert.ok(WITHIN_DAY.test(words), words);
    for (const words of ["작년 여름", "이사하고 나서", "결혼 초기", "지난주", "중학교 때", "두 달 전", "명절"]) assert.ok(!WITHIN_DAY.test(words), words);
  });

  it("says that the half of the day is open when an hour was told without it", () => {
    for (const [text, label] of [
      ["어제 3시에 맞았어요", "12월 31일 오전 3:00쯤 (오전·오후 확인 필요)"], ["12월 3일 3:30에 맞았어요", "12월 3일 오전 3:30쯤 (연도, 오전·오후 확인 필요)"], ["어제 열 시쯤이요", "12월 31일 오전 10:00쯤 (오전·오후 확인 필요)"],
      ["어제 12시에 맞았어요", "12월 31일 오후 12:00쯤 (오전·오후 확인 필요)"],
      ["어제 낮 12시에 맞았어요", "12월 31일 오후 12:00쯤"], ["어제 오후 3시에 맞았어요", "12월 31일 오후 3:00쯤"], ["어제 14시에 맞았어요", "12월 31일 오후 2:00쯤"], ["12월 3일에 맞았어요", "2026년 12월 3일 (연도 확인 필요)"], ["어제 맞았어요", "2026년 12월 31일"],
    ] as const)
      assert.equal(timeLabel(day(text)), label, text);
  });
});
