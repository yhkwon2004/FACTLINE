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
    assert.equal(read("당한적이있어요"), "당한 | 적·이 | 있·어요");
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
    // 사실이옵니다, 부탁이오니: the humble copula after what does not come.
    assert.equal(read("사실이옵니다"), "사실·이옵니다");
    assert.equal(read("부탁이오니"), "부탁·이오니");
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
    // MP3가, EV6를: the digit after letters may be read in English.
    assert.equal(read("MP3가"), "MP | 3·가");
    assert.equal(read("EV6를"), "EV | 6·를");
    assert.equal(read("PC를"), "PC·를");
    // No particle: 은 is not written after 3 (삼은 is), and 3은행 is three banks.
    assert.equal(read("3은행에"), "3 | 은행·에");
  });

  it("reads a long run of digits or of letters as one word", () => {
    assert.equal(read("7".repeat(4000) + "원을"), "7".repeat(4000) + "원·을");
    assert.equal(read("z".repeat(4000) + "를"), "z".repeat(4000) + "·를");
    assert.equal(read("ㅋ".repeat(4000)), "ㅋ".repeat(4000));
  });

  it("keeps the ㅂ of a stem that keeps it, and reads short forms without another particle", () => {
    // 입다 keeps its ㅂ (입어요), so 이왔 is no form of it; 와 stands for the ㅂ of 돕다 and 곱다 only.
    assert.equal(read("주인이왔어요"), "주인·이 | 왔·어요");
    assert.equal(read("도와주세요").startsWith("도와"), true);
    assert.equal(read("고마워요"), "고마워·요");
    // 건을: of the noun 건, not 건 for 것은.
    assert.equal(read("노무사건을"), "노무 | 사건·을");
  });

  it("gives a word for who someone is only the endings such a word takes", () => {
    assert.equal(read("동아리장소가"), "동아리 | 장소·가");
    assert.equal(read("성범죄자료를"), "성범죄 | 자료·를");
    assert.equal(read("대학생용으로"), "대학생용·으로");
    assert.equal(read("변호사비가"), "변호사비·가");
  });

  it("reads 말고 after a word, but not out of 거짓말 and a verb", () => {
    assert.equal(read("현우말고"), "현우·말고");
    assert.equal(read("거짓말고치라고"), "거짓말 | 고치·라고");
  });

  it("reads a noun of one syllable with the particle it takes", () => {
    assert.equal(read("팔에멍이들었어요"), "팔·에 | 멍·이 | 들·었어요");
    assert.equal(read("물컵을던졌어요"), "물컵·을 | 던졌·어요");
    assert.equal(read("남탓만해요"), "남 | 탓·만 | 해·요");
  });

  it("reads what 지다 and 하다 are written on to as one word", () => {
    assert.equal(read("사이가멀어졌어요"), "사이·가 | 멀어졌·어요");
    assert.equal(read("분위기가험악해졌어요"), "분위기·가 | 험악·해졌어요");
    assert.equal(read("동생이무서워했어요"), "동생·이 | 무서워했·어요");
    assert.equal(read("많이힘들어하세요"), "많이 | 힘들어하·세요");
  });

  it("reads the honorific copula after someone, and 놓다 drawn into one syllable", () => {
    assert.equal(read("이분이누구세요"), "이분·이 | 누구·세요");
    assert.equal(read("제어머니세요"), "제 | 어머니·세요");
    assert.equal(read("칼을내려놨어요"), "칼·을 | 내려놨·어요");
    assert.equal(read("다털어놨대요"), "다 | 털어놨·대요");
  });

  it("knows the verbs of the dictionary that are made of two", () => {
    assert.equal(read("집에들이닥쳤어요"), "집·에 | 들이닥쳤·어요");
    assert.equal(read("사건에휘말렸어요"), "사건·에 | 휘말렸·어요");
    assert.equal(read("죄를뒤집어씌웠어요"), "죄·를 | 뒤집어씌웠·어요");
    assert.equal(read("소문을퍼뜨렸대요"), "소문·을 | 퍼뜨렸·대요");
    assert.equal(read("돈을돌려받았어요"), "돈·을 | 돌려받·았어요");
    assert.equal(read("소문내겠대요"), "소문내·겠대요");
  });

  it("does not take the first syllable of the next word for a particle", () => {
    assert.equal(read("언니만났어요"), "언니 | 만났·어요");
    assert.equal(read("언니만울었어요"), "언니·만 | 울·었어요");
    assert.equal(read("화면만만졌어요"), "화면·만 | 만졌·어요");
    assert.equal(read("돈이나갔어요"), "돈·이 | 나갔·어요");
    assert.equal(read("짐을들고나갔어요"), "짐·을 | 들·고 | 나갔·어요");
    assert.equal(read("집에서나왔어요"), "집·에서 | 나왔·어요");
    assert.equal(read("오늘서윤이가왔어요"), "오늘 | 서윤·이가 | 왔·어요");
    assert.equal(read("여기서기다렸어요"), "여기·서 | 기다렸·어요");
    assert.equal(read("누가서아를때렸어요"), "누가 | 서아·를 | 때렸·어요");
    assert.equal(read("걸로고쳐주세요"), "걸로 | 고쳐 | 주·세요");
    assert.equal(read("중재를요청했어요"), "중재·를 | 요청·했어요");
    assert.equal(read("비밀이지켜지나요"), "비밀·이 | 지켜지·나요");
    assert.equal(read("달마다만원씩냈어요"), "달·마다 | 만원·씩 | 냈·어요");
  });

  it("does not read a verb and its ending as the copula or as a noun", () => {
    assert.equal(read("소문이나서힘들어요"), "소문·이 | 나·서 | 힘들·어요");
    assert.equal(read("기분이좋아서웃었어요"), "기분·이 | 좋·아서 | 웃·었어요");
    assert.equal(read("안주면신고한대요"), "안주·면 | 신고·한대요");
    assert.equal(read("친구가발로찼어요"), "친구·가 | 발·로 | 찼·어요");
    assert.equal(read("끌고가서때렸어요"), "끌·고 | 가·서 | 때렸·어요");
    assert.equal(read("와서장을봤어요"), "와·서 | 장·을 | 봤·어요");
    assert.equal(read("이상한글을올렸어요"), "이상한 | 글·을 | 올렸·어요");
    assert.equal(read("눈물이나요"), "눈물·이 | 나·요");
    // 만든, 가서: a stem in ㄹ takes no 은, and one in ㅏ no 아.
    assert.equal(read("말로만들은얘기예요"), "말로·만 | 들·은 | 얘기·예요");
    assert.equal(read("제가아는사람이에요"), "제·가 | 아·는 | 사람·이에요");
  });

  it("reads 해 before 주다 and 보다 as the end of the word before it, and 한 before a counter as a number", () => {
    assert.equal(read("확인해주세요"), "확인·해 | 주·세요");
    assert.equal(read("친구한명이봤어요"), "친구 | 한 | 명·이 | 봤·어요");
    assert.equal(read("여러번말했어요"), "여러 | 번 | 말했·어요");
    assert.equal(read("방금한말이에요"), "방금·한 | 말·이에요");
    assert.equal(read("막을수없었어요"), "막·을 | 수 | 없·었어요");
  });

  it("reads 이 as a particle before 제, and an adverb without the particles it does not take", () => {
    assert.equal(read("사람이제가방을가져갔어요"), "사람·이 | 제 | 가방·을 | 가져갔·어요");
    assert.equal(read("너무지쳐서누웠어요"), "너무 | 지쳐·서 | 누웠·어요");
    assert.equal(read("이제지쳤어요"), "이제 | 지쳤·어요");
    assert.equal(read("그날이먼저예요"), "그날·이 | 먼저·예요");
  });

  it("reads a root with 하다, and the adverbs made of roots and nouns", () => {
    assert.equal(read("허리가뻐근해서요"), "허리·가 | 뻐근·해서요");
    assert.equal(read("말투가뻣뻣했어요"), "말투·가 | 뻣뻣·했어요");
    assert.equal(read("이유가분명하지않아요"), "이유·가 | 분명·하지 | 않·아요");
    assert.equal(read("기억이또렷치않아요"), "기억·이 | 또렷·치 | 않·아요");
    assert.equal(read("걱정스레물었어요"), "걱정스레 | 물·었어요");
    assert.equal(read("힐끔힐끔쳐다봤어요"), "힐끔힐끔 | 쳐다봤·어요");
  });

  it("reads the copula after a particle", () => {
    assert.equal(read("학교에서였어요"), "학교·에서였어요");
    assert.equal(read("두시쯤이었어요"), "두 | 시·쯤이었어요");
  });

  it("reads words of every day and of the law though the newspapers seldom had them", () => {
    assert.equal(read("경찰에고소했어요"), "경찰·에 | 고소·했어요");
    assert.equal(read("통장에입금했어요"), "통장·에 | 입금·했어요");
    assert.equal(read("단톡방에초대했어요"), "단톡방·에 | 초대·했어요");
  });

  it("reads a word it was told the text has", () => {
    const unread = read("마이크로칩으로");
    assert.notEqual(unread, "마이크로칩·으로");
    learnWords(["마이크로칩"]);
    assert.equal(read("마이크로칩으로"), "마이크로칩·으로");
    learnWords([]);
    assert.equal(read("마이크로칩으로"), unread);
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
