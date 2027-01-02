import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { answerQuestion, particle, questionKind } from "./answer";
import { buildIndex, searchIndex } from "./bm25";
import { caseBrief } from "./brief";
import { classifyIntent, classifyRelation } from "./classifiers";
import { parseDate } from "./dates";
import { featurize } from "./features";
import { amountsIn, guardAnswer, parseWon, verifyGrounding } from "./grounding";
import { compose, decompose, matchStem } from "./hangul";
import { inspectText } from "./inspect";
import { detectIntent, followUpOptions, interviewTurn, parseInterviewContext } from "./interview";
import { isLegalQuestion, legalAnswer, loadLegalCorpus, reviewLegal, searchLegal } from "./legal";
import { conceptCounts, matchVerb } from "./lexicon";
import { findMentions, looksLikeName, suggestNames } from "./mentions";
import { deserialize, predict, serialize, trainSoftmax, vectorize } from "./softmax";
import { createEventParser, encodeEvent } from "./sse";
import { splitJosa, splitSentences } from "./text";
import { rankSentences, summarize } from "./textrank";

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

describe("hangul", () => {
  it("decomposes and recomposes syllables", () => {
    assert.deepEqual(decompose("했"), { initial: "ㅎ", vowel: "ㅐ", final: "ㅆ" });
    assert.equal(compose("ㅎ", "ㅐ", "ㅆ"), "했");
    assert.equal(decompose("a"), null);
  });
  it("matches conjugated forms of a stem", () => {
    assert.equal(matchStem("때렸다", "때리"), 2);
    assert.equal(matchStem("송금했습니다", "송금하"), 3);
    assert.equal(matchStem("보냈어요", "보내"), 2);
    assert.equal(matchStem("받았다", "받"), 1);
    assert.equal(matchStem("미는", "밀"), 1);
    assert.equal(matchStem("개나리", "가"), 0);
  });
  it("does not read nouns as one-syllable verbs", () => {
    assert.equal(matchVerb("찼다", "차"), true);
    assert.equal(matchVerb("차는", "차"), false);
    assert.equal(matchVerb("친구", "치"), false);
    assert.equal(matchVerb("치료를", "치"), false);
    assert.equal(matchVerb("밀었다", "밀"), true);
  });
  it("does not read 리+어 of another verb as a one-syllable stem", () => {
    // 차려서 is 차리다 (가게를 차려서), 내려서 내리다 (버스에서 내려서), 꾸려 꾸리다 (살림을 꾸려).
    for (const [eojeol, stem] of [["차려서", "차"], ["차려요", "차"], ["차려", "차"], ["내려서", "내"], ["내려진", "내"], ["꾸려서", "꾸"]])
      assert.equal(matchVerb(eojeol, stem), false, eojeol);
    // The intention ending stays the verb: 차려고 is 차다, 내려고 내다.
    for (const [eojeol, stem] of [["차려고", "차"], ["차려면", "차"], ["내려고", "내"]])
      assert.equal(matchVerb(eojeol, stem), true, eojeol);
    const has = (eojeol: string, concept: string) => conceptCounts([eojeol], [splitJosa(eojeol).stem]).has(concept as never);
    assert.ok(!has("차려서", "physical"));
    assert.ok(!has("내려서", "money"));
    assert.ok(!has("꾸려서", "borrow"));
  });
  it("does not read a place as the job title it happens to contain", () => {
    const concepts = (eojeol: string, stem = eojeol) => [...conceptCounts([eojeol], [stem]).keys()];
    for (const place of ["주차장", "세차장", "공사장"]) assert.deepEqual(concepts(place + "에서", place), [], place);
    assert.deepEqual(concepts("차장님이", "차장님"), ["work"]);
    assert.deepEqual(concepts("사장님", "사장님"), ["work"]);
    // A real title next to such a place still counts, and so does a surname before a title (백 사장님, 주 차장님).
    assert.deepEqual(concepts("주차장관리자가", "주차장관리자"), ["work"]);
    for (const title of ["백사장님이", "주차장님", "공사장님께"]) assert.ok(concepts(title, splitJosa(title).stem).includes("work"), title);
  });
  it("does not read a verb or another word as the job or kin it happens to contain", () => {
    const has = (eojeol: string, concept: string) => conceptCounts([eojeol], [splitJosa(eojeol).stem]).has(concept as never);
    // 나가게 is 가다 with -게, 부서졌어요 breaking, 거부하고 refusing, 이사람 this person, 매장시켜 burying.
    for (const word of ["나가게", "부서졌어요", "거부하고", "이사람이", "매장시켜", "선임했어요", "행사장에서", "동기화돼서"])
      assert.ok(!has(word, "work"), word);
    for (const word of ["가게에서", "부서장이", "부하직원", "이사님이", "과장님한테", "매장에서", "선임이", "동기가"])
      assert.ok(has(word, "work"), word);
    // 상처가 is a wound, 알아내서 finding out, 받아들이지 accepting, 사장인데 being the boss.
    for (const word of ["상처가", "알아내서", "받아들이지", "사장인데", "이모티콘만", "개자식이라고", "주사위를"])
      assert.ok(!has(word, "family"), word);
    for (const word of ["아내가", "아들이", "처가에", "전처가", "장인어른", "이모가", "자식이"]) assert.ok(has(word, "family"), word);
  });
});

describe("segmentation", () => {
  it("keeps offsets and does not split dates written with dots", () => {
    const text = "2026. 11. 18. 오후 3시에 만났다. 그 뒤 연락이 없었다!";
    const sentences = splitSentences(text);
    assert.equal(sentences.length, 2);
    for (const s of sentences) assert.equal(text.slice(s.start, s.end), s.text);
    assert.equal(sentences[0].text, "2026. 11. 18. 오후 3시에 만났다.");
  });
  it("splits an unpunctuated transcript at spoken endings", () => {
    const text = "어제 민수가 저한테 돈을 빌려달라고 했어요 그래서 제가 계좌로 보냈습니다 그런데 아직도 갚지 않았어요 연락도 받지 않아요";
    assert.ok(splitSentences(text).length >= 3);
  });
  it("keeps what someone asked or shouted in the sentence that reports it", () => {
    for (const text of [
      `김민수가 저한테 "너 죽을래?"라고 했어요.`, `김민수가 저한테 '왜 신고했어?'라고 소리쳤어요.`, "김민수가 너 죽을래? 라고 했어요", "김민수가 죽여 버린다! 라고 소리쳤어요",
      `친구가 "왜 그랬어?" 라면서 때렸어요`, "“돈 안 갚을래?” 이렇게 문자가 왔어요", "선배가 너 맞을래? 그랬어요",
    ])
      assert.deepEqual(splitSentences(text).map((s) => s.text), [text]);
    // What follows a question or a shout without reporting it is a sentence of its own.
    for (const [text, parts] of [
      ["김민수가 저를 때렸어요! 그러고 도망갔어요.", ["김민수가 저를 때렸어요!", "그러고 도망갔어요."]],
      ["신고할 수 있나요? 김민수가 저를 때렸어요.", ["신고할 수 있나요?", "김민수가 저를 때렸어요."]],
      [`김민수가 "너 죽을래?"라고 했어요. 신고할 수 있나요?`, [`김민수가 "너 죽을래?"라고 했어요.`, "신고할 수 있나요?"]],
    ] as const) {
      const sentences = splitSentences(text);
      assert.deepEqual(sentences.map((s) => s.text), parts);
      for (const s of sentences) assert.equal(text.slice(s.start, s.end), s.text);
    }
  });
  it("separates particles with agreement", () => {
    assert.deepEqual(splitJosa("이서연에게는"), { stem: "이서연", josa: "에게는", role: "dative", agrees: true });
    assert.equal(splitJosa("김민수가").role, "subject");
    // Without a dictionary 효+과 could be a split; the disagreeing final sound marks it as doubtful.
    assert.equal(splitJosa("효과").agrees, false);
    assert.equal(splitJosa("학교").josa, "");
  });
});

describe("dates", () => {
  const d = (text: string, reference?: string) => parseDate(text, reference);
  it("matches the reference parser", () => {
    assert.equal(d("11월 18일 오후 세 시에 7만원을 송금했어요.", "2026-11-29").datetime, "2026-11-18T15:00:00+09:00");
    assert.equal(d("오늘 오후 열한 시 반에 연락", "2026-11-29").datetime, "2026-11-29T23:30:00+09:00");
    assert.equal(d("오늘 3시 7만원을 보냈다", "2026-11-29").datetime, "2026-11-29T03:00:00+09:00");
    assert.equal(d("오늘오후3시 연락", "2026-11-29").datetime, "2026-11-29T15:00:00+09:00");
    assert.equal(d("2026년 11월 18일 오후 3시 20분 연락했다.").datetime, "2026-11-18T15:20:00+09:00");
    assert.ok(d("지난주 화요일에 만났다.", "2026-11-19").datetime!.startsWith("2026-11-10"));
    assert.equal(d("11월 2일 오전 9시 연락했다.", "2026-11-19").dateSource, "year-from-reference");
    assert.equal(d("오늘 오전 12시 15분", "2026-11-19").datetime, "2026-11-19T00:15:00+09:00");
  });
  it("refuses impossible or unanchored values", () => {
    assert.equal(d("2026년 2월 30일 연락했다.").datetime, null);
    assert.equal(d("오후 3시 연락했다.").datetime, null);
    assert.equal(d("어제 오후 15시 만났다.", "2026-11-19").datetime, null);
    assert.equal(d("어제 만났다.", "not-a-date").datetime, null);
  });
  it("resolves further relative wording against the user's date", () => {
    assert.ok(d("그저께 전화가 왔다", "2026-11-19").datetime!.startsWith("2026-11-17"));
    assert.ok(d("3일 전에 만났어요", "2026-11-19").datetime!.startsWith("2026-11-16"));
    assert.ok(d("지난달 28일에 보냈어요", "2026-11-19").datetime!.startsWith("2026-10-28"));
    assert.ok(d("작년 12월 31일이었어요", "2026-01-05").datetime!.startsWith("2025-12-31"));
    assert.equal(d("3일 전부터 연락이 없다", "2026-11-19").datetime, null);
  });
  it("does not take going somewhere and coming back for something already done", () => {
    for (const text of ["3월 10일까지 경찰서에 갔다 오라고 했어요", "3월 10일에 집에 왔다 가겠다고 했어요", "3월 10일에 병원에 갔다 올게요"])
      assert.ok(d(text, "2027-01-01").datetime!.startsWith("2027-03-10"), text);
    for (const text of ["3월 10일에 병원에 갔다고 했어요", "3월 10일에 병원에 갔어요"]) assert.ok(d(text, "2027-01-01").datetime!.startsWith("2026-03-10"), text);
  });
});

describe("participants", () => {
  const names = (text: string) => findMentions(text).map((m) => `${m.text}/${m.role}${m.ambiguous ? "*" : ""}`);
  it("finds names, aliases, roles and organisations by their particles", () => {
    assert.deepEqual(names("김민수는 이서연에게 5만원을 송금했다."), ["김민수/subject", "이서연/dative"]);
    assert.deepEqual(names("인물A는 인물B를 때리지 않았다고 말했다."), ["인물A/subject", "인물B/object"]);
    assert.deepEqual(names("한빛상사는 이서연을 해고했다."), ["한빛상사/subject", "이서연/object"]);
    assert.deepEqual(names("팀장이 저에게 소리를 질렀습니다."), ["팀장/subject*", "저/dative*"]);
  });
  it("handles the linking vowel, titles and possessives", () => {
    assert.deepEqual(names("지훈이가 서연이를 밀쳤다."), ["지훈/subject", "서연/object"]);
    assert.deepEqual(names("김 팀장이 박서준 대리에게 말했다."), ["김 팀장/subject*", "박서준 대리/dative"]);
    assert.deepEqual(names("지훈이 엄마가 학교에 전화했다."), ["지훈이 엄마/subject", "학교/locative*"]);
    assert.deepEqual(names("그 사람이 사진을 올렸어요."), ["그 사람/subject*"]);
  });
  it("does not mistake everyday nouns for people", () => {
    for (const text of ["문제가 생겼어요.", "날씨가 좋았다.", "연락이 없습니다.", "결과를 기다렸다.", "기분이 나아졌다.", "수정이 필요합니다.", "정강이를 걷어찼어요."])
      assert.deepEqual(names(text), [], text);
    assert.equal(looksLikeName("사원"), false);
    assert.equal(looksLikeName("이서연"), true);
  });
  it("reads names with 씨, 님, 군 or 양 written apart", () => {
    assert.deepEqual(names("김민수 씨가 이하은 씨한테 돈을 보냈다."), ["김민수/subject", "이하은/dative"]);
    assert.deepEqual(names("민수 님이 김지은 씨를 불렀다."), ["민수/subject", "김지은/object"]);
    assert.deepEqual(names("김 씨가 A 씨에게 전화했다."), ["김 씨/subject*", "A 씨/dative*"]);
    assert.deepEqual(names("이서준 군이 박하은 양을 불렀다."), ["이서준/subject", "박하은/object"]);
    // Seeds and amounts: 씨 and 양 after an ordinary word, or after 제 (my seeds).
    for (const text of ["국화 씨를 심었어요.", "수박 씨를 뱉었어요.", "소금 양을 줄였어요.", "강수 양이 많았어요.", "제 씨를 심었어요."])
      assert.deepEqual(names(text), [], text);
    // Seeds that are planted, and amounts or troops after a word that is not a listed name.
    assert.deepEqual(names("김민수가 도라지 씨를 심었어요."), ["김민수/subject"]);
    assert.deepEqual(names("이서연이 봉선화씨를 심었어요."), ["이서연/subject"]);
    assert.deepEqual(names("의사가 소화제 양을 늘렸어요."), ["의사/subject*"]);
    assert.deepEqual(names("UN 군이 마을에 들어왔어요."), []);
    assert.deepEqual(names("이서연이 하나 님께 기도했어요."), ["이서연/subject"]);
    // Only the object of a planting verb is a seed. Whoever plants or sprays is a person, and so is an
    // object when another verb comes first (불러서) or 심기 is a mood.
    assert.deepEqual(names("김민수 씨가 저한테 물을 뿌렸어요."), ["김민수/subject", "저/dative*"]);
    assert.deepEqual(names("김민수씨한테 박지훈이 물을 뿌렸어요."), ["김민수/dative", "박지훈/subject"]);
    assert.deepEqual(names("A 씨가 저한테 물을 뿌렸어요."), ["A 씨/subject*", "저/dative*"]);
    assert.deepEqual(names("김 씨가 고추를 심었어요."), ["김 씨/subject*"]);
    assert.deepEqual(names("박지훈이 이하율 씨를 불러서 꽃을 심었어요."), ["박지훈/subject", "이하율/object"]);
    assert.deepEqual(names("김민수가 이하율 씨를 심기 불편하게 했어요."), ["김민수/subject", "이하율/object"]);
    assert.deepEqual(names("김민수가 박 씨를 뿌렸어요."), ["김민수/subject"]);
    // With another object, that is what was sprayed: the 씨 is a person even before 뿌렸어요.
    assert.deepEqual(names("김민수가 김 씨를 향해 물을 뿌렸어요."), ["김민수/subject", "김 씨/object*"]);
    assert.deepEqual(names("김민수가 이하율 씨를 향해 물을 뿌렸어요."), ["김민수/subject", "이하율/object"]);
    assert.deepEqual(names("저는 도라지 씨를 밭에 심었어요."), ["저/subject*"]);
    // 심 is also a surname: 심은경 and 심자윤 are people, not forms of 심다.
    assert.deepEqual(names("김민수가 이하율 씨를 심은경 앞에서 때렸어요."), ["김민수/subject", "이하율/object"]);
    assert.deepEqual(names("김민수가 최씨를 심자윤과 함께 때렸어요."), ["김민수/subject", "최씨/object*", "심자윤/comitative"]);
    for (const text of ["저는 도라지 씨를 심은 밭을 팔았어요.", "저는 도라지 씨를 심고 물을 줬어요.", "저는 도라지 씨를 심어 놓았어요."])
      assert.deepEqual(names(text), ["저/subject*"], text);
    assert.deepEqual(featurize("김민수 씨가 저한테 물을 뿌렸어요."), featurize("김민수가 저한테 물을 뿌렸어요."));
    // A letter label keeps its title, like 김 씨.
    assert.deepEqual(names("A 양이 B 군을 불렀어요."), ["A 양/subject*", "B 군/object*"]);
    // The honorific is masked with the name, so the classifiers see the same sentence.
    assert.deepEqual(featurize("회사 주차장에서 김민수 씨가 저를 밀쳤어요."), featurize("회사 주차장에서 김민수가 저를 밀쳤어요."));
  });
  it("reads two-syllable surnames", () => {
    assert.deepEqual(names("남궁민이 황보람에게 문자를 보냈다."), ["남궁민/subject", "황보람/dative"]);
    assert.deepEqual(names("제갈윤 씨가 남궁 과장을 불렀다."), ["제갈윤/subject", "남궁 과장/object*"]);
    assert.equal(looksLikeName("독고준"), true);
    // 선우 is also a given name: before a role noun it names whose mother it is, like 민수 엄마.
    assert.deepEqual(names("선우 엄마가 저를 밀쳤어요."), ["선우 엄마/subject", "저/object*"]);
    assert.deepEqual(featurize("회사 주차장에서 남궁민이 저를 밀쳤어요."), featurize("회사 주차장에서 김민수가 저를 밀쳤어요."));
  });
  it("reads possessors, the speaker's people and contracted datives", () => {
    assert.deepEqual(names("김도현의 안경을 박지훈이 밟았다."), ["김도현/genitive", "박지훈/subject"]);
    assert.deepEqual(names("김민수가 제 우산을 부쉈다."), ["김민수/subject"]);
    assert.deepEqual(names("김민수가 저희 아이의 팔을 비틀었다."), ["김민수/subject", "저희 아이/genitive*"]);
    assert.deepEqual(names("김민수가 박지훈의 아이를 밀쳤다."), ["김민수/subject", "박지훈의 아이/object"]);
    assert.deepEqual(names("김민수가 제게 문자를 보냈다."), ["김민수/subject", "제/dative*"]);
    // 내게 before 하다 is 내다; 내 after an organisation means "within"; a subject after 의 stays a person.
    assert.deepEqual(names("억지로 밥값을 내게 했어요."), []);
    assert.deepEqual(names("회사 내 직원이 저를 때렸어요."), ["직원/subject*", "저/object*"]);
    assert.deepEqual(names("옆 반의 박하율이 저를 밀쳤어요."), ["박하율/subject", "저/object*"]);
    // A child called by name after 우리 is still a person; a shin is not.
    assert.deepEqual(names("김민수가 우리 하율이를 때렸어요."), ["김민수/subject", "하율/object"]);
    assert.deepEqual(names("김민수가 제 정강이를 걷어찼어요."), ["김민수/subject"]);
  });
  it("keeps names after 우리 or a group, and never reads an everyday thing as a person", () => {
    assert.deepEqual(names("김민수가 우리 시후를 때렸어요."), ["김민수/subject", "시후/object"]);
    assert.deepEqual(names("김민수가 저희 시후를 때렸어요."), ["김민수/subject", "시후/object"]);
    assert.deepEqual(names("김민수가 같은 반의 지오에게 돈을 뺏었어요."), ["김민수/subject", "지오/dative"]);
    assert.deepEqual(names("김민수가 저의 안경을 던졌어요."), ["김민수/subject", "저/genitive*"]);
    assert.deepEqual(names("김민수가 회의 일정을 바꿨어요."), ["김민수/subject"]);
    // Whoever owns it: 우리 or 저희, 남 or 누군가, a place, a person, or no one.
    for (const text of [
      "김민수가 우리 대문을 발로 찼어요.", "김민수가 저희 창문을 깼어요.", "김민수가 남의 우산을 가져갔어요.", "김민수가 누군가의 우산을 가져갔어요.",
      "김민수가 가게의 우산을 부쉈어요.", "김민수가 옆 사람의 안경을 밟았어요.", "김민수가 안경을 던졌어요.",
    ])
      assert.deepEqual(names(text), ["김민수/subject"], text);
    assert.deepEqual(names("김도현의 안경이 깨졌어요."), ["김도현/genitive"]);
    // A thing's name is no given name after a surname either (장우산, 전일정). Someone called
    // 김지하 is read with 씨 or 님, written apart or not, or once the user has confirmed the name.
    assert.deepEqual(names("김민수가 장우산을 휘둘렀어요."), ["김민수/subject"]);
    assert.deepEqual(names("김민수가 전일정을 취소했어요."), ["김민수/subject"]);
    assert.deepEqual(names("김지하가 저를 때렸어요."), ["저/object*"]);
    assert.deepEqual(names("김지하 씨가 저를 때렸어요."), ["김지하/subject", "저/object*"]);
    assert.deepEqual(names("김지하씨가 저를 때렸어요."), ["김지하/subject", "저/object*"]);
    assert.deepEqual(names("김보석 님이 저한테 전화했어요."), ["김보석/subject", "저/dative*"]);
    // So is a name whose given part was an everyday word all along (유리, 수정).
    assert.deepEqual(names("김유리 씨가 저를 때렸어요."), ["김유리/subject", "저/object*"]);
    assert.deepEqual(names("김수정 님이 저를 때렸어요."), ["김수정/subject", "저/object*"]);
    const confirmed = { knownNames: new Set(["김지하"]) };
    assert.deepEqual(findMentions("김지하가 저를 때렸어요.", undefined, confirmed).map((m) => m.text), ["김지하", "저"]);
  });
  it("reads family after an owner as one person, but not someone only next to the owner", () => {
    assert.deepEqual(names("김민수가 제 손자를 때렸어요."), ["김민수/subject", "제 손자/object*"]);
    assert.deepEqual(names("김민수가 제 아기에게 소리를 질렀어요."), ["김민수/subject", "제 아기/dative*"]);
    assert.deepEqual(names("김민수가 박지훈의 부인을 때렸어요."), ["김민수/subject", "박지훈의 부인/object"]);
    assert.deepEqual(names("김민수가 제 옆 사람에게 욕을 했어요."), ["김민수/subject"]);
    // 분 after an owner is anger, not a person.
    assert.deepEqual(names("김민수가 제 분을 못 이겨 저를 때렸어요."), ["김민수/subject", "저/object*"]);
  });
  it("reads 내 after a place or a period as 'within', and 제게 or 내게 as the speaker", () => {
    assert.deepEqual(names("김민수가 교실 내 사물함을 부쉈어요."), ["김민수/subject"]);
    assert.deepEqual(names("김민수가 일주일 내 돈을 갚겠다고 했어요."), ["김민수/subject"]);
    assert.deepEqual(names("김민수가 어제 내 가방을 던졌어."), ["김민수/subject"]);
    assert.deepEqual(names("김민수가 그 말을 제게 했어요."), ["김민수/subject", "제/dative*"]);
    assert.deepEqual(names("김민수가 제게 합의금을 요구했어요."), ["김민수/subject", "제/dative*"]);
    // 내게 before 하다, 되다 or 만들다 is 내다 (to pay), but not before 함부로, 함께 or 돼지.
    assert.deepEqual(names("박지훈이 벌금을 내게 됨."), ["박지훈/subject"]);
    assert.deepEqual(names("김민수가 내게 함부로 말했어요."), ["김민수/subject", "내/dative*"]);
    assert.deepEqual(names("김민수가 내게 돼지라고 했어요."), ["김민수/subject", "내/dative*"]);
    assert.deepEqual(names("김민수가 내게 문자를 보냈어."), ["김민수/subject", "내/dative*"]);
    assert.deepEqual(names("김민수가 내게 되게 심한 욕을 했어요."), ["김민수/subject", "내/dative*"]);
    // Right after something to pay, 내게 before any word that begins like 하다 or 되다 is 내다.
    for (const text of ["김민수가 벌금을 내게 돼버렸어요.", "김민수가 벌금을 내게 하겠다고 했어요.", "김민수가 위약금을 내게 되더라고요."])
      assert.deepEqual(names(text), ["김민수/subject"], text);
  });
  it("reads the everyday words of every age for the people around one", () => {
    for (const [text, who] of [
      ["쌤이 저를 때렸어요.", "쌤"], ["담임쌤이 저한테 욕했어요.", "담임쌤"], ["수학쌤이 저를 불렀어요.", "수학쌤"], ["학원 쌤이 저를 밀쳤어요.", "쌤"], ["걔네가 저를 놀렸어요.", "걔네"],
      ["일진이 제 돈을 뺏었어요.", "일진"], ["옆집 아저씨가 저를 밀쳤어요.", "아저씨"], ["동네 아줌마가 저한테 욕했어요.", "아줌마"], ["요양보호사가 저를 꼬집었어요.", "요양보호사"], ["간병인이 제 통장을 가져갔어요.", "간병인"],
    ] as const)
      assert.equal(inspectText(text).relations?.[0]?.actor, who, text);
    assert.deepEqual(findMentions("우리 쌤이 체육쌤한테 말했어요").map((m) => m.text), ["우리 쌤", "체육쌤"]);
  });
  it("accepts names the user confirmed", () => {
    const context = { knownNames: new Set(["꽃님"]) };
    assert.deepEqual(findMentions("꽃님이 말했다.", undefined, context).map((m) => m.text), ["꽃님"]);
    // A confirmed name before 씨 is a person, also as the object of a planting verb.
    assert.deepEqual(findMentions("박지훈이 꽃님 씨를 불러 꽃을 심었어요.", undefined, context).map((m) => m.text), ["박지훈", "꽃님"]);
  });
  it("suggests names to mask", () => {
    assert.deepEqual(suggestNames("김민수는 이서연에게 송금했다.\n팀장이 박서준 대리를 불렀다."), ["김민수", "이서연", "박서준"]);
    assert.deepEqual(suggestNames("남궁민 씨가 박지훈의 아이를 밀쳤다."), ["남궁민", "박지훈"]);
  });
});

describe("analysis", () => {
  it("reproduces the reviewed demo scenario", () => {
    const demo = json("../../../public/demo/scenario.json");
    const fields = ["candidateId", "actor", "target", "actorKind", "targetKind", "action", "polarity", "directed", "amount", "quote", "sourceSpan"];
    for (const file of demo.files) {
      const mine = inspectText(file.text, { referenceDate: file.date });
      assert.equal(mine.candidates.length, file.analysis.candidates.length);
      file.analysis.candidates.forEach((gold: Record<string, unknown>, i: number) => {
        const got = mine.candidates[i] as unknown as Record<string, unknown>;
        for (const key of ["quote", "sourceSpan", "datetime", "isApproximateTime", "dateSource", "approximateTimeText", "actor", "action"])
          assert.deepEqual(got[key], gold[key], `${file.name} candidate ${i} ${key}`);
      });
      file.analysis.relations.forEach((gold: Record<string, unknown>, i: number) => {
        const got = mine.relations![i] as unknown as Record<string, unknown>;
        for (const key of fields) assert.deepEqual(got[key], gold[key], `${file.name} relation ${i} ${key}`);
      });
    }
  });
  it("keeps every span verbatim and reads direction from wording", () => {
    const text = "인물A는 인물B에게 7만원을 송금했다. 인물A는 인물B를 때리지 않았다고 말했다. 인물B는 인물A에게서 5만 5천원을 받았다. 사원이 왔다.";
    const result = inspectText(text, { referenceDate: "2026-11-19" });
    for (const r of result.relations!) {
      assert.equal(text.slice(r.sourceSpan.start, r.sourceSpan.end), r.quote);
      assert.ok(r.quote.includes(r.actor) && r.quote.includes(r.action));
    }
    const [paid, denied, received] = result.relations!;
    assert.deepEqual([paid.actor, paid.target, paid.amount, paid.kind], ["인물A", "인물B", "7만원", "payment"]);
    assert.deepEqual([denied.polarity, denied.target], ["denied", "인물B"]);
    assert.deepEqual([received.actor, received.target, received.amount], ["인물A", "인물B", "5만 5천원"]);
    assert.equal(result.relations!.some((r) => r.amount === "사원"), false);
  });
  const relationOf = (text: string) =>
    inspectText(text, { referenceDate: "2026-12-02" }).relations!.map((r) => [r.actor, r.target, r.action, r.kind, r.directed]);
  it("finds the same relation for a name with 씨 or 님 written apart", () => {
    const [plain] = relationOf("회사 주차장에서 김민수가 저를 밀쳤어요.");
    assert.deepEqual(plain.slice(1), ["저", "밀쳤어요", "violence", true]);
    assert.deepEqual(relationOf("회사 주차장에서 김민수 씨가 저를 밀쳤어요."), [plain]);
    assert.deepEqual(relationOf("회사 주차장에서 이하은 씨가 저를 밀쳤어요."), [["이하은", ...plain.slice(1)]]);
    assert.deepEqual(relationOf("김민수 님이 저한테 전화했어요.").map((r) => r.slice(0, 3)), [["김민수", "저", "전화했어요"]]);
  });
  it("finds the same relation for a two-syllable surname", () => {
    const [plain] = relationOf("회사 주차장에서 김민수가 저를 밀쳤어요.");
    assert.deepEqual(relationOf("회사 주차장에서 남궁민이 저를 밀쳤어요."), [["남궁민", ...plain.slice(1)]]);
    assert.deepEqual(relationOf("회사 주차장에서 남궁민 씨가 저를 밀쳤어요."), [["남궁민", ...plain.slice(1)]]);
    assert.deepEqual(relationOf("선우진이 저를 때렸어요.").map((r) => r.slice(0, 2)), [["선우진", "저"]]);
    assert.deepEqual(relationOf("황보람 씨가 저한테 전화했어요.").map((r) => r.slice(0, 3)), [["황보람", "저", "전화했어요"]]);
    assert.deepEqual(relationOf("어제 제갈윤이 이하은 씨한테 돈을 보냈어요.").map((r) => r.slice(0, 2)), [["제갈윤", "이하은"]]);
  });
  const targets = (text: string) =>
    inspectText(text, { referenceDate: "2026-12-02" }).relations!.map((r) => {
      assert.ok(!r.target || r.quote.includes(r.target), text);
      return [r.actor, r.target, r.directed];
    });
  it("takes the speaker as the target when the act was done to the speaker's body or things", () => {
    // The target is the speaker as written (제, 저), since every span is verbatim.
    assert.deepEqual(targets("회사 주차장에서 김민수가 제 팔을 잡아당겼어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 머리를 때렸어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 가방을 던졌어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 저의 가방을 던졌어요."), [["김민수", "저", true]]);
    assert.deepEqual(targets("김민수가 제 차를 부숴 버리겠다고 했어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 차를 부숴 주겠다고 했어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 정강이를 걷어찼어요."), [["김민수", "제", true]]);
    // Money given back reaches its owner. Of several owners, the one whose thing took the act wins,
    // wherever it stands (김도현 only spoke, 박지훈's car was only ridden in).
    assert.deepEqual(targets("김민수가 제 돈을 돌려줬어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 김도현의 말을 듣고 제 가방을 던졌어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 가방을 던지고 김도현의 말을 따랐어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 휴대폰을 빼앗고 박지훈의 차를 타고 갔어요."), [["김민수", "제", true]]);
    // Kin after an owner is the person acted on.
    assert.deepEqual(targets("김민수가 제 손자를 때렸어요."), [["김민수", "제 손자", true]]);
    assert.deepEqual(targets("김민수가 제 왼쪽 팔을 비틀었어요."), [["김민수", "제", true]]);
    // A place word before the thing leaves open whose it is: the shop in front of my house is not
    // mine. So is the windscreen of my car (제 차 앞 유리), which is not read either.
    for (const text of [
      "김민수가 제 집 앞 가게를 부쉈어요.", "김민수가 제 왼쪽 앞 차를 들이받았어요.", "김민수가 제 앞 차를 들이받았어요.",
      "김민수가 제 차 앞 유리를 깼어요.",
    ])
      assert.deepEqual(targets(text), [["김민수", null, false]], text);
  });
  it("reads 내 after a span of time as 'within', and after a point in time as the speaker", () => {
    for (const text of ["김민수가 일주일 내 돈을 갚겠다고 했어요.", "김민수가 3일 내 돈을 갚겠다고 했어요.", "김민수가 한 달 내 돈을 갚겠다고 했어요."])
      assert.deepEqual(targets(text).map((r) => r[1]), [null], text);
    // Any count of a unit of time, written apart or together.
    for (const span of ["여섯 달", "한두 달", "다섯달", "두 해", "몇 개월", "3 개월", "수개월", "며칠", "반년", "삼 년", "2년", "30년", "이 주", "세 시간", "30초"])
      assert.deepEqual(targets(`김민수가 ${span} 내 가게를 비우라고 했어요.`).map((r) => r[1]), [null], span);
    // 이 달 and 이 해 are this month and this year, and 오는 5일 is a date.
    for (const text of [
      "김민수가 어제 내 가방을 던졌어.", "김민수가 이번 달 내 용돈을 뺏었어.", "김민수가 3시 10분 내 가방을 던졌어요.",
      "김민수가 3월 5일 내 가방을 던졌어요.", "김민수가 2024년 내 차를 긁었어요.", "김민수가 이 달 내 월급을 가져갔어요.",
      "김민수가 이 해 내 가게를 부쉈어요.", "김민수가 오는 5일 내 가게를 부수겠대요.",
    ])
      assert.deepEqual(targets(text), [["김민수", "내", true]], text);
    assert.deepEqual(targets("김민수가 지난달 내 동생을 때렸어요."), [["김민수", "내 동생", true]]);
  });
  it("takes the owner named with 의 as the target", () => {
    assert.deepEqual(targets("교실에서 이서준이 김도현의 안경을 바닥에 던졌어요."), [["이서준", "김도현", true]]);
    assert.deepEqual(targets("김민수가 박서연의 휴대폰을 빼앗았어요."), [["김민수", "박서연", true]]);
    assert.deepEqual(targets("김민수가 박서연의 새 휴대폰을 빼앗았어요."), [["김민수", "박서연", true]]);
    assert.deepEqual(targets("김민수가 저희 아이의 팔을 비틀었어요."), [["김민수", "저희 아이", true]]);
    assert.deepEqual(targets("김민수 씨가 이하은 씨의 노트북을 망가뜨렸어요."), [["김민수", "이하은", true]]);
    // 우리 and 저희 own a thing too; the thing is never the target.
    assert.deepEqual(targets("김민수가 우리 대문을 발로 찼어요."), [["김민수", "우리", true]]);
  });
  it("keeps participants and leaves other possessives alone", () => {
    // A participant in the dative or object still wins, and a genitive on the subject stays there.
    assert.deepEqual(targets("김민수가 저한테 제 휴대폰을 던졌어요."), [["김민수", "저", true]]);
    assert.deepEqual(targets("김민수의 동생이 저를 때렸어요."), [["김민수의 동생", "저", true]]);
    // Not the other party: one's own things, a hedge, a third person's bag, someone only next to the
    // owner, "within" (회사 내, 교실 내), ordinals, an organisation, and 제 inside a quote (김민수's own).
    for (const text of [
      "제가 제 차를 팔았어요.", "제 생각에 김민수가 돈을 가져간 것 같아요.", "김민수가 제 친구 가방을 던졌어요.",
      "김민수가 제 옆 사람에게 욕을 했어요.", "김민수가 회사 내 괴롭힘을 신고했어요.", "김민수가 교실 내 사물함을 부쉈어요.",
      "김민수가 제 3자에게 소리를 질렀어요.", "김민수가 제 2회 공연을 망쳤어요.", "김민수가 회사의 돈을 빼돌렸어요.",
      "김민수가 \"제 차를 빼 주세요\"라고 했어요.", "김민수가 ‘제 차를 빼 주세요’라고 했어요.",
      "김민수가 제 앞 차를 들이받았어요.", "김민수가 남의 우산을 가져갔어요.", "김민수가 가게의 우산을 부쉈어요.",
    ])
      assert.deepEqual(targets(text).map((r) => r[1]), [null], text);
    // A quote that holds a whole sentence: neither 김민수 nor 박지훈 acted on the speaker.
    const quoted = "김민수가 “참지 않겠습니다. 박지훈 씨가 제 차를 긁었잖아요”라고 했어요.";
    assert.deepEqual(targets(quoted).map((r) => r[1]), [null, null]);
    // An apostrophe is not a quote, and a quote closed earlier no longer hides 제.
    assert.deepEqual(targets("'24년 3월에 김민수가 제 팔을 잡았어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("‘24년에 김민수가 제 팔을 잡았어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("McDonald's 앞에서 김민수가 제 팔을 잡았어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("제가 \"그만하세요. 경찰 부를 거예요\"라고 했는데 김민수가 제 팔을 잡았어요.").at(-1), ["김민수", "제", true]);
    // Only a mark that is closed later in the paragraph opens a quote. A stray one (27", a quote
    // never closed) hides nothing, in its own sentence or after it.
    assert.deepEqual(targets("김민수가 27\" 모니터로 제 머리를 때렸어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 27\" 모니터를 샀어요. 다음 날 김민수가 제 머리를 때렸어요.").at(-1), ["김민수", "제", true]);
    assert.deepEqual(targets("김민수가 “그만하라고 했어요. 그 뒤 김민수가 제 팔을 잡았어요.").at(-1), ["김민수", "제", true]);
    // A quote that begins with a number is still a quote.
    assert.deepEqual(targets("김민수가 '10년 동안 제 돈을 관리했다'고 했어요."), [["김민수", null, false]]);
    // Known limit: with a real quote later in the paragraph, a stray mark before it reads as its
    // opening, and 제 in between is taken for the quoted speaker's.
    const stray = "김민수가 27\" 모니터를 샀어요. 다음 날 김민수가 제 머리를 때렸어요. 그 뒤 박지훈이 \"그만해\"라고 했어요.";
    assert.deepEqual(targets(stray)[1], ["김민수", null, false]);
  });
  it("follows money to whoever ends up with it", () => {
    // Paid into the speaker's account, or kept from the speaker: the speaker.
    assert.deepEqual(targets("김민수가 제 계좌로 돈을 보냈어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 통장에 돈을 입금했어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("사장이 제 월급을 안 줬어요."), [["사장", "제", true]]);
    for (const text of ["김민수가 제 돈을 줬어요.", "김민수가 제 돈을 빌려 줬어요.", "김민수가 제 돈을 다 줬어요.", "김민수가 제 돈을 송금했어요."])
      assert.deepEqual(targets(text), [["김민수", "제", true]], text);
    // The account it went to names who received it, and so does whoever it was handed to.
    assert.deepEqual(targets("김민수가 박지훈의 계좌로 제 돈을 보냈어요."), [["김민수", "박지훈", true]]);
    assert.deepEqual(targets("제가 김민수의 계좌로 돈을 보냈어요."), [["제", "김민수", true]]);
    assert.deepEqual(targets("김민수가 제 돈을 박지훈에게 줬어요."), [["김민수", "박지훈", true]]);
    for (const text of [
      "김민수가 다른 사람에게 제 돈을 줬어요.", "김민수가 제 돈을 다른 사람에게 넘겨 줬어요.", "김민수가 제 3자에게 돈을 넘겼어요.",
      "김민수가 다른 사람에게 제 돈을 빌려 줬어요.",
    ])
      assert.deepEqual(targets(text).map((r) => r[1]), [null], text);
    // A card paid; it is not where the money went.
    for (const text of ["김민수가 몰래 제 체크카드로 돈을 이체했어요.", "김민수가 제 카드로 돈을 보냈어요."])
      assert.deepEqual(targets(text).map((r) => r[1]), [null], text);
    // The owner whose thing took an act of the relation's kind comes before the account.
    assert.deepEqual(targets("김민수가 제 머리를 때리고 박지훈의 계좌로 돈을 보냈어요."), [["김민수", "제", true]]);
    // Received or borrowed from the speaker: the speaker handed it over, whatever the thing. With a
    // later act (넘겨받고 도망갔어요) the subject stays the actor.
    assert.deepEqual(targets("김민수가 제 돈을 넘겨받았어요."), [["제", "김민수", true]]);
    assert.deepEqual(targets("김민수가 제 돈을 송금 받았어요."), [["제", "김민수", true]]);
    assert.deepEqual(targets("김민수가 제 돈을 빌렸어요."), [["제", "김민수", true]]);
    assert.deepEqual(targets("김민수가 제 휴대폰을 넘겨받았어요."), [["제", "김민수", true]]);
    assert.deepEqual(targets("김민수가 제 돈을 넘겨받고 도망갔어요."), [["김민수", "제", true]]);
    // Not a transfer: 주다 as a helper verb (also with someone else in the dative), a transfer word
    // used as a noun, and a later clause.
    assert.deepEqual(targets("김민수가 제 머리를 줘팼어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 다른 사람에게 보란 듯이 제 머리를 줘팼어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 휴대폰을 이체 내역 때문에 빼앗았어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 휴대폰을 던지고 문자를 보냈어요."), [["김민수", "제", true]]);
  });
  it("turns an act noun around when the subject suffered it from its owner", () => {
    assert.deepEqual(targets("저는 김민수의 협박을 받았어요."), [["김민수", "저", true]]);
    assert.deepEqual(targets("제 아이가 김민수의 괴롭힘을 받았어요."), [["김민수", "제 아이", true]]);
    assert.deepEqual(targets("제가 김민수의 폭행을 당했어요."), [["김민수", "제", true]]);
    // Suffered in, still going on, denied, or followed by more of the same.
    for (const text of [
      "저는 김민수의 괴롭힘에 시달렸어요.", "저는 김민수의 욕을 먹었어요.", "저는 김민수의 폭언을 들어야 했어요.",
      "저는 김민수의 협박을 계속 받고 있어요.", "저는 김민수의 협박을 받은 적이 있어요.", "저는 김민수의 괴롭힘을 당해 왔어요.",
      "저는 김민수의 협박을 받지 않았어요.", "저는 김민수의 폭행을 당하지 않았어요.", "저는 김민수의 협박을 받고 폭행도 당했어요.",
    ])
      assert.deepEqual(targets(text), [["김민수", "저", true]], text);
    // The action then starts at the verb of suffering, not at its auxiliary.
    assert.equal(inspectText("저는 김민수의 협박을 계속 받고 있어요.").relations![0].action, "받고 있어요");
    // A thing got from its owner, too.
    assert.deepEqual(targets("저는 김민수의 전화를 받았어요."), [["김민수", "저", true]]);
    // No one is named when it is not told as a fact, or when the subject went on to do something
    // else: that act (송금했어요, 갔어요) is the subject's own.
    for (const text of [
      "저는 김민수의 폭행을 당할 뻔했어요.", "저는 김민수의 협박을 받을 수 있어요.", "저는 김민수의 폭행을 당할 수밖에 없었어요.",
      "저는 김민수의 폭언을 참지 못했어요.", "저는 김민수의 협박을 받고 300만 원을 송금했어요.", "저는 김민수의 폭행을 당하고 병원에 갔어요.",
      "저는 김민수의 협박을 받고 경찰에 신고했어요.",
    ])
      assert.deepEqual(targets(text), [["저", null, false]], text);
    // Nor when the subject did something else with the act: reported, saw, stopped, avoided, ignored
    // or helped it. The subject did nothing to its owner.
    for (const text of [
      "저는 김민수의 폭행을 경찰에 신고했어요.", "저는 김민수의 폭행을 목격했어요.", "저는 김민수의 폭행을 막았어요.",
      "저는 김민수의 폭행을 피했어요.", "저는 김민수의 협박을 무시했어요.", "저는 김민수의 협박을 거절했어요.",
      "저는 김민수의 폭언을 캡처했어요.", "저는 김민수의 폭행을 회사에 보고했어요.",
    ])
      assert.deepEqual(targets(text), [["저", null, false]], text);
    assert.deepEqual(targets("박지훈이 김민수의 폭행을 도왔어요."), [["박지훈", null, false]]);
    // A record of the act (협박 문자, 폭행 장면) is not the owner's thing acted on, whatever was done with it.
    for (const text of [
      "저는 김민수의 폭행 장면을 촬영했어요.", "저는 김민수의 폭언 녹음을 경찰에 냈어요.", "저는 김민수의 협박 문자를 지웠어요.",
      "저는 김민수의 협박 문자를 받았어요.",
    ])
      assert.deepEqual(targets(text), [["저", null, false]], text);
    // Hearsay is not turned around: what was heard about someone else, and 말 heard, as before.
    assert.deepEqual(targets("저는 박지훈이 김민수의 협박을 받았다는 이야기를 들었어요."), [["저", null, false]]);
    assert.deepEqual(targets("저는 김민수의 막말을 들었어요."), [["저", null, false]]);
  });
  it("turns a possessor around only for what the subject suffered from the owner", () => {
    // 당했, 맞았 and 맞고 elsewhere in the sentence, or inside 황당했, 담당했 and 부당했, do not say
    // that the owner did it: the subject still acted on the owner's thing.
    for (const text of [
      "김민수가 제 가방을 던져서 황당했어요.", "김민수가 제 사건을 담당했어요.", "김민수가 제 머리채를 잡아서 폭행을 당했어요.",
      "회사 주차장에서 김민수가 제 팔을 잡아당겨서 넘어졌고 그대로 당했어요.", "김민수가 제 돈을 빌려 가서 사기를 당했어요.",
      "김민수가 제 월급을 깎은 것은 부당했어요.", "김민수가 제 돈을 가져가서 사기당했어요.",
    ])
      assert.deepEqual(targets(text), [["김민수", "제", true]], text);
    assert.deepEqual(targets("박지훈이 저희 아이의 팔을 잡아당겨서 괴롭힘을 당했어요."), [["박지훈", "저희 아이", true]]);
    assert.deepEqual(targets("제가 김민수의 머리를 때렸다가 오히려 당했어요."), [["제", "김민수", true]]);
    // A thing the subject suffered (주먹을 맞았어요) was its owner's doing: the owner comes first
    // when it is told as a fact and nothing else follows.
    for (const text of [
      "저는 김민수의 주먹을 맞았어요.", "저는 김민수의 주먹을 얻어맞았어요.", "저는 김민수의 주먹을 맞은 적이 있어요.", "저는 김민수의 매를 맞았어요.",
    ])
      assert.deepEqual(targets(text), [["김민수", "저", true]], text);
    // Otherwise no one is named, rather than the subject as the one who did it.
    for (const text of [
      "저는 김민수의 주먹을 맞고 쓰러졌어요.", "저는 김민수의 주먹을 맞을 뻔했어요.", "저는 김민수의 사기를 당해서 돈을 잃었어요.",
      "저는 박지훈의 장난을 당하고 울었어요.",
    ])
      assert.deepEqual(targets(text), [["저", null, false]], text);
    // 맞은편 and 당해 연도 are not verbs of suffering.
    assert.deepEqual(targets("김민수가 제 가방을 맞은편 건물에 던졌어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 제 월급을 당해 연도에 깎았어요."), [["김민수", "제", true]]);
    // A thing written with 에게 may be who did it (개에게 물렸어요), so its owner is not read.
    assert.deepEqual(targets("저는 김민수의 개에게 물렸어요."), [["저", null, false]]);
    assert.deepEqual(targets("김민수가 제 강아지에게 돌을 던졌어요."), [["김민수", null, false]]);
  });
  it("names no one where the wording does not tell who did it", () => {
    // 맞다 and 당하다 with something else after them, or not told as a fact.
    for (const text of [
      "저는 김민수의 주먹을 맞아서 코뼈가 부러졌어요.", "저는 김민수의 주먹을 얻어맞아서 병원에 갔어요.", "저는 김민수의 주먹을 맞아 쓰러졌어요.",
      "저는 김민수의 매를 맞으며 자랐어요.", "저는 김민수의 사기를 당해 돈을 잃었어요.", "저는 김민수의 주먹을 맞을까 봐 무서웠어요.",
      "저는 김민수의 주먹을 맞는 게 무서웠어요.", "저는 김민수의 주먹을 맞았을 거예요.",
      // 맞다 that receives, a dream, 받아치다, and a clause about someone else.
      "저는 병원에서 김민수의 주사를 맞았어요.", "저는 김민수의 꿈을 꿨어요.", "저는 박지훈의 폭행을 당하는 악몽을 꿨어요.",
      "저는 김민수의 공격을 받아쳤어요.", "저는 박지훈의 돈을 받은 사람을 알아요.",
    ])
      assert.deepEqual(targets(text), [["저", null, false]], text);
    assert.deepEqual(targets("저희는 식당에서 김민수의 생일을 맞았어요."), [["저희", null, false]]);
    // Told as a fact through an auxiliary, the owner still did it.
    for (const text of ["저는 김민수의 주먹을 맞아 왔어요.", "저는 김민수의 사기를 당해버렸어요.", "저는 김민수의 주먹을 한 번도 맞지 않았어요."])
      assert.deepEqual(targets(text), [["김민수", "저", true]], text);
    // 대신 and words of time end the owner's noun phrase; 받다 on a car or a face may be ramming
    // it; a clause may describe the one who did it; a straight mark may close a curly quote.
    for (const text of [
      "박지훈이 제 대신 매를 맞았어요.", "박지훈이 제 퇴근 후 문을 잠갔어요.", "박지훈이 제 외출 중 창문을 깼어요.",
      "박지훈이 뒤에서 제 차를 받았어요.", "박지훈이 머리로 제 얼굴을 받았어요.", "박지훈이 제 욕을 하는 사람을 말렸어요.",
      "박지훈이 제 지갑을 훔친 도둑을 잡았어요.", '박지훈이 “제 차를 빼"라고 했어요.', "박지훈이 제 삼자를 데려왔어요.",
    ])
      assert.deepEqual(targets(text), [["박지훈", null, false]], text);
    assert.deepEqual(targets("한도윤이 저희 대신 욕을 먹었어요."), [["한도윤", null, false]]);
    // The subject's own act on the owner's thing stays.
    for (const text of [
      "박지훈이 제 허리를 받쳤어요.", "박지훈이 제 차를 들이받았어요.", "박지훈이 제 가방을 던진 뒤 도망갔어요.",
      "박지훈이 제 머리를 때린 적이 있어요.", "박지훈이 제 이름을 써서 계약을 체결했어요.",
    ])
      assert.deepEqual(targets(text), [["박지훈", "제", true]], text);
  });
  it("does not read 내 as the speaker after what one gives off or inside a group", () => {
    // 화를 내, 용기를 내: the verb 내다. A name after it stays a person.
    assert.deepEqual(targets("김민수가 화를 내 박시후를 울렸어요."), [["김민수", "박시후", true]]);
    assert.deepEqual(targets("저는 용기를 내 박시후에게 말했어요."), [["저", "박시후", true]]);
    assert.deepEqual(targets("김민수가 화를 내 컵을 던졌어요."), [["김민수", null, false]]);
    // Something paid is not given off: the account is the speaker's.
    assert.deepEqual(targets("김민수가 300만 원을 내 계좌로 보냈어."), [["김민수", "내", true]]);
    // Within a group or a week.
    assert.deepEqual(targets("김민수가 부대 내 박시후를 때렸어요."), [["김민수", "박시후", true]]);
    assert.deepEqual(targets("김민수가 이번 주 내 박시후를 해고하겠다고 했어요."), [["김민수", "박시후", true]]);
    assert.deepEqual(targets("김민수가 부대 내 물건을 훔쳤어요."), [["김민수", null, false]]);
    assert.deepEqual(targets("박지훈이 차 내 블랙박스를 떼어 갔어요."), [["박지훈", null, false]]);
    assert.deepEqual(targets("부대 내 선임이 저를 때렸어요."), [["선임", "저", true]]);
    // 내게 before 시키다 is 내다, 분 after a name's 의 is anger, and a masked surname keeps its label.
    assert.deepEqual(targets("김민수가 박지훈을 협박해서 돈을 내게 시켰어요."), [["김민수", "박지훈", true]]);
    assert.deepEqual(targets("김민수의 분이 풀릴 때까지 저는 맞았어요."), [["저", null, false]]);
    assert.deepEqual(targets("김 모 씨가 이 모 씨를 때렸어요."), [["김 모 씨", "이 모 씨", true]]);
  });
  it("takes whoever was talked about as the target of the talk", () => {
    assert.deepEqual(targets("김민수가 단톡방에서 제 욕을 했어요."), [["김민수", "제", true]]);
    assert.deepEqual(targets("김민수가 박지훈의 험담을 했어요."), [["김민수", "박지훈", true]]);
    assert.deepEqual(targets("김민수가 제 뒷담화를 하고 다녔어요."), [["김민수", "제", true]]);
    // 험담 heard does not say whether it was the owner's or about the owner, and leading the
    // bullying of someone is not talk.
    assert.deepEqual(targets("저는 김민수의 험담을 들었어요."), [["저", null, false]]);
    assert.deepEqual(targets("김민수가 반에서 제 아이의 왕따를 주도했어요."), [["김민수", null, false]]);
  });
  it("keeps the direction of targets written with 에게, 한테 or 를 as it was", () => {
    // The rules for possessors touch no other target: whoever handed it over comes first only for
    // money and passive wording, as before.
    assert.deepEqual(targets("김민수가 저에게 칼을 들었어요."), [["김민수", "저", true]]);
    assert.deepEqual(targets("저는 김민수에게 맞았어요."), [["김민수", "저", true]]);
    assert.deepEqual(targets("저는 김민수에게 돈을 받았어요."), [["김민수", "저", true]]);
    assert.deepEqual(targets("저는 김민수에게 50만 원을 받았고 나머지는 못 받았어요."), [["김민수", "저", true]]);
    assert.deepEqual(targets("저는 사장 김민수에게 월급은 받았는데 퇴직금은 못 받았어요."), [["김민수", "저", true]]);
    assert.deepEqual(targets("김민수가 저한테 돈을 빌렸어요."), [["저", "김민수", true]]);
    for (const text of [
      "저는 김민수한테서 벗어나려고 상담을 받았어요.", "저는 김민수에게서 도망쳐서 경찰의 도움을 받았어요.",
      "저는 김민수에게서 받은 돈을 돌려줬어요.",
    ])
      assert.deepEqual(targets(text), [["저", "김민수", true]], text);
    // A noun that only ends like a verb (놀이터서, 엘리베이터서) is neither the action nor a turning point.
    assert.deepEqual(relationOf("김민수가 저한테 놀이터서 돈을 빌렸어요.").map((r) => r.slice(0, 3)), [["저", "김민수", "빌렸어요"]]);
    assert.deepEqual(relationOf("김민수가 저를 엘리베이터서 때렸어요.").map((r) => r.slice(0, 3)), [["김민수", "저", "때렸어요"]]);
    // Hearsay names who told it, and no target.
    assert.deepEqual(targets("저는 김민수에게서 이야기를 들었어요."), [["저", null, false]]);
  });
  it("leaves a contract undirected, also with its owner", () => {
    assert.deepEqual(targets("김민수가 제 집 전세 계약을 맺었어요."), [["김민수", "제", false]]);
    assert.deepEqual(targets("김민수가 저와 전세 계약을 맺었어요."), [["김민수", "저", false]]);
    // Another thing of theirs used for the contract is not a contract with them.
    assert.deepEqual(targets("김민수가 제 집을 담보로 계약을 맺었어요."), [["김민수", "제", true]]);
  });
  it("marks hearsay, plans and uncertainty", () => {
    const result = inspectText("한수빈은 이서연이 돈을 돌려줬다는 이야기를 들었다. 이서연은 김민수에게 내일 자료를 보내겠다고 말했다.");
    assert.equal(result.relations![0].polarity, "uncertain");
    assert.equal(result.relations![0].target, null);
    assert.equal(result.relations![1].polarity, "planned");
    // 말 heard is hearsay also when written without a space before it.
    const [heard] = inspectText("김민수가 박지훈을 때렸다는말을 들었어요.").relations!;
    assert.deepEqual([heard.polarity, heard.target], ["uncertain", null]);
  });
  it("does not read a quoted question, being at a loss or a stranger as a doubt or a plan", () => {
    const polarity = (text: string) => inspectText(text).relations?.[0]?.polarity;
    for (const text of [
      `김민수가 저한테 "너 죽을래?"라고 했어요.`, `김민수가 저한테 '왜 신고했어?'라고 소리쳤어요.`,
      "김민수가 저를 때렸는데 어떻게 해야 할지 모르겠어요.", "김민수가 저를 협박했는데 누구한테 말해야 할지 모르겠어요.",
      "모르는 아저씨가 저를 따라왔어요.", "모르는 번호로 김민수가 저한테 전화했어요.",
    ])
      assert.equal(polarity(text), "reported", text);
    for (const text of ["김민수가 저를 때렸는지 모르는데 다쳤어요.", "김민수가 저를 때린 것 같아요.", "김민수가 저를 때렸나요?", "제가 모르는 사이에 김민수가 제 사진을 올렸어요."])
      assert.notEqual(polarity(text), "reported", text);
  });
  it("links transcript sentences to audio segments", () => {
    const segments = [{ start: 0, end: 4.2, text: "김민수는 이서연에게 전화했다." }, { start: 4.2, end: 9, text: "이서연은 받지 않았다." }];
    const text = segments.map((s) => s.text).join(" ");
    const result = inspectText(text, { segments });
    assert.deepEqual(result.candidates[1].audioRange, { start: 4.2, end: 9, approximate: true });
  });
});

describe("softmax", () => {
  it("learns a separable problem and survives serialisation", () => {
    const rows = [
      ["돈을 보냈다", "money"], ["계좌로 입금했다", "money"], ["현금을 줬다", "money"],
      ["전화했다", "talk"], ["문자를 남겼다", "talk"], ["이야기를 나눴다", "talk"],
    ];
    const examples = rows.map(([text, label]) => ({ vector: vectorize([...text].map((c) => [c, 1] as [string, number]), 4096), label }));
    const { model, trace } = trainSoftmax(examples, { dimension: 4096, epochs: 40 });
    assert.ok(trace.at(-1)!.loss < trace[0].loss);
    const restored = deserialize(JSON.parse(JSON.stringify(serialize(model))));
    for (const example of examples) {
      const p = predict(restored, example.vector);
      assert.equal(restored.labels[p.indexOf(Math.max(...p))], example.label);
    }
  });
  it("is deterministic", () => {
    assert.deepEqual(featurize("김민수는 이서연에게 5만원을 송금했다."), featurize("김민수는 이서연에게 5만원을 송금했다."));
  });
  it("holds its measured accuracy on the held-out splits", () => {
    const relation = json("../../../ai/data/relation-supervision.json").filter((r: { split: string }) => r.split === "test");
    const right = relation.filter((r: { text: string; label: string }) => classifyRelation(r.text)[0].label === r.label).length;
    assert.ok(right / relation.length >= 0.95, `relation ${right}/${relation.length}`);
    const intents = json("../../../ai/data/interview-intents.json").test as Record<string, string[]>;
    const pairs = Object.entries(intents).flatMap(([label, texts]) => texts.map((text) => [label, text]));
    const correct = pairs.filter(([label, text]) => classifyIntent(text)[0].label === label).length;
    assert.ok(correct / pairs.length >= 0.85, `intent ${correct}/${pairs.length}`);
    const report = json("../../../ai/training/engine-run.json");
    assert.deepEqual(report.runs.map((run: { name: string }) => run.name), ["event", "relation", "intent", "reply"]);
    // The report is what the documentation quotes; it must describe the shipped weights.
    for (const run of report.runs) {
      assert.ok(run.crossValidation.folds === 5 && run.crossValidation.tried.length >= 6, run.name);
      assert.ok(run.calibration.errorAfter <= run.calibration.errorBefore, run.name);
    }
  });
});

describe("relation kind when a workplace or school is only the backdrop", () => {
  // The relationship map colours a line by the kind of the relation inspectText returns.
  const relationOf = (text: string) => {
    const relations = inspectText(text, { referenceDate: "2026-12-02" }).relations!;
    assert.equal(relations.length, 1, text);
    return relations[0];
  };
  // The sentences below are synthetic, and none equals an evaluation-only sentence once names are masked.
  // The reported sentence is the user's own; backdrop-eval.json holds variants of its scene. Each of the
  // others was checked not to share its place and act, its act and body part, its threat or its kind of
  // money with an evaluation-only sentence. The other tests run the classifier on no evaluation sentence;
  // the last test classifies every sentence of backdrop-eval.json but asserts only the overall accuracy,
  // never the label of one sentence.
  it("reads violence set at a workplace or school as violence", () => {
    const pushed = relationOf("회사 주차장에서 김민수가 저를 밀쳤어요.");
    assert.deepEqual([pushed.actor, pushed.target, pushed.action, pushed.kind], ["김민수", "저", "밀쳤어요", "violence"]);
    for (const text of [
      "직장 상사인 김민수가 저를 때렸습니다.",
      "회사 계단에서 김민수가 제 팔을 할퀴었어요.",
      "사무실 복도에서 김민수가 제 발등을 일부러 밟았어요.",
      "학교 도서관에서 박지훈이 제 옆구리를 꼬집었어요.",
    ])
      assert.equal(relationOf(text).kind, "violence", text);
  });
  it("reads threats made at a workplace or school as threats", () => {
    // A threat after a bare 회사에서 worded without a threat word of the lexicon (협박, 위협, 죽이 …) is
    // still read as work: "회사에서 박지훈이 제 책상을 엎어 버리겠다고 했어요." reads work 0.644, the same
    // threat at 사무실 reads threat. See 남은 오류 in ai/training/README.md.
    for (const text of [
      "회사 주차장에서 박지훈이 제 차를 긁어 놓겠다고 협박했어요.",
      "사무실에서 김민수가 제 책상을 엎어 버리겠다고 했어요.",
      "학교 앞에서 박지훈이 방과 후에 저를 손봐 주겠다고 했어요.",
    ])
      assert.equal(relationOf(text).kind, "threat", text);
  });
  it("reads money and messages exchanged at a workplace by the act, not the place", () => {
    assert.equal(relationOf("회사 탕비실에서 김민수가 저한테 밀린 월세 27만원을 갚았어요.").kind, "payment");
    assert.equal(relationOf("회사 회의실에서 김민수가 저한테 영상통화를 걸어 왔어요.").kind, "communication");
  });
  it("still reads a contract or a job at the same places as work", () => {
    const contract = relationOf("김민수와 저는 학교에서 방과후 강사 계약을 맺었어요.");
    assert.deepEqual([contract.actor, contract.target, contract.kind], ["저", "김민수", "work"]);
    for (const text of [
      "김민수가 저를 세무사 사무실 경리로 채용했어요.",
      "김민수 팀장과 저는 회사에서 같은 프로젝트를 맡고 있어요.",
      "김민수 사장님이 저를 가게 주방 보조로 고용했어요.",
      "김민수 사장님이 저를 가게 매니저로 승진시켰어요.",
    ])
      assert.equal(relationOf(text).kind, "work", text);
  });
  it("does not read an ordinary meeting at work as violence or a threat", () => {
    for (const text of ["회사 휴게실에서 김민수랑 제가 같이 점심을 먹었어요.", "김민수가 회사 앞에서 저를 집까지 차로 데려다줬어요."])
      assert.ok(!["violence", "threat"].includes(relationOf(text).kind), text);
  });
  it("holds its accuracy on the fixed backdrop sentences it was not trained on", () => {
    const evaluation = json("../../../ai/data/backdrop-eval.json").relation as Record<string, string[]>;
    const held = Object.entries(evaluation).flatMap(([label, texts]) => texts.map((text) => [label, text]));
    // Only the total is reported: the sentences that miss are not looked at one by one.
    const right = held.filter(([label, text]) => classifyRelation(text)[0].label === label).length;
    assert.ok(right / held.length >= 0.93, `backdrop ${right}/${held.length}`);
    const backdrop = Object.values(json("../../../ai/data/backdrop-supervision.json").relation as Record<string, string[]>).flat();
    const supervision = json("../../../ai/data/relation-supervision.json") as Array<{ text: string; split: string }>;
    const trained = new Set([
      ...backdrop,
      ...Object.values(json("../../../ai/data/chat-supervision.json").relation as Record<string, string[]>).flat(),
      ...supervision.map((r) => r.text),
    ]);
    for (const [, text] of held) assert.ok(!trained.has(text), text);
    // Nor may a backdrop training sentence be one of the held-out test sentences of relation-supervision.json.
    const test = new Set(supervision.filter((r) => r.split === "test").map((r) => r.text));
    for (const text of backdrop) assert.ok(!test.has(text), text);
  });
});

describe("retrieval and summarisation", () => {
  it("ranks the matching document first", () => {
    const index = buildIndex(["보증금을 돌려받지 못했다", "단체방에 사진을 올렸다", "회의실에서 소리를 질렀다"], (d) => d);
    const hits = searchIndex(index, "보증금 반환");
    assert.equal(hits[0].document, "보증금을 돌려받지 못했다");
    assert.ok(hits[0].coverage > 0 && hits[0].coverage <= 1);
    assert.deepEqual(searchIndex(index, "우주선"), []);
  });
  it("selects central sentences in their original order", () => {
    const text = "김민수는 이서연에게 돈을 빌려줬다. 이서연은 김민수에게 돈을 갚겠다고 약속했다. 오늘 점심은 국수였다. 김민수는 이서연이 돈을 갚지 않았다고 말했다.";
    const picked = summarize(text, 2).map((s) => s.text);
    assert.equal(picked.length, 2);
    assert.ok(!picked.includes("오늘 점심은 국수였다."));
    const scores = rankSentences(["보증금 반환 약속", "보증금 반환 요청", "점심 국수 메뉴"]);
    assert.ok(scores[0] > scores[2]);
  });
  it("finds curated statutes for an issue and never returns a conclusion", async () => {
    const hits = await searchLegal("김민수는 이서연에게 5만원을 송금했다. 갚겠다고 했지만 돌려주지 않았다.");
    assert.ok(hits.some((h) => h.citation.startsWith("형법 제347조")));
    assert.ok(hits.every((h) => /아님/.test(h.description)));
    const review = reviewLegal("김민수가 이서연에게 5만원을 송금했다.");
    assert.equal(review.issues[0].checks[0].status, "mentioned");
    assert.equal(review.issues[0].checks[1].status, "missing");
    assert.equal(reviewLegal("도서관에서 공부했다.").issues.length, 0);
    assert.equal(isLegalQuestion("방법을 알려 주세요"), false);
    const reply = await legalAnswer("이 송금만으로 사기죄가 확정되나요?", "인물A는 인물B에게 7만원을 송금했다.");
    assert.equal(reply.method, "legal-checklist");
    assert.ok(reply.answer.includes("단정할 수 없습니다"));
  });
  it("indexes the articles themselves, not only their supplementary provisions", async () => {
    const corpus = await loadLegalCorpus();
    // Statutes saved one article per line carry their opening article, and say which entries are supplementary.
    for (const law of ["근로기준법", "근로자퇴직급여보장법", "스토킹범죄의처벌등에관한법률", "정보통신망이용촉진및정보보호등에관한법률", "통신비밀보호법", "성폭력범죄의처벌등에관한특례법"]) {
      const entries = corpus.filter((entry) => entry.title === law);
      assert.ok(entries.some((entry) => entry.part === "main" && entry.citation.startsWith(`${law} 제1조(목적)`)), law);
      assert.ok(entries.filter((entry) => entry.part === "main").length >= 20, law);
      assert.ok(entries.every((entry) => (entry.part === "supplementary") === entry.citation.startsWith(`${law} 부칙`)), law);
    }
    // Each article the checklist names is found as that article.
    const cited = (text: string) => reviewLegal(text, corpus).issues.flatMap((issue) => issue.references.map((reference) => reference.citation));
    const work = cited("회사에서 석 달째 임금을 받지 못했다.");
    assert.ok(work.some((citation) => citation.startsWith("근로기준법 제43조(임금 지급)")), work.join(" / "));
    assert.ok(work.some((citation) => citation.startsWith("근로기준법 제76조의2(직장 내 괴롭힘의 금지)")), work.join(" / "));
    const stalking = cited("헤어진 뒤에도 원치 않는 방문과 반복되는 연락이 이어졌다. 스토킹 같다.");
    assert.ok(stalking.some((citation) => citation.startsWith("스토킹범죄의처벌등에관한법률 제2조(정의)")), stalking.join(" / "));
    assert.ok(stalking.some((citation) => citation.startsWith("스토킹범죄의처벌등에관한법률 제18조(")), stalking.join(" / "));
    assert.ok(cited("통화를 녹음해 두었다.").some((citation) => citation.startsWith("통신비밀보호법 제3조(")));
    assert.ok(cited("단체방에 허위 사실을 유포해 명예훼손을 당했다.").some((citation) => citation.startsWith("정보통신망이용촉진및정보보호등에관한법률 제70조(")));
    assert.ok(cited("임금을 받지 못했고 스토킹과 녹음, 명예훼손 문제도 있다.").every((citation) => !citation.includes("부칙")));
    // And search returns the article for an everyday description of the issue.
    const harassment = await searchLegal("팀장이 회의 때마다 폭언을 하고 업무에서 배제한다. 직장 내 괴롭힘 같다.");
    assert.ok(harassment.some((hit) => hit.citation.startsWith("근로기준법 제76조의2")), harassment.map((hit) => hit.citation).join(" / "));
    const followed = await searchLegal("헤어진 사람이 계속 전화하고 집 앞에서 기다린다. 스토킹 같다.");
    assert.ok(followed.some((hit) => hit.citation.startsWith("스토킹범죄의처벌등에관한법률 제2조(정의)")), followed.map((hit) => hit.citation).join(" / "));
  });
});

describe("grounded answers", () => {
  const documents = [{
    id: "a", name: "메모", date: "2026-11-19",
    text: "2026년 11월 18일 오후 3시 20분 인물A는 인물B에게 7만원을 송금했다. 인물A는 인물B를 때리지 않았다고 말했다.",
  }];
  it("answers from the record and quotes it", () => {
    const reply = answerQuestion("인물A가 보낸 금액이 얼마였나요?", documents);
    assert.equal(reply.method, "extractive");
    assert.ok(reply.answer.includes("7만원"));
    assert.equal(reply.evidenceQuotes[0].text, "2026년 11월 18일 오후 3시 20분 인물A는 인물B에게 7만원을 송금했다.");
    assert.ok(documents[0].text.includes(reply.evidenceQuotes[0].text));
  });
  it("orders a summary by time and labels denials", () => {
    const reply = answerQuestion("지금까지의 일을 정리해 주세요", documents);
    assert.equal(reply.method, "timeline");
    assert.ok(reply.answer.includes("부인하는 진술"));
  });
  it("says so when the record has no answer", () => {
    assert.equal(answerQuestion("점심 메뉴가 뭐였나요?", documents).method, "no-evidence");
    assert.equal(answerQuestion("무엇이든", []).method, "no-evidence");
  });
  it("types questions and agrees particles", () => {
    assert.equal(questionKind("얼마를 보냈죠?"), "amount");
    assert.equal(questionKind("제가 더 확인할 부분이 있을까요?"), "gaps");
    assert.equal(questionKind("무슨 일이 있었나요?"), "summary");
    assert.equal(particle("이서연", "이/가"), "이");
    assert.equal(particle("김민수", "이/가"), "가");
    assert.equal(particle("인물A", "은/는"), "는");
  });
  it("builds a brief from confirmed records only", () => {
    const analysed = documents.map((d) => ({ ...d, analysis: inspectText(d.text, { referenceDate: d.date }) }));
    const brief = caseBrief({
      title: "합성 사건",
      events: [{ quote: analysed[0].analysis.candidates[0].quote, datetime: analysed[0].analysis.candidates[0].datetime, approximate: false }],
      documents: analysed,
    });
    assert.equal(brief.timeline.length, 1);
    assert.deepEqual(brief.people.map((p) => p.name), ["인물A", "인물B"]);
    assert.ok(brief.gaps.some((g) => g.startsWith("서로 다른 진술")));
  });
});

describe("dialogue", () => {
  it("classifies turns", () => {
    assert.equal(detectIntent("어제 그 사람에게 돈을 보냈어요"), "진술");
    assert.equal(detectIntent("누가 송금했죠?"), "질문");
    assert.equal(detectIntent("아니요, 사실은 5만 원이었어요"), "정정");
  });
  it("asks one new thing and never repeats a covered topic", async () => {
    const first = await interviewTurn({ message: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요", referenceDate: "2026-11-29" });
    assert.equal(first.intent, "진술");
    assert.equal(first.inspection.candidates[0].datetime, "2026-11-18T00:00:00+09:00");
    assert.ok(first.topic && first.topic !== "시점");
    const second = await interviewTurn({
      message: "그 뒤로 연락이 없었어요", referenceDate: "2026-11-29",
      history: [{ text: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요", reply: first.answer }],
      covered: ["시점", first.topic!],
    });
    assert.ok(second.topic !== first.topic && second.topic !== "시점");
    const options = followUpOptions(first.inspection, ["시점", "인물 관계", "장소", "알게 된 경위", "자료", "이후 변화", "상담 목표"], "");
    assert.deepEqual(options, []);
    // What the statement tells of its time is not asked for; a year alone leaves it open.
    const open = (text: string) => followUpOptions(inspectText(text, { referenceDate: "2026-11-29" }), [], text).includes("시점");
    for (const text of ["작년 여름에 인물A가 저를 밀쳤어요", "두 달 전에 인물A가 저를 밀쳤어요", "어제 인물A가 저를 밀쳤어요"]) assert.ok(!open(text), text);
    for (const text of ["작년에 인물A가 저를 밀쳤어요", "인물A가 저를 밀쳤어요"]) assert.ok(open(text), text);
  });
  it("answers a question from earlier turns without filing it", async () => {
    const reply = await interviewTurn({
      message: "제가 말한 금액이 얼마였나요?", referenceDate: "2026-11-29",
      history: [{ text: "11월 18일에 인물A가 인물B에게 7만 원을 보냈어요" }],
    });
    assert.equal(reply.intent, "질문");
    assert.ok(reply.answer.includes("7만 원"));
    assert.equal(reply.inspection.candidates.length, 0);
  });
  it("respects a wish to stop and never judges liability", async () => {
    const pause = await interviewTurn({ message: "잘 모르겠어요", referenceDate: "2026-11-29" });
    assert.equal(pause.inspection.candidates.length, 0);
    assert.ok(pause.answer.startsWith("괜찮아요"));
    const legal = await interviewTurn({ message: "이 송금만으로 사기죄가 되나요?", referenceDate: "2026-11-29", history: [{ text: "인물A가 인물B에게 7만 원을 보냈어요" }] });
    assert.ok(legal.answer.includes("단정할 수 없습니다"));
  });
  it("restores structure from the reviewed context text", () => {
    const parsed = parseInterviewContext("다시 묻지 않을 항목: 시점, 장소\n\n이 장면에서 확인한 원문: 인물A가 보냈다\n\n참고 자료 발췌\n계약서 내용\n\n사용자: 처음 말\n도우미 초안: 답변");
    assert.deepEqual(parsed.covered, ["시점", "장소"]);
    assert.deepEqual(parsed.confirmed, ["인물A가 보냈다"]);
    assert.equal(parsed.source?.text, "계약서 내용");
    assert.deepEqual(parsed.history, [{ text: "처음 말", reply: "답변" }]);
  });
});

describe("grounding guard", () => {
  const sources = ["2026년 11월 18일 오후 3시 20분 인물A는 인물B에게 7만원을 송금했다."];
  it("reads Korean amounts", () => {
    assert.equal(parseWon("7만원"), 70000);
    assert.equal(parseWon("5만 5천원"), 55000);
    assert.equal(parseWon("삼십만 원"), 300000);
    assert.equal(parseWon("1억 2천만원"), 120000000);
    assert.equal(parseWon("70,000원"), 70000);
    assert.deepEqual([...amountsIn("사원이 7만 원을 냈다").keys()], [70000]);
  });
  it("accepts a faithful reply in different notation", () => {
    const report = verifyGrounding("인물A가 인물B에게 70,000원을 보냈어요. ‘인물A는 인물B에게 7만원을 송금했다’고 적혀 있어요.", sources);
    assert.equal(report.grounded, true);
  });
  it("reports invented quotes, amounts, dates and people", () => {
    const report = verifyGrounding("인물A가 인물C에게 70만원을 11월 20일에 보냈어요. “인물A는 돈을 빼앗았다”고 해요.", sources);
    assert.deepEqual(report.issues.map((i) => i.type).sort(), ["amount", "date", "name", "quote"]);
    assert.ok(report.score < 0.5);
  });
  it("removes legal conclusions but keeps hedged statements", () => {
    const guarded = guardAnswer("인물A가 7만원을 보냈어요. 이는 사기죄에 해당합니다.", sources);
    assert.ok(!guarded.answer.includes("해당합니다"));
    assert.equal(guarded.verification.removedLegalConclusions, 1);
    const hedged = guardAnswer("사기죄에 해당하는지는 이 기록만으로 판단할 수 없습니다.", sources);
    assert.equal(hedged.verification.removedLegalConclusions, 0);
  });
});

describe("server-sent events", () => {
  it("parses events split at arbitrary positions", () => {
    const wire = encodeEvent("delta", { text: "안녕" }) + encodeEvent("result", "두 줄\n입니다") + ": comment\n\n";
    for (const size of [1, 2, 3, 7, wire.length]) {
      const events: Array<{ event: string; data: string }> = [];
      const parser = createEventParser((e) => events.push(e));
      for (let i = 0; i < wire.length; i += size) parser.push(wire.slice(i, i + size));
      parser.end();
      assert.deepEqual(events, [{ event: "delta", data: '{"text":"안녕"}' }, { event: "result", data: "두 줄\n입니다" }], "chunk " + size);
    }
  });
  it("accepts CRLF line endings", () => {
    const events: Array<{ event: string; data: string }> = [];
    const parser = createEventParser((e) => events.push(e));
    parser.push("event: a\r\ndata: 1\r");
    parser.push("\n\r\n");
    parser.end();
    assert.deepEqual(events, [{ event: "a", data: "1" }]);
  });
});
