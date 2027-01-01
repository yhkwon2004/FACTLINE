/**
 * A given name written without a surname or a title ("채율이가 …"): which sentences make it a person, and which
 * leave a word a word. The names here are in no hand list; scripts/check-names.ts measures the same on sentences
 * the reader was not tuned on.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectText } from "./inspect";
import { findMentions, findNames, looksLikeName, namesInText, suggestNames } from "./mentions";
import { decideGivenName, givenNameEvidence, nameShape, wordClass } from "./names";
import { tokenize } from "./text";

const people = (text: string) => findMentions(text).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}`);
const named = (text: string) => findNames(text).map((name) => name.text);

describe("given names without a surname or a title", () => {
  it("reads the linking 이 that only a spoken name takes", () => {
    assert.deepEqual(people("채율이가 저를 밀쳤어요."), ["채율/subject"]);
    assert.deepEqual(people("다율이는 그날 결석했어요."), ["다율/subject"]);
    // A word of the dictionary is a name here too: 은결 is also the grain of silver.
    assert.deepEqual(people("은결이한테 물어봤어요."), ["은결/dative"]);
    assert.deepEqual(people("하늘이가 먼저 때렸어요."), ["하늘/subject"]);
  });
  it("reads surnames few bear, those of two syllables, and given names in no list after a surname", () => {
    for (const name of ["빈서준", "팽지훈", "나준호", "제갈민", "독고진", "선우빛나", "목진서"]) assert.deepEqual(people(`${name}${/[가-힣]$/.test(name) && (name.charCodeAt(name.length - 1) - 44032) % 28 ? "이" : "가"} 저를 밀쳤어요.`)[0], `${name}/subject`, name);
    // Who someone is, and a verb said of someone one looks up to.
    for (const text of ["상담원이 전화를 끊었어요.", "진정인은 회사에 있었습니다.", "선생님이 제 점수를 부르시는 바람에 울었어요."]) assert.ok(people(text).every((who) => !/^(?:상담원|진정인|부르시)/.test(who)), text);
  });
  it("reads a whole name no list has where only a person could do that, and no noun, number or verb as one", () => {
    assert.deepEqual(people("육도하가 저를 밀쳤어요."), ["육도하/subject"]);
    assert.deepEqual(people("빙서윤이 저를 욕했어요."), ["빙서윤/subject"]);
    assert.deepEqual(people("저를 때린 사람 정하윤 맞아요."), ["정하윤/subject"]);
    assert.deepEqual(people("박지훈이 이서연 뒤통수를 쳤어요."), ["박지훈/subject", "이서연/genitive"]);
    // 고모 alone is read by the relationship, and 보니 is no name of hers.
    assert.deepEqual(people("가서 보니 고모가 울고 있었어요."), []);
    for (const text of ["초인종을 계속 눌렀어요.", "유모차를 밀었어요.", "미수금 구백만 원을 물어내래요.", "모르지만 참았어요."]) assert.deepEqual(people(text), [], text);
  });
  it("does not take a word for what someone is for their name, nor a verb for one", () => {
    for (const text of ["경관이 저를 밀쳤어요.", "그 부인이 저한테 화를 냈어요.", "보안 요원은 멀찍이 서 있었어요.", "사진 지우는 조건으로 만났어요.", "영상을 지우는 걸 봤어요.", "애 재우는 중에 전화가 왔어요."]) assert.deepEqual(people(text), [], text);
    assert.deepEqual(people("지우는 저를 밀쳤어요."), ["지우/subject"]);
    assert.deepEqual(people("지우는 사진을 보냈어요."), ["지우/subject"]);
    assert.deepEqual(people("한종원 감독이 저를 불렀어요."), ["한종원 감독/subject"]);
    // 태오 이 인간이: and the word that points back at a name is no one else.
    assert.deepEqual(people("태오 이 인간이 번호를 바꿨어요."), ["태오/subject"]);
  });
  it("reads a particle only a living being takes, and a relationship word before the name", () => {
    assert.deepEqual(people("루아한테 돈을 빌려줬어요."), ["루아/dative"]);
    assert.deepEqual(people("친구 루아가 다 봤어요."), ["루아/subject"]);
    assert.deepEqual(people("같은 반 태이가 놀렸어요."), ["태이/subject"]);
  });
  it("reads what two people do together, and a name joined to a person", () => {
    assert.deepEqual(people("수안이랑 다퉜어요."), ["수안/comitative"]);
    assert.deepEqual(people("채율이랑 한울이가 저를 놀렸어요."), ["채율/comitative", "한울/subject"]);
    assert.deepEqual(people("저랑 채율은 같은 반이에요."), ["채율/subject"]);
  });
  it("reads the one who does something to the speaker, though the name is also a word", () => {
    assert.deepEqual(people("지수가 저를 밀쳤어요."), ["지수/subject"]);
    assert.deepEqual(people("제가 후배 지원을 불렀어요."), ["지원/object"]);
  });
  it("reads the one who does what only a person does, as a guess when no list has the name", () => {
    assert.deepEqual(people("채율이도 같이 웃었어요."), ["채율/subject"]);
    assert.deepEqual(people("루아만 사과했어요."), ["루아/subject"]);
    const [said] = findMentions("노아는 못 봤다고 했어요.");
    assert.deepEqual([said.text, said.role, said.tentative], ["노아", "subject", true]);
    const acted = findMentions("제가 유하를 말렸어요.").find((mention) => mention.text === "유하");
    assert.deepEqual([acted?.role, acted?.tentative], ["object", true]);
  });
  it("reads family and friends of a named person", () => {
    assert.deepEqual(people("채율이 엄마가 학교에 왔어요."), ["채율이 엄마/subject"]);
    assert.deepEqual(people("루아 친구가 말해 줬어요."), ["루아 친구/subject"]);
    assert.deepEqual(named("채율이 엄마가 학교에 왔어요."), ["채율"]);
  });
  it("reads a name that is introduced, even a word of the dictionary that looks like a name", () => {
    assert.deepEqual(people("연준이라는 애가 저를 밀쳤어요."), ["연준/subject"]);
    assert.deepEqual(people("채이라는 친구가 도와줬어요."), ["채이/subject"]);
  });
  it("finds names a sentence gives without making them do anything", () => {
    assert.deepEqual(named("한울아, 이리 와 봐."), ["한울"]);
    assert.deepEqual(named('"루아야, 그만해"라고 말했어요.'), ["루아"]);
    assert.deepEqual(named("범인은 서하였습니다."), ["서하"]);
    assert.deepEqual(named("이름이 하율이라고 했어요."), ["하율"]);
    assert.deepEqual(named("하율이네 집에서 놀았어요."), ["하율"]);
    assert.deepEqual(named("같은 반 태이가 놀렸어요."), ["태이"]);
  });
  it("puts a bare name back together when it ends like a particle", () => {
    assert.deepEqual(people("지은 씨가 말했어요."), ["지은/subject"]);
    assert.deepEqual(people("유나 대리가 불렀어요."), ["유나 대리/subject"]);
    assert.deepEqual(people("이나 씨가 회의에서 소리를 질렀어요."), ["이나/subject"]);
    assert.deepEqual(people("하나 님이 보고 계세요."), []);
    assert.deepEqual(people("수박 씨가 목에 걸렸어요."), []);
  });
  it("reads every name that 도 or 만 makes a subject, and the one the verb is done to", () => {
    assert.deepEqual(people("민수도 지훈이도 저를 때렸어요."), ["민수/subject", "지훈/subject"]);
    assert.deepEqual(people("지훈이도 민수가 불렀어요."), ["지훈/object", "민수/subject"]);
  });
  it("reads the friend of a named person and the person whose friend it is, and a household after 네", () => {
    assert.deepEqual(people("지훈이 친구 민수가 저를 때렸어요."), ["지훈/genitive", "민수/subject"]);
    assert.deepEqual(people("채율이네 엄마가 왔어요."), ["채율이네 엄마/subject"]);
    assert.deepEqual(named("채율이네 엄마가 왔어요."), ["채율"]);
    assert.deepEqual(people("민수네 엄마가 전화했어요."), ["민수네 엄마/subject"]);
  });
  it("reads a name written in another language from what only a person takes or does", () => {
    assert.deepEqual(people("테드한테 물어봤어요."), ["테드/dative"]);
    assert.deepEqual(people("친구 테드가 도와줬어요."), ["테드/subject"]);
    const [pushed] = findMentions("존스가 저를 밀쳤어요.");
    assert.deepEqual([pushed.text, pushed.tentative], ["존스", true]);
    // A word borrowed for a thing is no one: 페트, 보드, 락스.
    assert.deepEqual(people("민수가 페트를 던졌어요."), ["민수/subject"]);
    for (const text of ["보드를 들고 왔어요.", "락스를 뿌렸어요."]) assert.deepEqual(people(text), [], text);
  });
  it("reads initials where the sentence makes them someone, but not a company or a word", () => {
    assert.deepEqual(people("JH가 저를 밀쳤어요."), ["JH/subject"]);
    for (const text of ["LG가 신제품을 냈어요.", "IS가 문제를 냈어요."]) assert.deepEqual(people(text), [], text);
  });
  it("reads a full name that is also a word, and one with 씨, a post or 마저", () => {
    assert.deepEqual(people("홍길동이 저를 불렀어요."), ["홍길동/subject"]);
    assert.deepEqual(people("배수진 대리가 저를 불렀어요."), ["배수진 대리/subject"]);
    assert.deepEqual(people("김하나 씨가 저를 불렀어요."), ["김하나/subject"]);
    assert.deepEqual(people("박유나 씨가 저를 밀쳤어요."), ["박유나/subject"]);
    // Written bare, 김하나 is not 김하 + 나 ("or").
    assert.ok(!people("김하나 저를 불렀어요.").some((person) => person.startsWith("김하/")));
    assert.deepEqual(people("김연주 씨가 저를 불렀어요."), ["김연주/subject"]);
    assert.deepEqual(people("김민수마저 저를 외면했어요."), ["김민수/subject"]);
    assert.deepEqual(named('"민수야, 그만해"라고 했어요.'), ["민수"]);
  });
  it("reads a full name whose given name people are listed with, whatever its syllables", () => {
    for (const name of ["김태이", "박로하", "박한울", "김가온"]) assert.equal(looksLikeName(name), true, name);
    assert.deepEqual(people("김태이가 저를 밀쳤어요."), ["김태이/subject"]);
    for (const word of ["연구진", "설명회", "전국민", "예비비", "추모비", "노르웨"]) assert.equal(looksLikeName(word), false, word);
  });
  it("reads a name before 보다, 처럼, 밖에, 부터, 랑은, a spoken 요, a household's place and 인가 하는 애", () => {
    // Someone compared or whose home it is: a name, though not one who acts.
    for (const text of ["채율이보다 늦게 왔어요.", "채율이처럼 하면 안 돼요.", "채율이네서 잤어요."]) {
      assert.deepEqual(named(text), ["채율"], text);
      assert.deepEqual(people(text), [], text);
    }
    assert.deepEqual(named("루아네로 갔어요."), ["루아"]);
    assert.deepEqual(people("그건 하엘이밖에 몰라요."), ["하엘/subject"]);
    assert.deepEqual(people("채율이부터 저를 때렸어요."), ["채율/subject"]);
    assert.deepEqual(people("채율이랑은 말 안 해요."), ["채율/comitative"]);
    assert.deepEqual(people("채율이가요, 저를 밀었어요."), ["채율/subject"]);
    assert.deepEqual(people("채율이는요 맨날 늦어요."), ["채율/subject"]);
    assert.deepEqual(people("민수한테요, 돈을 빌려줬어요."), ["민수/dative"]);
    assert.deepEqual(people("채율쌤이 저를 불렀어요."), ["채율/subject"]);
    assert.deepEqual(people("채율인가 하는 애가 저를 때렸어요."), ["채율/subject"]);
  });
  it("reads names in a list, a name with the word that points at its bearer, and who someone is said to be", () => {
    assert.deepEqual(people("민수, 지훈, 루아가 같이 왔어요."), ["민수/comitative", "지훈/comitative", "루아/subject"]);
    assert.deepEqual(people("채율이, 하엘이, 루아가 저를 때렸어요."), ["채율/comitative", "하엘/comitative", "루아/subject"]);
    assert.deepEqual(people("민수, 지훈이가 저를 때렸어요."), ["민수/comitative", "지훈/subject"]);
    for (const text of ["사과, 배, 포도를 샀어요.", "서울, 부산, 대구에 갔어요.", "김치, 김밥, 라면을 먹었어요.", "이달 중순, 김민수 씨의 휴대폰을 주웠어요."])
      assert.deepEqual(named(text).filter((name) => name !== "김민수"), [], text);
    assert.deepEqual(people("채율 걔가 그랬어요."), ["채율/subject"]);
    assert.deepEqual(people("민수 얘가 그랬어요."), ["민수/subject"]);
    for (const text of ["어제 걔가 그랬어요.", "근데 걔가 그랬어요.", "진짜 걔가 그랬어요."]) assert.deepEqual(named(text), [], text);
    for (const text of ["범인은 채율이예요.", "범인은 채율이였어요.", "때린 건 채율이에요."]) assert.deepEqual(named(text), ["채율"], text);
    // 도리 with 라고 on it, not 도리라 with 고: a word of the dictionary is not cut into a surname and a name.
    for (const text of ["돈을 갚는 것이 도리라고 말했어요.", "남긴 것이 유서라고 했어요.", "그날 본 것은 고기라고 했어요.", "따라온 사람은 조연보다 못했어요."]) assert.deepEqual(named(text), [], text);
    for (const text of ["그런 건 사과예요.", "중요한 건 진심이에요."]) assert.deepEqual(named(text), [], text);
  });
  it("reads whose doing, word, place or thing it is apart from who acts", () => {
    assert.deepEqual(people("채율이 때문에 다쳤어요."), ["채율/genitive"]);
    assert.deepEqual(people("채율이 부탁으로 갔어요."), ["채율/genitive"]);
    assert.deepEqual(people("채율이 말로는 루아가 먼저 때렸대요."), ["채율/genitive", "루아/subject"]);
    assert.deepEqual(people("민수 때문에 지훈이가 울었어요."), ["민수/genitive", "지훈/subject"]);
    assert.deepEqual(people("김민수 대신 제가 혼났어요."), ["김민수/genitive"]);
    assert.deepEqual(people("채율이 대신 제가 혼났어요."), ["채율/genitive"]);
    assert.deepEqual(people("채율이 휴대폰을 제가 가져갔어요."), ["채율/genitive"]);
    // With no one else who acts, 채율 may well be the one who went.
    assert.deepEqual(people("채율이 대신 갔어요."), ["채율/subject"]);
    assert.deepEqual(people("채율이 반 애들이 놀렸어요."), ["채율/genitive"]);
    // Someone left out, likened to, or whose side, fault or thing it is.
    assert.deepEqual(people("채율이 말고 루아가 그랬어요."), ["채율/genitive", "루아/subject"]);
    assert.deepEqual(people("민수 말고 지훈이가 그랬어요."), ["민수/genitive", "지훈/subject"]);
    assert.deepEqual(people("채율이 아니라 루아가 때렸어요."), ["채율/genitive", "루아/subject"]);
    assert.deepEqual(people("채율이 빼고 다 왔어요."), ["채율/genitive"]);
    assert.deepEqual(people("채율이 같은 애는 처음이에요."), ["채율/genitive"]);
    assert.deepEqual(people("저는 채율이 편이에요."), ["채율/genitive"]);
    assert.deepEqual(people("그건 채율이 거예요."), ["채율/genitive"]);
    assert.deepEqual(people("채율이 할 거예요."), ["채율/subject"]);
    const actors = (text: string) => inspectText(text, { referenceDate: "2026-12-07" }).relations.map((relation) => relation.actor);
    assert.deepEqual(actors("채율이 말로는 루아가 먼저 때렸대요."), ["루아"]);
    assert.deepEqual(actors("채율이 대신 제가 혼났어요."), ["제"]);
    assert.deepEqual(actors("채율이 때문에 다쳤어요."), []);
  });
  it("reads a word of the dictionary after a relationship word, and as a guess when it does to the speaker what only a person does", () => {
    assert.deepEqual(people("동료 은하가 회의록을 대신 썼어요."), ["은하/subject"]);
    assert.deepEqual(people("같은 반 이나가 저를 놀렸어요."), ["이나/subject"]);
    assert.deepEqual(people("팀장님이 후배 다래를 불렀어요."), ["다래/object"]);
    const guessed = (text: string) => findMentions(text).filter((m) => m.kind === "person" && m.tentative).map((m) => `${m.text}/${m.role}`);
    assert.deepEqual(guessed("도하가 제 뒷담을 하고 다녀요."), ["도하/subject"]);
    assert.deepEqual(guessed("이레가 저를 밀쳤어요."), ["이레/subject"]);
    // A guess is not carried to the rest of the text.
    assert.deepEqual([...namesInText(["이레가 저를 밀쳤어요."])], []);
  });
  it("reads a name no list has along with someone, before a title or a relative, in a list, and as a guess when it comes or goes", () => {
    // As if no list had these names, the way scripts/check-names.ts holds back the names it scores.
    const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온"]) };
    const read = (text: string) =>
      findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
    const carried = (text: string) => [...namesInText([text], unlisted)];
    // 같이 after 과 is an adverb, not 같 with a particle.
    assert.deepEqual(tokenize("채율과 같이 갔어요.").slice(0, 2).map((token) => [token.stem, token.josa]), [["채율", "과"], ["같이", ""]]);
    assert.deepEqual(read("채율과 같이 집에 갔어요."), ["채율/comitative"]);
    assert.deepEqual(read("로하랑 함께 숙제를 했어요."), ["로하/comitative"]);
    assert.deepEqual(read("해솔 선배가 저를 불렀어요."), ["해솔 선배/subject"]);
    assert.deepEqual(read("해솔 엄마가 전화했어요."), ["해솔 엄마/subject"]);
    assert.deepEqual(read("라온 친구가 저를 때렸어요."), ["라온 친구/subject"]);
    assert.deepEqual(read("태이 씨가 회의에서 소리를 질렀어요."), ["태이/subject"]);
    assert.deepEqual(read("태이, 민수, 지훈이가 같이 있었어요.").map((mention) => mention.split("/")[0]), ["태이", "민수", "지훈"]);
    assert.deepEqual(read("라온이가 또 시비 걸었어 ㅠㅠ"), ["라온/subject"]);
    for (const text of ["채율과 같이 집에 갔어요.", "해솔 선배가 저를 불렀어요.", "태이 씨가 회의에서 소리를 질렀어요."]) assert.equal(carried(text).length, 1, text);
    // Coming and going is what things do too, so the one who comes stays a guess and is not carried over.
    assert.deepEqual(read("로하는 그날 학교에 안 왔어요."), ["로하/subject?"]);
    assert.deepEqual(read("로하가 내일 온다고 했어요."), ["로하/subject?"]);
    assert.deepEqual(carried("로하는 그날 학교에 안 왔어요."), []);
    // 솔하와 해솔이 저를 놀렸어요: joined by 와 to the one who does it to the speaker, it is one of those who do it, as a
    // guess like them, though 솔하 looks little like a name. Not 술과 담배가: everyday words.
    assert.deepEqual(read("솔하와 해솔이 번갈아 가면서 저를 놀렸어요."), ["솔하/comitative?", "해솔/subject?"]);
    assert.deepEqual(read("솔하랑 로하가 제 필통을 숨겼어요."), ["솔하/comitative?", "로하/subject?"]);
    assert.deepEqual(read("술과 담배가 저를 망쳤어요."), []);
  });
  it("reads a word for what someone is before 님 as that, and no pronoun with its particle as a name", () => {
    // 배우님, 작가님: a word of the dictionary before 님 is the name only when it looks much like one (은하님).
    assert.deepEqual(people("배우님이 저를 불렀어요."), []);
    assert.deepEqual(people("작가님께 메일을 보냈어요."), []);
    assert.deepEqual(people("은하님이 저를 불렀어요."), ["은하/subject"]);
    // 나랑, 나만: whoever a list of people calls so.
    assert.deepEqual(named("나랑 동생이랑 엄마랑 셋이서 영화를 봤어요."), []);
    assert.deepEqual(named("나만 빼고 셋이서 놀았어요."), []);
  });
  it("reads whose phone, face or word it is, a teacher or a group named after someone, and a name that opens a chat message", () => {
    const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온"]) };
    const read = (text: string) =>
      findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
    // With the linking 이 or 의 the word is someone's; bare only as a guess, since a brand stands there too (리복 신발).
    assert.deepEqual(read("채율이 휴대폰을 몰래 봤어요."), ["채율/subject"]);
    assert.deepEqual(read("해솔의 지갑을 가져갔어요."), ["해솔/genitive"]);
    assert.deepEqual(read("로하 가방에 물을 부었어요."), ["로하/genitive?"]);
    assert.deepEqual(read("로하 머리를 잡아당겼어요."), ["로하/genitive?"]);
    assert.deepEqual(read("태이 카톡을 캡처했어요."), ["태이/genitive?"]);
    // Someone else already acts in the clause, so the one named before the face is whose face it is.
    assert.deepEqual(read("민수가 채율이 얼굴을 때렸어요."), ["민수/subject", "채율/genitive"]);
    assert.deepEqual(read("채율이 때문에 혼났어요."), ["채율/genitive"]);
    assert.deepEqual(read("라온 쌤이 저만 혼냈어요."), ["라온 쌤/subject"]);
    assert.deepEqual(read("채율이랑 집에 같이 걸어갔어요."), ["채율/comitative"]);
    assert.deepEqual(named("채율이네 무리가 저를 둘러쌌어요."), ["채율"]);
    // A chat message that opens with a name and leaves out its particle.
    assert.deepEqual(read("민수 오늘 학교 안 옴"), ["민수/subject"]);
    assert.deepEqual(read("근데 민수 왜 저래"), ["민수/subject"]);
    assert.deepEqual(read("채율 나한테 욕함"), ["채율/subject?"]);
    assert.deepEqual(read("민수 내가 때렸어"), ["민수/object"]);
    // Before what is theirs and the copula, the name is whose it is; before a word for a person, who they are.
    assert.deepEqual(read("민수 생일날이었어요"), ["민수/genitive"]);
    assert.deepEqual(read("민수 거예요"), ["민수/genitive"]);
    assert.deepEqual(read("민수 범인이에요"), ["민수/subject"]);
  });
  it("reads as a guess a name that is blocked, reported, told on or asked after, and one the speaker, left unsaid, does something to", () => {
    const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온"]) };
    const read = (text: string) =>
      findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
    const carried = (text: string) => [...namesInText([text], unlisted)];
    assert.deepEqual(read("로하를 차단했어요."), ["로하/object?"]);
    assert.deepEqual(read("로하를 신고하고 싶어요."), ["로하/object?"]);
    assert.deepEqual(read("로하를 고소할 수 있나요?"), ["로하/object?"]);
    assert.deepEqual(read("로하가 선생님한테 일렀어요."), ["로하/subject?"]);
    assert.deepEqual(read("로하가 그랬대요."), ["로하/subject?"]);
    assert.deepEqual(read("로하는 뭐래?"), ["로하/subject?"]);
    // The speaker, left unsaid, is the one who stops them.
    assert.deepEqual(read("로하를 말렸어요."), ["로하/object?"]);
    assert.deepEqual(read("제가 로하를 말렸어요."), ["로하/object?"]);
    // Things are blocked, reported and dried too.
    assert.deepEqual(read("번호를 차단했어요."), []);
    assert.deepEqual(read("글을 신고했어요."), []);
    assert.deepEqual(read("빨래를 말렸어요."), []);
    assert.deepEqual(read("물건이 없어졌대요."), []);
    // Each is a guess and stays in its own sentence.
    assert.deepEqual(carried("로하를 차단했어요."), []);
  });
  it("reads a name before the honorific 께서, along with someone met, and as a guess before their own quoted words or a wrong they did", () => {
    const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온"]) };
    const read = (text: string) =>
      findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
    assert.deepEqual(read("로하께서 말씀하셨어요."), ["로하/subject"]);
    assert.deepEqual(read("로하랑 마주쳤어요."), ["로하/comitative"]);
    assert.deepEqual(read("로하와 친해졌어요."), ["로하/comitative"]);
    assert.deepEqual(read("로하가 “너 죽을래?”라고 했어요."), ["로하/subject?"]);
    assert.deepEqual(read('로하가 "꺼져!" 하고 소리쳤어요.'), ["로하/subject?"]);
    assert.deepEqual(read("로하가 잘못했어요."), ["로하/subject?"]);
    // Quoted words are said of a tip or written in a message too: what stands before them has to be the one who speaks.
    assert.deepEqual(read("제보가 “들어왔다”라고 했어요."), []);
    assert.deepEqual(read("문자에 “입금 완료”라고 적혀 있었어요."), []);
  });
  it("reads a name before a title with 님, and before a post at work only as a guess", () => {
    const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온"]) };
    const read = (text: string) =>
      findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
    const carried = (text: string) => [...namesInText([text], unlisted)];
    assert.deepEqual(read("로하 선배님이 저를 불렀어요."), ["로하 선배님/subject"]);
    assert.deepEqual(carried("로하 선배님이 저를 불렀어요."), ["로하"]);
    // A team or a firm stands before a post as often: 영업 팀장님, 토스 매니저님.
    assert.deepEqual(read("라온 팀장님이 저를 불렀어요."), ["라온 팀장님/subject?"]);
    assert.deepEqual(read("라온 매니저님이 소리를 질렀어요."), ["라온 매니저님/subject?"]);
    assert.deepEqual(carried("라온 팀장님이 저를 불렀어요."), []);
    assert.deepEqual(read("영업 팀장님이 소리를 질렀어요."), []);
  });
  it("does not take 애 and 랑 for a name in what someone is quoted to say", () => {
    assert.deepEqual(tokenize("너 같은 애랑은 안 놀아").map((token) => [token.stem, token.josa]).slice(2, 3), [["애", "랑은"]]);
    assert.deepEqual(tokenize("친구랑은 안 놀아요").map((token) => [token.stem, token.josa])[0], ["친구", "랑은"]);
    // 사랑은 and 신랑은 are words with 은.
    assert.deepEqual(tokenize("사랑은 끝났어요").map((token) => [token.stem, token.josa])[0], ["사랑", "은"]);
    assert.deepEqual(tokenize("신랑은 몰라요").map((token) => [token.stem, token.josa])[0], ["신랑", "은"]);
    assert.deepEqual(people("온유가 저한테 “너 같은 애랑은 안 놀아”라고 했어요.").filter((reading) => reading.startsWith("애")), []);
  });
  it("reads as a guess a name the sentence says is a person: a kid, a friend, the one who did it", () => {
    const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온"]) };
    const read = (text: string) =>
      findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
    assert.deepEqual(read("로하는 착한 애예요."), ["로하/subject?"]);
    assert.deepEqual(read("로하가 범인이에요."), ["로하/subject?"]);
    assert.deepEqual(read("로하는 우리 반 반장이에요."), ["로하/subject?"]);
    assert.deepEqual(read("로하는 회사 선배입니다."), ["로하/subject?"]);
    assert.deepEqual(read("로하는 제 친구가 아니에요."), ["로하/subject?"]);
    // What describes the person may have a subject of its own.
    assert.deepEqual(read("로하는 제가 좋아하는 애예요."), ["로하/subject?"]);
    assert.deepEqual(read("로하는 키가 큰 애예요."), ["로하/subject?"]);
    // Someone else is said to be the class president; a cat, a name and the house next door are no one.
    assert.deepEqual(read("로하는 동생이 반장이에요."), []);
    assert.deepEqual(read("로하는 고양이예요."), []);
    assert.deepEqual(read("로하는 우리 동네 이름이에요."), []);
    assert.deepEqual(read("로하는 옆집이에요."), []);
    // An everyday word is a friend only as a figure of speech.
    assert.deepEqual(read("운동은 좋은 친구예요."), []);
  });
  it("reads a name no list has from a request, a feeling, a likeness, a class, a body, a message and a chat line", () => {
    const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온"]) };
    const read = (text: string) =>
      findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
    // Whoever 이/가 marks before 달래요 is the one who asks. Alone 달래요 soothes, and 진달래 is a flower.
    assert.deepEqual(read("로하가 또 돈 빌려 달래요."), ["로하/subject?"]);
    assert.deepEqual(read("해솔이 문제집 사달래서 사 줬어요."), ["해솔/subject?"]);
    assert.deepEqual(read("엄마가 우는 아이를 달래요."), []);
    assert.deepEqual(read("이건 진달래요."), []);
    // Missing work or school, a report or a complaint, crossing the line: what a person does.
    assert.deepEqual(read("라온 어제 출근 안 했어요."), ["라온/subject?"]);
    assert.deepEqual(read("채율 오늘도 결석함"), ["채율/subject?"]);
    assert.deepEqual(read("로하가 결국 고소했어요."), ["로하/subject?"]);
    assert.deepEqual(read("해솔 진짜 선 넘었음"), ["해솔/subject?"]);
    assert.deepEqual(read("로하 ㅋㅋ 또 지각함"), ["로하/subject?"]);
    // Feared or missed as only a person is; not a test.
    assert.deepEqual(read("로하가 너무 무서워요."), ["로하/subject?"]);
    assert.deepEqual(read("시험이 너무 무서워요."), []);
    // Likened to the speaker, the name is spoken of, not made to act.
    assert.deepEqual(read("저도 채율처럼 맞을까 봐 무서웠어요."), ["채율/genitive?"]);
    // In the same class as someone; one of two names.
    assert.deepEqual(read("태이랑 같은 반 됐어요."), ["태이/comitative"]);
    assert.deepEqual(read("채율이나 로하한테 물어보세요."), ["채율/dative", "로하/dative"]);
    // How tall or rough someone is; what someone sent by message.
    assert.deepEqual(read("해솔은 덩치도 크고 말투도 거칠어요."), ["해솔/subject?"]);
    assert.deepEqual(read("라온이 카톡으로 이상한 사진을 보냈어요."), ["라온/subject"]);
    // A name in brackets after a word for the person; not a note about them.
    assert.deepEqual(read("같은 반 여자애(라온)가 제 필통을 숨겼어요."), ["라온/subject?"]);
    assert.deepEqual(read("친구(가명)가 왔어요."), []);
    // Counted, each is someone.
    assert.deepEqual(read("채율, 로하, 태이 셋이서 매점에 갔어요."), ["채율/subject", "로하/subject", "태이/subject"]);
    // A pet, the end of a way, and what is pushed onto the speaker are no one.
    assert.deepEqual(read("강아지 로하랑 산책했어요."), []);
    assert.deepEqual(read("고양이 라온이가 아파요."), []);
    assert.deepEqual(read("일산에서 파주까지 데려다 달래요."), []);
    assert.deepEqual(read("정산은 다 저한테 떠넘겼어요."), []);
  });
  it("reads a name before a title of a church, and keeps quoted 내 and 저 with whoever is quoted", () => {
    const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온"]) };
    const read = (text: string) =>
      findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
    assert.deepEqual(read("해솔 형제가 제 험담을 하고 다녀요."), ["해솔 형제/subject"]);
    assert.deepEqual(read("라온 집사님께서 전화하셨어요."), ["라온 집사님/subject"]);
    // 내 in the quotation is the woman's own: she does nothing to the one telling.
    assert.deepEqual(read("한 여성이 '내 가방을 훔쳐 갔다'라고 소리쳤어요."), []);
    assert.deepEqual(read("로하가 '내가 다 갚을게'라고 했어요."), ["로하/subject?"]);
    assert.deepEqual(
      tokenize("로하가 '내가 다 갚을게'라고 했어요.").map((token) => [token.text, !!token.opensQuote, !!token.closesQuote]),
      [["로하가", false, false], ["내가", true, false], ["다", false, false], ["갚을게'라고", false, true], ["했어요", false, false]],
    );
  });
});

describe("words that stay words", () => {
  it("does not read a word as a person because a verb follows", () => {
    for (const text of [
      "제보가 들어왔다고 했어요.", "하늘이 흐려서 우산을 챙겼어요.", "지수가 떨어졌다고 뉴스에 나왔어요.", "수영을 배우다가 그만뒀어요.",
      "직원 지원을 받았어요.", "이웃 사랑이 넘쳐요.", "삼성이 전화를 계속 해요.", "알람이 계속 울렸어요.", "링거를 맞고 집에 왔어요.",
      "연구진이 발표했어요.", "예비비가 부족했어요.", "유리도 같이 있었어요.", "유리가 깨졌어요.", "수정이 필요해요.",
      "소리치는 사람이 있었어요.", "가르치는 선생님이 화를 냈어요.", "상대는 원청이었어요.", "제가 먼저 사과했어요.",
    ]) assert.deepEqual(people(text), [], text);
    // A word of the dictionary that is what someone has, or that does to the speaker what a thing can do too.
    for (const text of [
      "제 친구 부채를 대신 갚았어요.", "후배 부채가 저를 힘들게 했어요.", "부채가 저를 괴롭혔어요.", "사태가 저를 힘들게 했어요.",
      "통지가 저한테 왔어요.", "동생 숙제가 많았어요.", "친구 결혼식에 갔어요.",
      // 같이 and 함께 after a thing, and a thing that comes or goes.
      "작년과 같이 올해도 갔어요.", "서류와 함께 제출했어요.", "협진과 함께 치료했어요.", "친구들과 함께 놀았어요.",
      "택배가 왔어요.", "돈이 어디 갔어요?", "전기가 나갔어요.", "월급이 들어왔어요.",
      // Before what a person has, a word of the dictionary is the one who acts or what the thing is of.
      "사진 속 남성이 발을 올렸어요.", "하나의 이야기가 남았어요.", "이름이 같은 사람이 있어요.", "남성이 옆에 앉았어요.",
      "학교 가방을 메고 갔어요.", "회사 휴대폰을 반납했어요.", "소금이랑 설탕을 같이 넣었어요.",
      // A word that opens a message bare: an adjective, or a word that makes one noun with the next.
      "사소한 일에 화를 냈어요.", "정부 관계자가 말했어요.",
    ]) {
      assert.deepEqual(people(text), [], text);
      assert.deepEqual(named(text), [], text);
    }
  });
  it("does not read a word before 보다, 처럼, a spoken 요 or 때문에 as a person", () => {
    for (const text of [
      "지나가요.", "차가 지나가요.", "올라가요.", "다가가요.", "나가요.", "들어가요.", "잠깐만요.", "그래도요.", "그런가요?",
      "고양이보다 귀여워요.", "어린이처럼 굴었어요.", "학생인가 하는 애가 그랬어요.", "회사 때문에 힘들어요.",
      "사랑 때문에 울었어요.", "하늘 때문에 기분이 좋아요.", "은혜 덕분에 살았어요.", "방문한 뒤 집에 갔어요.",
      "경위를 조사한 뒤 영장을 신청했어요.", "노동후 집에서 쉬었어요.", "선생님 말로는 괜찮대요.",
    ]) {
      assert.deepEqual(people(text), [], text);
      assert.deepEqual(named(text), [], text);
    }
  });
  it("does not read a word that takes the 에 of a place as a person, but for 에 대해, 에 이어 and 에 for 의", () => {
    for (const text of ["합동분향소가 유원지에 마련됐다.", "임진각에 사람들이 모였어요.", "주말마다 신대동에 가요."]) {
      assert.deepEqual(people(text), [], text);
      assert.deepEqual(named(text), [], text);
    }
    assert.deepEqual(people("김민수에 대해 알아봤어요."), ["김민수/locative"]);
    assert.deepEqual(people("박서준에 의해 제 사진이 퍼졌어요."), ["박서준/locative"]);
    assert.deepEqual(people("김민수에 가방을 숨겼어요."), ["김민수/locative"]);
    assert.deepEqual(people("정하람에 이어 지훈이도 왔어요."), ["정하람/locative", "지훈/subject"]);
  });
  it("does not read what is left of a verb, a count or an ending", () => {
    for (const text of [
      "먹지도 않고 울기만 했어요.", "한명도 사과하지 않았어요.", "말해도 소용이 없었어요.", "볼수가 없어서 전화했어요.",
      "명부를 비치하고 변경 사항을 적었다.", "이정도는 괜찮다고 했어요.",
    ]) {
      assert.deepEqual(people(text), [], text);
      assert.deepEqual(named(text), [], text);
    }
  });
  it("does not take a kind of person, a pet name or a question for a name that is called", () => {
    for (const text of ["얘들아 조용히 해라고 했어요.", "아니야, 내가 안 했어.", "누구야! 하고 소리쳤어요.", "그 애는 일진이었어요.", "다들 돼지라고 불렀어요.", "선배라는 사람이 그러면 안 되죠."])
      assert.deepEqual(named(text), [], text);
  });
  it("keeps the classes of words apart", () => {
    assert.equal(wordClass("서연"), "listed");
    assert.equal(wordClass("하늘"), "wordlike");
    assert.equal(wordClass("사진"), "everyday");
    assert.equal(wordClass("도하"), "dictionary");
    assert.ok(["known", "widely"].includes(wordClass("채율")));
    assert.ok(nameShape("채율") > nameShape("참외"));
    assert.equal(nameShape("가"), 0);
  });
  it("decides from a record of evidence", () => {
    const tokens = tokenize("채율이가 저를 밀쳤어요.");
    const evidence = givenNameEvidence(tokens, 0, () => false);
    assert.ok(evidence && evidence.linked && evidence.toSpeaker && evidence.core);
    assert.deepEqual(decideGivenName(evidence!), { name: "채율", strong: true, by: "link" });
    // Without the linking 이 the same word of the dictionary is only a guess, though it does to the speaker what only a person does…
    const dictionary = { ...evidence!, name: "도하", kind: "dictionary" as const, shape: nameShape("도하"), linked: false };
    assert.deepEqual(decideGivenName(dictionary), { name: "도하", strong: false, by: "speaker" });
    // …and without the act it is not read.
    assert.equal(decideGivenName({ ...dictionary, toSpeaker: false, toSpeakerDirectly: false, acts: false, actsDirectly: false, personActsDirectly: false, act: false }), null);
  });
});

describe("names carried through a text", () => {
  const actors = (text: string, knownNames?: string[]) => inspectText(text, { referenceDate: "2026-12-07", knownNames }).relations.map((r) => r.actor);
  it("reads a bare name where the text gave it in full, before or after", () => {
    assert.deepEqual(people("도하는 사과도 안 했어요."), []);
    assert.deepEqual(actors("김도하가 저를 밀쳤어요. 도하는 사과도 안 했어요."), ["김도하", "도하"]);
    assert.deepEqual(actors("도하는 사과도 안 했어요. 그날 김도하가 저를 밀쳤어요."), ["도하", "김도하"]);
    assert.deepEqual(actors("이나 씨가 회의에서 소리를 질렀어요. 이나는 그 뒤로 저를 피했어요."), ["이나", "이나"]);
    assert.deepEqual(actors("준하라는 애가 있어요. 준하가 약속을 안 지켰어요."), ["준하", "준하"]);
  });
  it("still asks a name that is an everyday word to do something", () => {
    assert.deepEqual(actors("김지원이 제 가방을 던졌어요. 지원은 그날 결근했어요. 지원이 끊겼어요."), ["김지원", "지원"]);
    assert.deepEqual(actors("박하늘이 저를 놀렸어요. 하늘이 흐렸어요. 하늘은 웃기만 했어요."), ["박하늘", "하늘"]);
    assert.deepEqual(actors("이수정이 욕을 했어요. 수정이 필요합니다."), ["이수정"]);
  });
  it("reads a name the case already has, and its given name alone", () => {
    assert.deepEqual(actors("도하는 사과도 안 했어요.", ["김도하"]), ["도하"]);
    assert.deepEqual(actors("지원은 사과하지 않았어요.", ["김지원"]), ["지원"]);
    assert.deepEqual([...namesInText(["김도하가 저를 밀쳤어요."])].sort(), ["김도하", "도하"]);
  });
  it("does not carry over a name read only as a guess", () => {
    const [relation] = inspectText("노아는 못 봤다고 했어요.", { referenceDate: "2026-12-07" }).relations;
    assert.deepEqual(relation.mentions, [{ text: "노아", kind: "person", ambiguous: false, tentative: true }]);
    assert.deepEqual([...namesInText(["노아는 못 봤다고 했어요."])], []);
    assert.deepEqual([...namesInText(["제보가 들어왔다고 했어요.", "제보는 익명이었어요."])], []);
  });
  it("reads a long text in time that grows with its length", () => {
    const text = Array.from({ length: 2000 }, (_, i) => (i % 2 ? "채율이가 저를 밀쳤어요." : "그날 민수도 지훈이도 웃기만 했어요.")).join(" ");
    // The processor time of this process alone, which the tests that run beside it do not add to.
    const started = process.cpuUsage();
    assert.deepEqual(suggestNames(text), ["민수", "지훈", "채율"]);
    // Linear reading takes a few seconds at most; a reading that went back over the text for each name took minutes.
    const { user, system } = process.cpuUsage(started);
    assert.ok((user + system) / 1000 < 8000);
  });
  it("offers the given name for masking next to the full name", () => {
    assert.deepEqual(suggestNames("김도하가 저를 밀쳤어요.\n도하는 사과도 안 했어요."), ["김도하", "도하"]);
    assert.deepEqual(suggestNames("채율이가 저를 밀쳤어요.\n한울아, 이리 와 봐."), ["채율", "한울"]);
  });
});

describe("names read from the words around them", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const read = (text: string) =>
    findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  const given = (text: string) => findNames(text, tokenize(text), unlisted).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads a name given outright, found out, or what someone turned out to be", () => {
    assert.deepEqual(given("제 짝꿍 이름은 해솔이에요."), ["해솔"]);
    assert.deepEqual(given("알고 보니 범인은 로하였어요."), ["로하?"]);
    assert.deepEqual(given("판매자가 알고 보니 같은 반 태이였어요."), ["태이?"]);
    // The stem of a verb before the copula is no name when an object says the verb.
    assert.deepEqual(given("베트남 요리를 선보였다."), []);
  });
  it("reads the linking 이 before what can only be a person's", () => {
    assert.deepEqual(read("해솔이 때문에 혼났어요."), ["해솔/genitive"]);
    assert.deepEqual(read("그 필통은 원래 해솔이 거예요."), ["해솔/genitive"]);
    assert.deepEqual(read("라온이 쪽에서 먼저 연락했어요."), ["라온/genitive"]);
    assert.deepEqual(read("해솔이 몰래 사진을 찍었어요."), ["해솔/genitive"]);
    assert.deepEqual(read("해솔이 대신 제가 갔어요."), ["해솔/genitive"]);
  });
  it("reads a word of the dictionary that a call comes from or that is honoured, as a guess", () => {
    assert.deepEqual(read("이레한테서 부재중 전화가 와 있었어요."), ["이레/source?"]);
    assert.deepEqual(read("이레께서 직접 오셨어요."), ["이레/subject?"]);
    assert.deepEqual(read("정부에게서 연락이 왔어요."), []);
  });
  it("reads a name a report marks as a pseudonym or gives an age, but not a rank", () => {
    assert.deepEqual(read("가해 학생 라온(가명, 15세)은 그 뒤로 저를 피했어요."), ["라온/subject"]);
    assert.deepEqual(read("현직 경찰관 송모 순경(32)이 입건됐다."), []);
  });
  it("reads a name with what friends write on it, but not a food or a borrowed word", () => {
    assert.deepEqual(read("솔하쓰가 또 지각했어요."), ["솔하/subject?"]);
    assert.deepEqual(read("해솔이형이 저를 데리러 왔어요."), ["해솔/subject?"]);
    for (const text of ["돈카쓰 먹으러 갔어요.", "클래쓰가 다르네요."]) assert.deepEqual(read(text), [], text);
  });
  it("reads a name before 야말로, 나마 and 며", () => {
    assert.deepEqual(read("해솔이야말로 진짜 주동자예요."), ["해솔/subject?"]);
    assert.deepEqual(read("해솔이나마 아직 제 편이에요."), ["해솔/subject?"]);
    assert.deepEqual(read("채율이며 로하며 다 봤어요."), ["채율/subject?", "로하/subject?"]);
    for (const text of ["옷이며 신발이며 다 버렸어요.", "그야말로 엉망이었어요.", "우리나라도 이제 달라져야 해요."]) assert.deepEqual(read(text), [], text);
  });
  it("reads each of a list from what the list does, but not one word and 등", () => {
    assert.deepEqual(read("채율, 로하, 이레 등이 저를 따돌렸어요."), ["채율/comitative?", "로하/comitative?", "이레/subject?"]);
    for (const text of ["위원장 인선 등을 발표했다.", "가디언 등이 보도했다."]) assert.deepEqual(read(text), [], text);
  });
  it("reads who says what is quoted, and who a quoted message calls when it is sent", () => {
    assert.deepEqual(read('이레가 "그건 내 돈이야"라고 하더라고요.'), ["이레/subject?"]);
    assert.deepEqual(given("'이레야 돈 언제 갚을 거야' 이렇게 보냈어요."), ["이레?"]);
    assert.deepEqual(given("'나비야 사랑해'라는 단체예요."), []);
  });
  it("reads who people do to what is done only to a person, and whose word is cited", () => {
    assert.deepEqual(read("반 애들이 다 슬기를 무시해요."), ["슬기/object?"]);
    assert.deepEqual(read("다들 로하를 의심하는데 저는 아니에요."), ["로하/object?"]);
    assert.deepEqual(read("솔하 말에 따르면 그날 다 같이 있었대요."), ["솔하/genitive?"]);
    assert.deepEqual(read("ㅋㅋㅋ 채율 진짜 웃기다"), ["채율/subject?"]);
    // Met in a title, and no one there to meet it.
    assert.deepEqual(given("아시아의 미래를 만나다라는 주제였다."), []);
  });
  it("does not read a verb made a noun, a verb before -니 or a word that points", () => {
    for (const text of ["시간이 많기 때문에 괜찮아요.", "알고 보니 계정이 해킹됐어요.", "이노래 들어 보니 좋더라.", "제가 지은 집이에요."]) {
      assert.deepEqual(read(text), [], text);
      assert.deepEqual(given(text), [], text);
    }
  });
});
describe("names read in more of the ways people write them", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const read = (text: string) =>
    findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  it("reads the particles people shorten: 한텐, 에겐, 한테선, 하곤", () => {
    assert.deepEqual(read("그 얘기는 채율이한텐 비밀로 해 주세요."), ["채율/dative"]);
    assert.deepEqual(read("로하에겐 그 일이 큰 상처였을 거예요."), ["로하/dative"]);
    assert.deepEqual(read("해솔한테선 답장이 끝내 안 왔어요."), ["해솔/source"]);
    assert.deepEqual(read("채율이하곤 이제 연락 안 해요."), ["채율/comitative"]);
  });
  it("reads 인 and 일 as the linking 이 with 는 and 를, but not before 줄, nor in a word of a day", () => {
    assert.deepEqual(read("채율인 그날 학원에 있었다고 했어요."), ["채율/subject"]);
    assert.deepEqual(read("다들 해솔일 피하기 시작했어요."), ["해솔/object"]);
    assert.ok(!read("범인이 해솔인 줄은 꿈에도 몰랐어요.").includes("해솔/subject"));
    for (const text of ["좋은일 생기면 꼭 알려줘.", "제조일이 지난 우유였어요.", "재선인 구청장이 직접 해명했다."]) assert.deepEqual(read(text), [], text);
  });
  it("reads whose post, account or money it is", () => {
    assert.deepEqual(read("로하 블로그에 제 사진이 올라와 있었어요."), ["로하/genitive?"]);
    assert.deepEqual(read("채율 통장으로 오십만 원을 보냈어요."), ["채율/genitive?"]);
    // After a word with 의, the bare word says what kind of thing it is.
    assert.deepEqual(read("수십 개의 대포 통장이 발견됐다."), []);
  });
  it("reads a bare name that opens a chat message, after an emoji or a run of jamo", () => {
    assert.deepEqual(read("🙄 해솔 ㄹㅇ 선 넘음 내 폰 또 가져감"), ["해솔/subject?"]);
    assert.deepEqual(read("채율 개짜증남 ㅠ"), ["채율/subject?"]);
    assert.deepEqual(read("해솔 뭐함? 답이 없네"), ["해솔/subject?"]);
    assert.deepEqual(read("채율 없으니까 반이 조용해요"), ["채율/subject?"]);
    for (const text of ["돈 없으면 못 가", "학교 개학함", "회의 끝남"]) assert.deepEqual(read(text), [], text);
  });
  it("reads a bare name before what is done to a person, after the one who does it", () => {
    assert.deepEqual(read("선배가 해솔 불러내서 혼냈대"), ["해솔/object?"]);
    assert.deepEqual(read("난 그날 채율 기다렸는데 안 왔어"), ["채율/object?"]);
    assert.deepEqual(read("나 주말에 드라마 봤어"), []);
  });
  it("reads each of a list joined by 와, 그리고, 및 or counted after it", () => {
    assert.deepEqual(read("로하와 해솔, 그리고 채율이가 제 가방을 뒤졌어요."), ["로하/comitative?", "해솔/comitative?", "채율/subject"]);
    assert.deepEqual(read("그때 복도에는 채율, 해솔, 로하 이렇게 세 명만 있었어요."), ["채율/subject", "해솔/subject", "로하/subject"]);
    assert.deepEqual(read("참고인은 로하, 해솔 및 채율로 모두 3명입니다."), ["로하/subject", "해솔/subject", "채율/subject"]);
    assert.deepEqual(read("언니 채율과 동생 로하, 그리고 사촌 해솔이가 같이 살아요."), ["채율/comitative", "로하/comitative?", "해솔/subject"]);
  });
  it("reads whom someone is likened to, but not a time or a thing", () => {
    assert.deepEqual(read("채율보다 로하가 훨씬 무서웠어요."), ["채율/genitive?", "로하/subject?"]);
    assert.deepEqual(read("로하처럼 생긴 남자가 계속 따라왔어요."), ["로하/genitive?"]);
    assert.deepEqual(read("해솔만큼 저도 힘들었어요."), ["해솔/genitive?"]);
    for (const text of ["어제보다 오늘이 더 추워요.", "그림처럼 생긴 집", "작년만큼 저도 힘들었어요.", "시험보다 숙제가 훨씬 무서웠어요."]) assert.deepEqual(read(text), [], text);
  });
  it("reads whose call or messages it is, after 와의", () => {
    assert.deepEqual(read("해솔이와의 메시지 기록을 첨부합니다."), ["해솔/genitive"]);
  });
  it("does not read an honoured verb before kin as a name", () => {
    assert.deepEqual(read("병원에 계신 할아버지 모습이 떠올라요."), []);
  });
  it("keeps a long borrowed word whole", () => {
    assert.ok(tokenize("로하가 인스타그램에 사진을 올렸어요").some((token) => token.stem === "인스타그램"));
    assert.ok(tokenize("채율이 에브리타임에 글을 올렸어요").some((token) => token.stem === "에브리타임"));
  });
});

describe("names the lists share with rare words, and names a title gives with no case", () => {
  // 시하, 도원, 나린, 리안, 재이, 주하 are names of the name lists that are also rare entries of the dictionary.
  const read = (text: string) =>
    findMentions(text).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  const given = (text: string) => findNames(text).map((name) => name.text);
  it("reads such a name before what says whose doing, word or thing it is, as a guess", () => {
    assert.deepEqual(read("시하 때문에 저만 선생님께 불려 갔어요."), ["시하/genitive?"]);
    assert.deepEqual(read("도원 몰래 사물함을 열어 봤대요."), ["도원/genitive?"]);
    assert.deepEqual(read("나린 말로는 그날 아무도 없었대요."), ["나린/genitive?"]);
    assert.deepEqual(read("리안 땜에 단톡방 분위기가 싸해졌어요."), ["리안/genitive?"]);
    assert.deepEqual(read("재이 휴대폰에 그 사진이 남아 있었어요."), ["재이/genitive?"]);
    // 편으로 is as often the way something is sent.
    assert.deepEqual(read("짐은 페리 편으로 따로 보냈어요."), []);
  });
  it("reads one taken as a witness or a culprit, but not a thing taken as something", () => {
    assert.deepEqual(read("학교는 시하를 목격자로 불렀어요."), ["시하/object?"]);
    assert.deepEqual(read("다들 리안을 범인으로 몰았어요."), ["리안/object?"]);
    assert.ok(!read("엄마는 고구마를 반찬으로 냈어요.").some((person) => person.startsWith("고구마")));
  });
  it("reads the last of a list of people joined by 그리고 or 및", () => {
    assert.deepEqual(read("민수, 지훈 그리고 도원이 같이 왔어요."), ["민수/comitative", "지훈/comitative", "도원/subject?"]);
    assert.deepEqual(read("민수와 지훈 및 주하가 함께 왔어요."), ["민수/comitative", "지훈/comitative", "주하/subject?"]);
    assert.deepEqual(read("사과, 배 그리고 감을 샀어요."), []);
  });
  it("finds a name its title gives where the title takes no case", () => {
    assert.deepEqual(given("윤가람 씨, 잠깐 이리 와 보세요."), ["윤가람"]);
    assert.deepEqual(given("범인은 옆집 사는 최도윤 씨였어요."), ["최도윤"]);
    assert.deepEqual(given("제 담당은 정하람 님이에요."), ["정하람"]);
    assert.deepEqual(given("그날 온 사람은 팀장과 박소연 씨."), ["박소연"]);
    assert.deepEqual(given("채율씨, 이것 좀 봐 주세요."), ["채율"]);
    for (const text of ["이건 수박 씨.", "참외 씨예요.", "말솜씨 하나는 좋아요.", "그건 진짜 장난아님.", "회장님, 이쪽입니다.", "고객 님, 잠시만요.", "하나 님께 기도했어요."])
      assert.deepEqual(given(text), [], text);
  });
});

describe("names read from touching, drawing in and egging on", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const read = (text: string) =>
    findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  it("reads who touched or hugged someone, even a name that is also a word, as a guess", () => {
    assert.deepEqual(read("이레가 회식 자리에서 제 허벅지를 만졌어요."), ["이레/subject?"]);
    assert.deepEqual(read("이레가 뒤에서 저를 껴안았어요."), ["이레/subject?"]);
  });
  it("reads who drew someone in or egged them on, and a verb written with 주다", () => {
    assert.deepEqual(read("이레가 저를 그 일에 끌어들였어요."), ["이레/subject?"]);
    assert.deepEqual(read("로하를 꼬드겨서 같이 갔대요."), ["로하/object?"]);
    assert.deepEqual(read("이레가 저를 챙겨줬어요."), ["이레/subject?"]);
  });
  it("does not read seven days, a doll hugged or a cat that licks", () => {
    for (const text of ["이레 동안 비가 왔어요.", "이레가 지나서 다시 왔어요.", "인형을 껴안고 잤어요.", "고양이가 제 손을 핥았어요."]) assert.deepEqual(read(text), [], text);
  });
});

describe("names written bare as people chat, and whom something was said to", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const read = (text: string) =>
    findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  const given = (text: string) => findNames(text, tokenize(text), unlisted).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("keeps a name whole whose open syllable the tokenizer cut from 이, which the subject never takes there", () => {
    assert.deepEqual(read("태이 어제 또 지각함"), ["태이/subject?"]);
    assert.deepEqual(read("태이 진짜 왜 저래"), ["태이/subject?"]);
    for (const text of ["아이 오늘 열이 나요", "오이 다 먹었어"]) assert.deepEqual(read(text), [], text);
  });
  it("reads whom something was said to with 보고 after the 이 a spoken name takes, but not longing to see", () => {
    assert.deepEqual(read("해솔이 보고 청소하라고 시켰어요."), ["해솔/dative"]);
    assert.deepEqual(read("라온이 보고 집에 먼저 가래요."), ["라온/dative"]);
    assert.deepEqual(read("노을이 보고 싶어서 사진을 찾았어요."), []);
    // 로하 보고 싶어: before 싶다, 보고 is seeing, and the one longed for is whom it is done to.
    assert.deepEqual(read("로하 보고 싶어서 울었어요."), ["로하/object?"]);
  });
  it("reads a chore left undone with an adverb between, whose wedding it is, and an in-law called with 씨 as no name", () => {
    assert.deepEqual(read("해솔 설거지 또 안 함"), ["해솔/subject?"]);
    assert.deepEqual(read("로하 숙제 계속 안 해"), ["로하/subject?"]);
    assert.deepEqual(read("로하 결혼식 감"), ["로하/genitive?"]);
    assert.deepEqual(read("남편 친구 해솔이가 제수씨는 좀 빠지라고 면박 줬어요."), ["해솔/subject"]);
    for (const text of ["사과 또 안 함", "회의 또 함"]) assert.deepEqual(read(text), [], text);
  });
  it("reads whose seat or partner it is, but not a seat by the window", () => {
    assert.deepEqual(read("채율 옆자리인데 자꾸 제 필통을 가져가요."), ["채율/genitive?"]);
    assert.deepEqual(read("로하 짝꿍이에요."), ["로하/genitive?"]);
    assert.deepEqual(read("창가 옆자리인데 너무 더워요."), []);
  });
  it("reads who says so with 그러다, whose fault it is after the 이 a spoken name takes, and a name bare 걔 points back at", () => {
    assert.deepEqual(read("로하가 그러는데 내일 회식 취소래요."), ["로하/subject?"]);
    assert.deepEqual(read("이번 일은 다 채율이 잘못이에요."), ["채율/genitive"]);
    assert.deepEqual(read("로하 걔 또 지각했어요."), ["로하/subject"]);
    assert.deepEqual(read("저 어제 로하 걔 만났어요."), ["로하/object"]);
    for (const text of ["날씨가 그러는데 어떡해요.", "결국 계산이 잘못이었어요.", "근데 진짜 걔 왜 그래요."]) assert.deepEqual(read(text), [], text);
  });
  it("reads whose friends or gang they are, who someone is friends with, and who became what only a person is", () => {
    assert.deepEqual(read("로하 친구들이 제 가방을 숨겼어요."), ["로하 친구들/subject"]);
    assert.deepEqual(read("해솔이 패거리가 또 찾아왔어요."), ["해솔이 패거리/subject"]);
    assert.deepEqual(read("라온 걔네 집 앞에서 기다렸대요."), ["라온/genitive"]);
    assert.deepEqual(read("로하랑은 초등학교 때부터 친구예요."), ["로하/comitative"]);
    assert.deepEqual(read("이번에 로하가 반장 됐어요."), ["로하/subject?"]);
    assert.deepEqual(given("로하 친구들이 제 가방을 숨겼어요."), ["로하"]);
    for (const text of ["한국의 여친들도 그래요.", "대전 동생들이랑 봤어요."]) assert.deepEqual(read(text), [], text);
  });
  it("does not take an everyday word and 하다 for a surname and a given name", () => {
    // Only the word for a person is read, as no one in particular.
    for (const text of ["택배를 주문한 고객이 항의했어요.", "버스로 이동해 친구를 만났어요."]) assert.deepEqual(read(text), [], text);
    assert.equal(looksLikeName("주문한"), false);
    assert.equal(looksLikeName("이문한"), true);
  });
  it("gives the name someone who did something turned out to be, with the person word left bare", () => {
    assert.deepEqual(given("어제 저를 밀친 애 해솔이에요."), ["해솔?"]);
    assert.deepEqual(given("제 지갑 가져간 사람 로하래요."), ["로하?"]);
    assert.deepEqual(given("제일 무서운 건 시험 성적이에요."), []);
  });
  it("reads who did not apologize with the noun cut from 하다, how someone treats others, and who moved away", () => {
    assert.deepEqual(read("해솔이 사과 안 함"), ["해솔/subject?"]);
    assert.deepEqual(read("해솔이 사과를 안 했어"), ["해솔/subject?"]);
    assert.deepEqual(read("라온 진짜 너무해"), ["라온/subject?"]);
    assert.deepEqual(read("라온이 착해요"), ["라온/subject?"]);
    assert.deepEqual(read("라온이 전학 감"), ["라온/subject?"]);
    for (const text of ["사과를 먹었어요", "가격이 착해요", "날씨가 너무해", "택배 옴"]) assert.deepEqual(read(text), [], text);
  });
  it("reads a kin word or title after a bare name that opens the sentence, but not after 우리 or a workplace", () => {
    assert.deepEqual(read("해솔 엄마 화났대"), ["해솔 엄마/subject"]);
    assert.deepEqual(read("로하 선배 진짜 친절함"), ["로하 선배/subject"]);
    for (const text of ["우리 엄마 화났대", "회사 선배 진짜 친절함"]) assert.deepEqual(read(text), [], text);
  });
  it("reads a bare name opening a message before how someone treats others or what they did, with 하다 or 되다 apart", () => {
    assert.deepEqual(read("해솔 진짜 친절함"), ["해솔/subject?"]);
    assert.deepEqual(read("태이 지각 안 함"), ["태이/subject?"]);
    assert.deepEqual(read("라온 연락 안 됨"), ["라온/subject?"]);
    assert.deepEqual(read("라온 폭행 당함"), ["라온/subject?"]);
    for (const text of ["학교 연락 안 됨", "가격 착함", "회사 감사 당함"]) assert.deepEqual(read(text), [], text);
  });
  it("reads the 음 and the 임 a chat message ends on, after a verb of one syllable or a word for a person", () => {
    assert.deepEqual(read("해솔이가 저 보고 웃음"), ["해솔/subject"]);
    assert.deepEqual(read("태이는 같은 반 애임"), ["태이/subject?"]);
    assert.deepEqual(read("해솔이가 범인임"), ["해솔/subject"]);
    for (const text of ["웃음이 나왔어요", "이게 범인임"]) assert.deepEqual(read(text), [], text);
  });
});

describe("names written bare before a call, a sight, a going or a side", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const read = (text: string) =>
    findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  it("reads whose call, reply, sight, gossip or doings it is", () => {
    assert.deepEqual(read("로하 전화 와서 받았어"), ["로하/genitive?"]);
    assert.deepEqual(read("해솔 답장 아직 안 옴"), ["해솔/genitive?"]);
    assert.deepEqual(read("채율 꼴도 보기 싫어요"), ["채율/genitive?"]);
    assert.deepEqual(read("로하 뒷담을 몰래 하더라"), ["로하/genitive?"]);
    assert.deepEqual(read("해솔 장난이 너무 심해요"), ["해솔/genitive?"]);
    assert.deepEqual(read("로하 근황 아는 사람?"), ["로하/genitive?"]);
    for (const text of ["회사 전화 옴", "학교 연락 옴", "엄마 잔소리 또 시작", "세상 꼴 좀 봐", "공부 꼴도 보기 싫어"]) assert.deepEqual(read(text), [], text);
  });
  it("reads the one whose sight brings on fear, tears or anger, but not a needle or a report card", () => {
    assert.deepEqual(read("로하 보면 숨이 턱 막혀요"), ["로하/object?"]);
    assert.deepEqual(read("해솔 볼 때마다 무서워요"), ["해솔/object?"]);
    assert.deepEqual(read("로하 보기만 해도 소름 돋아"), ["로하/object?"]);
    assert.deepEqual(read("로하 봤을 때 눈물이 났어"), ["로하/object?"]);
    assert.deepEqual(read("해솔 보니 화가 나요"), ["해솔/object?"]);
    assert.deepEqual(read("학교에서 채율 마주치면 심장이 쿵 내려앉아"), ["채율/object?"]);
    for (const text of ["주사 보면 무서워요", "바늘 볼 때마다 무서워", "성적표 보니 화가 나", "뉴스 보면 짜증 나", "통장 보기만 해도 눈물 나"])
      assert.deepEqual(read(text), [], text);
  });
  it("reads whom someone ran into, but not eyes that met or a bear", () => {
    assert.deepEqual(read("점심시간에 로하 마주쳤어"), ["로하/object?"]);
    assert.deepEqual(read("복도에서 해솔을 마주쳤어요"), ["해솔/object?"]);
    for (const text of ["눈이 마주쳤어요", "곰을 마주쳤어요"]) assert.deepEqual(read(text), [], text);
  });
  it("reads one put through what a person does to another with 당하다, but not an account hacked or a wallet stolen", () => {
    assert.deepEqual(read("해솔 박제당함"), ["해솔/subject?"]);
    assert.deepEqual(read("채율 차단당했대"), ["채율/subject?"]);
    for (const text of ["계정 차단당함", "번호 신고당했대", "아이디 도용당함", "폰 해킹당했어요", "지갑 도난당했어요"]) assert.deepEqual(read(text), [], text);
  });
  it("reads who married, put someone out, left a group, or went off to school or the army", () => {
    assert.deepEqual(read("해솔 결혼할 때 축의금 냈어"), ["해솔/subject?"]);
    assert.deepEqual(read("로하가 작년에 이혼했대요"), ["로하/subject?"]);
    assert.deepEqual(read("로하 나 단톡 강퇴시킴"), ["로하/subject?"]);
    assert.deepEqual(read("로하 시키는 대로 했어요"), ["로하/subject?"]);
    assert.deepEqual(read("로하 탈퇴함"), ["로하/subject?"]);
    assert.deepEqual(read("로하 전학 감"), ["로하/subject?"]);
    assert.deepEqual(read("해솔 군대 갔어"), ["해솔/subject?"]);
    assert.deepEqual(read("전남편 해솔이 연락했어요"), ["해솔/subject"]);
    for (const text of ["휴가 감", "이사 감"]) assert.deepEqual(read(text), [], text);
  });
  it("reads a chat message that ends on the noun of what someone did, its 하다 left out", () => {
    assert.deepEqual(read("라온 오늘 결석"), ["라온/subject?"]);
    assert.deepEqual(read("해솔 또 지각"), ["해솔/subject?"]);
    assert.deepEqual(read("로하 엄청 째려봄"), ["로하/subject?"]);
    for (const text of ["오늘 결석", "내일 또 지각"]) assert.deepEqual(read(text), [], text);
  });
  it("reads a bare name after when, as the one who acts or the one taken along", () => {
    assert.deepEqual(read("회의 때 해솔 제 의견 무시함"), ["해솔/subject?"]);
    assert.deepEqual(read("갈 때 해솔 데리고 갔어요"), ["해솔/object?"]);
    assert.deepEqual(read("수업 끝난 뒤 로하 만났어"), ["로하/object?"]);
    for (const text of ["회의 끝난 뒤 보고서 씀", "점심 때 김밥 먹음", "방학 동안 알바", "졸업 후 취업"]) assert.deepEqual(read(text), [], text);
  });
  it("reads whose mother or brother someone turned out to be, but not a baby's or the neighbourhood's", () => {
    assert.deepEqual(read("알고 보니 해솔 엄마였어요"), ["해솔/genitive?"]);
    assert.deepEqual(read("그 사람 로하 아빠래"), ["로하/genitive?"]);
    assert.deepEqual(read("범인은 채율 동생이었어요"), ["채율/genitive?"]);
    for (const text of ["아기 엄마였어요", "동네 엄마였어요", "고딩 동생이었어요"]) assert.deepEqual(read(text), [], text);
  });
  it("reads whose side, whose word and who is counted in, but not a firm's side or a mother's word", () => {
    assert.deepEqual(read("해솔 측 변호사가 연락 옴"), ["해솔/genitive?"]);
    assert.deepEqual(read("로하 말 듣고 갔어"), ["로하/genitive?"]);
    assert.deepEqual(read("로하 포함 세 명이 왔어"), ["로하/genitive?"]);
    for (const text of ["회사 측 변호사", "한진 측 입장", "피해자 측 주장", "그 말 듣고 갔어", "엄마 말 듣고 갔어"]) assert.deepEqual(read(text), [], text);
  });
  it("reads a particle written apart from a name, but not 이 as this or 가 as going", () => {
    assert.deepEqual(read("로하 한테 맞았어요"), ["로하/dative"]);
    assert.deepEqual(read("해솔 이 먼저 때렸어"), ["해솔/subject?"]);
    assert.deepEqual(read("로하 랑 싸웠어"), ["로하/comitative"]);
    assert.deepEqual(read("로하 를 불렀어요"), ["로하/object?"]);
    for (const text of ["학교 가 저녁에", "이거 이 상자에 넣어", "성수 가 볼까", "양측 모두 이를 부인했다", "구사한 이 대원은 웃었다"]) assert.deepEqual(read(text), [], text);
  });
  it("reads two bare names before what two people do together, but not two things", () => {
    assert.deepEqual(read("로하 해솔 사귄대"), ["로하/comitative", "해솔/subject"]);
    assert.deepEqual(read("채율 로하 헤어졌대"), ["채율/comitative", "로하/subject"]);
    assert.deepEqual(read("채율이랑 라온 또 싸웠대"), ["채율/comitative", "라온/subject"]);
    for (const text of ["사과 배 사귄대", "커피 우유 싸웠대"]) assert.deepEqual(read(text), [], text);
  });
  it("reads who went silent, made trouble, cheated or would not give way, a noun and a verb other than 하다 apart", () => {
    assert.deepEqual(read("로하 잠수 탐"), ["로하/subject?"]);
    assert.deepEqual(read("해솔 또 사고 침"), ["해솔/subject?"]);
    assert.deepEqual(read("로하 바람 피움"), ["로하/subject?"]);
    assert.deepEqual(read("로하 고집 부림"), ["로하/subject?"]);
    assert.deepEqual(read("해솔 떼 씀"), ["해솔/subject?"]);
    assert.deepEqual(read("해솔 사고 또 침"), ["해솔/subject?"]);
    assert.deepEqual(read("로하 고집 계속 부림"), ["로하/subject?"]);
    for (const text of ["사고 났어", "바람 피해서 들어옴", "잠수 탐", "해솔 사고 또 났어", "로하 바람 또 불어"]) assert.deepEqual(read(text), [], text);
  });
  it("reads who did something to a thing named bare before the act, but not whose thing went missing or was given", () => {
    assert.deepEqual(read("로하 가방 던짐"), ["로하/subject?"]);
    assert.deepEqual(read("해솔 돈 아직도 안 갚음"), ["해솔/subject?"]);
    assert.deepEqual(read("로하 내 폰 뺏음"), ["로하/subject?"]);
    assert.deepEqual(read("로하 숙제 안 함"), ["로하/subject?"]);
    assert.deepEqual(read("로하 필통 숨김"), ["로하/subject?"]);
    assert.deepEqual(read("로하 청소 안 하고 감"), ["로하/subject?"]);
    assert.deepEqual(read("로하 가방 없어짐"), ["로하/genitive?"]);
    assert.deepEqual(read("로하 돈 빌려줌"), ["로하/genitive?"]);
    assert.deepEqual(read("선생님이 로하 가방 뒤짐"), ["로하/genitive?"]);
    for (const text of ["엄마 돈 훔침", "학교 가방 던짐", "오늘 숙제 안 함"]) assert.deepEqual(read(text), [], text);
  });
  it("reads a name after a comma, before 가요, after the act, before 양 or 군, and who said words to 너", () => {
    assert.deepEqual(read("로하 결석, 해솔 지각"), ["로하/subject?", "해솔/subject?"]);
    assert.deepEqual(read("어제, 로하 결석"), ["로하/subject?"]);
    // After a noun the comma sets off as what is spoken of, only before what someone did.
    assert.deepEqual(read("오늘 수업, 로하 결석"), ["로하/subject?"]);
    assert.deepEqual(read("체육 시간, 해솔 또 놀림"), ["해솔/subject?"]);
    assert.deepEqual(read("그 무대, 가희 압권이었어요"), []);
    assert.deepEqual(read("로하가요 저를 때렸어요"), ["로하/subject?"]);
    assert.deepEqual(read("저를 밀쳤어요 로하가"), ["로하/subject?"]);
    assert.deepEqual(read("때렸어요 로하가"), ["로하/subject?"]);
    assert.deepEqual(read("해솔 양이 그랬어요"), ["해솔/subject"]);
    assert.deepEqual(read("로하 군이 먼저 쳤어요"), ["로하/subject"]);
    assert.deepEqual(read("로하가 너 죽을래라고 했어요"), ["로하/subject?"]);
    assert.deepEqual(read("해솔이 니가 뭔데라고 했어요"), ["해솔/subject?"]);
    for (const text of [
      "사과, 배 샀어", "숙제, 청소 안 함", "쫓아가요 끝까지", "올라가요 계단으로", "비가 왔어요 하늘이", "문이 열렸어요 바람이",
      "음식 양이 너무 많아요", "설탕 양을 줄였어요", "공군 군복을 입었어요", "적은 양이지만 줬어요", "소문이 너 때문이라고 했어요", "제보가 들어왔다고 했어요",
    ]) assert.deepEqual(read(text), [], text);
  });
  it("reads two names measured against each other, and what someone is like to others", () => {
    assert.deepEqual(read("로하보다 해솔이 더 심함"), ["로하/genitive?", "해솔/subject?"]);
    assert.deepEqual(read("해솔이 로하보다 더 나빠요"), ["해솔/subject?", "로하/genitive?"]);
    assert.deepEqual(read("로하만큼 해솔도 나빠요"), ["로하/genitive?", "해솔/subject?"]);
    assert.deepEqual(read("해솔이 로하보다 먼저 왔어요"), ["해솔/subject?", "로하/genitive?"]);
    assert.deepEqual(read("해솔이 너무 심해요"), ["해솔/subject?"]);
    assert.deepEqual(read("로하ㅋㅋ 진짜 웃김"), ["로하/subject?"]);
    assert.deepEqual(read("민수는 성우만큼 연기를 잘해요"), ["민수/subject"]);
    for (const text of ["버스가 택시보다 빨라요", "작년만큼 올해도 나빠요", "어제처럼 오늘도 심해요", "통증이 너무 심해요", "가격이 착해요", "이 영상 진짜 웃김", "사과보다 배가 더 좋아"])
      assert.deepEqual(read(text), [], text);
  });
  it("reads who missed or left a place, said bare between, and a message of a name and an act alone", () => {
    assert.deepEqual(read("해솔 단톡 강퇴당함"), ["해솔/subject?"]);
    assert.deepEqual(read("로하 학교 결석"), ["로하/subject?"]);
    assert.deepEqual(read("해솔 회사 퇴사함"), ["해솔/subject?"]);
    assert.deepEqual(read("로하 결석"), ["로하/subject?"]);
    for (const text of ["회사 단톡 강퇴당함", "학교 결석", "오늘 학교 결석"]) assert.deepEqual(read(text), [], text);
  });
  it("reads the one fetched or taken along, whom 보고 written onto a name tells, and whose news was heard", () => {
    assert.deepEqual(read("해솔 데리러 갔는데"), ["해솔/object?"]);
    assert.deepEqual(read("학원 끝나고 해솔 데리러 감"), ["해솔/object?"]);
    assert.deepEqual(read("로하보고 사과하라고 했어"), ["로하/dative?"]);
    assert.deepEqual(read("해솔이보고 청소하래"), ["해솔/dative"]);
    assert.deepEqual(read("로하 소식 들음"), ["로하/genitive?"]);
    for (const text of ["강아지 데리러 감", "영화보고 왔어요", "합격 소식 들음", "그 소식 들음"]) assert.deepEqual(read(text), [], text);
  });
  it("reads who cut someone off, was late at a comma, or resents, and a name after a team or a class", () => {
    assert.deepEqual(read("로하 손절함"), ["로하/subject?"]);
    assert.deepEqual(read("오늘도 해솔 지각, 팀장은 모른 척함"), ["해솔/subject?"]);
    assert.deepEqual(read("해솔이 급하다길래 돈 빌려줬어"), ["해솔/subject?"]);
    assert.deepEqual(read("해솔이 너무 원망스러워요"), ["해솔/subject?"]);
    assert.deepEqual(read("3반 해솔 또 지각함"), ["해솔/subject?"]);
    for (const text of ["주식 손절함", "오늘도 지각, 팀장은 모른 척함", "영업팀 회의 또 있음", "옆 반 수업 끝남", "문을 잡아당겼어"]) assert.deepEqual(read(text), [], text);
  });
  it("reads a bare name after who someone is, or what they say and do", () => {
    assert.deepEqual(read("친구 로하 오늘 학원 안 감"), ["로하/subject?"]);
    assert.deepEqual(read("엄마가 동생 로하 데리고 왔어"), ["로하/object"]);
    assert.deepEqual(read("채율 하는 소리 들었어?"), ["채율/subject?"]);
    assert.deepEqual(read("로하가 같이 가자고 계속 졸라"), ["로하/subject?"]);
    assert.deepEqual(read("로하 의견은 달랐어"), ["로하/genitive?"]);
    assert.deepEqual(read("해솔 갑질 때문에 그만둠"), ["해솔/genitive?"]);
    assert.deepEqual(read("로하 무리가 또 왔어"), ["로하 무리/subject"]);
    for (const text of ["인스타에 사진 올렸는데 댓글이 달림", "편의점에서 포카 샀는데 꽝", "숨겨 놓은 상자를 찾았어요"]) assert.deepEqual(read(text), [], text);
  });
});

describe("names given as the one it was, in a chat message", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const given = (text: string) => findNames(text, tokenize(text), unlisted).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("gives the name asked about, set against the speaker, or said bare after who someone is", () => {
    assert.deepEqual(given("그거 쓴 거 로하 아님?"), ["로하?"]);
    assert.deepEqual(given("주동자 로하"), ["로하?"]);
    assert.deepEqual(given("나 아니고 해솔임"), ["해솔?"]);
    assert.deepEqual(given("제가 아니라 채율이에요"), ["채율?"]);
    assert.deepEqual(given("댓글 쓴 거 로하예요"), ["로하?"]);
    assert.deepEqual(given("범인 해솔이요"), ["해솔?"]);
    assert.deepEqual(given("범인은 채율임"), ["채율?"]);
    for (const text of ["이거 보세요", "다들 그렇대요", "걔가 범인임", "이건 사실임", "나 아니고 동생임", "내일 시험임"]) assert.deepEqual(given(text), [], text);
  });
  it("gives a member of a group chat tagged with @, but not everyone or a word", () => {
    assert.deepEqual(given("@로하 이거 봐"), ["로하"]);
    assert.deepEqual(given("@해솔이 너 왜 그래"), ["해솔"]);
    assert.deepEqual(given("@로하님 확인 부탁드려요"), ["로하"]);
    for (const text of ["@모두 공지 확인", "@엄마 언제 와", "메일 주소는 abc@naver.com"]) assert.deepEqual(given(text), [], text);
  });
  it("gives whose deed it is, and a household, but not one of a count or what was said", () => {
    assert.deepEqual(given("로하 짓 확실해"), ["로하?"]);
    assert.deepEqual(given("해솔 잘못 아니에요"), ["해솔?"]);
    assert.deepEqual(given("해솔이네 학원 앞에서 기다렸어"), ["해솔"]);
    assert.deepEqual(given("라온이네 강아지가 짖었어"), ["라온"]);
    for (const text of ["그중 하나가 저를 밀었어요", "둘 중 하나는 거짓말이에요", "범인이 아니라는 친구 증언이 있어요"]) assert.deepEqual(given(text), [], text);
  });
  it("keeps a verb going on with 다가, and 하는 or 같은 before a noun, whole", () => {
    assert.deepEqual(tokenize("공부하다가 잠들었어").map((token) => [token.stem, token.josa]), [["공부하다가", ""], ["잠들었어", ""]]);
    assert.deepEqual(tokenize("보다가 잠들었어")[0].josa, "");
    assert.deepEqual(tokenize("바다가 보여요")[0].josa, "가");
    assert.deepEqual(tokenize("채율 하는 소리").map((token) => token.stem), ["채율", "하는", "소리"]);
    assert.deepEqual(tokenize("같은 반 친구")[0].josa, "");
  });
});

describe("names tagged, listed, paired and set down in chat records", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const read = (text: string) =>
    findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  const given = (text: string) => findNames(text, tokenize(text), unlisted).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("gives the handle of an @ tag before a title or a particle, which the spacing model leaves whole", () => {
    assert.deepEqual(given("@로하 이거 봤어?"), ["로하"]);
    assert.deepEqual(given("@로하님한테 물어봐"), ["로하"]);
    assert.deepEqual(given("@해솔아 어디야"), ["해솔"]);
    assert.deepEqual(given("@로하님께서 올리셨어요"), ["로하"]);
    assert.deepEqual(tokenize("@로하님한테 물어봐").map((token) => [token.stem, token.josa]), [["@로하님", "한테"], ["물어봐", ""]]);
    for (const text of ["@사장님 확인 부탁드려요", "@전체 공지 확인", "@방장 이거 뭐예요"]) assert.deepEqual(given(text), [], text);
  });
  it("gives the names a list of people after a colon holds, and two names a list of anything holds", () => {
    assert.deepEqual(given("결석자: 로하, 해솔"), ["로하?", "해솔?"]);
    assert.deepEqual(given("지각:로하"), ["로하?"]);
    assert.deepEqual(given("결과: 민수 1등, 지훈 2등"), ["민수", "지훈"]);
    assert.deepEqual(tokenize("지각:로하").map((token) => token.text), ["지각", "로하"]);
    assert.deepEqual(tokenize("결과：민수").map((token) => token.text), ["결과", "민수"]);
    assert.equal(tokenize("10:30에 만나")[0].stem, "10:30");
    for (const text of ["준비물: 가위, 풀", "참석: 전원", "메뉴: 짜장, 짬뽕"]) assert.deepEqual(given(text), [], text);
  });
  it("gives a name said before 너 or 니가, as one calls someone", () => {
    assert.deepEqual(given("로하 너 진짜 왜 그래"), ["로하?"]);
    assert.deepEqual(given("해솔 니가 뭔데"), ["해솔?"]);
    for (const text of ["진짜 너 왜 그래", "오늘 너 왜 그래", "학교 너 안 가?"]) assert.deepEqual(given(text), [], text);
  });
  it("reads two names paired by 나 as alike, and a name of the lists before 든 at the start, but not two things", () => {
    assert.deepEqual(read("로하나 해솔이나 똑같아요"), ["로하/subject?", "해솔/subject?"]);
    assert.deepEqual(read("이든 나 무시함"), ["이든/subject"]);
    for (const text of ["사과나 배나 똑같아요", "짜장이든 짬뽕이든 상관없어", "학교나 학원이나 마찬가지야"]) assert.deepEqual(read(text), [], text);
  });
  it("reads who is good at a deed, did one when something ended, or lay down somewhere", () => {
    assert.deepEqual(read("로하 거짓말 너무 잘함 표정 하나 안 변해"), ["로하/subject?"]);
    assert.deepEqual(read("로하 시험 끝나자마자 잠수 탐"), ["로하/subject?"]);
    assert.deepEqual(read("로하 마트 바닥에 드러누워서 생떼 씀"), ["로하/subject?"]);
    for (const text of ["학교 지각 너무 심함", "요즘 거짓말 너무 잘함", "회사 주말 되면 문 닫음", "오늘 학교 앞에서 사고 남"]) assert.deepEqual(read(text), [], text);
  });
  it("reads the one a clause before describes, and who carried something off", () => {
    assert.deepEqual(read("동업하던 로하 결국 뒤통수 쳤어"), ["로하/subject?"]);
    assert.deepEqual(read("나 괴롭히던 로하 결국 전학 감"), ["로하/subject?"]);
    assert.deepEqual(read("동아리 로하 회비 들고 잠적함"), ["로하/subject?"]);
    assert.deepEqual(read("로하 돈 들고 튐"), ["로하/subject?"]);
    assert.deepEqual(read("해솔 회비 들고 잠수 탐"), ["해솔/subject?"]);
    for (const text of ["숨겨 놓은 상자 결국 사라짐", "어제 산 바지 결국 환불함", "돈 들고 튐", "가방 들고 사라짐", "오늘 우산 들고 감"]) assert.deepEqual(read(text), [], text);
  });
  it("reads who sent a message by other means, whose message of a kind it is, and a name with 양 before who someone is", () => {
    assert.deepEqual(read("로하 딴 번호로 또 문자 옴"), ["로하/subject?"]);
    assert.deepEqual(read("해솔 업무 카톡 또 옴"), ["해솔/genitive?"]);
    assert.deepEqual(read("해솔 양 어머님이 전화하셨어요"), ["해솔 양 어머님/subject"]);
    for (const text of ["회사 업무 카톡 옴", "회사 딴 번호로 문자 옴"]) assert.deepEqual(read(text), [], text);
  });
  it("reads a name between the times of a record line, and one who clings, shows off or plays dumb", () => {
    assert.deepEqual(read("아침엔 로하 등교 거부, 오후엔 해솔 학원 결석"), ["로하/subject?", "해솔/subject?"]);
    assert.deepEqual(read("로하 진짜 집착함"), ["로하/subject?"]);
    assert.deepEqual(read("로하 허세 쩔어"), ["로하/subject?"]);
    assert.deepEqual(read("해솔 시치미 뚝 뗌"), ["해솔/subject?"]);
    assert.deepEqual(given("젤 심한 건 해솔이고"), ["해솔?"]);
    for (const text of ["아침엔 운동 거부, 저녁엔 식사 거부", "오후엔 학원 결석"]) assert.deepEqual(read(text), [], text);
    assert.deepEqual(given("범인은 원숭이고"), []);
  });
});

describe("names that are words too, written bare, and what only a person does", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const read = (text: string) =>
    findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  const given = (text: string) => findNames(text, tokenize(text), unlisted).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads a name that is a word too, bare at the start or in the middle of a message, as a guess", () => {
    assert.deepEqual(read("보람 왜 나 무시함?"), ["보람/subject?"]);
    assert.deepEqual(read("슬기 요즘 나 피함"), ["슬기/subject?"]);
    assert.deepEqual(read("어제 학원에서 슬기 나 째려봄"), ["슬기/subject?"]);
    assert.deepEqual(read("친구 보람 오늘 또 지각"), ["보람/subject?"]);
    assert.deepEqual(given("보람 슬기 사귄대"), ["보람?", "슬기?"]);
  });
  it("does not read an adverb or an interjection that opens a message, or a word before a verb still lacking its thing", () => {
    for (const text of ["아니 왜 나 무시함?", "그래 나 무시해라", "대충 나 무시함", "종일 나 무시함", "수정 나한테 떠넘김", "지원 나 빼고 다 받음"])
      assert.deepEqual(given(text), [], text);
    assert.deepEqual(given("슬기 나한테 일 다 떠넘김"), ["슬기?"]);
  });
  it("reads the noun of what only a person does at the end of a message, but not right after the word", () => {
    assert.deepEqual(given("보람 또 지각"), ["보람?"]);
    assert.deepEqual(given("보람 오늘 결석"), ["보람?"]);
    assert.deepEqual(given("오늘 수영 결석"), []);
  });
  it("reads a word of the dictionary that marries, quits or sulks, but not a firm, a quotation or a topic between", () => {
    assert.deepEqual(given("보라가 퇴사하면서 인수인계도 안 했어"), ["보라?"]);
    assert.deepEqual(given("바다가 결혼한대"), ["바다?"]);
    assert.deepEqual(given("보라가 해솔이랑 결혼한대"), ["보라?", "해솔"]);
    for (const text of ["회사가 사과했어요", "은행이 거짓말했다", "방송에서 가상 부부로 나온 두 사람은 지난주 '우리 결혼했어요'에서 촬영했다", "방송에서 가상 부부인 두 사람은 결국 결혼했다"])
      assert.deepEqual(given(text), [], text);
  });
  it("counts 하나 after a word for people, contrasts two names with 말고, and reads 이든 after 막내", () => {
    assert.deepEqual(given("학생 하나가 저를 밀쳤어요"), []);
    assert.deepEqual(given("친구 하나가 결혼했어요"), []);
    assert.deepEqual(given("하나가 저를 밀쳤어요"), ["하나"]);
    assert.deepEqual(given("그거 로하 말고 해솔"), ["로하?", "해솔?"]);
    for (const text of ["커피 말고 녹차", "그거 말고 해솔", "엄마 말고 아빠"]) assert.deepEqual(given(text), [], text);
    assert.deepEqual(given("막내 이든 작품이야"), ["이든?"]);
  });
});

describe("who someone is said to be, the class they share, and a name given last", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const read = (text: string) =>
    findMentions(text, tokenize(text), unlisted).filter((m) => m.kind === "person" && !m.ambiguous).map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  const given = (text: string) => findNames(text, tokenize(text), unlisted).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads the name the copula gives after a word for who someone is, with 야 or 이고요 too", () => {
    assert.deepEqual(given("범인은 로하야"), ["로하?"]);
    assert.deepEqual(given("범인은 태이야"), ["태이?"]);
    assert.deepEqual(given("돈 빌려 간 사람은 채율이고요"), ["채율?"]);
    assert.deepEqual(given("제 남자친구는 해솔이에요"), ["해솔?"]);
    assert.deepEqual(given("로하야 그만해"), ["로하"]);
    for (const text of ["제 남자친구는 회사원이에요", "남친은 연하예요", "그 사람은 진짜 바보야", "걔는 완전 찐따야", "그 사람은 꼰대야", "남편한테 그렇게 당하고 사니"])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a bare name given last after the class someone shares or who they are, and after a bare word for a name", () => {
    assert.deepEqual(given("때린 애는 같은 반 로하"), ["로하?"]);
    assert.deepEqual(given("가해자는 옆 반 해솔"), ["해솔?"]);
    assert.deepEqual(given("돈 안 갚은 사람 채율"), ["채율?"]);
    assert.deepEqual(given("범인은 동창 해솔"), ["해솔?"]);
    assert.deepEqual(given("그 사람 이름 로하"), ["로하"]);
    assert.deepEqual(given("여친 이름 해솔"), ["해솔"]);
    for (const text of ["누리가 그러는데 그 계정 주인이 옆 반 애래", "범인은 옆 반 반장", "그 사람은 같은 회사 직원", "그 사람 이름 몰라", "그 애 이름 예뻐", "여친 이름 비밀"])
      assert.deepEqual(given(text), [], text);
  });
  it("reads someone in the same class or team, with the copula on the class, but not a school subject", () => {
    assert.deepEqual(read("로하랑 같은 반이에요"), ["로하/comitative"]);
    assert.deepEqual(read("로하는 저랑 같은 반이에요"), ["로하/subject?"]);
    assert.deepEqual(read("라온은 같은 팀이에요"), ["라온/subject?"]);
    assert.deepEqual(read("해솔은 옆 반이에요"), ["해솔/subject?"]);
    assert.deepEqual(read("이레랑 같은 반이었어요"), ["이레/comitative?"]);
    for (const text of ["미술은 저랑 같은 반이에요", "생윤은 저랑 같은 반이에요", "윤사는 같은 반이에요", "올해는 저랑 같은 반이에요", "작년엔 옆 반이었어요"])
      assert.deepEqual(read(text), [], text);
  });
  it("reads whose teacher, senior or parent someone is, said with the copula, and who unfriends someone", () => {
    assert.deepEqual(given("담임은 채율 선생님이에요"), ["채율?"]);
    assert.deepEqual(given("그 사람은 해솔 선배예요"), ["해솔?"]);
    assert.deepEqual(given("그분은 해솔 아버님이세요"), ["해솔?"]);
    for (const text of ["수학 선생님이에요", "학교 친구예요", "회사 선배예요", "논술 쌤이에요"]) assert.deepEqual(given(text), [], text);
    assert.deepEqual(read("로하 나 언팔함"), ["로하/subject?"]);
    assert.deepEqual(read("로하 친삭함"), ["로하/subject?"]);
  });
});

describe("names introduced, said with the copula, noted in brackets, and words that are names too", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const given = (text: string) => findNames(text, tokenize(text), unlisted).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads someone introduced by name and then said to be there or asked after", () => {
    assert.deepEqual(given("우리 반에 솔하라고 있는데 걔가 내 물건을 자꾸 가져가요"), ["솔하"]);
    assert.deepEqual(given("혹시 라온이라고 알아? 걔가 소문 냈대"), ["라온"]);
    assert.deepEqual(given("채율이라는 애 있잖아, 걔가 나 밀었어"), ["채율"]);
    assert.deepEqual(given("로하란 애 알아? 걔가 단톡에 내 사진 올렸대"), ["로하"]);
    assert.deepEqual(given("고모네 딸이 라온이라고 저보다 세 살 많은데 제 돈을 가져갔어요"), ["라온"]);
    for (const text of ["부수라고 했어요", "물가가 계속 오르면 힘들어요"]) assert.deepEqual(given(text), [], text);
  });
  it("reads the name of a person given after the word for a name, but not the name of a pet or a shop", () => {
    assert.deepEqual(given("언니가 하나 있었어요. 이름이 이레인데 저한테 돈을 빌렸어요"), ["이레"]);
    assert.deepEqual(given("언니가 하나 있는데, 이름이 이레예요"), ["이레"]);
    assert.deepEqual(given("걔는 이름이 로하야"), ["로하"]);
    assert.deepEqual(given("제 동생은 이름이 라온이에요"), ["라온"]);
    for (const text of [
      "고양이를 한 마리 키워요. 이름이 나비예요.", "강아지를 키우는데 이름이 나비예요", "카페에 갔는데, 이름이 해든이었어요", "그 가게는 이름이 해든이에요",
      "카페 이름이 해든인데 사장님이 친절했어요", "걔는 이름이 특이해",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads the copula going on into a reason, a condition, a contrast or what one found, right after who it is said of", () => {
    assert.deepEqual(given("가해자가 해솔이라서 선생님이 그냥 넘어갔어요"), ["해솔?"]);
    assert.deepEqual(given("다음에도 짝꿍이 또 로하면 진짜 싫어"), ["로하?"]);
    assert.deepEqual(given("아무리 채율이지만 이건 너무해"), ["채율?"]);
    assert.deepEqual(given("알고 보니 라온이더라"), ["라온?"]);
    assert.deepEqual(given("걔 말로는 태이라던데"), ["태이?"]);
    assert.deepEqual(given("로하든 해솔이든 둘 다 똑같아"), ["로하?", "해솔?"]);
    assert.deepEqual(given("범인이 해솔이 맞아요?"), ["해솔?"]);
    assert.deepEqual(given("범인이 같은 반 로하라서 말을 못 했어요"), ["로하?"]);
    assert.deepEqual(given("장남이 해솔이라서 다 물려받았어요"), ["해솔?"]);
    for (const text of ["아빠가 증인 서주면 좋겠어요", "저는 무교지만 교회에 가끔 가요", "학원이라서 전화를 못 받았어요", "설이면 할머니 댁에 가요", "영광인지 모르겠어요", "엄마가 간호사라서 바빠요", "친구지만 서운해요", "이게 맞아요?"])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a name with who they are or their age in brackets, and a name before 그 사람", () => {
    assert.deepEqual(given("아저씨(해솔) 때문에 힘들어요"), ["해솔?"]);
    assert.deepEqual(given("로하(같은 과 동기)가 제 과제를 베꼈어요"), ["로하?"]);
    assert.deepEqual(given("피해 학생 채율(15)이 진술했어요"), ["채율?"]);
    assert.deepEqual(given("해솔 그 인간 때문에 회사 가기 싫어요"), ["해솔"]);
    assert.deepEqual(given("로하 그 애가 내 지갑을 훔쳤어"), ["로하"]);
    assert.deepEqual(given("회원(교사)들이 모였어요"), []);
  });
  it("reads whose close friend someone is, but not the word for a close friend or a verb's form", () => {
    assert.deepEqual(given("수진 베프라는 애가 내 필통을 숨겼어"), ["수진"]);
    assert.deepEqual(given("그 사람 해솔 절친이래"), ["해솔?"]);
    assert.deepEqual(findMentions("베프가 내 비밀을 다 퍼뜨렸어요").map((mention) => `${mention.text}/${mention.role}`), ["베프/subject"]);
    assert.deepEqual(given("베프가 내 비밀을 다 퍼뜨렸어요"), []);
    assert.deepEqual(given("동생을 데리고 가서 밥을 먹였어요"), []);
  });
  it("reads a name of the hand list that is also an adverb as the adverb only before what the adverb goes with", () => {
    assert.deepEqual(given("한결 나 밀침"), ["한결"]);
    assert.deepEqual(given("한결 요즘 왜 그래"), ["한결"]);
    assert.deepEqual(given("한결 왔어"), ["한결"]);
    assert.deepEqual(given("초롱 내 필통 가져감"), ["초롱"]);
    assert.deepEqual(given("학교 앞에서 초롱 기다리는데 걔 엄마가 와서 화냈어"), ["초롱"]);
    assert.deepEqual(given("상호 오늘 결석"), ["상호"]);
    assert.deepEqual(given("상호 때문에 미치겠어"), ["상호"]);
    for (const text of [
      "한결 나아요", "얘기하고 나니까 한결 나아졌어요", "한결 더 편해짐", "한결 같은 마음으로 버텼어요", "상호 협력이 중요해요", "상호 폭행으로 처리됐어요",
      "상호 간에 오해가 있었어요",
    ])
      assert.deepEqual(given(text), [], text);
  });
});
describe("what only a person goes through, is done, or is asked about", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const given = (text: string) => findNames(text, tokenize(text), unlisted).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads someone who is scolded, punished or hurt, or who is said to feel something", () => {
    assert.deepEqual(given("어제 수업 시간에 로하만 혼났어요"), ["로하?"]);
    assert.deepEqual(given("해솔이 그 일로 벌받았대요"), ["해솔?"]);
    assert.deepEqual(given("체육 시간에 채율이가 다쳤어요"), ["채율"]);
    assert.deepEqual(given("라온이 요즘 많이 힘들어해요"), ["라온?"]);
    assert.deepEqual(given("태이가 그 말 듣고 엄청 당황했어요"), ["태이?"]);
    for (const text of ["그날 시간이 없어서 다들 걱정했어요", "회사가 많이 당황했어요", "수업이 먼저 시작했어요"]) assert.deepEqual(given(text), [], text);
  });
  it("reads someone favoured or set apart by others, and who started it first", () => {
    assert.deepEqual(given("선생님이 로하를 편애해요"), ["로하?"]);
    assert.deepEqual(given("담임이 해솔이만 예뻐해서 다들 싫어해요"), ["해솔"]);
    assert.deepEqual(given("반 애들이 채율이를 차별해요"), ["채율"]);
    assert.deepEqual(given("싸움은 로하가 먼저 시작했어요"), ["로하?"]);
  });
  it("reads someone who moved to another school, written apart, and the only one someone has", () => {
    assert.deepEqual(given("로하 전학 오고 나서 괴롭힘이 시작됐어요"), ["로하?"]);
    assert.deepEqual(given("해솔 전학 간 뒤로 조용해졌어요"), ["해솔?"]);
    assert.deepEqual(given("믿을 사람은 로하밖에 없어요"), ["로하?"]);
    assert.deepEqual(given("제 편은 해솔이뿐이에요"), ["해솔?"]);
    assert.deepEqual(given("내 편은 라온 하나뿐이야"), ["라온?"]);
    for (const text of ["남은 건 라면밖에 없어요", "제 편은 아무도 없어요", "냉장고에 우유뿐이에요"]) assert.deepEqual(given(text), [], text);
  });
  it("reads someone asked about in chat: where they are, when they come, how they are, and whether they were there", () => {
    assert.deepEqual(given("로하 왜 안 와?"), ["로하?"]);
    assert.deepEqual(given("해솔이는 언제 와요?"), ["해솔"]);
    assert.deepEqual(given("채율 어디야?"), ["채율?"]);
    assert.deepEqual(given("라온 잘 지내?"), ["라온?"]);
    assert.deepEqual(given("태이 요즘 뭐 하고 지내?"), ["태이?"]);
    assert.deepEqual(given("그날 로하는 없었어요"), ["로하?"]);
    assert.deepEqual(given("그 자리에 해솔이도 있었어요"), ["해솔"]);
    for (const text of ["택배 언제 와?", "버스 왜 안 와?", "내 폰 어디 있어?", "그때 돈이 없었어요", "그래서 뭐 해", "수학 잘 함", "비 와?"])
      assert.deepEqual(given(text), [], text);
  });
});

describe("names a report or a chat sets out: called, introduced by the copula, with a post or a mate, in lists and brackets", () => {
  const unlisted = { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) };
  const given = (text: string) => findNames(text, tokenize(text), unlisted).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads a name called after 야 or 아, and one given by 입니다", () => {
    assert.deepEqual(given("야 로하야 그만해"), ["로하"]);
    assert.deepEqual(given("아 해솔아 왜 그래"), ["해솔"]);
    assert.deepEqual(given("범인은 해솔입니다"), ["해솔?"]);
    assert.deepEqual(given("관련 학생은 로하, 해솔입니다."), ["로하?", "해솔?"]);
    for (const text of ["야 진짜야?", "야 그거야", "아 그래야", "제가 범인입니다", "문제는 시간입니다"]) assert.deepEqual(given(text), [], text);
  });
  it("reads a name before a post at school or work, and before a child, a partner or a mate", () => {
    assert.deepEqual(given("로하 학생이 먼저 때렸어요"), ["로하?"]);
    assert.deepEqual(given("해솔 반장이 일렀어요"), ["해솔?"]);
    assert.deepEqual(given("로하 학생 어머님이 전화하셨어요"), ["로하?"]);
    assert.deepEqual(given("로하 아들이 때렸어요"), ["로하"]);
    assert.deepEqual(given("해솔 동료가 소문 냈어요"), ["해솔"]);
    assert.deepEqual(given("채율 룸메가 제 물건 가져갔어요"), ["채율"]);
    for (const text of [
      "피해 학생이 울었어요", "한국 학생이 많아요", "남자 학생 엄마가 왔어요", "회사 동료가 도와줬어요", "막내 아들이 아파요", "고딩 동창이 연락했어요",
      "체육 선생이 때렸어요", "신입 사원이 울었어요", "옆반 학생이 때렸어요",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads the one something passed between, an item of a numbered list, and names in brackets", () => {
    assert.deepEqual(given("로하와의 대화 내용을 첨부합니다"), ["로하?"]);
    assert.deepEqual(given("로하랑의 대화예요"), ["로하?"]);
    assert.deepEqual(given("1. 로하: 욕설"), ["로하?"]);
    assert.deepEqual(given("① 해솔: 금품 갈취"), ["해솔?"]);
    assert.deepEqual(given("가해자는 총 3명(로하, 해솔, 채율)입니다"), ["로하?", "해솔?", "채율?"]);
    assert.deepEqual(given("로하(가해), 해솔(피해)"), ["로하?", "해솔?"]);
    for (const text of [
      "학교와의 갈등이 있었어요", "엄마와의 대화", "1. 일시: 3월 2일", "2. 장소: 교실", "3. 내용: 욕설", "1. 사과 요구", "과일 3개(사과, 배, 감)를 샀어요",
      "장소(교실, 복도)에서 있었어요", "사건(가해)", "학교(가해측)",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads someone who dumped or left the speaker, and a bare name before 날, 절 or a picture", () => {
    assert.deepEqual(given("로하 나 버림"), ["로하?"]);
    assert.deepEqual(given("해솔이 저를 버리고 갔어요"), ["해솔?"]);
    assert.deepEqual(given("로하 날 밀침"), ["로하?"]);
    assert.deepEqual(given("로하❤️ 오늘 연락 옴"), ["로하?"]);
    for (const text of ["제가 쓰레기를 버렸어요", "그냥 다 버림", "그 날 밀림", "오늘 날 무시함", "사과❤️ 맛있어", "치킨🍗 먹음"]) assert.deepEqual(given(text), [], text);
  });
  it("reads a name before a spaced 님, counted with others, set against who else, in a grade or made to leave", () => {
    assert.deepEqual(given("로하 님이 오셨어요"), ["로하"]);
    assert.deepEqual(given("로하 외 2명"), ["로하?"]);
    assert.deepEqual(given("로하 등 3명이 가담했습니다"), ["로하?"]);
    // A surname and a given name take the case of the count as well.
    for (const some of ["정하윤 외 2명이", "정하윤 등 3명이", "정하윤 등 총 세 명이", "정하윤 포함 3명이", "정하윤 외 2인은"]) assert.deepEqual(given(`${some} 저를 밀쳤어요`), ["정하윤"], some);
    assert.deepEqual(given("오세준 & 정하윤이 저를 밀쳤어요"), ["오세준", "정하윤"]);
    assert.deepEqual(given("오세준 그리고 정하윤이 저를 밀쳤어요"), ["오세준", "정하윤"]);
    for (const none of ["사과 외 3개를 샀어요", "가방 등 3점이 없어졌어요", "가방 그리고 지갑이 없어졌어요"]) assert.deepEqual(given(none), [], none);
    assert.deepEqual(given("로하 아니면 누가 그랬겠어요"), ["로하?"]);
    assert.deepEqual(given("로하 빼고는 다 착해요"), ["로하?"]);
    assert.deepEqual(given("로하는 3학년 2반이에요"), ["로하?"]);
    assert.deepEqual(given("채율은 2010년생이에요"), ["채율?"]);
    assert.deepEqual(given("애들이 로하를 왕따시켰어요"), ["로하?"]);
    assert.deepEqual(given("방장이 로하 강퇴시킴"), ["로하?"]);
    for (const text of [
      "고객 님이 오셨어요", "택배 님", "주말 외 2일", "사과 등 3개", "학생 외 3명", "너 아니면 누가 해", "이 책은 3학년 거예요", "우리 반은 3반이에요",
      "계정을 탈퇴시켰어요", "관리자가 회원 강퇴시킴", "방장이 공지 올림",
    ])
      assert.deepEqual(given(text), [], text);
  });
});

describe("names a complaint or a statement sets out: what is asked against someone, their household, and the other side", () => {
  const given = (text: string) => findNames(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) }).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads someone a sanction is asked against, kept apart from, or whose conduct is told", () => {
    assert.deepEqual(given("로하를 처벌해 주세요"), ["로하?"]);
    assert.deepEqual(given("로하와 분리해 주세요"), ["로하?"]);
    assert.deepEqual(given("해솔과 분리 조치를 원해요"), ["해솔?"]);
    assert.deepEqual(given("로하에 대한 처벌을 원합니다"), ["로하?"]);
    assert.deepEqual(given("로하에 대해서 강력한 처벌을 원해요"), ["로하?"]);
    assert.deepEqual(given("로하의 행동은 명백한 괴롭힘입니다"), ["로하"]);
    assert.deepEqual(given("해솔이 언행이 문제예요"), ["해솔"]);
    assert.deepEqual(given("로하를 상대로 소송을 하고 싶어요"), ["로하?"]);
    for (const text of [
      "음주운전을 처벌해 주세요", "쓰레기를 분리해 주세요", "라벨과 분리해서 버려요", "음식물과 분리해 주세요", "학교폭력에 대한 처벌을 원해요",
      "사고에 대한 보상을 원해요", "이상한 행동을 해요", "돌발 행동이 잦아요", "평소 행동이 이상해요", "회사의 태도가 문제예요", "회사를 상대로 소송을 했어요",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a household called after a name with 네, as written after a closed syllable too", () => {
    assert.deepEqual(given("윗집 해솔네가 시끄러워요"), ["해솔"]);
    assert.deepEqual(given("해솔네 엄마가 전화했어요"), ["해솔"]);
    assert.deepEqual(given("채율네랑 싸웠어요"), ["채율"]);
    for (const text of ["괜찮네 집에 가자", "옆집네 강아지가 짖어요", "동생네 집에 갔어요", "당신네 회사가 잘못했어요"]) assert.deepEqual(given(text), [], text);
  });
  it("reads the other side owning up or denying, punished, referred, sued, or from whom something came", () => {
    assert.deepEqual(given("로하는 사실을 인정했습니다"), ["로하?"]);
    assert.deepEqual(given("로하는 출석정지 처분을 받았어요"), ["로하?"]);
    assert.deepEqual(given("로하가 학폭위에 회부됐어요"), ["로하?"]);
    assert.deepEqual(given("로하로부터 협박을 당했습니다"), ["로하?"]);
    assert.deepEqual(given("로하와 그 친구들이 저를 둘러쌌습니다"), ["로하?"]);
    assert.deepEqual(given("아이디 로하가 악플을 달았어요"), ["로하"]);
    for (const text of [
      "회사는 잘못을 인정했습니다", "회사가 영업정지 처분을 받았어요", "사건이 학폭위에 회부됐어요", "정부로부터 지원을 받았어요", "학교로부터 연락이 왔어요",
      "라벨을 달았어요", "아내와 그 친구들이 왔어요",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a name before a post at a firm, given as what someone goes by, and noted in brackets after a space", () => {
    assert.deepEqual(given("로하 선임이 저한테 일을 떠넘겨요"), ["로하?"]);
    assert.deepEqual(given("이름이 해솔인 애가 저격했어요"), ["해솔?"]);
    assert.deepEqual(given("로하 (가해자)"), ["로하?"]);
    assert.deepEqual(given("로하 (17세)가 저를 때렸어요"), ["로하?"]);
    assert.deepEqual(given("당근마켓에서 로하라는 판매자에게 입금했어요"), ["로하"]);
    for (const text of ["이름이 특이한 사람이 왔어요", "사건 (가해)", "회사 (본사)에서 연락이 왔어요", "가방 (검정색)을 잃어버렸어요"]) assert.deepEqual(given(text), [], text);
  });
});

describe("names with 들, before a couple or a clique, parted by marks, after a date, and pointed at by 걔", () => {
  const given = (text: string) => findNames(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) }).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads a name with 들, the person and those with them, as a guess", () => {
    assert.deepEqual(given("로하들이 몰려와서 나 둘러쌈"), ["로하?"]);
    assert.deepEqual(given("해솔이들이랑 놀지 마"), ["해솔?"]);
    assert.deepEqual(given("로하들한테 맞았어"), ["로하?"]);
    for (const text of [
      "친구들이 몰려왔어요", "학생들이 몰려와서 저를 둘러쌌어요", "관종들이 몰려옴", "잼민이들이 몰려와서 시비 걸었어", "손님들이 몰려왔어요", "어린이들이 놀아요", "원숭이들이 몰려와서",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a name before a word for a couple, a pair of kin or the clique someone leads", () => {
    assert.deepEqual(given("채율 부부가 이사 왔어요"), ["채율"]);
    assert.deepEqual(given("로하 내외가 인사하러 왔어요"), ["로하"]);
    assert.deepEqual(given("해솔 모녀가 찾아왔어요"), ["해솔"]);
    assert.deepEqual(given("로하 커플이 또 싸웠어"), ["로하"]);
    assert.deepEqual(given("해솔 남매가 저를 놀렸어요"), ["해솔"]);
    assert.deepEqual(given("로하 라인 애들이 저를 따돌려요"), ["로하?"]);
    for (const text of ["잉꼬 부부가 이사 왔어요", "주인 내외가 인사하러 왔어요", "사내 커플이 또 싸웠어", "세 모녀가 찾아왔어요", "데님 라인이 예뻐요", "턱 라인이 날렵해요", "2호선 라인에 살아요"])
      assert.deepEqual(given(text), [], text);
  });
  it("reads names a middle dot, a slash or & parts with no space", () => {
    assert.deepEqual(given("로하·해솔·채율이 같이 때렸어요"), ["로하?", "해솔?", "채율?"]);
    assert.deepEqual(given("로하/해솔/채율이 저를 따돌렸어요"), ["로하?", "해솔?", "채율?"]);
    assert.deepEqual(given("로하&해솔 사귐"), ["로하", "해솔"]);
    for (const text of ["초·중·고 모두 같은 학교예요", "남/여 구분 없이", "카톡/문자로 연락했어요"]) assert.deepEqual(given(text), [], text);
  });
  it("reads a name after a date or a time written in figures that opens a line of a record", () => {
    assert.deepEqual(given("3/5 로하 폭언"), ["로하?"]);
    assert.deepEqual(given("2024.3.5 해솔 협박"), ["해솔?"]);
    assert.deepEqual(given("14:30 채율 결석"), ["채율?"]);
    assert.deepEqual(given("3/5(화) 로하 폭언"), ["로하?"]);
    for (const text of ["3/5 회의 취소", "2024.3.5 계약 체결", "14:30 버스 출발", "3/5(화) 회의"]) assert.deepEqual(given(text), [], text);
  });
  it("reads the one 걔, 얘 or 쟤 points at, and leaves what chat calls a kind of person", () => {
    assert.deepEqual(given("걔 로하 진짜 이상해"), ["로하?"]);
    assert.deepEqual(given("걔 로하가 먼저 그랬어"), ["로하?"]);
    assert.deepEqual(given("얘 해솔 맞지?"), ["해솔?"]);
    assert.deepEqual(given("쟤 채율 또 지각함"), ["채율?"]);
    assert.deepEqual(given("걔 민수 진짜 이상해"), ["민수"]);
    assert.deepEqual(given("로하 저번에도 그랬잖아"), ["로하?"]);
    for (const text of [
      "걔 프사 봤어?", "걔 성격이 이상해", "걔 학원 감", "걔 라면 좋아함", "걔 계정 터짐", "걔 진짜 이상해", "걔 나르임", "쟤 범생이야", "걔 훈남이야", "걔 공순이임",
      "관종이 또 글 올림", "잼민이가 시비 걸었어",
    ])
      assert.deepEqual(given(text), [], text);
  });
});

describe("names in feelings, deeds, styles and gangs, and words a particle does not fit", () => {
  const given = (text: string) => findNames(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) }).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads a bare name before what the speaker feels or thinks of them, as a guess", () => {
    assert.deepEqual(given("해솔 짜증나"), ["해솔?"]);
    assert.deepEqual(given("채율 진심 싫어"), ["채율?"]);
    assert.deepEqual(given("태이 극혐"), ["태이?"]);
    assert.deepEqual(given("해솔 꼴보기 싫어"), ["해솔?"]);
    assert.deepEqual(given("라온 정떨어져"), ["라온?"]);
    for (const text of ["날씨 진짜 짜증나", "수학 진심 싫어", "숙제 꼴보기 싫어", "알바 극혐", "카톡 짜증나", "디코 진심 싫어", "오늘 화나", "주식 정떨어져"])
      assert.deepEqual(given(text), [], text);
  });
  it("reads who behaves so with 굴다, and leaves what rolls", () => {
    assert.deepEqual(given("로하가 짜증나게 굴어"), ["로하?"]);
    assert.deepEqual(given("로하가 계속 귀찮게 굴어"), ["로하?"]);
    for (const text of ["공이 굴러갔어", "굴 먹었어", "그렇게 굴지 마"]) assert.deepEqual(given(text), [], text);
  });
  it("reads whose apology or deed opens a message, and leaves what kind of deed it is", () => {
    assert.deepEqual(given("로하 사과 안 받았어요"), ["로하?"]);
    assert.deepEqual(given("해솔 반성문 받았어요"), ["해솔?"]);
    assert.deepEqual(given("민수 사과 받았어요"), ["민수"]);
    for (const text of ["정식 사과 받았어요", "공개 사과 받았어요", "회사 사과 받았어요", "청송 사과 맛있어요", "사과 받았어요"]) assert.deepEqual(given(text), [], text);
  });
  it("keeps a word whole whose last syllable is a particle that does not fit it", () => {
    assert.deepEqual(tokenize("사과 받았어요")[0].stem, "사과");
    assert.deepEqual(tokenize("작가 사인회")[0].stem, "작가");
    assert.deepEqual(tokenize("마을 사람들")[0].stem, "마을");
    assert.deepEqual(tokenize("민수을 때렸어요")[0].stem, "민수");
    assert.deepEqual(tokenize("새로 지은 집")[1].stem, "지");
  });
  it("reads a spoken name and the copula's 인데 or 입니다, and leaves a word with 이", () => {
    assert.deepEqual(given("가해자가 해솔이인데 계속 연락해요"), ["해솔?"]);
    assert.deepEqual(given("때린 애가 채율이입니다"), ["채율?"]);
    for (const text of ["범인은 원숭이인데", "걔 공순이임"]) assert.deepEqual(given(text), [], text);
  });
  it("reads a name with 들 opening a message bare, and a name of the hand list with 들", () => {
    assert.deepEqual(given("로하들 모여서 저 욕했어요"), ["로하?"]);
    assert.deepEqual(given("민수들이 또 몰려옴"), ["민수"]);
    for (const text of ["친구들 모여서 욕했어요", "주민들이 반대했어요", "아이들 모여서 놀았어", "다들 모여서"]) assert.deepEqual(given(text), [], text);
  });
  it("reads whose a thing is held as, who it is said to be, whose style something has, and who does it on the sly", () => {
    assert.deepEqual(given("그 집은 로하 소유로 되어 있어요"), ["로하?"]);
    assert.deepEqual(given("범인이 로하라는 거예요"), ["로하?"]);
    assert.deepEqual(given("말투가 딱 로하임"), ["로하?"]);
    assert.deepEqual(given("글씨체가 딱 태이예요"), ["태이?"]);
    assert.deepEqual(given("나래가 몰래 사진을 찍었어요"), ["나래?"]);
    for (const text of [
      "회사 소유예요", "공동 소유로 되어 있어요", "차명 계좌로 보냈어요", "문제는 거짓말이라는 거예요", "원인은 스트레스라는 거야", "말투가 딱 아저씨임", "말투가 완전 사투리야",
      "고양이가 몰래 먹었어요", "회사가 몰래 바꿨어요",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a gang, a family or a side after a name, and leaves pupils, executives, counties and committees", () => {
    assert.deepEqual(given("로하 일당이에요"), ["로하"]);
    assert.deepEqual(given("로하 가족이 이사 왔어요"), ["로하"]);
    assert.deepEqual(given("해솔 식구들이 왔어요"), ["해솔"]);
    assert.deepEqual(given("로하파랑 해솔파로 갈렸어요"), ["로하?", "해솔?"]);
    assert.deepEqual(given("민준군이 왔어요"), ["민준"]);
    for (const text of [
      "원생이 다쳤어요", "원생들을 데리고 갔어요", "노숙자가 잠을 자고 있었어요", "고성방가로 신고했어요", "임원진이 회의했어요", "강화군에서 열렸어요", "국방위원장이 말했어요",
      "온건파와 강경파가 싸웠어요", "양파 썰었어요", "우리 가족이 이사 왔어요", "회사 식구들이 왔어요", "오늘 일행이었어요", "맘충들이 몰려옴",
    ])
      assert.deepEqual(given(text), [], text);
  });
});

describe("words for people, sides of a faith, armies, ranks and lists of posts", () => {
  const given = (text: string) => findNames(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) }).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("leaves a word for who someone is, though it acts as a person does", () => {
    for (const text of [
      "범인이 저를 때렸어요", "치한이 따라왔어요", "부하가 저를 때렸어요", "셰프가 몰래 소스를 바꿨어요", "보스가 저를 때렸어요", "해커가 저를 협박했어요", "사모가 저를 때렸어요",
      "경리가 몰래 돈을 빼돌렸어요", "교주가 저를 때렸어요",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("leaves the side of a faith, the army of a country and a rank, and keeps a side named after someone", () => {
    for (const text of ["수니파 무장단체가 테러를 저질렀다", "시아파와 수니파가 충돌했어요", "이집트군의 한 관계자는 이렇게 말했다", "김 이병의 가족은 사고라고 했다", "상병의 가족이 왔다"])
      assert.deepEqual(given(text), [], text);
    assert.deepEqual(given("로하파랑 해솔파로 갈렸어요"), ["로하?", "해솔?"]);
    assert.deepEqual(given("로하의 가족이 이사 왔어요"), ["로하"]);
    assert.deepEqual(given("신인인 한그루양의 연기가 좋았어요"), ["한그루"]);
    assert.deepEqual(given("이장일이 왔어요"), ["이장일"]);
  });
  it("reads names after their posts in a list", () => {
    assert.deepEqual(given("담임 박선영, 교감 김철수 등이 참석했어요"), ["박선영", "김철수"]);
    assert.deepEqual(given("팀장 로하, 대리 해솔 등이 회의에 들어왔어요"), ["로하?", "해솔?"]);
    for (const text of ["사과, 배 등이 있었어요", "팀장, 대리 등이 왔어요"]) assert.deepEqual(given(text), [], text);
  });
  it("reads who spreads a rumour or asks someone into a chat, as a guess for a word of the dictionary", () => {
    assert.deepEqual(given("마루가 퍼뜨린 소문 때문에 힘들어요"), ["마루?"]);
    assert.deepEqual(given("마루가 저를 단톡에 초대했어요"), ["마루?"]);
    for (const text of ["바람이 씨앗을 퍼뜨렸어요", "소문이 났어요", "누가 퍼뜨린 소문인지 몰라요", "회사가 저를 초대했어요", "언론이 퍼뜨린 소문이에요"])
      assert.deepEqual(given(text), [], text);
  });
});

describe("names with 로 or 으로: a cause, a title held, and who someone turned out to be", () => {
  const given = (text: string) => findNames(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) }).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  const roles = (text: string) =>
    findMentions(text, tokenize(text), { unlistedNames: new Set(["로하", "해솔"]) }).filter((m) => m.kind === "person").map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  it("reads the one a harm came from, with the role of where it came from", () => {
    assert.deepEqual(roles("김민수로 인해 피해를 입었어요"), ["김민수/source"]);
    assert.deepEqual(roles("가해학생 로하로 인해 저희 아이가 등교를 못 하고 있습니다"), ["로하/source"]);
    assert.deepEqual(given("로하로 인해 큰 상처를 받았어요"), ["로하?"]);
    assert.deepEqual(given("채율이로 말미암아 생긴 일이에요"), ["채율?"]);
    for (const text of [
      "태풍으로 인해 피해를 입었어요", "사고로 인해 다쳤어요", "코로나로 인해 연기됐어요", "오해로 인해 생긴 일이에요", "과로로 인해 쓰러졌어요", "그 사람으로 인해 힘들었어요",
      "친구로 인해 힘들었어요", "갑질로 인해 힘들었어요", "악플로 인해 힘들었어요", "태풍 하이옌으로 인한 피해가 컸다",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads in whose name a title, an account or a lease stands", () => {
    assert.deepEqual(roles("명의가 김민수로 돼 있어요"), ["김민수/genitive"]);
    assert.deepEqual(given("예금주를 박지훈으로 바꿨어요"), ["박지훈"]);
    assert.deepEqual(given("임차인이 전처 로하로 돼 있어서 보증금을 못 받아요"), ["로하"]);
    for (const text of ["남편 명의로 돼 있어요", "닉네임을 로하로 바꿨어요", "서울로 바뀌었어요", "주소가 부산으로 돼 있어요", "유일한 가족으로 밝혀졌다"])
      assert.deepEqual(given(text).filter((name) => name !== "남편"), [], text);
  });
  it("reads who the one done it turned out, or is taken, to be", () => {
    assert.deepEqual(given("범인은 로하로 밝혀졌어요"), ["로하?"]);
    assert.deepEqual(given("때린 애는 해솔로 확인됐어요"), ["해솔?"]);
    assert.deepEqual(given("범인은 김민수로 밝혀졌어요"), ["김민수"]);
    for (const text of ["원인은 과로로 밝혀졌어요", "범인은 이웃으로 밝혀졌어요", "사망 원인은 질식으로 확인됐어요", "범인은 그 사람으로 밝혀졌어요"]) assert.deepEqual(given(text), [], text);
  });
});

describe("chat and record forms: what is taken, gangs, rankings, ways of talking, brackets and settings", () => {
  const given = (text: string) => findNames(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) }).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  const roles = (text: string) =>
    findMentions(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온"]) }).filter((m) => m.kind === "person").map((m) => `${m.text}/${m.role}${m.tentative ? "?" : ""}`);
  it("reads who takes a thing, rummages through it or goes silent, as chat writes it", () => {
    for (const text of ["로하가 지갑을 훔쳐갔어", "로하 지갑 훔쳐감", "로하가 가방 뒤짐", "로하가 가방을 뒤졌어", "로하 또 잠수탐", "로하 이번에도 잠수탐"])
      assert.deepEqual(given(text), ["로하?"], text);
    assert.deepEqual(given("해솔이 또 사고침"), ["해솔?"]);
    assert.deepEqual(given("해솔 대체 왜 저럼"), ["해솔?"]);
    for (const text of ["경쟁사에 뒤지지 않는 성능", "방파제에 갔다", "주정부가 발표했다"]) assert.deepEqual(given(text), [], text);
  });
  it("reads whose deed, case or verdict it is, and leaves the deed of no one", () => {
    for (const [text, name] of [
      ["로하 고백 거절했더니 다음 날부터 나 무시함", "로하?"], ["해솔 저격글 아직도 안 지웠음", "해솔?"], ["로하 사건은 검찰로 넘어갔대요.", "로하?"],
      ["재판부가 해솔에 대한 선고를 미뤘대요.", "해솔?"], ["채율 구속영장 기각됐대.", "채율?"], ["로하 가식 쩔어 앞에서는 착한 척함", "로하?"],
    ]) assert.deepEqual(given(text), [name], text);
    for (const text of ["공개 고백 받았어", "학교폭력에 대한 수사가 시작됐다", "가식 쩔어", "허세 장난 아님"]) assert.deepEqual(given(text), [], text);
  });
  it("reads who a record, a voice or a way of talking shows someone to be", () => {
    for (const [text, name] of [
      ["제 폰은 개통자가 해솔이라서 해지를 못 해요.", "해솔?"], ["그 지인이 로하라는 것도 적어 주세요.", "로하?"], ["등기부를 떼 보니 소유자가 로하로 나와요.", "로하?"],
      ["웃음소리가 영락없이 로하였어요.", "로하?"], ["옆에서 거들던 목소리는 태이였어요.", "태이?"], ["말투 보고 바로 해솔인 줄 알았어요.", "해솔?"],
      ["문장마다 그 말로 시작하는 게 딱 채율 입버릇이에요.", "채율?"], ["완전 로하 말투임", "로하?"], ["이거 해솔 글씨체야", "해솔?"],
    ]) assert.deepEqual(given(text), [name], text);
    for (const text of ["글씨체는 고딕이었어요", "광고 보고 공짜인 줄 알았어요", "결과가 이걸로 나와요", "그냥 명조 글씨체", "딱 요즘 스타일이야", "딱 내 스타일이야"])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a gang or a crowd named after someone", () => {
    for (const [text, name] of [
      ["해솔네 팸이 내 사물함에 쓰레기 넣어놓음", "해솔"], ["공연 끝나고 태이 크루가 나한테 시비 걺", "태이"], ["채율이패 또 화장실 점령함", "채율?"],
      ["라온들끼리만 따로 단톡 판 거 오늘 앎", "라온?"], ["복도에 로하들 쫙 깔려 있어서 돌아서 옴", "로하?"], ["매점 앞에 해솔이들 진치고 있음", "해솔?"],
    ]) assert.deepEqual(given(text), [name], text);
    for (const text of [
      "코끼리가 지나갔어요", "감사패를 받았어요", "공로패 수여식", "댄스 크루가 공연했어요", "촬영 크루가 왔어", "우리 팸이 최고야", "학생들끼리 싸웠어요", "고양이들끼리 싸움",
      "운동장에 비둘기들이 모여 있어", "길에 낙엽들 쫙 깔려 있어", "돈이 모여 있어요",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads names ranked or set in order, but not places, firms or dishes", () => {
    assert.deepEqual(given("반 빌런 1위 로하 2위 해솔 ㅋㅋ"), ["로하?", "해솔?"]);
    assert.deepEqual(given("제일 못되게 군 순서 로하 > 해솔 > 나머지"), ["로하?", "해솔?"]);
    assert.deepEqual(given("1등 채율 꼴찌 태이"), ["채율?", "태이?"]);
    assert.deepEqual(given("1위 로하 2위 나"), ["로하?"]);
    for (const text of ["1위 강남 2위 홍대", "1위 토스 2위 배민", "1위 짜장 2위 짬뽕", "강남 > 홍대 > 신촌", "1위 로하 2위 강남", "1위 서울 2위 부산"])
      assert.deepEqual(given(text), [], text);
  });
  it("reads who did a deed from brackets after it, and a name after a bare place", () => {
    assert.deepEqual(roles("매일 매점 심부름 시킴(로하)."), ["로하/subject?"]);
    assert.deepEqual(given("욕설(해솔), 폭행(로하)"), ["해솔?", "로하?"]);
    assert.deepEqual(given("오늘 때림(민수)"), ["민수"]);
    assert.deepEqual(roles("학원 차 안 라온 내 머리채 잡아당김"), ["라온/subject?"]);
    assert.deepEqual(given("체육관 구석 채율 혼자 울고 있었음"), ["채율?"]);
    for (const text of ["욕함(캡처)", "폭행(3회)", "욕설(추정)", "숙제 안 했음", "차 안 공기 답답함", "학원 앞 편의점 감"]) assert.deepEqual(given(text), [], text);
  });
  it("reads someone a person is likened to, and whose thing it is with the copula", () => {
    assert.deepEqual(given("로하처럼 착한 애가 왜 그런 애들이랑 노는지 모르겠어"), ["로하?"]);
    assert.deepEqual(given("해솔만큼 못된 사람은 처음 봐요"), ["해솔?"]);
    assert.deepEqual(given("저도 로하처럼 당할까 봐 무서워요"), ["로하?"]);
    assert.deepEqual(roles("로하 가방임"), ["로하/genitive?"]);
    for (const text of ["천사처럼 착한 애가", "저도 바보처럼 당할까 봐", "이건 샤넬 가방이에요", "이거 새 가방임"]) assert.deepEqual(given(text), [], text);
  });
});

describe("words a name can also be, and forms that set out who was who", () => {
  const given = (text: string) => findNames(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) }).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads a verb of becoming before its noun as the verb, not as a surname and a given name", () => {
    for (const text of ["정해진 금액을 안 줬어요", "정해진 날짜에 갚기로 했어요", "심해진 괴롭힘이에요", "모아진 돈을 가져갔어요", "인스타로 전해진 가족 사진이에요", "강해진 압박이었어요"])
      assert.deepEqual(given(text), [], text);
    for (const text of ["정해진 씨가 왔어요", "정해진이 또 때렸어요", "정해진 대리님이 때렸어요"]) assert.deepEqual(given(text), ["정해진"], text);
  });
  it("reads a word of the name lists that sorts the noun after it as the word", () => {
    for (const text of ["검찰이 사건을 정식 재판에 넘겼어요", "정식 사과를 받았어요", "지연 이자를 안 줬어요", "인수 인계를 안 해줬어요", "정식 계약을 안 했어요", "준수 사항을 어겼어요"])
      assert.deepEqual(given(text), [], text);
    assert.deepEqual(given("정식이가 때렸어요"), ["정식"]);
    assert.deepEqual(given("지연 오늘 학교 안 옴"), ["지연"]);
    assert.deepEqual(given("재원 상민 내 돈 들고 튐"), ["재원", "상민"]);
  });
  it("reads who was on which side as a form sets it out, with no colon", () => {
    assert.deepEqual(given("날짜 5/2 / 장소 급식실 / 가해 학생 로하, 해솔 / 내용 식판 엎음"), ["로하?", "해솔?"]);
    assert.deepEqual(given("가해 학생 채율"), ["채율?"]);
    assert.deepEqual(given("목격 학생 채율, 라온 / 내용 다 봤다고 함"), ["채율?", "라온?"]);
    for (const text of ["가해 학생 부모 / 내용 사과 안 함", "피해자 진술 / 내용", "가해 학생 처벌", "가해자 처벌 / 내용"]) assert.deepEqual(given(text), [], text);
  });
  it("reads a spouse or a child after a word-like name, the maker of a thing, a seal put with someone, a name quoted, a tell and a face", () => {
    for (const [text, names] of [
      ["보람 남편이 저를 밀었어요", ["보람"]], ["하늘 아들이 때렸어요", ["하늘"]], ["단톡방 처음 만든 사람 태이.", ["태이?"]], ["로하랑 도장 찍었어요.", ["로하"]],
      ["채율이랑 계약했어요.", ["채율"]], ["그 사람이 자기 이름 라온이라 그랬어요.", ["라온"]], ["멀리서 봐도 솔하 티가 났어요.", ["솔하?"]], ["해솔 웃는 얼굴 보면 소름 돋아요", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "막내 아들이 때렸어요", "첫째 딸이 울었어요", "친구 남편이 때렸어요", "부잣집 아들이에요", "카메라랑 도장 찍었어요", "서류랑 도장 챙겼어요", "자기 이름 비밀이라 그랬어요",
      "자기 이름 가명이라고 했어요", "부자 티가 나요", "신입 티 났음", "아기 웃는 얼굴이 예뻐요", "서울 티 나네", "세 살 연하 남편이랑 살아요", "박 시장 아들이 군대를 안 갔대요",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads praise, an affair, the other parent of a child, talk about someone and a grown-up called by name", () => {
    for (const [text, names] of [
      ["팀장님이 회의 때마다 로하만 칭찬해요.", ["로하?"]], ["해솔이만 칭찬받았어요.", ["해솔"]], ["남편이 로하랑 바람난 걸 알게 됐어요.", ["로하"]],
      ["아내가 해솔이랑 바람피웠대요.", ["해솔"]], ["애 아빠 로하가 양육비를 안 보내요.", ["로하"]], ["아이 엄마 해솔이 연락을 안 받아요.", ["해솔"]],
      ["상담 선생님께 해솔 얘기를 했더니 참으래요.", ["해솔?"]], ["엄마한테 로하 얘기 했어요.", ["로하?"]], ["친구들이 채율 뒷담을 했어요.", ["채율?"]],
      ["옆집 사는 라온 아저씨가 제 차를 긁었어요.", ["라온?"]], ["민수 아저씨가 돈을 안 갚아요.", ["민수"]], ["해솔 아주머니께서 전화하셨어요.", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "회사가 칭찬했어요.", "그 제품만 칭찬해요.", "애 아빠가 양육비를 안 보내요.", "엄마 아빠 또 싸워요.", "애 아빠 회사가 망했어요.", "돈 얘기를 했어요.",
      "결혼 얘기 했어요.", "코인 얘기를 했어요.", "경비 아저씨가 도와줬어요.", "택배 아저씨가 왔어요.", "편의점 아저씨가 봤대요.", "김 아저씨가 때렸어요.",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads whoever does a favour, is met, is spoken to, or has a surname before a name that ends like a particle", () => {
    for (const [text, names] of [
      ["나래가 자리를 맡아 줬어요.", ["나래?"]], ["나래가 저를 역까지 태워다 줬어요.", ["나래"]], ["급식실에서 해봄이랑 마주쳤어요.", ["해봄?"]],
      ["내가 단비한테 꺼지라고 욕했어.", ["단비?"]], ["정이든 씨 가방이 찢어졌어요.", ["정이든"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of ["비가 와 줬어요.", "약이 도와줬어요.", "앱이 알려 줬어요.", "고양이랑 마주쳤어요.", "강아지한테 화냈어요.", "거울한테 말했어요.", "누구든 씨앗을 심어요."])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a name pointed back at bare, an order said in one word, the one meant instead, the matter of someone and a romance", () => {
    for (const [text, names] of [
      ["로하 그 애 알아요?", ["로하"]], ["해솔 그 인간 또 지각함", ["해솔"]], ["로하가 헤어지자니까 죽어버린대요.", ["로하?"]], ["로하가 그만하재요.", ["로하?"]],
      ["해솔이 만나쟀어요.", ["해솔?"]], ["로하가 헤어지자고 했어요.", ["로하?"]], ["로하 아니고 해솔이에요.", ["로하?", "해솔?"]], ["나 말고 태이임", ["태이?"]],
      ["해솔 건은 아직 조사 중이래요.", ["해솔?"]], ["남편이 이레랑 바람났어요.", ["이레?"]], ["이레랑 사귄대요.", ["이레?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "그 애 알아요?", "학교 그 애 알아?", "날씨가 춥다니까 옷 챙겨.", "회사가 나오라니까 나갔어요.", "사과가 맛있다니까 사 왔어요.", "커피 말고 녹차예요.",
      "학교 아니고 학원이에요.", "사과 아니고 배예요.", "그 건은 아직 조사 중이래요.", "사기 건으로 신고했어요.", "이번 건은 넘어갈게요.", "모기랑 싸웠어요.",
      "회사랑 계약했어요.", "음악이랑 결혼했어요.", "장남과 결혼했어요.", "연하랑 결혼했어요.",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads who someone is asked to be, an answer to who did it, a name called last, whose thing it is and annoyance said of someone", () => {
    for (const [text, names] of [
      ["로하가 누구예요?", ["로하?"]], ["해솔은 누군데?", ["해솔?"]], ["채율이 누구더라", ["채율?"]], ["누가 그랬냐면 해솔요.", ["해솔?"]],
      ["누가 그랬냐면 로하야", ["로하?"]], ["누가 그랬는지 알아? 로하야.", ["로하?"]], ["범인은 해솔요.", ["해솔?"]], ["고마워 로하야", ["로하"]],
      ["그만해 해솔아", ["해솔"]], ["하지 마 로하야", ["로하"]], ["이거 로하 꺼야.", ["로하?"]], ["이거 해솔 꺼임", ["해솔?"]],
      ["그 가방 해솔 거 맞아요.", ["해솔?"]], ["이 폰 로하 거 아니에요.", ["로하?"]], ["로하 짜증나", ["로하?"]], ["로하 개극혐", ["로하?"]],
      ["로하 개짜증", ["로하?"]], ["로하 개무서움", ["로하?"]], ["솔하 킹받네", ["솔하?"]], ["로하 개빡쳐", ["로하?"]], ["로하 개웃김", ["로하?"]],
      ["해솔이 진짜 재수없어", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "담당이 누구예요?", "다음이 누구야?", "부반장이 누구야?", "감독이 누구예요?", "이게 누구야?", "아빠가 누구야?", "후임이 누구예요?",
      "제일 좋아하는 건 라면요.", "누가 그랬냐면 엄마요.", "누가 그랬냐면 회사요.", "누가 그랬냐면 반장요.", "뭐 먹었냐면 라면요.", "누가 그랬냐면 나야.",
      "누가 왔는지 알아? 엄마야.", "그래 사과야", "맞아 바다야", "고마워 친구야", "알았어 엄마야", "불 꺼야 돼.", "알람 꺼야 돼요.", "에어컨 꺼야지.",
      "이거 엄마 꺼야.", "이거 동생 거 맞아요.", "그거 회사 거 맞아요.", "비 올 거 같아요.", "그거 오늘 거 맞아요.", "이거 정품 꺼예요.",
      "날씨 짜증나", "수학 극혐", "인강 짜증나", "팀플 극혐", "시험 개짜증", "코인 개빡쳐", "버스 짜증나", "로하 개발했어",
      "은혜를 원수로 갚는다는 말이 바로 이런 경우인 것 같습니다.", "이런 경우인 거 맞아요?", "그게 실수인 거 아니에요?",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads a player who trolls, one who spreads a number or posts a callout, one counted among others and annoyance after laughter", () => {
    for (const [text, names] of [
      ["로하가 게임에서 계속 트롤해요.", ["로하?"]], ["이레가 단톡에 제 번호를 뿌렸어요.", ["이레?"]], ["이레가 저격글을 올렸어요.", ["이레?"]],
      ["로하를 포함한 3명이 저를 괴롭혔어요.", ["로하?"]], ["로하를 비롯해 다섯 명이 왔어요.", ["로하?"]], ["로하ㅋㅋ 진짜 어이없네", ["로하?"]],
      ["해솔 ㄹㅇ 짜증나", ["해솔?"]], ["이레 오늘 지각", ["이레?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "사과를 포함한 3개를 샀어요.", "주말을 포함한 3일 동안 쉬었어요.", "학생을 포함한 3명이 다쳤어요.", "엄마를 포함한 3명이 왔어요.", "비가 뿌렸어요.",
      "씨를 뿌렸어요.", "회사가 공지를 올렸어요.", "정부가 댓글을 달았어요.", "라벨을 달았어요.", "날씨 진짜 어이없네", "날씨ㅋㅋ 진짜 어이없네",
      "수학 ㄹㅇ 짜증나", "배그 트롤해요", "회사 오늘 지각", "수업 또 지각", "학교 또 결석",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads someone who even so does it to the speaker, turns their back, hands in a paper of their own, throws a thing away or cuts someone off", () => {
    for (const [text, names] of [
      ["로하조차 저를 안 믿어줘요.", ["로하?"]], ["로하도 저를 안 믿어줘요.", ["로하?"]], ["채율도 저를 의심해요.", ["채율?"]],
      ["해솔마저 등을 돌렸어요.", ["해솔?"]], ["로하가 반성문을 제출했어요.", ["로하?"]], ["해솔이 각서를 썼어요.", ["해솔?"]],
      ["이레가 사표를 냈어요.", ["이레?"]], ["이레가 제 체육복을 쓰레기통에 버렸대요.", ["이레?"]], ["로하가 제 필통을 다 버렸어요.", ["로하?"]],
      ["로하가 연락을 끊었어요.", ["로하?"]], ["이레가 저랑 인연을 끊었어요.", ["이레?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "오늘도 저를 때렸어요.", "숙제도 저를 힘들게 해요.", "코인마저 저를 배신했어요.", "스트레스마저 저를 괴롭혀요.", "인강도 저를 지치게 해요.",
      "민심이 등을 돌렸어요.", "여론도 등을 돌렸어요.", "이웃에게 떡 등을 돌렸어요.", "의자 등을 돌려 앉았어요.", "회사가 서류를 제출했어요.",
      "회사가 반성문을 제출했어요.", "바람이 우산을 날려 버렸어요.", "숙제를 잊어버렸어요.", "물이 다 증발해 버렸어요.", "바다가 쓰레기를 버렸어요.",
      "연락이 끊겼어요.", "회사가 연락을 끊었어요.", "전화가 끊겼어요.",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads someone who takes another's side, someone reached with 한태 as people mistype 한테, and someone introduced by who they are", () => {
    for (const [text, names] of [
      ["로하가 해솔 편 들어요.", ["로하?", "해솔?"]], ["제발 로하라도 내 편 들어줬으면 좋겠어.", ["로하?"]], ["채율이 내 편 좀 들어줬으면 좋겠어.", ["채율?"]],
      ["해솔이한태 맞았어.", ["해솔"]], ["로하한태서 들었어.", ["로하"]], ["채율이한태도 말했어.", ["채율"]], ["김한태 씨가 왔어요.", ["김한태"]],
      ["친구 로하 있잖아.", ["로하?"]], ["같은 반 해솔 있잖아 걔 진짜 이상해", ["해솔?"]], ["옆 반 로하 알아?", ["로하?"]], ["동생 라온 알지?", ["라온?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "이 편 들어가요.", "다음 편 들어봐.", "이번 편 들어봤어?", "무례한태도 때문에 화났어요.", "걔한태 맞았어.", "엄마한태 혼났어.",
      "친구 집 있잖아.", "친구 릴스 있잖아.", "친구 인별 알아?", "언니 니트 있잖아.", "친구 계정 알아?", "우리 동네 있잖아.", "같은 반 애들 있잖아.",
      "언니 라인 알아?", "옆 반 담임 알아?",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads a name with a teacher's or a kin word after it, and laughter typed into the last syllable", () => {
    for (const [text, names] of [
      ["로하 담임 선생님께 혼났어요.", ["로하"]], ["로하 담임쌤이 전화했어요.", ["로하"]], ["로하 학원쌤이 전화함", ["로하"]],
      ["해솔샘이 숙제 내줬어.", ["해솔?"]], ["해솔 샘이 숙제 내줬어.", ["해솔"]], ["해솔쌤이 그랬어요.", ["해솔?"]], ["로하샘한테 물어봤어.", ["로하?"]],
      ["김로하샘께 여쭤봤어요.", ["김로하"]], ["해솔 전 남친이 연락했어요.", ["해솔"]], ["로하 전 남자친구가 연락함", ["로하"]],
      ["해솔 옛 남친이 찾아왔대", ["해솔"]], ["채율 새 엄마가 왔어요.", ["채율"]], ["로하 친구 엄마가 왔어요.", ["로하"]],
      ["해솔엄마가 전화했어요.", ["해솔"]], ["로하언니가 때렸어요.", ["로하?"]],
      ["로핰ㅋㅋㅋ 진짜 웃겨", ["로하?"]], ["해솔이돜ㅋㅋ 같이 갔어", ["해솔"]], ["채율이랑 로하갘ㅋㅋ 싸웠대", ["채율", "로하"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "오기 전 엄마가 전화했어요.", "출발하기 전 팀장님이 불렀어요.", "화학쌤이 숙제 내줌", "사감쌤한테 혼남", "학원쌤이 전화했어요.",
      "우리 학원쌤이 전화했어요.", "화투 치다 돈 때문에 싸웠대", "가다 말고 돌아왔어", "부엌ㅋㅋ 난리 났어", "아 좋ㅎㅎ",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads a word of the dictionary written onto 쌤 as a guess at the name when it is nothing taught, and 샘 after a word as no one", () => {
    for (const [text, names] of [["바다쌤이 숙제 내줬어.", ["바다?"]], ["진주샘이 혼냈어.", ["진주?"]], ["은하쌤이 그랬어.", ["은하?"]]] as const)
      assert.deepEqual(given(text), names, text);
    const people = (text: string) => findMentions(text, tokenize(text)).filter((m) => m.kind === "person").map((m) => `${m.text}${m.ambiguous ? "~" : ""}`);
    for (const [text, found] of [
      ["수학쌤께 말씀드렸어요.", ["수학쌤~"]], ["보건쌤이 약 줬어.", ["보건쌤~"]], ["진학쌤이랑 상담했어.", ["진학쌤~"]], ["성경쌤이 기도해 주셨어.", ["성경쌤~"]],
      ["점수쌤이 깎음", ["점수쌤~"]], ["행정샘이 서류 달래", ["행정샘~"]], ["눈물샘이 터졌어.", []], ["질투샘이 폭발함", []],
    ] as const)
      assert.deepEqual(people(text), found, text);
  });

  it("reads a culprit named after laughter, a name given as the answer to who it was, words quoted after a bare name, someone online or on a call, and two who blame each other", () => {
    for (const [text, names] of [
      ["범인 해솔 ㅋㅋㅋ", ["해솔?"]], ["반 단톡 대문에 걸려 있음 ㅋㅋㅋ 범인 로하", ["로하?"]],
      ["누가 그랬냐고 하셔서 그냥 해솔이라고 말함", ["해솔"]], ["선생님이 누구냐고 물으셔서 로하라고 대답했어요.", ["로하"]], ["번호를 로하라고 저장했어요.", ["로하"]],
      ["로하 '꺼져'라고 했어요.", ["로하?"]], ["로하 맨날 '몰라'로 끝냄", ["로하?"]], ["해솔 \"난 안 했어\" 이러고 튐", ["해솔?"]],
      ["다 들켰는데도 로하 '난 그 방에 없었음' 시전 중", ["로하?"]],
      ["로하 접속 중", ["로하?"]], ["해솔 통화 중이라 못 받음", ["해솔?"]], ["그 시간에 로하 접속 중이었던 거 다봤음", ["로하?"]],
      ["해솔이랑 로하가 서로 미뤄요.", ["해솔?", "로하?"]], ["로하와 해솔이 맨날 서로 욕해요.", ["로하?", "해솔?"]],
      ["임대인 로하가 보증금에서 500만 원을 떼겠대요.", ["로하"]], ["방장이 해솔이고, 아무도 말을 안 건대요.", ["해솔?"]],
      ["해솔이 내 프사 보정 티 난다고 놀렸어요.", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "ㅋㅋㅋ 범인 검거", "그냥 감기라고 말함", "그냥 장난이라고 말함", "누가 그랬냐고 해서 그냥 장난이라고 말함", "모른다고 했어요.",
      "카톡 '읽음' 표시 떴어", "배민 '주문 취소'라고 왔어", "엄마 '밥 먹어'라고 했어요.", "진짜 '대박'이라고 했어요.", "공지 '내일 휴강'이라고 올라옴",
      "제목 '긴급'이라고 써 있음", "배송 중", "서버 점검 중", "디코 접속 중", "게임 접속 중", "팀즈 통화 중", "그 시간에 수업 중이었음",
      "한국이랑 일본이 서로 미뤄요.", "회사랑 노조가 서로 책임을 미뤄요.", "프사 보정 티 난다고 했어", "자기 전에 일기 쓰는 게 내 루틴임", "라방 켜고 피드 올림",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a name in quotation marks before its particle, and the name a title, an account or a bank record holds", () => {
    for (const [text, names] of [
      ["‘로하’가 먼저 때렸어요.", ["로하?"]], ["“해솔”이 그랬어요.", ["해솔?"]], ["‘채율’한테 돈을 보냈어요.", ["채율"]],
      ["예금주가 해솔로 돼 있어요.", ["해솔?"]], ["입금자명이 '해솔'로 찍혀 있어요.", ["해솔?"]], ["관리비 입금자명이 세입자가 아니라 '해솔'로 찍혀 있어요.", ["해솔?"]],
      ["명의가 로하로 되어 있어요.", ["로하?"]], ["이체 내역에 받는분이 해솔로 나와요.", ["해솔?"]], ["받는 분이 해솔로 찍혀 있어요.", ["해솔?"]],
      ["받는분 로하", ["로하?"]], ["받는 분: 해솔", ["해솔?"]], ["예금주 채율", ["채율?"]], ["[입금] 해솔 50,000원", ["해솔?"]], ["로하 5만 원 입금 확인", ["로하?"]],
      ["회비 – 채율 완납, 태이 3회 미납, 라온 10만 원만 냄", ["채율?", "태이?", "라온?"]], ["회비 입금 솔하 30,000", ["솔하?"]], ["딸 보람 용돈 3만", ["보람?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "'그만해'라고 했어요.", "“꺼져”라고 소리쳤어요.", "'사과'를 받고 싶어요.", "명의가 회사로 되어 있어요.", "예금주가 법인으로 돼 있어요.",
      "급여 입금 2,500,000원", "관리비 미납", "수영 학원비 15만", "[입금] 수영 50,000원", "동생 수영 학원비 20만",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads names a chain of arrows, a numbered list, a list of shares or an order of who came next links", () => {
    for (const [text, names] of [
      ["로하→나 3만", ["로하?"]], ["돈 흐름: 나 → 해솔 → 채율 → 다시 해솔", ["해솔?", "채율?", "해솔?"]], ["라인 로하 ↔ 해솔 ↔ 채율 셋이 붙어 다님", ["로하?", "해솔?", "채율?"]],
      ["1) 로하 2) 나 3) 해솔", ["로하?", "해솔?"]], ["가해자 명단 1. 로하 2. 해솔", ["로하?", "해솔?"]],
      ["단톡 지분 로하 70% 해솔 25% 나머지 5%", ["로하?", "해솔?"]], ["과실 비율은 로하 7 대 해솔 3이래요.", ["로하?", "해솔?"]], ["기여도: 로하 40%, 해솔 35%, 나 25%", ["로하?", "해솔?"]],
      ["사진 처음 받은 애 로하, 걔가 퍼뜨림", ["로하?"]], ["제일 먼저 온 사람 로하, 그다음 해솔.", ["로하?", "해솔?"]], ["로하가 먼저 때렸고, 그다음 채율.", ["로하?", "채율?"]],
      ["내 앞에서만 귓속말하는 로하랑 해솔 ㅡㅡ", ["로하?", "해솔?"]], ["나한테 욕한 로하와 해솔.", ["로하?", "해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "서울→부산 3시간", "카톡➡️인스타로 옮김", "경로: 서울 → 부산 → 대전", "1) 사과 2) 배", "1. 서울 2. 부산", "국어 70% 수학 30%", "비율 찬성 70% 반대 30%",
      "점유율 카톡 90% 라인 10%", "어제 산 가방 사진, 진짜 예쁨", "처음엔 학교, 그다음 학원.", "어제 산 가방이랑 신발 ㅋㅋ", "같이 먹은 떡볶이랑 순대 ㅋㅋ",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads the shift someone works, the kind of person someone is called, 개 written apart, the speaker beside a name and who does the thing talked of", () => {
    for (const [text, names] of [
      ["로하는 오픈조예요.", ["로하?"]], ["로하 마감조임", ["로하?"]], ["해솔은 주말 야간조였어요.", ["해솔?"]], ["로하 오픈조, 해솔 마감조, 채율 미들조", ["로하?", "해솔?", "채율?"]],
      ["이레는 마감조인데 맨날 일찍 퇴근 찍고 가요.", ["이레?"]],
      ["로하는 관종이에요.", ["로하?"]], ["로하 사기꾼임", ["로하?"]], ["로하 진짜 또라이임", ["로하?"]], ["로하 개양아치임", ["로하?"]], ["로하 개 양아치임", ["로하?"]],
      ["로하는 완전 빌런이에요.", ["로하?"]], ["로하 완전 red flag였음", ["로하?"]], ["해솔 진짜 liar임", ["해솔?"]], ["로하 개 짜증남", ["로하?"]], ["해솔 개 착함", ["해솔?"]],
      ["로하랑 나 같은 반임", ["로하?"]], ["급여명세서 보니까 로하랑 나 시급이 다름", ["로하?"]],
      ["숙제는 로하 혼자 도맡아 해요.", ["로하?"]], ["그 일은 해솔 혼자 도맡아 하는데 영수증을 안 줘요.", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "오늘 마감조임", "나 마감조야", "카페 마감조임", "주말은 마감조가 두 명이에요.", "토요일이 마감조라서 못 가요.", "이 영화 쓰레기임", "그 가게 진상 많음",
      "사건의 진상이에요.", "롤 커뮤 관종 많음", "그 회사 red flag임", "학교 일진 무서움", "우리 집 개 짖음", "카페 개 귀여움", "강아지 개 귀여움",
      "점심은 김밥 먹었어요.", "운동은 수영 해요.", "그 일은 아직 몰라요.",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("does not read a title in quotation marks, a passive verb, a homonym of a family word or a count of points as someone", () => {
    for (const [text, names] of [
      ["‘해솔’이 저를 때렸어요.", ["해솔?"]], ["로하가 선생님한테 다 알렸어요.", ["로하?"]], ["처형 보람이가 돈을 빌려 갔어요.", ["보람"]],
      ["셋째 해솔이가 제 돈을 가져갔어요.", ["해솔"]], ["로하랑 저 같은 반이에요.", ["로하?"]], ["로하랑 저 둘이 남았어요.", ["로하?"]],
      ["로하 차량이 제 차를 긁고 갔어요.", ["로하?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      // 영화 ‘해솔’이, ‘우리 로하’가: a title, after the kind of work it is or as the end of a quotation of more words.
      "영화 ‘해솔’이 다음 달에 개봉한대요.", "드라마 ‘우리 로하’가 어제 끝났어요.", "노래 ‘사랑해서 떠나요’는 언제 들어도 좋아요.",
      // 알려졌어요 is 알리다 done to the subject, not 알다.
      "동생 숙제가 학교에 알려졌어요.", "친구 방식이 알려졌어요.",
      // 처형 is an execution as well; 셋째, counts the points; 저 계획을 is "that plan"; 한번 is no verb.
      "처형 방식이 잔인했다고 알려졌다.", "셋째, 학교는 가해 학생을 분리해야 합니다.", "다들 의견 무시하고 저 계획을 밀어붙였어요.", "사진 속 표정을 한번 보라.",
      "귀경 차량이 몰려서 길이 막혔어요.", "오늘 서울날씨가 너무 추워요.",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a label of someone at the end of a quotation, a feeling and a birthday as someone's", () => {
    for (const [text, names] of [
      // '3반 로하'가, '7번 라온'이, '유튜버 해솔'이: a class, a number or what someone is known as labels the name after it.
      ["‘3반 로하’가 저를 때렸어요.", ["로하?"]], ["‘7번 라온’이 제 자리에 앉았어요.", ["라온?"]], ["‘유튜버 해솔’이 제 영상을 도용했어요.", ["해솔?"]],
      // '로하 남편'이: the quotation ends on who someone is.
      ["포털에는 ‘로하 남편’이 검색어 상위에 올랐어요.", ["로하"]],
      // 느꼈대요, 느낀 것 같아요: only a person (or a pet) feels; 생일을 맞아서: a birthday comes round to a person.
      ["로하가 수치심을 느꼈대요.", ["로하?"]], ["해솔이가 위협을 느낀 것 같아요.", ["해솔"]], ["로하가 위협을 느껴서 신고했어요.", ["로하?"]],
      ["라온이 생일을 맞아서 파티를 했어요.", ["라온"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      // 느낌 is a word, and with 느껴지는 what is felt is the subject.
      "이번 일로 느낀 점이 많아요.", "느낌이 이상했어요.", "그 노래는 슬픈 느낌을 줘요.", "일한 보람이 느껴지는 하루였어요.", "회사가 큰 부담을 느끼고 있어요.",
      "창립 10주년을 맞은 회사가 행사를 했어요.",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a name given as the answer to a question asked back or of oneself", () => {
    for (const [text, names] of [
      // 누가 숨겼냐고? 로하, 때린 애요? 로하요: the question, asked back or of oneself, and then the name alone.
      ["누가 숨겼냐고? 로하", ["로하?"]], ["때린 애요? 로하요", ["로하?"]], ["돈 빌려 간 사람이요? 로하요", ["로하?"]], ["범인 누구야? 혹시 로하?", ["로하?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      // What answers is no name: not knowing, a pet, a word for a person, being alone, or no.
      "누구야? 진짜 몰라", "누가 먹었어? 강아지", "누가 했냐고? 우리 엄마", "누구랑 갔어? 혼자", "때린 애요? 몰라요", "그 사람이요? 아니요", "선생님이요? 오늘 안 오셨어요",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads a name before a kin word and coming, before the words of the provinces that point at it, and given after a clause or recalled", () => {
    for (const [text, names] of [
      // 로하 엄마 와서: a name, who someone is to them and coming, with no particles, at the start or after a clause of when.
      ["로하 엄마 와서 난리 쳤어요.", ["로하"]], ["가게 문 닫을 때쯤 로하 남자친구 와서 행패 부리고 갔어요.", ["로하"]], ["해솔 엄마 오더니 소리 질렀어요.", ["해솔"]],
      // 갸가, 점마가, 가가, 그 자슥이: 걔 and 그 자식 in the speech of the provinces.
      ["로하 갸가 내 자전거 타고 갔어.", ["로하"]], ["해솔 점마가 내 폰 가져감", ["해솔"]], ["로하 가가 반톡에 내 욕을 썼다", ["로하"]], ["라온 그 자슥이 말뚝을 옮겼어", ["라온"]],
      // 남자고 이름은 해솔이에요: the clause before says who it is, then the name. 이름 뭐더라 아 로하: the name recalled.
      ["왼손에 반지 낀 남자고 이름은 해솔이에요.", ["해솔"]], ["크록스 신는 애 이름 뭐더라 아 로하", ["로하?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      // Coming after a word that is no name, going (가는), a magnet, and the names of a shop or a café.
      "학교 엄마들 와서 회의했어요.", "점심 때쯤 택배 기사 와서 물건 두고 갔어요.", "부산 가는 길에 전화했어.", "냉장고 그 자석이 떨어졌어.", "가게 이름 뭐더라 아 해솔",
      "새로 생긴 카페고 이름은 해솔이에요.",
    ])
      assert.deepEqual(given(text), [], text);
  });
  it("reads whose deed, a cleft with 고, that day, a care worker, a trait, a household's beasts, blows and mimicry as someone's", () => {
    for (const [text, names] of [
      // 로하 짓인 줄, 라온 탓이라고: whose deed it is held to be.
      ["처음엔 로하 짓인 줄 알았는데", ["로하?"]], ["다들 라온 탓이라고 해요.", ["라온?"]],
      // 때린 건 로하고: 고 after an open syllable is the copula going on.
      ["때린 건 로하고 해솔은 말리기만 함", ["로하?", "해솔?"]],
      // 로하 그날 집에 있었대: that day, between the name and what it did.
      ["로하 그날 집에 있었대", ["로하?"]],
      // 요양보호사 로하가, 부녀회 총무 로하가: who looks after someone or keeps the books, before the name.
      ["요양보호사 로하가 식사 보조를 하면서", ["로하"]], ["부녀회 총무 로하가 말을 돌려요.", ["로하"]],
      // 로하 인성, 해솔 본색, 로하 몫: what someone is like, and their share; 인성 is no second person.
      ["로하 인성 쓰레기임", ["로하?"]], ["해솔 본색 드러남", ["해솔?"]], ["큰형 로하 몫이 막내 해솔 몫의 세 배였어요.", ["로하?", "해솔?"]],
      // 로하네 소가: the beasts of a household.
      ["윗마을 로하네 소가 또 콩밭에 들어왔어요.", ["로하"]],
      // 해솔 한 대 친: the one struck, before the count of blows. 나 따라 하는: mimicking the speaker.
      ["제가 해솔 한 대 친 것도 있는데 신고해도 되나요?", ["해솔?"]], ["로하가 나 따라 하는 영상 올렸는데", ["로하?"]],
      // 판돈이 없어지니까 로하가 나를 몰았어: what 로하 did to the speaker is not the money's.
      ["판돈이 없어지니까 로하가 나를 도둑으로 몰았어", ["로하?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "처음엔 고양이 짓인 줄 알았는데", "날씨 탓이라고 해요.", "제일 심한 건 말투고 그다음이 태도야.", "남은 건 사과고 배는 없어.", "범인은 친구고 공범은 동생이야.",
      "통장 빌려달라고 연락한 사람 나라고 소문났는데", "그날 비가 왔어.", "회사 그날 문 닫았대.", "담임 선생님이 오셨어요.", "이장 선거가 있었어요.",
      "사건 실체가 드러났어.", "인성 교육이 중요해요.", "제가 벽 한 대 쳤어요.", "내가 차 한 대 샀어.", "강아지가 나 따라 해.",
      "다이소보다 미소가 훨씬 비싸긴 한데 환불해 달라고 했을 땐 친절했어요.",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads a name denied of whoever is asked about, the sender of calls, a trait measured against another's and what is thrown out", () => {
    for (const [text, names] of [
      // 범인은 로하가 아니래, 주동자 태이 아니래: it was not them, said of the one a sentence asks about.
      ["범인은 로하가 아니래", ["로하?"]], ["때린 애는 라온이 아니었어요 ㅋㅋ", ["라온?"]], ["가져간 건 채율이 아니래", ["채율?"]],
      ["주동자 태이 아니래", ["태이?"]], ["범인 해솔 아니었음 ㅋㅋ", ["해솔?"]], ["선생님이 범인은 라온이 아니라고 하셨어요", ["라온?"]],
      // 부재중 전화 전부 로하였어: whom the calls or the messages were from.
      ["부재중 전화 전부 로하였어", ["로하?"]], ["부재중 6통 와 있었는데 전부 해솔이임", ["해솔?"]], ["디엠 다 태이였어", ["태이?"]],
      // 해솔 말투가 로하보다 험해: what someone is like, measured against another's.
      ["해솔 말투가 로하보다 험해", ["해솔?", "로하?"]], ["라온 성격이 해솔보다 나아요", ["라온?", "해솔?"]],
      // 예전보다, 아빠보다, 어제보다: a time or a word of the family is what one is measured against, not a name.
      ["해솔 말투가 예전보다 험해", ["해솔?"]], ["로하 성격이 아빠보다 급해", ["로하?"]], ["로하 말투가 어제보다 차가워", ["로하?"]],
      // 쓰레기를 내다 놔부렀당께, 갖다 버렸어요: put out or set down, in the words of the provinces too.
      ["로하가 시방 우리 집 대문 앞에다 쓰레기를 내다 놔부렀당께", ["로하?"]], ["솔하가 제 신발을 쓰레기통에 갖다 버렸어요", ["솔하?"]],
      ["해솔이 쓰레기를 갖다 놨어", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "범인은 그게 아니래", "그거 로하 아니래", "범인은 학생이 아니래", "정답은 사과가 아니래", "제 친구는 바보가 아니에요", "범인 고양이 아니래",
      "그 사람은 의사가 아니었어요", "원인은 날씨가 아니래", "범인은 로하가 아니어도 상관없어", "정답은 사과가 아니라고 했어", "주범은 남자가 아니래",
      "부재중 전화 전부 스팸이었어", "문자 다 광고였음", "전화 다 회사였어", "메시지 전부 영어였어", "전부 다 거짓말이었어",
      "엄마가 쓰레기를 갖다 버렸어", "여야가 이 문제를 놓고 대립했다", "택배가 문 앞에 놓여 있었어",
      // 이름 모르고, 동생 데리고: 고 after a verb's stem joins it to what follows; it is no copula.
      "이름 모르고 그냥 봤어", "동생 데리고 갔어", "아들을 낳아 키우고 있대", "그 사람 지키고 싶다", "알바 관두고 싶다", "소리를 막 지르고 물건을 던졌어",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads a name whose form with 이 the dictionary has, a listed name that is a verb's stem, one measured against the speaker and one picked out in a picture", () => {
    for (const [text, names] of [
      // 동영이가, 솔봉이가: the dictionary has 동영이 and 솔봉이, but people bear 동영 and 솔봉, and here they act.
      ["동영이가 저를 밀었어요", ["동영"]], ["솔봉이가 제 폰을 가져갔어요", ["솔봉"]],
      // 재우: a name of the hand list, though 재우다 has it for a stem. Bare, a stem is no word.
      ["해솔이랑 재우 또 싸움", ["해솔", "재우"]], ["재우 해솔 사귄대", ["재우", "해솔"]],
      // 태은: the tokenizer cuts 태 + 은, but 은 never follows an open syllable as a particle.
      ["범인은 태은", ["태은"]],
      // 저보다, 나보다: measured against the speaker, as only another person is.
      ["슬기가 저보다 많이 받았어요", ["슬기?"]], ["보람이 나보다 먼저 왔어", ["보람?"]], ["로하가 저보다 용돈을 많이 받아요", ["로하?"]],
      ["이레가 저보다 먼저 들어왔어요", ["이레?"]],
      // 왼쪽이 해솔, 두 번째가 라온, 맨 앞이 태이, 똑단발이 태은: which one of those shown, by where they stand or how they look.
      ["사진에서 왼쪽이 해솔", ["해솔?"]], ["왼쪽이 해솔이고 오른쪽이 로하예요", ["해솔?", "로하?"]], ["cctv 보면 두 번째가 라온", ["라온?"]],
      ["맨 앞이 태이", ["태이?"]], ["옆에 똑단발이 태은", ["태은"]],
      // 나 따라 하는, 쓰레기를 갖다 버렸어요, 빌려 간 돈: what no thing and no weather does, even of a word of the dictionary.
      ["이레가 나 따라 하는 영상 올렸는데", ["이레?"]], ["이레가 우리 집 앞에 쓰레기를 갖다 버렸어요", ["이레?"]],
      ["이레가 빌려 간 돈 기록은 서랍에 있어", ["이레?"]], ["보람이 빌려 간 돈 기록은 서랍에 있어", ["보람?"]],
      // 내다 버렸어요, 갖다가 버렸어요: carried out first, by the same hand, and no clause of its own.
      ["이레가 제 필통을 내다 버렸어요", ["이레?"]], ["이레가 제 필통을 갖다가 버렸어요", ["이레?"]], ["해솔이 제 신발을 가져다가 버렸어요", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      // 남생이, 호랑이, 공순이: the word with 이 is what is meant.
      "남생이가 물었어요", "호랑이가 사람을 물었다", "공순이가 뭐 어때서", "착하 또 왔어",
      // What is put before the speaker, or a thing measured against them.
      "월급이 저보다 많아요", "그 돈이 나보다 중요했던 거야", "게임이 나보다 좋대", "바다가 저보다 넓어요",
      // A thing picked out by where it is.
      "왼쪽이 사과고 오른쪽이 배야", "가운데가 비어 있어요", "두 번째가 제일 비싸", "맨 앞이 제일 좋아", "범인은 돈은",
      "강아지가 나 따라 해", "바람이 쓰레기를 날렸어", "엄마가 쓰레기를 갖다 버렸어", "회사가 돈을 빌렸어",
      "엄마가 쓰레기를 내다 버렸어", "회사가 물건을 내다 팔았어", "제가 회비를 내다가 그만뒀어요", "아빠가 상자를 갖다가 버렸어",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("does not take the name of a thing, or the words someone writes, for a person", () => {
    for (const [text, names] of [
      // Who writes it, gives the nickname or picks it is still someone.
      ["'ㅇㅇ' 대신 '웅웅'이라고 보내는 사람은 해솔밖에 없어", ["해솔?"]], ["별명은 해솔이 지어줬어요", ["해솔?"]], ["닉네임은 라온이 정해 줬어요", ["라온?"]],
      ["제 짝꿍 이름은 해솔이에요.", ["해솔"]], ["이레라고 학원 같이 다니는 앤데", ["이레"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      // 이름은, 이름을: what follows is what the event, the shop or the team is called.
      "행사 이름은 해솔 한마당으로 확정했어요", "가게 이름은 '로하 식당'으로 바꿨어요", "동아리 이름은 '라온 밴드'로 정했어요", "팀 이름은 태이 크루로 정했어",
      // 이라고 쓰는, 이라고 답하는: the words written or said, not what the one who writes them is called.
      "꼭 웅웅이라고 쓰는 사람이 있어요", "맨날 넹넹이라고 답하는 애가 있어요",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads the one a guessed subject does something to, and the one made to do it", () => {
    for (const [text, names] of [
      // 해솔이 로하를 밀었어요: both no list has; the one pushed leans on the one who pushes, read as a guess too.
      ["해솔이 로하를 밀었어요", ["해솔?", "로하?"]], ["라온이 솔하를 무시해요", ["라온?", "솔하?"]], ["태이가 채율이를 꼬집었어요", ["태이?", "채율"]],
      ["태이는 라온한테 욕했어요", ["태이?", "라온"]],
      // Not a door or a cart: a word of the dictionary is what is pushed.
      ["해솔이 문을 밀었어요", ["해솔?"]], ["해솔이 카트를 밀었어요", ["해솔?"]],
      // 로하를 시켜서 저를 때렸어요: the one made to do what follows to the speaker.
      ["로하를 시켜서 저를 때렸어요", ["로하?"]], ["해솔이 로하를 시켜서 저를 때렸어요", ["해솔?", "로하?"]], ["민수가 로하를 시켜 제 험담을 퍼뜨렸어요", ["민수", "로하?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    // Food ordered, and what is done with it.
    for (const text of ["치킨을 시켜서 먹었어요", "엄마가 피자를 시켜서 저한테 줬어요", "마라탕을 시켜서 저한테 줬어요", "탕후루를 시켜서 나눠 먹었어"])
      assert.deepEqual(given(text), [], text);
  });

  it("reads the one picked out with 바로, 역시 or 분명, the one measured against people, and the one treated as a person", () => {
    for (const [text, names] of [
      // 범인은 바로 로하, 주동자는 역시 해솔: a word that stresses who it is stands between.
      ["이제 보니 범인은 바로 로하", ["로하?"]], ["주동자는 역시 해솔", ["해솔?"]], ["범인은 분명 로하 같아요", ["로하?"]],
      // 해솔보다 못된 애는 없어요: measured against the one after, who is a person of some kind.
      ["해솔보다 못된 애는 없어요", ["해솔?"]], ["로하보다 착한 사람은 처음 봐요", ["로하?"]], ["해솔보다 키 큰 애는 우리 반에 없어", ["해솔?"]],
      // 예전 팀장 해솔처럼: likened to someone named after the post they held.
      ["예전 팀장 해솔처럼 굴지 마", ["해솔?"]], ["예전 부장 해솔처럼 굴면 안 돼", ["해솔?"]], ["전 담임 로하처럼 소리 지르면 안 돼요", ["로하"]],
      // 해솔을 투명인간 취급해요, 해솔 투명인간 취급해요: treated as what only a person is, with 을 or without.
      ["애들이 해솔을 투명인간 취급해요", ["해솔?"]], ["애들이 해솔 투명인간 취급해요", ["해솔?"]], ["다들 로하 죄인 취급함", ["로하?"]],
      ["해솔을 바보 취급하더라", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "결국 못 잡았어", "범인은 바로 체포됐어", "범인은 바로 옆집", "범인은 바로 너", "범인은 역시 고양이", "범인은 아마 동생",
      "사과보다 맛있는 과일은 없어", "서울보다 큰 도시는 없어", "어제보다 추운 날은 처음이야", "사과보다 맛있는 건 없어", "작년 담임처럼",
      "애들이 매번 투명인간 취급해", "선생님이 완전 범죄자 취급했어요", "엄마가 나를 애기 취급해", "사장이 알바 노예 취급함", "우리 팀장 신입 바보 취급함",
      "회사가 직원 노예 취급해", "부모님이 동생 애기 취급해요",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads whose household or team it is, the lines of minutes, a post held, and a group gathered after names", () => {
    for (const [text, names] of [
      // 해솔네 팀이, 로하네 가면, 옆집 해솔네예요: the household or team of someone, gone to or said to be theirs.
      ["해솔네 팀이 이겼어요", ["해솔"]], ["어제 로하네 가면 맨날 게임만 해", ["로하"]], ["로하네 놀러 갔다가 싸웠어", ["로하"]], ["범인은 옆집 해솔네예요", ["해솔"]],
      // 로하 - 일정 연기 제안 / 해솔 - 반대: the lines of minutes, each who and what they said.
      ["회의록 / 로하 - 일정 연기 제안 / 해솔 - 반대", ["로하?", "해솔?"]], ["안건 정리: 로하 - 예산 / 해솔 - 장소", ["로하?", "해솔?"]],
      // 담당 로하, 일정 정리: who holds the work, set off by a comma.
      ["담당 로하, 일정 정리", ["로하?"]], ["- 담당 해솔, 마감 금요일", ["해솔?"]], ["담당자 해솔, 연락처 미정", ["해솔?"]],
      // 걔네 셋이, 두 분이, 쌍둥이가, 둘 다 왔어: the names before gathered as one group of people.
      ["채율, 로하, 해솔 걔네 셋이 저를 따돌려요", ["채율?", "로하?", "해솔"]], ["로하, 해솔 두 분이 오셨어요", ["로하?", "해솔?"]],
      ["로하 해솔 쌍둥이가 또 싸웠어", ["로하", "해솔"]], ["로하 해솔 쌍둥이 또 싸움", ["로하", "해솔"]], ["로하, 해솔 둘 다 왔어", ["로하", "해솔"]],
      ["로하, 해솔 걔네 둘 사귄대", ["로하?", "해솔"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "우리네 인생", "자기네 집에서", "너네 팀이 이겼어", "친구네 가면 맨날 게임해", "삼촌네 놀러 갔어", "이모네 가면", "앞집네예요",
      "1안 - 비용 절감 / 2안 - 기간 단축", "장소 - 강당 / 시간 - 3시", "서울 - 맑음 / 부산 - 비", "사과 - 3개 / 배 - 2개",
      "담당 업무, 일정 정리", "발표 순서, 자료 준비",
      "사과, 배, 감 세 개 샀어", "서울, 부산 두 곳에 지점이 있어", "국어, 수학 두 과목 시험", "빨강, 파랑 두 색 골라", "월요일, 화요일 이틀 쉬어요",
      "국어, 수학 둘 다 망했어", "축구, 야구 둘 다 좋아해", "엄마 아빠 둘이 또 싸움",
    ])
      assert.deepEqual(given(text), [], text);
  });

  it("reads the one named last after who they are, the one a fact turns on, whose voice it is, who takes a duty, and whose game name", () => {
    for (const [text, names] of [
      // 때린 사람 있어요, 주방 실장 해솔.: the person said to be there, then who they are and their name.
      ["때린 사람 있어요, 주방 실장 해솔.", ["해솔?"]], ["그런 애 있어, 같은 반 로하.", ["로하?"]], ["범인 있어요, 옆 반 해솔.", ["해솔?"]],
      // 주인이 로하인 거, 범인이 해솔인 게: what someone turns out to be, said of them with 인 and a word for the fact.
      ["주인이 로하인 거 알아요?", ["로하?"]], ["범인이 해솔인 게 확실해", ["해솔?"]], ["가해자가 로하인 걸 알았어요", ["로하?"]],
      // 목소리, 그거 해솔이야: whose voice it was, pointed at.
      ["목소리, 그거 해솔이야", ["해솔?"]],
      // 로하랑 해솔이 맡고, 간식 당번은 로하예요: who takes on a duty.
      ["간식은 로하랑 해솔이 맡고 음료는 제가 샀어요", ["로하?", "해솔?"]], ["간식 당번은 로하예요", ["로하?"]], ["청소 담당자는 해솔입니다", ["해솔?"]],
      // 해솔 롤 아이디가, 로하 게임 아이디로: the game someone plays under a name of their own.
      ["해솔 롤 아이디가 뭔지 알아", ["해솔?"]], ["로하 게임 아이디로 애들한테 돈 받았어", ["로하?"]], ["로하 닉 뭐였지", ["로하?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    for (const text of [
      "회의 있어요, 영업 팀장 회의.", "그 사람 있잖아, 친구 동생.",
      "그게 사실인 거야", "걔가 범인인 거", "원인이 과로인 걸 몰랐어", "그 말이 진심인 줄 알았어", "목소리, 그거 진짜야",
      "냄새를 맡았어", "향기를 맡고 왔어", "이번 일은 제가 맡았어요",
      "보드 게임 하자", "컴퓨터 게임 그만해", "모바일 게임 아이디", "롤 아이디 알려줘", "치즈 롤 먹을래",
    ])
      assert.deepEqual(given(text), [], text);
  });
});

describe("words that only end like a name, beside the names of the lists", () => {
  it("leaves a connective, a kind of offender, a draft, a verb and a sound a word", () => {
    for (const text of [
      // 해서 엄마한테: 해서 joins what was done to what follows.
      "숙제를 다 해서 엄마한테 칭찬받았어", "그렇게 해서 엄마가 화났어",
      // 사기범, 위조범: one who commits the crime, not a surname and the given name 기범.
      "사기범이 돈을 가져갔어", "위조범을 잡았대요",
      // 최종본, 마신다는, 쿵쿵, 하나도: the last draft, a verb with its ending, a sound, and not at all.
      "최종본을 보냈어요", "술을 마신다는 얘기를 들었어", "윗집에서 쿵쿵 소리가 나요", "하나도 모르겠어",
    ])
      assert.deepEqual(named(text), [], text);
  });
  it("still reads the names of the lists that end the same way or stand beside such words", () => {
    assert.deepEqual(named("이상범이 저를 때렸어요"), ["이상범"]);
    assert.deepEqual(named("김기범 씨가 왔어요"), ["김기범"]);
    assert.deepEqual(people("쿵쿵 소리, 윗집 진우에게 말했어요"), ["진우/dative"]);
    assert.deepEqual(named("해온 언니가 도와줬어요"), ["해온"]);
    assert.deepEqual(named("이거 동영 글씨예요"), ["동영"]);
    assert.deepEqual(named("솔봉 필적이랑 똑같아요"), ["솔봉"]);
    assert.deepEqual(people("태은 엄마가 학교에 왔어요"), ["태은 엄마/subject"]);
  });
});


describe("an idiom written apart, and a word that is two words as written", () => {
  const given = (text: string) => findNames(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) }).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads who someone has an affair or a fling with when the idiom is written apart", () => {
    for (const [text, names] of [
      // 바람 피웠대요, 바람 난 걸, 썸 타는: the idiom with a space in it, a particle in it or a negation in it.
      ["아내가 해솔이랑 바람 피웠대요.", ["해솔"]], ["남편이 로하랑 바람 난 걸 알게 됐어요.", ["로하"]], ["남편이 로하랑 썸 타는 중이에요.", ["로하"]],
      ["남편이 해솔이랑 바람을 피웠어요.", ["해솔"]], ["아내가 해솔이랑 바람 안 피웠대요.", ["해솔"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
  });
  it("keeps the reading a guess where the same words are no idiom", () => {
    for (const [text, names] of [
      // 바람 쐬러, 바람 부는 날, 자전거 타는: the wind and a ride, not an affair.
      ["로하랑 바람 쐬러 나갔어요.", ["로하?"]], ["해솔이랑 바람 부는 날 걸었어요.", ["해솔?"]], ["해솔이랑 자전거 타는 중이에요.", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
  });
  it("counts the idiom for the one it is had with, however it is spaced, not for a word with 랑 some clauses back", () => {
    // 민증이랑 통장 들고 … 남편이 바람 난 걸: what was carried is no one the husband had an affair with, nor is what it was
    // found out from.
    for (const text of [
      "민증이랑 통장 들고 은행 갔다가 남편이 바람 난 걸 알았어요.", "민증이랑 인감 챙겨서 나왔는데 아내가 바람피운 걸 들었어요.", "민증이랑 사진첩 보고 바람 피운 걸 알았어요.",
    ])
      assert.deepEqual(given(text), [], text);
    // The wind of a heater or a fan, some words after the one who was there too, leaves the name a guess.
    for (const [text, names] of [
      ["채율이랑 독서실 갔는데 히터 바람 안 나서 추웠어요.", ["채율?"]], ["해솔이랑 선풍기 틀었는데 바람이 안 나서 더웠어요.", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    // Who has the affair, since when, where, and what was done on the way may stand between the two.
    for (const [text, names] of [
      ["로하랑 제 남편이 바람 났어요.", ["로하"]], ["해솔이랑 우리 사장님이 몰래 바람 피우고 있었어요.", ["해솔"]],
      ["남편이 작년부터 채율이랑 계속 바람 피우고 있었대요.", ["채율"]],
      ["해솔이랑 전 여친이 바람 났대요.", ["해솔"]], ["채율이랑 그 남자가 바람 피웠어요.", ["채율"]], ["로하랑 우리 부서 부장님도 바람 났어요.", ["로하"]],
      ["아내는 해솔과 약 6개월간 바람을 피웠습니다.", ["해솔"]], ["남편이 채율이랑 3년 넘게 바람피운 걸 알았어요.", ["채율"]],
      ["남편이 보람이랑 재작년부터 바람 피웠어요.", ["보람"]], ["아내가 로하랑 헬스장에서 바람났어요.", ["로하"]], ["해솔이랑 캠핑 가서 바람 피웠대요.", ["해솔"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
  });
  it("reads the idiom written apart in its short and spoken forms", () => {
    for (const [text, names] of [
      ["남편이 로하랑 바람 피는 것 같아요.", ["로하"]], ["남친이 해솔이랑 바람 핌.", ["해솔"]], ["남편이 채율이랑 바람 피고 다녀요.", ["채율"]],
      ["아내가 로하랑 바람 난거 같아요.", ["로하"]], ["걔 해솔이랑 썸 타냐.", ["해솔"]], ["남편이 채율이랑 바람 절대 안 피웠대요.", ["채율"]],
      // 담배 피고: what is smoked is no affair.
      ["해솔이랑 담배 피고 왔어요.", ["해솔?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
  });
  it("reads two everyday words written as one as the words, not as a surname, a given name and a particle", () => {
    // 임명동의: 임명 and 동의, not 임명동 and 의. 손해보는, 이사오는: a noun and the verb written on to it. 주인공의, 이정도는: words of the lists.
    for (const text of ["국회에서 임명동의 절차가 끝났어요.", "임명동의 안을 제출했어요.", "손해보는 사람은 저예요.", "옆집에 이사오는 사람이 있어요.", "주인공의 이름이에요.", "이정도는 괜찮아요."])
      assert.deepEqual(named(text), [], text);
  });
  it("still reads a full name before a particle its last syllable makes a word with", () => {
    // 이수민의 (이수 and 민의), 고민정의 (고민 and 정의): the given name is one the lists have.
    assert.deepEqual(named("이수민의 휴대폰을 봤어요."), ["이수민"]);
    assert.deepEqual(named("고민정의 말이 맞아요."), ["고민정"]);
    assert.deepEqual(named("한지민의 차예요."), ["한지민"]);
    // 이하정의 (이하 and 정의), 전세연도 (전세 and 연도), 이용남은 (이용 and 남은), 유효주로 (유효 and 주로): a given name the
    // lists hold for few people, and the dictionary too, is the name where the sentence tells of a person there: what they
    // have, who is theirs, what they do, whose name a title is in, what is said about them.
    for (const [text, names] of [
      ["이하정의 가방이 없어졌어요.", ["이하정"]], ["이하정의 언니가 학교로 찾아왔어요.", ["이하정"]], ["이하정의 폭언을 녹음해 뒀어요.", ["이하정"]],
      ["전세연도 단톡방에서 저를 욕했어요.", ["전세연"]], ["이용남은 약속을 어겼어요.", ["이용남"]],
      ["보증금 계좌 예금주가 유효주로 돼 있었어요.", ["유효주"]], ["유효주에 대해 다들 수군거렸어요.", ["유효주"]],
    ] as const)
      assert.deepEqual(named(text), names, text);
    // With nothing told of a person, the two words: 조세 정의, 채용 제도, 이유 중의, 전세 연도, 유효 주로.
    for (const text of ["조세정의 실현이 목표예요.", "회사 채용제도 개선안을 냈어요.", "그게 이유중의 하나였어요.", "전세연도 계약서에 적혀 있어요.", "유효주로 돌려서 말했어요."])
      assert.deepEqual(named(text), [], text);
    // What two such words have said of them as well tells of no one: a message, a time, what is changed or gone over together.
    for (const text of [
      "전세문의 문자가 또 왔어요.", "이용동의 번호로 연락했어요.", "사용전에 비해 많이 닳았어요.", "변경후에 대한 설명이 없었어요.", "채용제도 같이 고치자고 했어요.",
      "부장님이 채용제도 저한테 설명했어요.", "이용대가 저한테 청구됐대요.", "조치경과 상의하고 연락 주세요.", "잔금은 약속대로 확인됐어요.", "범인은 예상대로 밝혀졌어요.",
    ])
      assert.deepEqual(named(text), [], text);
    // 임명동이, 임명동 씨가: a name where the particle makes no word with the last syllable, or a title follows.
    assert.deepEqual(named("임명동이 왔어요."), ["임명동"]);
    assert.deepEqual(named("임명동 씨가 왔어요."), ["임명동"]);
    // 이외수는: 수는 is a noun and its 는, no word of its own, so 이외 and 수는 are not two words written as one.
    assert.deepEqual(named("이외수는 어제 글을 올렸어요."), ["이외수"]);
    assert.deepEqual(named("임명동를 만났어요."), ["임명동"]);
  });
});

describe("a name before 말고 or 빼고 written on to it, and before a verb quoted in front of a noun", () => {
  const given = (text: string) => findNames(text, tokenize(text), { unlistedNames: new Set(["채율", "로하", "태이", "해솔", "라온", "솔하", "이레"]) }).map((name) => `${name.text}${name.tentative ? "?" : ""}`);
  it("reads the name 말고 or 빼고 leaves out, however the two are spaced", () => {
    for (const [text, names] of [
      ["민수말고 다른 사람은 없었어요.", ["민수"]], ["김민수말고 누가 또 있었어요?", ["김민수"]], ["민수빼고 다 왔어요.", ["민수"]],
      ["민수 말고 다른 사람은 없었어요.", ["민수"]], ["로하말고 누구 있어요?", ["로하?"]], ["로하 말고 누구 있어요?", ["로하?"]],
      // With no space at all, where the next word starts right after 말고.
      ["민수말고다른애들은몰랐어요.", ["민수"]], ["김민수말고누가또봤어요?", ["김민수"]], ["서연말고지훈이한테도보냈어요.", ["서연", "지훈"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
  });
  it("leaves a verb, a pronoun and a thing before 말고 or 빼고 what they are", () => {
    // 하지말고 is 하지 말고, 살빼고 is 살 빼고, and 저말고, 그거말고 leave out no one with a name.
    for (const text of ["하지말고 가만히 있어.", "울지말고 말해 봐요.", "저말고 다 갔어요.", "그거말고 다른 건 없어요.", "살빼고 싶어요.", "커피말고 물 주세요."]) assert.deepEqual(given(text), [], text);
  });
  it("reads a bare name before a verb that is quoted in front of a noun", () => {
    for (const [text, names] of [
      // 왔다는 얘기, 갔다는 소문, 나왔다는 걸, 온다는 얘기: the verb and its 는 are one word, so the name before them is bare.
      ["민수 왔다는 얘기 들었어요.", ["민수"]], ["민수 갔다는 소문이 있어요.", ["민수"]], ["민수 이사 갔다는 얘기 들었어요.", ["민수"]],
      ["민수 나왔다는 걸 이제 알았어요.", ["민수"]], ["민수 온다는 얘기 들었어요.", ["민수"]], ["채율 왔다는 얘기 들었어요.", ["채율?"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
  });
  it("reads the bare name a quoted verb tells of", () => {
    for (const [text, names] of [
      // 전학 갔다는 서연, 그만뒀다는 민수: who is said to have done it, then what the speaker did.
      ["전학 갔다는 서연 다시 봤어요.", ["서연"]], ["그만뒀다는 민수 어제 만났어요.", ["민수"]], ["온다는 지훈 아직 안 왔어요.", ["지훈"]],
      // 갚겠다는 준서 결국 잠적했어요: past an adverb that may stand before a noun too, what only a person does.
      ["갚겠다는 준서 결국 잠적했어요.", ["준서"]], ["사과한다는 유진 끝내 거짓말했어요.", ["유진"]], ["자퇴했다는 해솔 결국 전학 갔어요.", ["해솔?"]],
      // 돌아온다는, 떠난다는: a verb of more than one syllable, quoted in the present.
      ["돌아온다는 준서 아직 안 왔어요.", ["준서"]], ["떠난다는 유진 또 만났어요.", ["유진"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
    // 온다는 택배, 받았다는 영수증: a thing that is said to come or to have been received.
    for (const text of ["온다는 택배 아직 안 왔어요.", "받았다는 영수증 못 찾았어요.", "끝난다는 인수 아직 안 끝났어요.", "떠난다는 얘기만 하고 있어요."]) assert.deepEqual(given(text), [], text);
  });
  it("reads a word that is a place as well, right before a quoted going there, as the place", () => {
    // 성수 간다는 얘기, 수지 간다는 문자: where someone is going, as in 성수 갔다가. With 가 it is who comes.
    for (const text of ["주말에 성수 간다는 얘기 들었어요.", "퇴근하고 수지 간다는 문자를 받았어요."]) assert.deepEqual(given(text), [], text);
    assert.deepEqual(given("수지가 온다는 얘기 들었어요."), ["수지"]);
    // 지훈 수지 간다는 얘기: who goes stays read before the place. 수지 온다는데: who is said to come is a person.
    for (const [text, names] of [
      ["현우 성수 간다는 얘기 들었어요.", ["현우"]], ["어제 현우 성수 갔다가 왔대요.", ["현우"]], ["서현 온다는데 자리 있어요?", ["서현"]], ["현우랑 서현 온다는 연락 받았어요.", ["현우", "서현"]],
    ] as const)
      assert.deepEqual(given(text), names, text);
  });
  it("leaves a thing that came, and a word that ends in 다 with its 는, what they are", () => {
    // 택배 왔다는 문자: what came is no one. 바다는, 판다는, 수다는: a noun and its 는. 린다는, 아만다는: names no list has.
    for (const text of ["택배 왔다는 문자 받았어요.", "버스 온다는 알림이 떴어요.", "바다는 넓어요.", "판다는 귀여워요.", "수다는 그만 떨어요."]) assert.deepEqual(given(text), [], text);
    assert.deepEqual(tokenize("판다는 귀여워요.").map((token) => token.stem + (token.josa ? "·" + token.josa : "")).slice(0, 1), ["판다·는"]);
    assert.deepEqual(tokenize("민수가 왔다는 얘기").map((token) => token.stem + (token.josa ? "·" + token.josa : "")), ["민수·가", "왔다는", "얘기"]);
  });
});

describe("words for people as a statement speaks of them", () => {
  const people = (text: string) => findMentions(text).filter((m) => m.kind === "person").map((m) => `${m.text}/${m.role}`);
  it("reads kin, neighbours and those one deals with by the words families and neighbours use", () => {
    for (const [text, found] of [
      ["큰형이 문을 부쉈어요.", ["큰형/subject"]], ["친정엄마가 전화했어요.", ["친정엄마/subject"]], ["아래층 사람이 올라왔어요.", ["아래층 사람/subject"]],
      ["딜러한테 계약금을 보냈어요.", ["딜러/dative"]], ["업자가 연락을 끊었어요.", ["업자/subject"]],
    ] as const)
      assert.deepEqual(people(text), found, text);
  });
  it("reads a particle that is spoken with 요 written on to it, and does not take 어 at the start for a surname", () => {
    assert.deepEqual(people("언니가요 저한테 소리쳤어요."), ["언니/subject", "저/dative"]);
    assert.deepEqual(people("어 부장님이 서류를 던졌어요."), ["부장님/subject"]);
    assert.deepEqual(people("김 부장님이 서류를 던졌어요."), ["김 부장님/subject"]);
  });
  it("reads a name that ends in 란 before a title, and 란 as said of a name before any other word for them", () => {
    assert.deepEqual(people("오미란 점장이 저를 불렀어요."), ["오미란 점장/subject", "저/object"]);
    assert.deepEqual(people("홍영란 이모가 저를 데리러 왔어요."), ["홍영란 이모/subject", "저/object"]);
    assert.deepEqual(people("오세준이란 사람이 저를 불렀어요.").slice(0, 1), ["오세준/subject"]);
    assert.deepEqual(people("박지수란 애가 저를 밀쳤어요.").slice(0, 1), ["박지수/subject"]);
  });
  it("reads a full name that is given aside before the words that say who it is", () => {
    assert.ok(people("오지훈이라고 회사 동료가 있는데요 그 사람이 욕했어요.").includes("오지훈/subject"));
  });
});

describe("a full name with the copula or before what is theirs, and a verb that goes as a name does", () => {
  const people = (text: string) => findMentions(text).filter((m) => m.kind === "person" && !m.firstPerson).map((m) => `${m.text}/${m.role}`);
  it("reads whoever the copula names, and leaves the words that only have the letters of a name", () => {
    for (const [text, name] of [
      ["범인은 오하늘이에요.", "오하늘"], ["제 이름은 문태오입니다.", "문태오"], ["집주인은 강예린이고 세입자는 저예요.", "강예린"], ["저를 밀친 사람은 서지안이었어요.", "서지안"],
    ]) assert.deepEqual(named(text), [name], text);
    for (const text of ["주차장은 공사중이라고 했어요.", "내일이 정산일이라고 했어요.", "먼저 나가시길 바랍니다.", "이번 주가 고비라고 했어요.", "그날은 이사날이었어요."]) assert.deepEqual(named(text), [], text);
  });
  it("reads whose a thing is by a full name with no particle", () => {
    assert.deepEqual(people("김민수가 이서연 사진을 퍼뜨렸어요."), ["김민수/subject", "이서연/genitive"]);
    assert.deepEqual(people("이서연 일기가 없어졌어요."), ["이서연/genitive"]);
    assert.deepEqual(people("언니가 한로하 비밀번호를 바꿨어요."), ["언니/subject", "한로하/genitive"]);
    // 김민수 may as well be the one who did it.
    assert.deepEqual(people("김민수 문을 걷어찼어요."), ["김민수/subject"]);
    for (const text of ["경비실이 부서진 유리를 치웠어요.", "언니가 망가진 우산을 버렸어요.", "이모가 어려운 책을 빌렸어요."]) assert.deepEqual(named(text), [], text);
  });
  it("does not take what someone did for their name", () => {
    for (const [text, who] of [
      ["저를 키운 이모가 화를 냈어요.", "이모"], ["제 사진을 지운 언니가 사과했어요.", "언니"], ["제 폰을 부순 선배가 도망갔어요.", "선배"], ["그날 저를 기다린 언니가 울었어요.", "언니"],
      ["제 명의를 도용한 사장님을 신고했어요.", "사장님"], ["물건을 배송한 기사님이 전화했어요.", "기사님"], ["1등을 차지한 친구가 저를 놀렸어요.", "친구"], ["방을 세준 사장님이 연락을 끊었어요.", "사장님"],
    ]) assert.deepEqual(findMentions(text).filter((m) => m.kind === "person" && !m.firstPerson).map((m) => m.text), [who], text);
    // The names of the lists stay names where nothing before them is what the verb would take.
    assert.deepEqual(people("세준 오빠가 저를 때렸어요."), ["세준 오빠/subject"]);
    assert.deepEqual(people("아린 언니가 저를 불렀어요."), ["아린 언니/subject"]);
    assert.deepEqual(findNames("이주한 대리님이 저를 밀쳤어요.", undefined, { knownNames: namesInText(["이주한 씨는 사과도 안 했어요."]) }).map((m) => m.text), ["이주한"]);
  });
});

describe("a whole name that no list has", () => {
  const all = (text: string) => findMentions(text).filter((m) => m.kind === "person" && !m.firstPerson).map((m) => `${m.text}/${m.role}`);
  it("is read before a title written apart, whatever the name is made of", () => {
    for (const [text, name] of [
      ["노가을 님은 먼저 가셨어요.", "노가을/subject"], ["제갈솜 씨가 서류를 줬어요.", "제갈솜/subject"], ["옥새벽 씨한테 전화했어요.", "옥새벽/dative"], ["초코 님이 저를 놀렸어요.", "초코/subject"], ["이레 씨는 모르셨어요.", "이레/subject"],
    ]) assert.deepEqual(all(text), [name], text);
    for (const text of ["수박 씨가 많아요.", "하나 님은 다 아세요."]) assert.deepEqual(all(text), [], text);
  });
  it("is read by the particle on it, by who is named beside it, and by what is theirs", () => {
    for (const [text, name] of [
      ["봉구름이 저를 밀쳤어요.", "봉구름/subject"], ["갈채윤의 가방이 없어졌어요.", "갈채윤/genitive"], ["피의자 염찬을 처음 봤어요.", "염찬/object"], ["방여울 때문에 그만뒀어요.", "방여울/genitive"],
      ["어제 맹나루 안 옴.", "맹나루/subject"], ["야 고노을 너 어디야.", "고노을/subject"], ["닉네임 초코우유가 저를 협박했어요.", "초코우유/subject"],
    ]) assert.deepEqual(all(text), [name], text);
  });
  it("is not made of a word, a season or a verb", () => {
    for (const text of ["포장재가 도착했어요.", "조선소가 문을 닫았어요.", "이여름이 지나면 나아질 거예요.", "닉네임 변경이 안 됐어요.", "아이디 창고가 꽉 찼어요.", "별명 스티커를 붙였어요.", "모바일 게임을 했어요.", "끝내 안 나타남."]) assert.deepEqual(all(text), [], text);
    assert.deepEqual(all("밥을 하다가 언니가 울었어요."), ["언니/subject"]);
    assert.deepEqual(all("이서연이 고모가 저를 밀었다고 했어요."), ["이서연/subject", "고모/subject"]);
  });
});

describe("whoever is named, whatever stands around them", () => {
  const found = (text: string) => findMentions(text).filter((m) => m.kind === "person" && !m.firstPerson).map((m) => `${m.text}/${m.role}`);
  it("is found by any particle after a title written apart, and after a surname with 씨", () => {
    for (const particle of ["와는", "랑은", "와도", "랑도", "한테는", "하고는", "만은", "까지도"]) assert.match(found(`이서연 씨${particle} 사이가 좋아요.`)[0] ?? "", /^이서연\//, particle);
    for (const particle of ["도", "만", "까지", "마저"]) assert.match(found(`어제 박씨${particle} 화냈어요.`)[0] ?? "", /^박씨\//, particle);
    assert.deepEqual([found("형과는 연락 안 해요."), found("이서연보고 나가라고 했어요."), found("최씨보고 나가라고 했어요.")], [["형/comitative"], ["이서연/dative"], ["최씨/dative"]]);
    for (const text of ["날씨도 추웠어요.", "솜씨만 좋아요.", "영화보고 왔어요."]) assert.deepEqual(found(text), [], text);
  });
  it("is not made of a verb that goes on to who comes next", () => {
    for (const text of ["비가 오는데 매니저님이 나왔어요.", "일을 하는데 매니저님이 나왔어요.", "비가 오길래 매니저님이 나왔어요.", "전화를 하더니 매니저님이 나왔어요.", "밥을 먹었고 매니저님이 나왔어요.", "고맙다고 하니 매니저님이 나왔어요."])
      assert.deepEqual(found(text), ["매니저님/subject"], text);
  });
  it("keeps the name before a part of the body, and a note in brackets apart from who it is of", () => {
    assert.deepEqual([found("이서연 정강이도 걷어찼어요."), found("이서연 냉장고도 열었어요.")], [["이서연/genitive"], ["이서연/subject"]]);
    assert.deepEqual([found("이모부(정육 담당)가 왔어요."), found("최 부장(인사팀)은 갔어요."), found("이서연 씨(윗집 사는 분)가 왔어요.")], [["이모부/subject"], ["최 부장/subject"], ["이서연/subject"]]);
  });
  it("is told from what they are likened to, and is the one brought up by 걔 있잖아", () => {
    assert.deepEqual([found("이서연이 같은 회사 사람을 불렀어요."), found("이서연이 같은 애는 없어요.")], [["이서연/subject"], ["이서연/genitive"]]);
    assert.deepEqual([found("걔 있잖아 하윤이."), found("걔 있잖아 진짜.")], [["하윤/subject"], []]);
  });
});
