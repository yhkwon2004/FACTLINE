import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { leavesOpen, notFirsthand, readDetail, sceneOf, seenByOther, setsRight, SKIP, sourceOf, turnedDownFor } from "./details";

const TODAY = "2027-01-01";
const BASE = " (2027년 1월 1일 기준)", EARLIER = " (2026년 12월 28일 기준)";
const where = (answer: string) => readDetail("장소", answer, TODAY)?.location ?? null;
const source = (answer: string) => readDetail("알게 된 경위", answer, TODAY)?.basis ?? null;
const when = (answer: string, told?: string) => {
  const read = readDetail("시점", answer, TODAY, told);
  return read?.datetime ?? read?.timeText ?? null;
};
/** When and where of a message that says nothing else, as one line ("어제 @ 회사"). */
const scene = (message: string, asked?: string) => {
  const found = sceneOf(message, asked);
  return found && `${found.when ?? ""}@${found.where ?? ""}`;
};

describe("what a short answer puts on the record", () => {
  it("reads a place however it is said", () => {
    for (const [answer, place] of [
      ["학교요", "학교"], ["집이요", "집"], ["우리 집", "우리 집"], ["길거리", "길거리"], ["강남역 근처요", "강남역 근처"], ["지하철 2호선에서요", "지하철 2호선"], ["버스에서요", "버스"], ["차 안이요", "차 안"],
      ["김민수네 집이요", "김민수네 집"], ["XX중학교 3학년 2반 교실이요", "XX중학교 3학년 2반 교실"], ["부산에서 그랬어요", "부산"], ["김해요", "김해"], ["회사에서 있었던 일이에요", "회사"], ["노인정이요", "노인정"],
      // The short endings of a chat, and words an answer starts with that are no part of it.
      ["학교임", "학교"], ["집이여", "집"], ["집에서ㅠㅠ", "집"], ["집ㅇㅇ", "집"], ["걍 집", "집"], ["음 학교요", "학교"], ["네 회사에서요", "회사"], ["아직 학교에서요", "학교"], ["회사였던 거 같음", "회사"], ["회사였나", "회사"],
      ["잘 모르겠지만 학교 근처였던 것 같아요", "학교 근처"], ["정확히는 기억 안 나는데 회사 앞이요", "회사 앞"],
      // More than three words, when they end in a word for a place.
      ["우리 동네 슈퍼 앞", "우리 동네 슈퍼 앞"], ["김민수가 다니는 학원 앞에서요", "김민수가 다니는 학원 앞"], ["집 앞 놀이터 벤치요", "집 앞 놀이터 벤치"], ["어제 갔던 카페 앞에서요", "어제 갔던 카페 앞"],
      // Online, by phone and on the way.
      ["카톡으로요", "카톡"], ["전화로요", "전화"], ["인스타 디엠이요", "인스타 디엠"], ["집에 가다가 맞았어요", "집에 가는 길"], ["학교 끝나고 집에 오는 길에요", "집에 오는 길"],
      // Who did it and when it was are no part of the place.
      ["김민수가 집에서 때렸어요", "집"], ["어제 퇴근하고 회사 앞에서 맞았어요", "회사 앞"], ["회사 주차장에서 그랬어요", "회사 주차장"], ["이모네에서 그랬어요", "이모네"], ["홍대에서 맞았어요", "홍대"],
      // Where the speaker was then.
      ["그때 학교에 있었어요", "학교"], ["그때 저는 집에 있었어요", "집"], ["제가 편의점에서 일하고 있었을 때요", "편의점"],
      // Nor is what points back at the matter.
      ["제가 맞은 건 학교예요", "학교"], ["때린 곳은 학교 앞이에요", "학교 앞"], ["장소는 학교예요", "학교"], ["제가 일하는 편의점에서요", "제가 일하는 편의점"],
    ] as const)
      assert.equal(where(answer), place, answer);
  });

  it("takes the place put in another's stead, and none for one only turned down", () => {
    for (const [answer, place] of [
      ["회사 말고 학교에서요", "학교"], ["회사가 아니라 집이었어요", "집"], ["회사는 아니고 집 앞이었어요", "집 앞"], ["집은 아니고 그냥 길이었어요", "길"], ["회사 말고 어제 갔던 카페 앞에서요", "어제 갔던 카페 앞"],
      ["집이 아니에요", null], ["학교는 아니에요", null], ["거기 아니에요", null], ["집 말고요", null],
    ] as const)
      assert.equal(where(answer), place, answer);
    assert.equal(turnedDownFor("회사가 아니라 집이었어요"), "회사");
    assert.equal(turnedDownFor("집이 아니에요"), null);
    assert.ok(setsRight("학교 말고 집이요") && !setsRight("집이요"));
  });

  it("writes no place for an answer that names none", () => {
    for (const answer of [
      "네", "아니요", "네 기억나요", "알아요", "있어요", "거기요", "그 자리요", "진짜요", "글쎄요", "아무 데나요", "자료에서요", "게임하다가요", "정리해 주세요", "지갑을 잃어버렸어요", "이거 회사로 가요", "이거 회사에 저장돼요", "그때요", "어제요", "지금 집이에요", "정리해요", "알려 줘요",
      "몰라요", "어딘지 모르겠어요", "기억이 안 나요", "말하기 싫어요", "비밀이에요", "딱히 없어요", "말씀드리기 어려워요", "특별한 건 없어요",
    ])
      assert.equal(where(answer), null, answer);
  });

  it("does not take who, what, how often or why for a place", () => {
    for (const answer of [
      "엄마요", "선생님이요", "반 친구요", "같은 반 애요", "직장 상사요", "전 남친이요", "모르는 사람이요", "친구들이요", "김민수요", "경찰이요", "목격자요", "저랑 김민수요", "친구랑요", "친구랑 같이요", "아빠한테요", "선생님께요",
      "혼자요", "저 혼자였어요", "혼자 있을 때요", "아무도요", "둘이요", "폭행이요", "협박이요", "제 잘못이에요", "사실이에요", "주먹으로요", "휴대폰으로요", "30만 원이요", "세 번이요", "네 명이요", "두 번째예요", "3시쯤이요",
      "매일요", "맨날요", "자주요", "갑자기요", "몰래요", "처음이에요", "무서워서요", "술 마시고요", "짜증나요", "맞아요", "이름은 김민수예요", "이거요", "언제요", "작년이요", "가방이요", "한동안이요",
      // How the speaker knows, said where the place was asked.
      "제가 당한 거예요", "제가 겪은 일이에요", "제 일이에요", "제 얘기예요", "본인이에요", "제가 피해자예요", "친구한테 들은 거예요", "전해 들은 얘기예요",
    ])
      assert.equal(where(answer), null, answer);
    // Someone's place is one, and so is every name of a place that is in no list.
    for (const [answer, place] of [
      ["엄마 집이요", "엄마 집"], ["친구네요", "친구네"], ["할머니 댁이요", "할머니 댁"], ["옆집이요", "옆집"], ["스타벅스요", "스타벅스"], ["강남이요", "강남"], ["부산이요", "부산"], ["코노요", "코노"], ["3학년 2반이요", "3학년 2반"],
      ["강남역 3번 출구요", "강남역 3번 출구"], ["자취방이요", "자취방"], ["술집이요", "술집"], ["교실 안이요", "교실 안"], ["길에서요", "길"], ["밭이요", "밭"], ["논에서요", "논"], ["군대요", "군대"], ["시댁이요", "시댁"], ["해외요", "해외"], ["차요", "차"],
    ] as const)
      assert.equal(where(answer), place, answer);
    // A name the lists do not know is no place when the statement speaks of that person.
    assert.equal(readDetail("장소", "한결이요", TODAY)?.location, "한결");
    assert.equal(readDetail("장소", "한결이요", TODAY, null, ["한결"]), null);
  });

  it("reads how the speaker knows, and never makes a witness of someone who was not there", () => {
    for (const [answer, basis] of [
      ["직접 봤어요", "직접 경험"], ["직접요", "직접 경험"], ["제가 당한 거예요", "직접 경험"], ["저요", "직접 경험"], ["제 일이에요", "직접 경험"], ["본인이에요", "직접 경험"], ["제가 당사자예요", "직접 경험"], ["내 눈으로 봄", "직접 경험"],
      ["같이 있었어요", "직접 경험"], ["저도 그 자리에 있었어요", "직접 경험"], ["소리를 들었어요", "직접 경험"], ["제가 맞은 거예요", "직접 경험"],
      ["친구한테 들었어요", "전해 들음"], ["엄마한테요", "전해 들음"], ["친구가 말해줌", "전해 들음"], ["들은 거예요", "전해 들음"], ["소문이요", "전해 들음"], ["다른 사람한테", "전해 들음"], ["아들이 얘기해 줘서 알았어요", "전해 들음"], ["옆에 있던 친구가 봤대요", "전해 들음"],
      ["CCTV로 봤어요", "자료에서 확인"], ["카톡 보고 알았어요", "자료에서 확인"], ["뉴스에서 봤어요", "자료에서 확인"], ["자료에서 확인했어요", "자료에서 확인"], ["문자요", "자료에서 확인"],
      // What follows a "no" is the answer.
      ["제가 본 건 아니고 들었어요", "전해 들음"], ["직접 보진 못했는데 친구한테 들었어요", "전해 들음"], ["들은 게 아니라 직접 봤어요", "직접 경험"], ["보지는 못했고 소리만 들었어요", "직접 경험"],
      // Not seen, not there: how they know stays open.
      ["직접 본 건 아니에요", null], ["못 봤어요", null], ["직접 보진 못했어요", null], ["제가 그 자리에 없었어요", null], ["저는 없었어요", null],
      // "들었어요" of what is not heard.
      ["멍이 들었어요", null], ["치료비가 많이 들었어요", null], ["칼을 들었어요", null], ["마음에 안 들었어요", null], ["힘들었어요", null], ["이상한 느낌이 들었어요", null], ["그렇게 들었어요", "전해 들음"],
      // Something else altogether.
      ["사진도 찍었어요", null], ["그냥 알았어요", null], ["기억 안 나요", null],
      // Someone else who saw it does not tell how the speaker knows, unless they told it.
      ["엄마가 봤어요", null], ["제가 본 건 아니고 어제 동료가 봤어요", null], ["제 동생이 직접 봤어요", null], ["선생님께서 목격하셨어요", null], ["동생이 당했어요", null],
      ["제가 봤어요", "직접 경험"], ["우리가 같이 봤어요", "직접 경험"], ["다 같이 봤어요", "직접 경험"], ["저랑 친구가 봤어요", "직접 경험"], ["제가 당했고 친구가 봤어요", "직접 경험"], ["엄마가 옆에서 봤고 저도 봤어요", "직접 경험"], ["다른 사람이 봤어요", "전해 들음"], ["저는 못 봤고 나중에 들었어요", "전해 들음"],
    ] as const)
      assert.equal(source(answer), basis, answer);
    for (const answer of ["엄마가 봤어요", "제가 본 건 아니고 동료가 봤어요"]) assert.ok(seenByOther(answer), answer);
    for (const answer of ["제가 봤어요", "다른 사람이 봤어요", "못 봤어요"]) assert.ok(!seenByOther(answer), answer);
    for (const answer of ["직접 본 건 아니에요", "못 봤어요", "저는 없었어요"]) assert.ok(notFirsthand(answer), answer);
    for (const answer of ["제가 본 건 아니고 들었어요", "직접 봤어요", "그냥 알았어요"]) assert.ok(!notFirsthand(answer), answer);
  });

  it("reads when it was: a day where one is named, and the words where none is", () => {
    for (const [answer, time] of [
      ["어제요", "2026-12-31T00:00:00+09:00"], ["12월 3일", "2026-12-03T00:00:00+09:00"], ["12/3", "2026-12-03T00:00:00+09:00"], ["12.3", "2026-12-03T00:00:00+09:00"], ["저번 주 금요일이요", "2026-12-25T00:00:00+09:00"],
      ["아까요", "2027-01-01T00:00:00+09:00"], ["방금 전에요", "2027-01-01T00:00:00+09:00"], ["오늘 아침이요", "2027-01-01T00:00:00+09:00"],
      ["작년 여름이요", "작년 여름" + BASE], ["음 작년이요", "작년" + BASE], ["3시쯤이요", "3시쯤"], ["그때 퇴근하는 길이었어요", "퇴근하는 길"],
      ["어제는 아니에요", null], ["오늘은 안 그랬어요", null], ["잘 모르겠어요", null], ["그때요", null],
      // Told in a sentence of its own, and only as far as it says when.
      ["작년 봄에 빌려갔어요", "작년 봄" + BASE], ["두 달 전에 시작됐어요", "두 달 전" + BASE], ["얼마 전부터 시작됐어요", "얼마 전부터" + BASE], ["반년 동안 그랬어요", "반년 동안"], ["제 기억으로는 작년 여름이에요", "작년 여름" + BASE],
      ["제가 맞은 건 작년 봄이에요", "작년 봄" + BASE], ["날짜는 작년 봄이에요", "작년 봄" + BASE], ["그 일은 어제예요", "2026-12-31T00:00:00+09:00"], ["맞은 날은 12월 3일이에요", "2026-12-03T00:00:00+09:00"],
      // Once more, and something or someone of that time.
      ["작년에도 그랬어요", null], ["여름에도 그랬어요", null], ["작년 봄에 산 거예요", null], ["작년에 알게 된 사람이에요", null],
    ] as const)
      assert.equal(when(answer), time, answer);
    // A day named afterwards is a day of the year, month or week that was told.
    for (const [told, answer, time] of [
      ["재작년" + BASE, "12월 3일이요", "2025-12-03T00:00:00+09:00"], ["작년" + EARLIER, "12월 3일이요", "2025-12-03T00:00:00+09:00"], ["지난주" + EARLIER, "금요일이요", "2026-12-25T00:00:00+09:00"], ["지난달" + BASE, "3일이요", "2026-12-03T00:00:00+09:00"],
      ["2024년 여름", "8월 2일", "2024-08-02T00:00:00+09:00"], ["작년" + BASE, "어제요", "2026-12-31T00:00:00+09:00"], ["지난주" + BASE, "3일 전이요", "2026-12-29T00:00:00+09:00"],
    ] as const)
      assert.equal(when(answer, told), time, `${told} + ${answer}`);
  });

  it("leaves the detail empty when the speaker does not know, has none or keeps it to themselves", () => {
    for (const answer of [
      "몰라요", "모름", "몰?루", "ㅁㄹ", "패스", "넘어갈게요", "다음 질문이요", "기억 안 나요", "까먹었어요", "가물가물해요", "비밀이에요", "말 못 해요", "말하기 싫어요", "없어요", "딱히 없어요", "떠오르는 게 없어요", "언젠지 모르겠어요", "정확한 날짜는 기억이 잘 안 나요",
      "말씀드리기 어려워요", "말하기가 좀 곤란해요", "얘기하기 싫어요", "이야기하고 싶지 않아요", "알려 드리기 어려워요", "지금은 말하기 힘들어요", "할 말 없어요", "특별한 건 없어요", "따로 없어요", "더는 없어요",
    ])
      assert.ok(leavesOpen(answer), answer);
    for (const answer of ["학교요", "어제요", "몰라서 물어봤어요", "없던 일이에요", "잘 모르겠지만 학교 근처였던 것 같아요", "말하기 대회에서요", "사람 없는 골목이요"]) assert.ok(!leavesOpen(answer), answer);
    assert.ok(SKIP.test("솔직히 잘 기억이 안 나요") && !SKIP.test("기억나요"));
  });
});

describe("a message that only says how the speaker knows", () => {
  it("is read whatever was asked", () => {
    for (const [message, basis] of [
      ["제가 직접 겪었어요", "직접 경험"], ["제가 당한 거예요", "직접 경험"], ["제가 당했어요", "직접 경험"], ["그건 제가 직접 봤어요", "직접 경험"], ["저도 봤어요", "직접 경험"], ["제 눈으로 봤어요", "직접 경험"], ["제가 본 거예요", "직접 경험"],
      ["제 일이에요", "직접 경험"], ["본인이에요", "직접 경험"], ["제가 피해자예요", "직접 경험"], ["제가 그 자리에 있었어요", "직접 경험"], ["그때 바로 옆에 있었어요", "직접 경험"], ["네, 직접 겪은 일이에요", "직접 경험"],
      ["친구한테 들었어요", "전해 들음"], ["친구한테 들은 거예요", "전해 들음"], ["전해 들은 얘기예요", "전해 들음"], ["친구가 말해줬어요", "전해 들음"], ["우리 엄마가 알려 줬어요", "전해 들음"],
      ["CCTV로 봤어요", "자료에서 확인"], ["자료에서 확인했어요", "자료에서 확인"], ["카톡 보고 알았어요", "자료에서 확인"], ["카톡에 나와 있어요", "자료에서 확인"],
    ] as const)
      assert.equal(sourceOf(message), basis, message);
  });

  it("is nothing else", () => {
    for (const message of [
      "저요", "문자요", "직접 본 건 아니에요", "저는 없었어요", "저도 당했어요", "김민수를 봤어요", "김민수가 때리는 걸 봤어요", "친구한테 맞았어요", "친구한테 욕을 들었어요", "보이스피싱 당했어요", "왕따를 당했어요", "엄마가 여기를 알려 줬어요",
      "김민수가 비밀번호를 알려 줬어요", "제가 그 자리에서 맞았어요", "사진도 찍었어요", "CCTV가 있어요", "카톡으로 욕했어요", "제 일이 아니에요",
    ])
      assert.equal(sourceOf(message), null, message);
  });
});

describe("a message that holds nothing but when and where", () => {
  it("reads the time, the place or both", () => {
    for (const [message, read] of [
      ["어제요", "어제@"], ["어제였어요", "어제@"], ["어제 있었던 일이에요", "어제@"], ["네 어제 일이에요", "어제@"], ["네 근데 어제예요", "어제@"], ["이거 어제 일이에요", "어제@"], ["어제일이에요", "어제@"], ["그 일은 어제였어요", "어제@"], ["12월 3일이에요", "12월 3일@"],
      ["작년 가을이요", "작년 가을@"], ["네, 작년 일이에요", "작년@"], ["저녁 7시쯤이요", "저녁 7시쯤@"], ["중학교 때요", "중학교 때@"], ["퇴근하고요", "퇴근하고@"], ["수업 끝나고요", "수업 끝나고@"], ["방금 전에요", "방금 전@"], ["몇 달 전부터요", "몇 달 전부터@"],
      ["회사에서요", "@회사"], ["회사에서 그랬어요", "@회사"], ["회사에서 있었던 일이에요", "@회사"], ["학교 앞에서요", "@학교 앞"], ["김민수가 집에서요", "@집"], ["김민수가 다니는 학원 앞에서요", "@김민수가 다니는 학원 앞"], ["카톡에서요", "@카톡"],
      ["어제 회사에서요", "어제@회사"], ["작년 여름 학교 운동장에서요", "작년 여름@학교 운동장"], ["저녁에 집에서요", "저녁@집"], ["3월 10일 3시쯤 학교 앞에서요", "3월 10일 3시쯤@학교 앞"], ["어제 작은 방에서요", "어제@작은 방"],
      // What was going on then tells the time as well.
      ["점심시간에 회사 옥상에서요", "점심시간@회사 옥상"], ["쉬는 시간에 교실에서요", "쉬는 시간@교실"], ["학원 끝나고 편의점 앞에서요", "학원 끝나고@편의점 앞"], ["어제 퇴근하고 회사 앞에서요", "어제 퇴근하고@회사 앞"], ["출근길에 지하철에서요", "출근길@지하철"], ["근무 중에 사무실에서요", "근무 중@사무실"],
      // A time that only tells of the place is part of the place.
      ["어제 갔던 카페 앞에서요", "@어제 갔던 카페 앞"], ["작년에 살던 집에서요", "@작년에 살던 집"], ["결혼 전에 살던 집에서요", "@결혼 전에 살던 집"], ["공사 중인 건물에서요", "@공사 중인 건물"],
      // Told under its own name, or put in another's place.
      ["날짜는 작년 가을이에요", "작년 가을@"], ["시간은 저녁 7시쯤이에요", "저녁 7시쯤@"], ["장소는 회사예요", "@회사"], ["회사가 아니라 학교였어요", "@학교"], ["회사 말고 집이요", "@집"], ["시각은 저녁 8시예요", "저녁 8시@"],
      // To be changed to.
      ["장소를 학교로 바꿔 주세요", "@학교"], ["기록의 장소를 집 앞으로 고쳐 주세요", "@집 앞"], ["시간을 저녁 8시로 수정해 주세요", "저녁 8시@"],
    ] as const)
      assert.equal(scene(message), read, message);
    for (const message of ["어제였어요", "회사에서 그랬어요", "학교였어요"]) assert.ok(sceneOf(message)!.back, message);
    for (const message of ["어제요", "회사에서요", "네 어제 일이에요"]) assert.ok(!sceneOf(message)!.back, message);
    assert.ok(sceneOf("장소는 회사예요")!.labelled && !sceneOf("회사에서요")!.labelled);
    assert.ok(sceneOf("학교로 바꿔 주세요")!.labelled && sceneOf("8시로 고쳐 주세요")!.labelled);
  });

  it("reads them out of several sentences that say nothing else", () => {
    for (const [message, read, basis] of [
      ["어제요. 학교에서요.", "어제@학교", null], ["어제였어요.\n회사에서 그랬어요.", "어제@회사", null], ["네. 어제였어요. 제가 직접 겪었어요.", "어제@", "직접 경험"],
      ["친구한테 들었어요. 학교에서 있었던 일이에요.", "@학교", "전해 들음"],
    ] as const) {
      assert.equal(scene(message), read, message);
      assert.equal(sourceOf(message), basis, message);
    }
    for (const message of ["어제요. 김민수가 저를 때렸어요.", "학교에서요. 너무 무서웠어요.", "제가 직접 봤어요. 김민수가 때렸어요."]) {
      assert.equal(scene(message), null, message);
      assert.equal(sourceOf(message), null, message);
    }
  });

  it("names the material and no place when asked how the speaker knows", () => {
    for (const message of ["단톡방에서요", "카톡에서요", "인스타에서요"]) {
      assert.equal(sceneOf(message, "알게 된 경위"), null, message);
      assert.equal(readDetail("알게 된 경위", message, TODAY)?.basis, "자료에서 확인", message);
    }
    assert.equal(scene("학교에서요", "알게 된 경위"), "@학교");
    for (const [message, basis] of [["카톡으로요", "자료에서 확인"], ["선생님께요", "전해 들음"], ["욕을 들었어요", "직접 경험"], ["소문으로 들었어요", "전해 들음"]] as const)
      assert.equal(readDetail("알게 된 경위", message, TODAY)?.basis, basis, message);
  });

  it("takes a place named without 에서 only where one can be expected", () => {
    for (const message of ["학교요", "집이요", "집 앞이요", "강남역이요", "회사 3층이요", "제 방이요", "어제 학교요"]) {
      for (const asked of ["record", "시점", "장소", "알게 된 경위"]) assert.ok(sceneOf(message, asked)?.where, `${message}, ${asked}`);
      for (const asked of ["evidence", "link", undefined]) assert.equal(sceneOf(message, asked), null, `${message}, ${asked}`);
    }
    // "학교였어요" tells where it was, "좋은 학교였어요" what it was like.
    assert.equal(scene("학교였어요"), "@학교");
    assert.equal(scene("좋은 학교였어요"), null);
  });

  it("asked for material, takes no time that may put the answer off and no place where the material is", () => {
    for (const message of ["저녁에요", "저녁 7시쯤이요", "주말이요", "이번 주말에요", "오늘이요", "카톡에서요"]) assert.equal(sceneOf(message, "evidence"), null, message);
    for (const message of ["어제요", "작년 가을이요", "저녁 7시쯤이었어요", "주말이었어요", "회사에서요"]) assert.ok(sceneOf(message, "evidence"), message);
  });

  it("asked when it was, takes the way home for the time", () => {
    assert.equal(sceneOf("그때 퇴근하는 길이었어요", "시점"), null);
    assert.equal(scene("퇴근하는 길이었어요", "장소"), "@퇴근하는 길");
    assert.equal(scene("어제 퇴근하는 길이었어요", "시점"), "어제@퇴근하는 길");
  });

  it("leaves every other message alone", () => {
    for (const message of [
      "", "네", "아니요", "그때요", "이름을 회사로 바꿔 주세요", "김민수로 바꿔 주세요", "집주소를 회사로 바꿔 주세요", "김민수가 저를 때렸어요", "어제 김민수가 저를 때렸어요", "회사에서 맞았어요", "어제 회사에서 넘어졌어요", "어제요?", "회사에서요?", "집이 아니에요", "어제는 아니에요", "학교 말고요",
      "김민수를 만나고 회사에서요", "밥 먹다가 집에서요", "친구랑 집에서요", "김민수한테 회사에서요", "엄마요", "가방이요", "김민수요", "카톡이요", "작년 여름에 이사하고 나서 얼마 안 돼서 그 회사 앞 큰길가에서 그랬어요 진짜로",
    ])
      assert.equal(sceneOf(message, "record"), null, message);
  });
});
