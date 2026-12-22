/**
 * The word lattice of the spacing model (spacing-lattice.ts): a run written without spaces read as words, each a head
 * the dictionaries know and the particles or endings written on to it. The features of the model are made from these
 * readings, so the readings are fixed here. Where a word of the text really starts is the model's call
 * (spacing.test.ts), not the lattice's.
 */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { cheapestReading, forgetting, headOf, latticeOf, learnWords } from "./spacing-lattice";

/** The cheapest reading: words apart by " | ", the head of a word and what is written on to it by "·". */
const read = (run: string) => cheapestReading(Array.from(run)).join(" | ");
const kindOf = (word: string) => headOf(Array.from(word))?.kind;

describe("spacing lattice", () => {
  afterEach(() => {
    forgetting();
    learnWords([]);
  });

  it("reads a noun and the particles written on to it as one word", () => {
    assert.equal(read("학교에서는"), "학교·에서는");
    assert.equal(read("친구랑은"), "친구·랑은");
    assert.equal(read("회사까지만"), "회사·까지만");
    assert.equal(read("집에서도"), "집·에서도");
  });

  it("reads a verb in the form it is written in, with its ending", () => {
    assert.equal(read("밀쳤어요"), "밀쳤·어요");
    assert.equal(read("때렸는데"), "때렸·는데");
    assert.equal(read("힘들었습니다"), "힘들·었습니다");
    assert.deepEqual(headOf(Array.from("밀쳤어요")), { head: "밀치", kind: "v", joint: 2 });
  });

  it("finds the words of a run", () => {
    assert.equal(read("어제민수가저를밀쳤어요"), "어제 | 민수·가 | 저·를 | 밀쳤·어요");
    assert.equal(read("학교에서친구가때렸어요"), "학교·에서 | 친구·가 | 때렸·어요");
    assert.equal(read("공부하고있어요"), "공부·하고 | 있·어요");
    assert.equal(read("할수있어요"), "할 | 수 | 있·어요");
  });

  it("reads 못 and 안 before a verb as words of their own", () => {
    assert.equal(read("못갔어요"), "못 | 갔·어요");
    assert.equal(read("못받았어요"), "못 | 받·았어요");
    assert.equal(read("안먹었어요"), "안 | 먹·었어요");
    assert.equal(read("돈을안갚았어요"), "돈·을 | 안 | 갚·았어요");
  });

  it("leaves a word whole that only starts with 못 or 안", () => {
    assert.equal(read("안경을"), "안경·을");
    assert.equal(read("안내를"), "안내·를");
    assert.equal(read("못된"), "못된");
    assert.equal(read("못을"), "못·을");
  });

  it("keeps a full name whole and starts a word at the noun a person is called by", () => {
    assert.equal(read("김민수씨가"), "김민수·씨가");
    assert.equal(read("민수형이"), "민수 | 형·이");
    assert.equal(read("박지훈선생님께"), "박지훈 | 선생님·께");
    assert.equal(read("준기형이불렀어요"), "준기 | 형·이 | 불렀·어요");
  });

  it("reads 양 and 군 written on to a full name as what the young are called", () => {
    assert.equal(read("한그루양의"), "한그루 | 양·의");
    assert.equal(read("김민수군이"), "김민수 | 군·이");
    assert.equal(read("지원군이"), "지원군·이");
  });

  it("takes a surname and a dictionary word for a name only where the name ends the run", () => {
    assert.equal(read("이정재의"), "이정재·의");
    assert.equal(read("임명동의안을"), "임명 | 동의 | 안·을");
  });

  it("keeps a long word of the dictionaries whole: a country, a shop, a loanword", () => {
    assert.equal(read("베트남에서"), "베트남·에서");
    assert.equal(read("인도네시아에서"), "인도네시아·에서");
    assert.equal(read("맥도날드에서"), "맥도날드·에서");
    assert.equal(read("아르바이트를"), "아르바이트·를");
    assert.equal(read("애니메이션을"), "애니메이션·을");
  });

  it("does not take the villages that begin with 내 for words anyone writes", () => {
    // The dictionary lists 내원리 and 263 more places that begin with 내, each at a cost a counted word has.
    assert.equal(read("내원리"), "내 | 원리");
    assert.equal(kindOf("내원리"), "u");
  });

  it("says where its cheapest reading starts a word and how much it wants the word", () => {
    const { pass, kinds, margin } = latticeOf(Array.from("친구가저를때렸어요"));
    assert.deepEqual(pass.map((mark, at) => (mark === "B" ? at : -1)).filter((at) => at > 0), [3, 5]);
    assert.equal(kinds[3], "n1f");
    assert.equal(kinds[5], "f1v");
    assert.ok(margin[3] > 0 && margin[5] > 0);
    // Inside 친구 the reading starts no word, and one there would cost more.
    assert.equal(pass[1], "H");
    assert.ok(margin[1] < 0);
  });

  it("reads 짜리, 가량 and 어치 written on to a word as part of that word", () => {
    assert.equal(read("얼마짜리인지"), "얼마짜리·인지");
    assert.equal(read("반나절짜리"), "반나절짜리");
    assert.equal(read("절반가량이"), "절반가량·이");
    assert.equal(read("이틀가량을"), "이틀가량·을");
    assert.deepEqual(headOf(Array.from("절반가량이")), { head: "절반가량", kind: "n", joint: 4 });
  });

  it("reads a verb that starts with 내, and a verb done to someone, as one word", () => {
    assert.equal(read("내쫓겼어요"), "내쫓겼·어요");
    assert.equal(read("내맡겼어요"), "내맡겼·어요");
    assert.equal(read("붙들렸어요"), "붙들렸·어요");
    assert.equal(read("따라잡혔어요"), "따라잡혔·어요");
    assert.deepEqual(headOf(Array.from("내쫓겼어요")), { head: "내쫓기", kind: "v", joint: 3 });
    // 내 before a noun stays a word of its own.
    assert.equal(read("직장내괴롭힘"), "직장 | 내 | 괴롭힘");
  });

  it("reads 적 written on to a noun as one word with 으로 or the copula, and before a noun", () => {
    assert.equal(read("압도적이었어요"), "압도적·이었어요");
    assert.equal(read("공격적이에요"), "공격적·이에요");
    assert.equal(read("개인적으로"), "개인적·으로");
    assert.equal(read("일방적인통보였어요"), "일방적·인 | 통보·였어요");
    assert.equal(read("정신적고통이커요"), "정신적 | 고통·이 | 커·요");
    // 적 as a word of its own: the time something happened, and the verb 적다.
    assert.equal(read("당한적이있어요"), "당한 | 적이 | 있·어요");
    assert.equal(read("메모적어놨어요"), "메모 | 적·어 | 놨·어요");
  });

  it("reads 인 after a noun as the copula before the noun it describes", () => {
    assert.equal(read("담임인"), "담임·인");
    assert.equal(read("범인인줄몰랐어요"), "범인·인 | 줄 | 몰랐·어요");
    assert.equal(read("거짓말인지몰라요"), "거짓말·인지 | 몰라·요");
    assert.deepEqual(headOf(Array.from("담임인")), { head: "담임", kind: "n", joint: 2 });
  });

  it("reads 더, 던, 래 and 든 after a vowel as an ending with the copula left out", () => {
    assert.equal(read("의사더라고요"), "의사·더라고요");
    assert.equal(read("변호사던데요"), "변호사·던데요");
    assert.equal(read("사기래요"), "사기·래요");
    assert.equal(read("누구든"), "누구·든");
    // 더 as a word of its own.
    assert.equal(read("커피더주세요"), "커피 | 더 | 주·세요");
  });

  it("reads 와요, 오면 and 옵니다 after a noun and its particle as 오다", () => {
    assert.equal(read("연락이와요"), "연락·이 | 와·요");
    assert.equal(read("전화가와요"), "전화·가 | 와·요");
    assert.equal(read("연락이오면"), "연락·이 | 오·면");
    assert.equal(read("소식이옵니다"), "소식·이 | 옵·니다");
    assert.equal(read("동생이와서"), "동생·이 | 와·서");
    // 와 as the particle it is.
    assert.equal(read("친구와저는"), "친구·와 | 저·는");
    assert.equal(read("지훈이와저는"), "지훈·이와 | 저·는");
  });

  it("keeps a word for who someone is whole, though no dictionary has it as one word", () => {
    assert.equal(read("여자친구가"), "여자친구·가");
    assert.equal(read("사촌동생이랑"), "사촌동생·이랑");
    assert.equal(read("담임선생님께"), "담임선생님·께");
    assert.equal(read("전남친이"), "전남친·이");
  });

  it("reads 일 after a noun as the copula before 때", () => {
    assert.equal(read("학생일때"), "학생·일 | 때");
    assert.equal(read("직원일때는"), "직원·일 | 때·는");
  });

  it("reads the particle after a number by how the number is read, and either form after Latin letters", () => {
    assert.equal(read("3으로"), "3·으로");
    assert.equal(read("7로"), "7·로");
    assert.equal(read("6을"), "6·을");
    assert.equal(read("2를"), "2·를");
    assert.equal(read("1234567890으로"), "1234567890·으로");
    assert.equal(read("DM으로"), "DM·으로");
    assert.equal(read("PC를"), "PC·를");
    // No particle: 은 is not written after 3 (삼은 is), and 3은행 is three banks.
    assert.equal(read("3은행에"), "3 | 은행·에");
  });

  it("reads a long run of digits or of letters as one word", () => {
    assert.equal(read("7".repeat(4000) + "원을"), "7".repeat(4000) + "원·을");
    assert.equal(read("z".repeat(4000) + "를"), "z".repeat(4000) + "·를");
    assert.equal(read("ㅋ".repeat(4000)), "ㅋ".repeat(4000));
  });

  it("reads a word it was told the text has", () => {
    assert.equal(read("스크린샷으로"), "스크린 | 샷으·로");
    learnWords(["스크린샷"]);
    assert.equal(read("스크린샷으로"), "스크린샷·으로");
    learnWords([]);
    assert.equal(read("스크린샷으로"), "스크린 | 샷으·로");
  });

  it("forgets a name, a noun or a stem only while it is told to", () => {
    assert.deepEqual([kindOf("민수가"), kindOf("학교에서"), kindOf("밀쳤어요")], ["p", "n", "v"]);
    forgetting((word, list) => (list === "name" && word === "민수") || (list === "noun" && word === "학교") || (list === "stem" && word === "밀치"));
    assert.notEqual(kindOf("민수가"), "p");
    assert.notEqual(kindOf("학교에서"), "n");
    assert.notEqual(kindOf("밀쳤어요"), "v");
    assert.equal(read("밀쳤어요"), "밀 | 쳤·어요");
    forgetting();
    assert.deepEqual([kindOf("민수가"), kindOf("학교에서"), kindOf("밀쳤어요")], ["p", "n", "v"]);
    assert.equal(read("밀쳤어요"), "밀쳤·어요");
  });
});
