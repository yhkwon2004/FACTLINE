import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractRelations } from "./relations";
import { findMentions, namesInText } from "./mentions";
import { splitSentences, tokenize } from "./text";

const people = (sentence: string) => findMentions(sentence, tokenize(sentence), { knownNames: namesInText([sentence]) }).filter((m) => !m.firstPerson);
const read = (sentence: string) => people(sentence).map((m) => m.text);
const pairs = (text: string) => extractRelations(text, splitSentences(text)).map((r) => `${r.actor}>${r.target}`);

describe("names that hide whose they are", () => {
  it("reads marks in place of a name as someone", () => {
    for (const [sentence, name] of [
      ["서○○이 제 가방을 던졌어요.", "서○○"], ["서OO는 연락을 끊었어요.", "서OO"], ["서*현이 저를 밀쳤어요.", "서*현"], ["서ㅇㅇ가 욕을 했어요.", "서ㅇㅇ"],
      ["남궁○○은 돈을 갚지 않았다.", "남궁○○"], ["○○이가 저를 놀렸어요.", "○○"], ["서○○ 과장이 저를 불렀어요.", "서○○ 과장"],
    ]) assert.deepEqual(read(sentence), [name], sentence);
    // The text tells of a person, whom it does not name.
    assert.ok(people("서○○이 제 가방을 던졌어요.").every((m) => m.kind === "person" && m.ambiguous));
  });

  it("reads one letter as someone, and not where it tells things apart", () => {
    for (const [sentence, name] of [
      ["B가 저한테 욕했어요.", "B"], ["B씨는 돈을 안 갚았어요.", "B씨"], ["ㄴ씨가 저를 따라왔어요.", "ㄴ씨"], ["친구 B한테 맞았어요.", "B"], ["같은 반 B가 저를 놀렸어요.", "B"], ["우리 팀 B가 저를 무시했어요.", "B"],
    ]) assert.ok(read(sentence).includes(name), `${sentence} ${read(sentence)}`);
    for (const sentence of ["비타민 B를 먹었어요.", "플랜 B가 필요해요.", "주차장 B구역에 세웠어요.", "혈액형이 B래요.", "그 카드는 A등급이에요."]) assert.deepEqual(read(sentence), [], sentence);
  });

  it("reads a surname with 모, and leaves aunts and parents alone", () => {
    for (const [sentence, name] of [
      ["서 모 씨가 저를 때렸어요.", "서 모 씨"], ["서모 씨가 저를 때렸어요.", "서모 씨"], ["서모씨가 저를 때렸어요.", "서모씨"], ["이 모 씨는 돈을 갚지 않았다.", "이 모 씨"],
      // 나 is a surname too.
      ["나 모 씨가 저를 불렀어요.", "나 모 씨"], ["나모 씨는 연락을 끊었어요.", "나모 씨"], ["저를 밀친 사람이 나 모 씨예요.", "나 모 씨"],
    ]) assert.deepEqual(read(sentence), [name], sentence);
    assert.deepEqual(read("이모가 저를 불렀어요."), ["이모"]);
    assert.ok(people("이모가 저를 불렀어요.").every((m) => m.ambiguous));
  });

  it("leaves out what brackets note of someone", () => {
    for (const [sentence, name] of [
      ["서지안(41)씨가 저를 밀쳤어요.", "서지안"], ["서지안(41) 씨가 저를 밀쳤어요.", "서지안"], ["서모(41) 씨가 저를 밀쳤어요.", "서모"], ["B(여, 27세)가 신고했다.", "B"], ["서○○(남·41세)은 자리를 떠났다.", "서○○"], ["서모(가해자)가 저를 때렸어요.", "서모"],
    ]) assert.deepEqual(read(sentence), [name], sentence);
    assert.deepEqual(read("회의(3시)에 늦었어요."), []);
  });

  it("reads a firm by its form, its trade or its name", () => {
    for (const [sentence, firm] of [["(주)누리가 월급을 안 줬어요.", "(주)누리"], ["누리(주)는 계약을 어겼다.", "누리(주)"], ["주식회사 누리가 저를 해고했어요.", "주식회사 누리"], ["누리건설이 공사비를 안 줬어요.", "누리건설"], ["법무법인 누리에 사건을 맡겼어요.", "법무법인 누리"]]) {
      const found = people(sentence);
      assert.deepEqual(found.map((m) => [m.text, m.kind]), [[firm, "organization"]], sentence);
    }
    for (const sentence of ["건강식품이 왔어요.", "교통카드가 없어졌어요.", "중고자동차를 샀어요.", "문화재가 있어요.", "주전자가 깨졌어요."]) assert.deepEqual(read(sentence), [], sentence);
    // Where something was done is who did it, for a firm or an office.
    assert.deepEqual(pairs("㈜누리에서 저를 해고했어요."), ["㈜누리>저"]);
    assert.deepEqual(pairs("누리 주식회사에서 저를 해고했어요."), ["누리 주식회사>저"]);
    assert.deepEqual(pairs("OO중학교에서 저한테 전화했어요."), ["OO중학교>저"]);
  });

  it("keeps the name of a place in one word", () => {
    for (const [sentence, place] of [["해누리초등학교에서 저한테 연락했어요.", "해누리초등학교"], ["어제 저녁에 가온누리아파트에서 이웃이 소리를 질렀어요.", "가온누리아파트"]]) assert.ok(tokenize(sentence).some((t) => t.stem === place), sentence);
    // Where a space is lost after who acts, the words still part.
    assert.ok(tokenize("엄마가병원에서 저를 기다렸어요.").some((t) => t.stem === "엄마"));
  });

  it("tells who does something from a name with 이 before another noun for people", () => {
    assert.deepEqual(pairs("서지안이 친구한테 제 사진을 보냈어요.").slice(0, 1), ["서지안>친구"]);
    assert.ok(people("서지안이 경찰에 신고했어요.").some((m) => m.text === "서지안"));
  });

  it("reads a small letter, a number after what someone is called, and the parties of a contract", () => {
    for (const [sentence, name] of [
      ["ㄱ이 저를 밀쳤어요.", "ㄱ"], ["저는 ㄴ한테 돈을 줬어요.", "ㄴ"], ["친구1이 제 옷을 숨겼어요.", "친구1"], ["가해학생2는 제 가방을 던졌어요.", "가해학생2"], ["주식회사 ○○푸드가 저를 해고했어요.", "주식회사 ○○푸드"],
    ]) assert.deepEqual(read(sentence), [name], sentence);
    // The number written apart, and not how many of them, how much or how old.
    for (const [sentence, name] of [["친구 1이 제 옷을 숨겼어요.", "친구 1"], ["저는 직원 2한테 돈을 줬어요.", "직원 2"], ["가해학생 3은 제 가방을 던졌어요.", "가해학생 3"]]) assert.deepEqual(read(sentence), [name], sentence);
    for (const [sentence, name] of [["친구 2명이 제 옷을 숨겼어요.", "친구"], ["동생 3살 때 다쳤어요.", "동생"], ["경비 30만 원을 냈어요.", ""]]) assert.deepEqual(read(sentence).filter(Boolean), name ? [name] : [], sentence);
    assert.deepEqual(pairs("갑은 을에게 물건을 보냈다. 을은 갑에게 돈을 주지 않았다."), ["갑>을", "을>갑"]);
    // Where a text has no such parties they are the words they are elsewhere.
    for (const sentence of ["담배 두 갑을 샀어요.", "화를 내다가 병이 깨졌어요.", "이제 정이 떨어졌어요.", "ㅋㅋ이 달렸어요."]) assert.deepEqual(read(sentence), [], sentence);
  });
});
