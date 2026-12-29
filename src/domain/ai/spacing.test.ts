/**
 * Text typed without spaces ("어제민수가저를밀쳤어요"): the spacing model says where words start, so the readers after
 * the tokenizer see 어제 · 민수가 · 저를 · 밀쳤어요. Text spaced as people space it is left as it is.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findMentions, type MentionContext } from "./mentions";
import { spacingContext, wordStarts } from "./spacing";
import { piecesOf, splitSentences, tokenize } from "./text";

const words = (text: string) => tokenize(text).map((token) => token.text);
const unlisted: MentionContext = { unlistedNames: new Set(["채율", "로하", "해솔"]) };
const people = (text: string, context?: MentionContext) =>
  findMentions(text, undefined, context).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}`);

describe("spacing", () => {
  it("finds the words of a sentence typed without spaces", () => {
    assert.deepEqual(words("어제민수가저를밀쳤어요."), ["어제", "민수가", "저를", "밀쳤어요"]);
    assert.deepEqual(words("걔가나한테욕했어"), ["걔가", "나한테", "욕했어"]);
    assert.deepEqual(words("집주인이보증금을안돌려줘요"), ["집주인이", "보증금을", "안", "돌려줘요"]);
  });

  it("leaves words written correctly as they are", () => {
    for (const text of [
      "학교에서는 선생님한테 혼났어요.",
      "지훈이하고 같이 집에 갔어요.",
      "해솔이하고 예린이는 사이가 안 좋아요.",
      "사장님이 지원을 불렀어요.",
      "아저씨가 경비실에서 나왔어요.",
      "씨름 대회에 나갔어요.",
    ])
      assert.deepEqual(words(text), text.replace(/[.]/g, "").split(" "), text);
  });

  it("leaves a verb with 내 before it, a verb done to someone, 짜리, 가량 and 적 with the copula in one word", () => {
    for (const text of [
      "집에서 내쫓겼어요.",
      "책임을 내맡겼어요.",
      "범인이 붙들렸어요.",
      "결국 따라잡혔어요.",
      "얼마짜리인지 몰라요.",
      "절반가량이 반대했어요.",
      "분위기가 압도적이었어요.",
      "말투가 공격적이었어요.",
      // 내 before a noun, and 적 as a word of its own, stay words of their own.
      "직장 내 괴롭힘을 당했어요.",
      "그런 말을 한 적이 있어요.",
    ])
      assert.deepEqual(words(text), text.replace(/[.]/g, "").split(" "), text);
    assert.deepEqual(words("집에서내쫓겼어요"), ["집에서", "내쫓겼어요"]);
    assert.deepEqual(words("분위기가압도적이었어요"), ["분위기가", "압도적이었어요"]);
  });

  it("leaves 더라고요 and 던데요 on the word before them, whether or not a list holds that word", () => {
    for (const text of ["알고 보니 의사더라고요.", "그 사람이 변호사던데요.", "옆에서 자꾸 깐족이더라고요.", "커피 더 주세요."])
      assert.deepEqual(words(text), text.replace(/[.]/g, "").split(" "), text);
  });

  it("keeps a word whole that ends in a noun that stands only after a verb (인기가수, not 인기가 수)", () => {
    assert.deepEqual(words("인기가수 공연에 갔어요"), ["인기가수", "공연에", "갔어요"]);
    assert.deepEqual(words("국민가수 무대를 봤어요"), ["국민가수", "무대를", "봤어요"]);
    assert.deepEqual(words("그건 할 수 있어요"), ["그건", "할", "수", "있어요"]);
  });

  it("starts a word at 때문, 덕분 and a final 땜에 written onto the word before", () => {
    assert.deepEqual(words("채율이때문에 혼났어요"), ["채율이", "때문에", "혼났어요"]);
    assert.deepEqual(words("로하덕분에 살았어요"), ["로하", "덕분에", "살았어요"]);
    assert.deepEqual(words("솔하땜에 늦었잖아"), ["솔하", "땜에", "늦었잖아"]);
    assert.deepEqual(words("비가 많이 오기때문에 못 가요"), ["비가", "많이", "오기", "때문에", "못", "가요"]);
    assert.deepEqual(words("땜질을 했어요"), ["땜질을", "했어요"]);
  });

  it("starts a word at 말고 and 빼고 written onto the word before", () => {
    assert.deepEqual(words("민수말고 다른 사람은 없었어요"), ["민수", "말고", "다른", "사람은", "없었어요"]);
    assert.deepEqual(words("신고말고 다른 방법은 없어요"), ["신고", "말고", "다른", "방법은", "없어요"]);
    assert.deepEqual(words("그거말고는 없어요"), ["그거", "말고는", "없어요"]);
    assert.deepEqual(words("저빼고 다 갔어요"), ["저", "빼고", "다", "갔어요"]);
    assert.deepEqual(words("하지말고 가만히 있어"), ["하지", "말고", "가만히", "있어"]);
    // 민수말고다른애들은: in a run that goes on, where the next word starts right after 말고.
    assert.deepEqual(words("민수말고다른애들은몰랐어요"), ["민수", "말고", "다른", "애들은", "몰랐어요"]);
    // 내빼고: the verb 내빼다, whole, not 내 and 빼고.
    assert.deepEqual(words("돈만 챙겨서 내빼고 연락을 끊었어요"), ["돈만", "챙겨서", "내빼고", "연락을", "끊었어요"]);
    // 3조빼고, 7살빼고, 우리조빼고: a group and an age left out. 급히 살빼고: losing weight, the verb.
    assert.deepEqual(words("3조빼고 다 냈어요"), ["3조", "빼고", "다", "냈어요"]);
    assert.deepEqual(words("7살빼고 다 데려왔어요"), ["7살", "빼고", "다", "데려왔어요"]);
    assert.deepEqual(words("우리조빼고 다 냈어요"), ["우리조", "빼고", "다", "냈어요"]);
    assert.deepEqual(words("급히 살빼고 왔어요"), ["급히", "살빼고", "왔어요"]);
    // 막말고함: 막말 and 고함, not 막 and 말고.
    assert.equal(words("욕설과막말고함까지질렀어요").includes("말고"), false);
    // 막내빼고, 비용빼고: after a word the lists hold, 빼고 all the same.
    assert.deepEqual(words("막내빼고 다 모였어요"), ["막내", "빼고", "다", "모였어요"]);
    assert.deepEqual(words("비용빼고 얼마 남았어요"), ["비용", "빼고", "얼마", "남았어요"]);
    // 양말고리: the word goes on after 말고.
    assert.deepEqual(words("양말고리가 떨어졌어요"), ["양말고리가", "떨어졌어요"]);
  });

  it("leaves a word for who someone is whole where it starts what is written", () => {
    for (const text of [
      "여자친구가 연락을 끊었어요.",
      "사촌동생이랑 같이 살아요.",
      "담임선생님께 말씀드렸어요.",
      "전남자친구한테 계속 연락이 와요.",
      "직장상사가 폭언을 했어요.",
      "새아버지랑 사이가 안 좋아요.",
    ])
      assert.deepEqual(words(text), text.replace(/[.]/g, "").split(" "), text);
    // 다시 어머니한테: 시어머니 does not start the run, and 다시 is a word.
    assert.deepEqual(words("다시 어머니한테 전화했어요"), ["다시", "어머니한테", "전화했어요"]);
  });

  it("leaves a long word whole, a country, a shop or a loanword, in text with spaces and without", () => {
    for (const text of [
      "어제 인도네시아에서 온 친구를 만났어요.",
      "주말에 아르바이트를 하다가 다쳤어요.",
      "스크린샷을 찍어서 보냈어요.",
      "카카오톡으로 연락이 왔어요.",
      "베트남에서 돌아온 뒤로 연락이 없어요.",
      "맥도날드에서 기다리라고 했어요.",
    ])
      assert.deepEqual(words(text), text.replace(/[.]/g, "").split(" "), text);
    assert.deepEqual(words("인도네시아에서온친구를만났어요"), ["인도네시아에서", "온", "친구를", "만났어요"]);
    assert.deepEqual(words("스크린샷을찍어서보냈어요"), ["스크린샷을", "찍어서", "보냈어요"]);
    assert.deepEqual(words("아르바이트를하다가다쳤어요"), ["아르바이트를", "하다가", "다쳤어요"]);
    assert.deepEqual(words("맥도날드에서기다렸어요"), ["맥도날드에서", "기다렸어요"]);
  });

  it("keeps a full name and the 씨 after it in one word", () => {
    assert.deepEqual(words("이영애씨가저를불렀어요"), ["이영애씨가", "저를", "불렀어요"]);
    assert.deepEqual(words("어제김민수가저를밀쳤어요"), ["어제", "김민수가", "저를", "밀쳤어요"]);
    assert.deepEqual(words("민수씨한테돈을빌려줬어요"), ["민수씨한테", "돈을", "빌려줬어요"]);
  });

  it("never changes the text: every token is a piece of what was written", () => {
    const text = "“어제민수가저를밀쳤어요”라고 했어요. 그리고5만원을안갚았어요!";
    for (const token of tokenize(text)) assert.equal(text.slice(token.start, token.end), token.text);
  });

  it("weighs how the rest of the text is spaced", () => {
    assert.equal(spacingContext("민수가저를밀쳤어요").density, "s");
    assert.equal(spacingContext("민수가 저를 밀쳤어요").density, "3");
    // A run of five syllables in a sentence spaced as people space is most often one word.
    assert.deepEqual(wordStarts("학교에서는", spacingContext("학교에서는 선생님한테 혼났어요.")), []);
  });

  it("parts words at a quote that opens, a comma, an end mark, ㅋㅋ and emoji when spaces are left out", () => {
    assert.deepEqual(piecesOf("저한테“너왜그래”라고했어요").map((piece) => piece.text), ["저한테", "“너왜그래”라고했어요"]);
    assert.deepEqual(piecesOf("했어ㅋㅋ일부러").map((piece) => piece.text), ["했어", "ㅋㅋ", "일부러"]);
    assert.deepEqual(piecesOf("뺐어요😡").map((piece) => piece.text), ["뺐어요", "😡"]);
    assert.deepEqual(words("민수,지훈,서연이가 왔어요"), ["민수", "지훈", "서연이가", "왔어요"]);
    assert.deepEqual(words("민수가 때렸어요ㅠㅠ 진짜 아팠어"), ["민수가", "때렸어요", "ㅠㅠ", "진짜", "아팠어"]);
    assert.deepEqual(splitSentences("하더라고요.윤슬이가 그랬대요").map((sentence) => sentence.text), ["하더라고요.", "윤슬이가 그랬대요"]);
    // A closing quote, a number, a period between letters and a word written whole stay as they are.
    assert.deepEqual(words("“너 뭐냐?”라고 했어요."), ["너", "뭐냐?”라고", "했어요"]);
    assert.deepEqual(words("3.5점이랑 1,000원"), ["3.5점이랑", "1,000원"]);
    assert.deepEqual(splitSentences("초.중.고 다 다녔어요").length, 1);
    assert.deepEqual(words("초.중.고 다 다녔어요"), ["초.중.고", "다", "다녔어요"]);
    // Every token is still a piece of what was written.
    const text = "바다가“선생님한테이르면더맞는다”라고했어요ㅋㅋ😡";
    for (const token of tokenize(text)) assert.equal(text.slice(token.start, token.end), token.text);
  });

  it("reads 라도 as a particle, not as part of a name", () => {
    assert.deepEqual(people("이제라도 제발 사과해."), []);
    assert.deepEqual(tokenize("지금이라도 사과해").map((token) => `${token.stem}+${token.josa}`), ["지금+이라도", "사과해+"]);
  });

  it("starts a word inside a word for who someone is where the syllables are two other words", () => {
    // 대학원생 + 활비 is 대학원 생활비, 성범죄자 + 료 is 성범죄 자료.
    assert.deepEqual(words("대학원생활비가부족해요"), ["대학원", "생활비가", "부족해요"]);
    assert.deepEqual(words("성범죄자료를제출했어요"), ["성범죄", "자료를", "제출했어요"]);
    assert.deepEqual(words("여자친구가화냈어요"), ["여자친구가", "화냈어요"]);
    assert.deepEqual(words("담임선생님이전화했어요"), ["담임선생님이", "전화했어요"]);
  });

  it("starts a name after a word that opens a clause and after a word with its particle", () => {
    assert.deepEqual(words("누가현우한테 그랬어요"), ["누가", "현우한테", "그랬어요"]);
    assert.deepEqual(words("왜민지가 화났어요"), ["왜", "민지가", "화났어요"]);
    assert.deepEqual(words("학교에서현우가 저를 때렸어요"), ["학교에서", "현우가", "저를", "때렸어요"]);
    assert.deepEqual(words("누가김현우한테 말했어요"), ["누가", "김현우한테", "말했어요"]);
    // 막내가, 좋아하진, 누구한테도: words of their own.
    for (const text of ["막내가 울었어요", "좋아하진 않아요", "누구한테도 말 안 했어요", "막대한 피해예요"]) assert.deepEqual(words(text), text.split(" "), text);
  });

  it("never starts a word at 더라 or 던데, which only end one", () => {
    for (const text of ["사진을 유포했다더라고요", "저를 신고했다더라고요", "소리를 질렀다더라고요", "내일 이사한다던데요"]) assert.deepEqual(words(text), text.split(" "), text);
    assert.deepEqual(words("저를때렸다더군다나욕도했어요"), ["저를", "때렸다", "더군다나", "욕도", "했어요"]);
  });

  it("reads names in a sentence typed without spaces", () => {
    assert.deepEqual(people("어제민수가저를밀쳤어요."), ["민수/subject"]);
    assert.deepEqual(people("채율이가저를밀쳤어요.", unlisted), ["채율/subject"]);
    assert.deepEqual(people("선생님이해솔이를불렀어요.", unlisted), ["해솔/object"]);
    assert.deepEqual(people("채율이한테30만원을빌려줬어요", unlisted), ["채율/dative"]);
  });
});
