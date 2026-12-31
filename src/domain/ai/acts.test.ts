import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formOf, framesOf, participantsOf } from "./acts";
import { inspectText } from "./inspect";
import { isDenial, relationLabel, relationPeople } from "./labels";
import { findMentions } from "./mentions";
import { sixW } from "./sixw";
import { tokenize } from "./text";

/** The acts of one sentence, each by the words of its predicate. */
const acts = (sentence: string) => {
  const tokens = tokenize(sentence);
  return framesOf(tokens, participantsOf(tokens, findMentions(sentence, tokens))).filter((frame) => !frame.aside).map((frame) => frame.words.join(" "));
};
const read = (text: string, own = true) => inspectText(text, { referenceDate: "2026-12-20", own });
const relations = (text: string, own = true) => read(text, own).relations;
/** Who to whom, in which words, and how it is told. */
const told = (text: string, own = true) => relations(text, own).map((r) => [relationPeople(r), relationLabel(r), r.polarity]);

describe("the acts a sentence tells", () => {
  it("parts a sentence into its clauses", () => {
    assert.deepEqual(acts("김민수가 저를 밀쳤고 이서연은 제 가방을 던졌어요."), ["밀쳤고", "던졌어요"]);
    assert.deepEqual(acts("언니한테 전화했지만 안 받았어요."), ["전화했지만", "안 받았어요"]);
    assert.deepEqual(acts("사장님이 문을 걸어 잠갔어요."), ["걸어 잠갔어요"]);
  });

  it("keeps a verb and the word that denies it together, whatever noun the verb is written like", () => {
    assert.deepEqual(acts("사장님이 월급을 주지 않았어요."), ["주지 않았어요"]);
    assert.deepEqual(acts("저는 그 집에 가지도 못했어요."), ["가지도 못했어요"]);
    assert.deepEqual(acts("남편이 때리지만 않으면 저는 참을 수 있어요.")[0], "때리지만 않으면");
    // What is said holds its own condition.
    assert.deepEqual(acts("저는 때리지만 않으면 참겠다고 했어요."), ["참겠다고 했어요"]);
    assert.deepEqual(acts("언니가 돈을 내지 말라고 했어요."), ["내지 말라고 했어요"]);
  });

  it("does not take a noun and its particle for a verb", () => {
    assert.deepEqual(acts("김민수가 제 사진도 올렸어요."), ["올렸어요"]);
    assert.deepEqual(acts("보일러가 어제 멈췄어요."), ["멈췄어요"]);
    assert.deepEqual(acts("사물함도 이서연이 뒤졌어요."), ["뒤졌어요"]);
    assert.deepEqual(acts("아버지 말고 엄마가 때렸어요."), ["때렸어요"]);
  });

  it("reads a quotation and who says it as one act", () => {
    assert.deepEqual(acts("이서연이 다음 주에 갚겠다고 했어요."), ["갚겠다고 했어요"]);
    assert.deepEqual(acts("김민수가 제 욕을 하고 다녔다고 하더라고요."), ["하고 다녔다고 하더라고요"]);
  });
});

describe("who did what to whom", () => {
  it("reads each act of a sentence with its own people", () => {
    assert.deepEqual(told("김민수가 저를 밀쳤고 이서연은 제 가방을 던졌어요."), [
      ["김민수 → 저", "밀쳤고", "reported"], ["이서연 → 저", "제 가방을 던졌어요", "reported"],
    ]);
    // What the same one goes on to do to the same one is one line.
    assert.deepEqual(told("김민수가 저를 밀치고 제 휴대폰을 뺏었어요."), [["김민수 → 저", "밀치고 제 휴대폰을 뺏었어요", "reported"]]);
  });

  it("carries on whoever the next sentence leaves out, and marks them as worked out", () => {
    const [, second] = relations("남편이 술에 취해 들어왔어요. 저한테 욕하고 뺨을 때렸어요.");
    assert.deepEqual([second.actor, second.actorImplied, second.target, second.targetImplied], ["남편", true, "저", undefined]);
    assert.equal(relationPeople(second), "남편 (추정) → 저");
    assert.equal(relationPeople(relations("전남편이 양육비를 안 줘요.")[0]), "전남편 → 나 (추정)");
  });

  it("ties a word that points back to whom it points at", () => {
    const second = relations("김도하가 제 가방을 던졌어요. 걔가 어제도 저를 밀쳤어요.").at(-1)!;
    assert.deepEqual([second.actor, second.actorIs, second.actorImplied], ["걔", "김도하", undefined]);
    assert.equal(relationPeople(second), "걔 (김도하 추정) → 저");
  });

  it("points the arrow from who did it when the sentence is told of whom it was done to", () => {
    // The caption keeps who: beside an arrow from 남편, 맞았어요 alone would say that 남편 was hit.
    assert.deepEqual(told("지난주에 남편한테 맞았어요."), [["남편 → 나 (추정)", "남편한테 맞았어요", "reported"]]);
    assert.deepEqual(told("저희 엄마가 의사한테 뺨을 맞았어요."), [["의사 → 저희 엄마", "저희 엄마가 의사한테 뺨을 맞았어요", "reported"]]);
    // Money goes from who gives it, whoever the sentence starts with.
    assert.deepEqual(told("김민수가 저한테 돈을 빌려 갔어요.").map(([who]) => who), ["저 → 김민수"]);
    assert.deepEqual(told("이서연한테 돈을 빌려줬어요.").map(([who]) => who), ["나 (추정) → 이서연"]);
  });

  it("reads an act told inside another clause, and one told by how often it was", () => {
    assert.deepEqual(told("김민수가 저를 때린 걸 선생님께 말씀드렸어요."), [
      ["김민수 → 저", "때린 걸 선생님께 말씀드렸어요", "reported"], ["저 → 선생님", "말씀드렸어요", "reported"],
    ]);
    assert.deepEqual(told("김민수가 저를 때린 장면을 엄마가 봤어요.")[0].slice(0, 1), ["김민수 → 저"]);
    assert.deepEqual(told("남편이 저를 때린 게 한두 번이 아니에요."), [["남편 → 저", "때린 게 한두 번이 아니에요", "reported"]]);
  });

  it("leaves whoever heard of an act out of it", () => {
    assert.deepEqual(told("저는 이서연이 돈을 돌려줬다고 들었어요."), [["이서연", "돈을 돌려줬다고 들었어요", "uncertain"]]);
    assert.deepEqual(told("저는 이서연이 저를 욕했다고 들었어요."), [["이서연 → 저", "욕했다고 들었어요", "uncertain"]]);
  });

  it("reads 나 into a file only where whoever wrote it tells of themselves", () => {
    assert.deepEqual(told("김민수가 욕을 했다. 이서연은 울면서 나갔다.", false).map(([who]) => who), ["김민수", "이서연"]);
    assert.ok(relations("저는 김민수에게 돈을 보냈습니다. 김민수가 받았다고 답했습니다.", false).some((r) => r.targetImplied && r.target === "나"));
  });
});

describe("acts that only tell which one is meant", () => {
  /** What a clause before a noun tells: its verb, and everyone who stands in it with their part. */
  const inner = (sentence: string) => {
    const tokens = tokenize(sentence);
    return framesOf(tokens, participantsOf(tokens, findMentions(sentence, tokens))).filter((frame) => frame.aside === "whose").map((frame) => [frame.words.join(" "), frame.people.map((p) => p.text + ":" + p.part).join(" ")]);
  };
  it("takes whoever the act tells of into it, in the part the clause leaves open", () => {
    assert.deepEqual(inner("저를 밀친 사람이 오늘 사과했어요."), [["밀친", "저:object 사람:subject"]]);
    assert.deepEqual(inner("제가 돈을 빌려준 친구가 연락을 끊었어요."), [["빌려준", "제:subject 친구:dative"]]);
    assert.deepEqual(inner("이서연이 던진 컵에 맞았어요."), [["던진", "이서연:subject"]]);
    // Whom the sentence then names is the one: 사람 alone is no one yet.
    assert.deepEqual(inner("제 가방을 뒤진 사람은 최유나예요.").map(([verb, people]) => [verb, people.includes("최유나")]), [["뒤진", true]]);
  });

  it("does not take a noun with a word that only describes it for an act", () => {
    for (const text of ["같은 반 친구가 저를 도와줬어요.", "키가 큰 남자가 서 있었어요.", "지난 금요일에 만났어요.", "비싼 가방을 던졌어요.", "다른 사람이 봤어요."]) assert.deepEqual(inner(text), [], text);
  });

  it("puts such an act on the map with the sentence's own words", () => {
    assert.deepEqual(told("저를 때린 사람은 김민수예요."), [["김민수 → 저", "때린 사람은 김민수예요", "reported"]]);
    assert.deepEqual(told("제 지갑을 훔쳐 간 건 이서연이에요.").map(([who]) => who), ["이서연 → 저"]);
    // 뱉은, 받은: 은 of a verb, which is written like the particle.
    assert.deepEqual(told("언니한테 돈을 받은 사람은 김민수예요.").map(([who]) => who), ["언니 → 김민수"]);
    // What the sentence is about goes before what only tells which money.
    assert.deepEqual(told("이서연이 저한테 빌려간 돈을 안 갚았어요.").map(([who, , polarity]) => [who, polarity]), [["이서연 → 저", "denied"], ["저 → 이서연", "reported"]]);
  });

  it("goes on from the sentence and not from the clause inside it", () => {
    const last = relations("저를 때린 선배를 친구가 신고했어요. 그래서 고마웠어요.").filter((r) => r.candidateId === "1");
    assert.ok(last.every((r) => r.target !== "선배"));
  });
});

describe("two or more people named side by side", () => {
  const between = (text: string) => told(text).map(([who]) => who).sort();
  it("tells the act of each of them", () => {
    assert.deepEqual(between("박지훈이랑 최유나가 제 가방을 뒤졌어요."), ["박지훈 → 저", "최유나 → 저"]);
    assert.deepEqual(between("이서연, 최유나가 저를 밀쳤어요."), ["이서연 → 저", "최유나 → 저"]);
    assert.deepEqual(between("박지훈이랑 최유나 둘이서 저를 밀쳤어요."), ["박지훈 → 저", "최유나 → 저"]);
    assert.deepEqual(between("팀장님이 저랑 최유나를 욕했어요."), ["팀장님 → 저", "팀장님 → 최유나"]);
  });

  it("leaves the other one out of the caption of each arrow", () => {
    assert.deepEqual(told("팀장님이 저랑 최유나를 밀쳤어요.").map(([, caption]) => caption), ["밀쳤어요", "밀쳤어요"]);
  });

  it("does not make two of what they did to each other, nor of someone who only came along", () => {
    assert.deepEqual(between("박지훈이랑 최유나가 싸웠어요."), ["박지훈 ↔ 최유나"]);
    assert.deepEqual(between("저랑 친한 최유나가 이서연을 밀쳤어요."), ["최유나 → 이서연"]);
  });

  it("keeps everyone of a list, whatever stands between them", () => {
    const who = (text: string) => told(text).map(([pair]) => pair).sort();
    for (const list of ["김민수, 박지훈, 최유나가", "김민수와 박지훈, 최유나가", "김민수, 박지훈 그리고 최유나가", "김민수, 박지훈 및 최유나가"])
      assert.deepEqual(who(`${list} 저를 할퀴었어요.`), ["김민수 → 저", "박지훈 → 저", "최유나 → 저"], list);
    for (const two of ["김민수 및 박지훈이", "김민수 그리고 박지훈이", "김민수 & 박지훈이", "김민수·박지훈이"]) assert.deepEqual(who(`${two} 저를 할퀴었어요.`), ["김민수 → 저", "박지훈 → 저"], two);
    assert.deepEqual(who("저는 김민수, 박지훈, 최유나에게 돈을 빌려줬어요."), ["저 → 김민수", "저 → 박지훈", "저 → 최유나"]);
    assert.deepEqual(who("팀장님, 과장님, 대리님이 저를 욕했어요."), ["과장님 → 저", "대리님 → 저", "팀장님 → 저"]);
    assert.deepEqual(who("학생 1, 학생 2가 저를 할퀴었어요."), ["학생 1 → 저", "학생 2 → 저"]);
    // The first of two may be whom one is telling it to.
    assert.deepEqual(who("엄마, 아빠가 저를 할퀴었어요."), ["아빠 → 저"]);
  });

  it("keeps the one it names where the others are only counted", () => {
    const who = (text: string) => told(text).map(([pair]) => pair).sort();
    for (const some of ["김민수 등이", "김민수 등 3명이", "김민수 외 2명이", "김민수 등 총 세 명이", "김민수를 포함한 3명이", "김민수 포함 3명이", "김민수를 비롯한 3명이"]) assert.deepEqual(who(`${some} 저를 할퀴었어요.`), ["김민수 → 저"], some);
    assert.deepEqual(who("김민수와 박지훈 등 4명이 저를 할퀴었어요."), ["김민수 → 저", "박지훈 → 저"]);
    assert.deepEqual(who("저는 김민수 외 1명에게 맞았어요."), ["김민수 → 저"]);
    assert.deepEqual(who("김민수를 비롯한 같은 반 애들이 저를 할퀴었어요."), ["같은 반 애들 → 저", "김민수 → 저"]);
    // One's back, and not one and others.
    assert.deepEqual(who("김민수가 제 등을 할퀴었어요."), ["김민수 → 저"]);
  });
});

describe("what one used to do, fears or cannot explain", () => {
  it("keeps -곤 하다 with its verb", () => {
    assert.deepEqual(acts("민수는 가끔 저를 꼬집곤 했어요."), ["꼬집곤 했어요"]);
    assert.deepEqual(told("민수는 가끔 저를 꼬집곤 했어요."), [["민수 → 저", "꼬집곤 했어요", "reported"]]);
  });

  it("does not tell what one is afraid of as done", () => {
    assert.ok(relations("민수가 또 저를 밀칠까 봐 겁나요.").every((r) => r.polarity !== "reported"));
  });

  it("tells what was done where only the reason is asked", () => {
    assert.deepEqual(told("민수가 왜 저를 밀쳤는지 모르겠어요.").map(([who, , polarity]) => [who, polarity]), [["민수 → 저", "reported"]]);
    assert.deepEqual(relations("민수가 저를 밀쳤는지 모르겠어요.").filter((r) => r.actor === "민수"), []);
    assert.deepEqual(relations("민수가 왜 떠나야 하는지 모르겠어요.").filter((r) => r.actor === "민수"), []);
  });

  it("keeps whom an act one heard of was done to", () => {
    assert.deepEqual(told("민수가 엄마를 속였다고 들었어요.").map(([who, , polarity]) => [who, polarity]), [["민수 → 엄마", "uncertain"]]);
  });
});

describe("acts that only tell when or why", () => {
  it("puts them on the map, with the words that tell the time or the cause", () => {
    assert.deepEqual(told("남편이 저를 밀친 뒤로 잠을 못 자요."), [["남편 → 저", "밀친 뒤로", "reported"]]);
    assert.deepEqual(told("사장님이 소리를 지를 때마다 저는 손이 떨려요.").map(([who, , polarity]) => [who, polarity]), [["사장님 → 저", "reported"]]);
    assert.deepEqual(told("이서연이 저를 꼬집는 바람에 팔에 멍이 들었어요.").map(([who, words]) => [who, words]), [["이서연 → 저", "꼬집는 바람에"]]);
    assert.deepEqual(told("민수한테 돈을 빌려준 지 석 달이 지났어요.").map(([who]) => who), ["나 (추정) → 민수"]);
  });

  it("tells what was not done, and what was only promised, as such", () => {
    assert.deepEqual(told("집주인이 저한테 보증금을 안 돌려준 뒤로 빚이 늘었어요.").map(([who, , polarity]) => [who, polarity]), [["집주인 → 저", "denied"]]);
    assert.deepEqual(relations("이서연이 저한테 돈을 갚기로 한 날 연락이 끊겼어요.").filter((r) => r.polarity === "reported" && r.kind === "payment"), []);
  });

  it("does not show whoever only came or was there at the time", () => {
    assert.deepEqual(relations("경찰이 왔을 때는 이미 아무도 없었어요.").filter((r) => r.actor === "경찰"), []);
  });

  it("does not go on from them to the next sentence", () => {
    const last = relations("언니가 저를 때린 뒤로 엄마가 저를 데려다줘요. 어제도 전화했어요.").filter((r) => r.candidateId === "1");
    assert.ok(last.every((r) => r.actor !== "언니"));
  });
});

describe("whom a title means", () => {
  const people = (sentence: string) => { const tokens = tokenize(sentence); return participantsOf(tokens, findMentions(sentence, tokens)).map((p) => p.text); };

  it("is told by what they teach, drive or see to", () => {
    for (const title of ["과학 선생님", "검도 관장님", "바이올린 학원 원장님", "버스 기사님", "퀵 아저씨", "현장 소장님", "재무 설계사", "언어 치료사", "인턴 동기", "먼 친척"])
      assert.equal(people(`${title}${/[님사]$/.test(title) && title.endsWith("사") ? "가" : title.endsWith("님") || title.endsWith("척") ? "이" : "가"} 저를 밀쳤어요.`)[0], title);
  });

  it("tells an uncle written in two words from one's father", () => {
    assert.deepEqual(people("작은 아버지가 저를 밀쳤어요."), ["작은 아버지", "저"]);
    assert.deepEqual(people("큰 어머니께서 저한테 화를 내셨어요."), ["큰 어머니", "저"]);
  });

  it("leaves a noun alone that only stands before one", () => {
    assert.deepEqual(people("선생님이 체육 시간에 저를 밀쳤어요."), ["선생님", "저"]);
    assert.deepEqual(people("상담을 선생님한테 받았어요."), ["선생님"]);
  });
});

describe("owning up to an act", () => {
  const frames = (sentence: string) => { const tokens = tokenize(sentence); return framesOf(tokens, participantsOf(tokens, findMentions(sentence, tokens))); };

  it("tells the act itself of whoever owns up to it", () => {
    for (const sentence of ["형은 저를 밀친 일을 사과했어요.", "형은 저를 밀친 일을 부인했어요.", "형은 저를 밀친 잘못을 인정했어요."])
      assert.deepEqual(frames(sentence).map((f) => [f.words.join(" "), f.aside, f.people.map((p) => p.text)])[0], ["밀친", "seen", ["형", "저"]], sentence);
  });

  it("knows by what a clause tells the time or the reason", () => {
    const [scene, main] = frames("형이 저를 밀친 뒤로 허리를 못 펴요.");
    assert.deepEqual([scene.aside, main.since?.head, main.since?.words], ["when", "뒤로", ["밀친"]]);
    assert.equal(frames("형이 저를 밀쳤어요.")[0].since, undefined);
  });
});

describe("notes written without particles", () => {
  it("ends an act in ㅁ where the note goes on to something else", () => {
    assert.deepEqual(acts("민수 가방 던짐 진짜 어이없음"), ["던짐", "어이없음"]);
    assert.deepEqual(acts("팀장 소리 지름 그래서 나옴"), ["지름", "나옴"]);
    // A noun written alike goes with the noun after it.
    for (const text of ["졸음 운전으로 사고가 났어요.", "떨림 증상이 있어요.", "울림 현상이 심해요."]) assert.equal(acts(text).length, 1, text);
  });

  it("is the act of whoever stands bare before a verb that takes no one else", () => {
    for (const [text, who] of [["언니 옴", "언니"], ["김민수 또 나감", "김민수"], ["큰아버지 쓰러지심", "큰아버지"]]) assert.deepEqual(relations(text).map((r) => [r.actor, r.target]), [[who, null]], text);
    assert.deepEqual(relations("팀장 폭언함").map((r) => [r.actor, r.target]), [["팀장", "나"]]);
  });

  it("reads 적이 … 없다 across 아직은 and 지금까지는", () => {
    for (const text of ["이서연이 저를 때린 적이 아직은 없어요.", "김민수가 저한테 사과한 적이 지금까지는 없어요."]) assert.equal(relations(text)[0]?.polarity, "denied", text);
  });
});

describe("someone told of alone", () => {
  it("is whoever the particles of the act's own clause name, and no one of another clause", () => {
    assert.deepEqual(told("작은오빠는 하루 종일 게임만 해요.").map(([who]) => who), ["작은오빠"]);
    assert.deepEqual(relations("김민수가 저를 때렸는지 아무도 몰라요.").filter((r) => r.actor === "김민수"), []);
  });
});

describe("how an act is told", () => {
  it("does not call a threat or a refusal a denial", () => {
    const polarity = (text: string) => relations(text)[0]?.polarity;
    assert.equal(polarity("집주인이 신고하면 가만두지 않겠다고 문자를 보냈어요."), "reported");
    assert.equal(polarity("사장님이 월급을 못 준다고 했어요."), "reported");
    assert.equal(polarity("집주인이 보증금을 줄 수 없다고 했어요."), "reported");
    assert.equal(polarity("이서연이 돈을 안 갚겠다고 했어요."), "planned");
    // What was not done, and what someone says they did not do.
    assert.equal(polarity("사장님이 월급을 주지 않았어요."), "denied");
    assert.equal(polarity("이서연이 돈을 안 받았다고 했어요."), "denied");
    assert.equal(polarity("이서연이 그런 적 없다고 했어요."), "denied");
  });

  it("tells one's denial from what was left undone", () => {
    const denies = (text: string) => isDenial(relations(text)[0]);
    assert.equal(denies("박지훈은 최유나를 밀치지 않았다고 말했어요."), true);
    assert.equal(denies("저는 이서연을 때리지 않았어요."), true);
    assert.equal(denies("전남편이 양육비를 안 줘요."), false);
    assert.equal(denies("사장님이 월급을 주지 않았어요."), false);
  });
});

describe("acts that are denied, supposed or asked about", () => {
  /** Who did it to whom and how it is told, or null where the sentence tells of no act. */
  const first = (text: string) => { const [act] = told(text); return act ? [act[0], act[2]] : null; };

  it("tells an act of the one the sentence names, as it names them", () => {
    assert.deepEqual(first("제 가방을 뒤진 사람은 이서연이에요."), ["이서연 → 저", "reported"]);
    assert.deepEqual(first("제 가방을 뒤진 사람은 이서연뿐이에요."), ["이서연 → 저", "reported"]);
    assert.deepEqual(first("제 가방을 뒤진 사람은 언니로 밝혀졌어요."), ["언니 → 저", "reported"]);
    assert.deepEqual(first("제 월급을 떼먹은 건 사장님이 아니라 점장이었어요."), ["점장 → 저", "reported"]);
    assert.deepEqual(first("제 가방을 뒤진 사람은 이서연이 아니에요."), ["이서연 → 저", "denied"]);
    for (const supposed of ["이서연 같아요", "이서연인 것 같아요", "이서연일 거예요", "이서연인가 봐요", "이서연 아닐까요", "이서연이 맞는지 확실하지 않아요", "이서연으로 추정돼요", "이서연이래요"])
      assert.deepEqual(first(`제 가방을 뒤진 사람은 ${supposed}.`), ["이서연 → 저", "uncertain"], supposed);
  });

  it("does not tell what is only asked as done", () => {
    for (const asked of ["제 가방을 뒤진 사람이 이서연이에요?", "제 가방을 뒤진 사람이 이서연이 맞나요?", "제 가방을 뒤진 게 이서연인가요?"]) assert.deepEqual(told(asked), [], asked);
    assert.deepEqual(first("이서연이 제 가방을 뒤졌어요?"), ["이서연 → 저", "uncertain"]);
    // 왜 and 어떻게 ask of what was done, and 죠? only wants it confirmed.
    assert.deepEqual(first("이서연이 왜 제 가방을 뒤졌어요?"), ["이서연 → 저", "reported"]);
    assert.deepEqual(told("이서연이 제 가방을 뒤졌는데 어떻게 해요?"), [["이서연 → 저", "제 가방을 뒤졌는데", "reported"]]);
  });

  it("tells of nothing where nothing was done", () => {
    for (const nothing of ["이서연이 저를 할퀴는 꿈을 꿨어요.", "저를 할퀸 사람은 아무도 없어요.", "이서연이 정하윤을 할퀴는 걸 본 적이 없어요."]) assert.deepEqual(told(nothing), [], nothing);
    assert.deepEqual(told("제 가방을 뒤진 게 이서연이면 신고할 거예요.").filter(([, , polarity]) => polarity === "reported"), []);
  });

  it("denies what was untrue, and says of what is not proven that it is not", () => {
    assert.deepEqual(first("이서연이 제 지갑을 훔쳤다는 건 오해였어요."), ["이서연 → 저", "denied"]);
    assert.deepEqual(first("제가 이서연을 할퀴었다는 말은 거짓말이에요."), ["저 → 이서연", "denied"]);
    assert.deepEqual(first("이서연이 제 지갑을 훔쳤다는 소문을 들었어요."), ["이서연 → 저", "uncertain"]);
    assert.deepEqual(first("사장님이 월급을 떼먹은 혐의로 조사를 받고 있어요.")?.[1], "uncertain");
    // One owns up to it, or it is one's own account of it: so it was done.
    assert.deepEqual(first("이서연이 저를 할퀸 사실을 인정했어요."), ["이서연 → 저", "reported"]);
    assert.deepEqual(first("이서연이 저를 할퀴었다고 신고했어요."), ["이서연 → 저", "reported"]);
  });

  it("tells what was done after something else as done", () => {
    assert.deepEqual(first("제가 신고한 뒤에도 이서연이 계속 저를 할퀴었어요."), ["이서연 → 저", "reported"]);
    assert.deepEqual(told("점장이 저를 자르기 전에 경고했어요."), [["점장 → 저", "자르기 전에 경고했어요", "reported"]]);
    assert.deepEqual(told("저를 때리려던 남편을 언니가 말렸어요.").map(([who, , polarity]) => [who, polarity]), [["남편 → 저", "planned"], ["언니 → 남편", "reported"]]);
  });
});

describe("what looks like a denial, a question or another's act, and is not", () => {
  const who = (text: string) => told(text).map(([who, , polarity]) => [who, polarity]);

  it("tells an act of what is lost, missing or without a reason", () => {
    assert.deepEqual(told("최유나한테 맡긴 열쇠가 없어졌어요."), [["나 (추정) → 최유나", "맡긴 열쇠", "reported"]]);
    assert.deepEqual(who("점장은 저를 해고한 이유가 없다고 했어요."), [["점장 → 저", "reported"]]);
    assert.deepEqual(who("세입자는 밀린 월세가 없다고 우겼어요."), [["세입자 → 나 (추정)", "reported"]]);
  });

  it("goes by what a clause says, not by the one after it", () => {
    assert.deepEqual(who("최유나가 저를 할퀸 사진이 있으니 고소하겠습니다."), [["최유나 → 저", "reported"], ["저 → 최유나", "planned"]]);
    assert.deepEqual(who("최유나가 저를 할퀸 걸 본 친구가 있어서 신고했어요.")[0], ["최유나 → 저", "reported"]);
    assert.deepEqual(told("제가 녹음하는 걸 보더니 최유나가 도망갔어요.").map(([, label]) => label), ["녹음하는 걸 보더니"]);
  });

  it("does not make an act of its own out of what someone says a thing is", () => {
    assert.deepEqual(told("점원이 이미 환불한 옷이라고 했어요.").map(([, label]) => label), ["이미 환불한 옷이라고 했어요"]);
    assert.deepEqual(told("최유나가 제가 망가뜨린 우산이라며 저한테 화를 냈어요.").map(([who]) => who), ["최유나 → 저"]);
    // Said of another one, it is.
    assert.deepEqual(told("최유나는 오세준이 훔친 자전거라고 했어요.").map(([, label, polarity]) => [label, polarity])[0], ["훔친 자전거", "uncertain"]);
  });

  it("reads 저만 … 게 아니에요 as that and more", () => {
    assert.deepEqual(told("최유나가 저만 할퀸 게 아니에요."), [["최유나 → 저", "저만 할퀸 게 아니에요", "reported"]]);
    assert.deepEqual(who("최유나가 저한테 욕만 했다는 건 아니에요."), [["최유나 → 저", "denied"]]);
    for (const more of ["최유나가 저만 할퀸 게 아니에요.", "최유나가 저를 한 번만 할퀸 게 아니에요.", "최유나가 저만 할퀸 게 아니라 동생도 할퀴었어요."]) assert.deepEqual(who(more)[0], ["최유나 → 저", "reported"], more);
    assert.deepEqual(who("최유나가 저를 할퀸 게 아니에요."), [["최유나 → 저", "denied"]]);
  });

  it("knows whose place it is, and who does something there", () => {
    assert.deepEqual(told("지난여름에 고모 식당에서 일했어요."), []);
    assert.deepEqual(who("전 남친이 이모네 집에서 저를 밀쳤어요."), [["전 남친 → 저", "reported"]]);
    assert.deepEqual(who("형 학교에서 저 밀쳤어요."), [["형 → 저", "reported"]]);
    assert.deepEqual(who("옆 반 선생님이 저를 밀쳤어요."), [["옆 반 선생님 → 저", "reported"]]);
  });

  it("does not tell what someone is called as done", () => {
    assert.deepEqual(told("최유나가 저를 거짓말한 애라고 놀렸어요."), [["최유나 → 저", "거짓말한 애라고 놀렸어요", "reported"]]);
    assert.deepEqual(told("시어머니가 저한테 뭐라고 하셨어요."), [["시어머니 → 저", "뭐라고 하셨어요", "reported"]]);
    assert.deepEqual(told("원장님은 서로 사과하라고 하셨어요.").map(([who]) => who), ["원장님 → 나 (추정)"]);
  });

  it("supposes what is only an impression", () => {
    assert.deepEqual(told("이서연이 저를 피하는 눈치예요."), [["이서연 → 저", "피하는 눈치", "uncertain"]]);
    assert.deepEqual(told("남편이 저를 계속 무시하는 상황이에요."), [["남편 → 저", "계속 무시하는 상황", "reported"]]);
  });

  it("keeps 남의 with what is someone else's", () => {
    assert.deepEqual(told("최유나가 남의 돈을 훔쳤어요."), [["최유나", "남의 돈을 훔쳤어요", "reported"]]);
  });
});

describe("the wording an arrow carries", () => {
  const label = (text: string) => told(text)[0][1];

  it("says whose a thing is with every word that tells it", () => {
    assert.equal(label("최유나가 다른 사람의 우산을 가져갔어요."), "다른 사람의 우산을 가져갔어요");
    assert.equal(label("최유나가 옆 반 친구 지갑을 숨겼어요."), "옆 반 친구 지갑을 숨겼어요");
    assert.equal(label("최유나가 옆 반 친구를 밀쳤어요."), "밀쳤어요");
  });

  it("leaves out what only tells who someone is", () => {
    assert.equal(label("모자를 쓴 손님이 저를 밀쳤어요."), "밀쳤어요");
    assert.equal(label("검은 옷을 입은 남자가 저를 밀쳤어요."), "밀쳤어요");
    assert.equal(label("최유나가 어제 산 우산을 저한테 던졌어요."), "우산을 저한테 던졌어요");
  });

  it("keeps the verb whole after 까지", () => {
    assert.equal(label("최유나가 저를 할퀴기까지 했어요."), "할퀴기까지 했어요");
  });
});

describe("what someone else says was done", () => {
  it("is known from them, and their saying it is an act of its own", () => {
    assert.deepEqual(told("이서연이 제 지갑을 훔쳤다고 언니가 알려 줬어요."), [
      ["이서연 → 저", "제 지갑을 훔쳤다고 언니가 알려 줬어요", "uncertain"],
      ["언니 → 저", "알려 줬어요", "reported"],
    ]);
    assert.deepEqual(told("형이 엄마를 밀쳤다고 이모한테 들었어요."), [["형 → 엄마", "밀쳤다고 이모한테 들었어요", "uncertain"]]);
    assert.deepEqual(told("저는 형이 엄마를 밀쳤다고 이모한테 들었어요.").map(([who]) => who), ["형 → 엄마"]);
    assert.deepEqual(told("형이 엄마를 밀쳤다고 동생한테 전화가 왔어요.").map(([who, , polarity]) => [who, polarity])[0], ["형 → 엄마", "uncertain"]);
  });

  it("tells what was done to no one named before the telling of it", () => {
    assert.deepEqual(told("이서연이 돈을 가져갔다고 경찰이 확인해 줬어요.")[0], ["이서연", "돈을 가져갔다고 경찰이 확인해 줬어요", "uncertain"]);
  });

  it("does not make hearsay of what the one who writes reports, nor of a rumour about them", () => {
    const [taken, ...reporting] = told("이서연이 제 지갑을 훔쳤다고 제가 신고했어요.").map(([who, , polarity]) => [who, polarity]);
    assert.deepEqual(taken, ["이서연 → 저", "reported"]);
    // And that the one who writes reported it, of 이서연.
    for (const [who, polarity] of reporting) { assert.match(who, /^저/); assert.equal(polarity, "reported"); }
    assert.deepEqual(told("제가 지갑을 훔쳤다고 이서연이 소문을 냈어요.").map(([who, , polarity]) => [who, polarity]), [["이서연 → 저", "reported"]]);
    assert.deepEqual(told("이서연이 제 언니라는 소문을 냈어요.").map(([who]) => who), ["이서연 → 나 (추정)"]);
    assert.deepEqual(told("박지훈이 형사라는 거짓말로 제 돈을 가져갔어요.").map(([who]) => who), ["박지훈 → 저"]);
  });
});

describe("what people do together, or to each other", () => {
  const between = (text: string) => told(text).map(([who]) => who).sort();

  it("tells each of those counted after their names", () => {
    assert.deepEqual(between("최유나랑 정하윤이 둘이서 저를 밀쳤어요."), ["정하윤 → 저", "최유나 → 저"]);
    assert.deepEqual(between("언니랑 오빠가 둘 다 저를 밀쳤어요."), ["언니 → 저", "오빠 → 저"]);
    assert.deepEqual(between("최유나, 정하윤, 오세준 셋이서 제 가방을 숨겼어요."), ["오세준 → 저", "정하윤 → 저", "최유나 → 저"]);
  });

  it("puts what they did to each other between the two", () => {
    assert.deepEqual(told("저랑 최유나가 서로 할퀴었어요."), [["저 ↔ 최유나", "서로 할퀴었어요", "reported"]]);
    assert.deepEqual(told("서로 다른 회사에 다니는 최유나가 저를 할퀴었어요.").map(([who]) => who), ["최유나 → 저"]);
  });

  it("draws what one did with two of them to each of the two", () => {
    assert.deepEqual(told("고모랑 삼촌이 저랑 다퉜어요.").map(([who]) => who), ["삼촌 ↔ 저", "고모 ↔ 저"]);
    assert.deepEqual(told("저는 김민수하고 박지훈하고 다퉜어요.").map(([who]) => who).sort(), ["저 ↔ 김민수", "저 ↔ 박지훈"]);
    // Said of the two alone, it was between them.
    for (const sentence of ["엄마랑 아빠랑 다퉜어요.", "엄마와 아빠가 다퉜어요."]) assert.deepEqual(told(sentence).map(([who]) => who), ["엄마 ↔ 아빠"], sentence);
    assert.deepEqual(told("윤 대리와 오 주임이 통화했어요.").map(([who]) => who), ["윤 대리 ↔ 오 주임"]);
  });

  it("does not take the shop two people run, or the talk they bring up, for whom they do it to", () => {
    assert.deepEqual(told("저는 박지훈이랑 가게를 같이 운영했어요.").map(([who]) => who), ["저 ↔ 박지훈"]);
    assert.deepEqual(told("저는 언니랑 회사를 고소했어요.").map(([who]) => who), ["저 → 회사"]);
    assert.ok(told("이모부와 고모가 상속 이야기를 꺼냈어요.").every(([who]) => !who.includes(" ↔ ")));
  });

  it("tells what is said of each in turn of each, and of neither to the other", () => {
    const pairs = (text: string) => told(text).map(([who, , polarity]) => `${who} ${polarity}`);
    assert.deepEqual(pairs("최유나도 할퀴고 정하윤도 할퀴었어요."), ["최유나 reported", "정하윤 reported"]);
    assert.deepEqual(pairs("최유나도 저를 할퀴고 정하윤도 저를 할퀴었어요."), ["최유나 → 저 reported", "정하윤 → 저 reported"]);
    assert.deepEqual(pairs("오빠가 저도 할퀴고 동생도 할퀴었어요."), ["오빠 → 저 reported", "오빠 → 동생 reported"]);
  });

  it("does not say which of two did it where the sentence does not", () => {
    const pairs = (text: string) => told(text).map(([who, , polarity]) => `${who} ${polarity}`).sort();
    for (const either of ["최유나나 정하윤이", "최유나 아니면 정하윤이", "최유나 또는 정하윤이", "최유나 혹은 정하윤이"]) assert.deepEqual(pairs(`${either} 제 지갑을 훔쳤어요.`), ["정하윤 → 저 uncertain", "최유나 → 저 uncertain"], either);
    assert.deepEqual(pairs("엄마나 아빠가 제 방을 뒤졌어요."), ["아빠 → 저 uncertain", "엄마 → 저 uncertain"]);
    // Neither of them, then.
    assert.deepEqual(pairs("저는 최유나나 정하윤을 할퀸 적이 없어요."), ["저 → 정하윤 denied", "저 → 최유나 denied"]);
  });

  it("tells a quarrel over someone from one with them", () => {
    assert.deepEqual(told("점장이랑 매니저가 저를 두고 다퉜어요.").map(([who]) => who), ["점장 ↔ 매니저"]);
    assert.deepEqual(told("언니가 저를 두고 나갔어요.").map(([who]) => who), ["언니 → 저"]);
  });

  it("never takes whoever it was done to, or whoever was seen to do it, for the one who acts", () => {
    assert.deepEqual(told("저랑 동생을 할퀴었어요."), []);
    assert.deepEqual(told("이서연이 저를 할퀴는 걸 정하윤이 봤어요.").map(([who]) => who), ["이서연 → 저"]);
  });

  it("knows who only came along, or is told apart by the one before them", () => {
    assert.deepEqual(between("저는 언니랑 최유나를 신고했어요."), ["저 → 최유나"]);
    assert.deepEqual(between("저랑 다른 부서 직원이 최유나를 밀쳤어요."), ["다른 부서 직원 → 최유나"]);
  });
});

describe("육하원칙 of a sentence whose acts were told apart", () => {
  const laid = (text: string, sentence = 0) => {
    const { candidates, relations: found } = read(text), one = candidates[sentence];
    return sixW(one.quote, found.filter((r) => r.candidateId === one.id), { timeText: one.approximateTimeText, location: one.location });
  };
  it("shows whoever the sentence leaves out apart from what it says", () => {
    const six = laid("남편이 술에 취해 들어왔어요. 저한테 욕하고 뺨을 때렸어요.", 1);
    assert.deepEqual([six.who, six.whom, six.implied], [null, "저", { who: "남편" }]);
    assert.equal(laid("김민수가 저를 밀쳤어요.").implied, undefined);
  });

  it("asks what was done of the act and not of its reason", () => {
    const six = laid("김민수가 제 돈을 안 갚았기 때문에 제가 전화를 했어요.");
    assert.equal(six.why, "김민수가 제 돈을 안 갚았기 때문에");
    assert.equal(six.who, "제가");
  });

  it("reads the short and the spoken forms of a verb where the words around them show it", () => {
    assert.deepEqual(acts("팀장이 회의 때마다 생색을 내요."), ["내요"]);
    assert.deepEqual(acts("화장실에서 나와 다시 자리에 앉았어요."), ["나와", "앉았어요"]);
    assert.deepEqual(acts("이서연은 나와 같은 동네에 살아요."), ["살아요"]);
    assert.deepEqual(acts("이모가 중고로 산 건데 이서연이 가져갔어요."), ["산 건데", "가져갔어요"]);
    assert.deepEqual(acts("옆집 사람이 보고 저한테 알려 줬어요."), ["보고", "알려 줬어요"]);
    assert.deepEqual(acts("팀장이 보고 누락을 문제 삼았어요."), ["삼았어요"]);
    assert.deepEqual(acts("이자만 냈을 뿐 원금은 안 갚았어요."), ["냈을 뿐", "안 갚았어요"]);
    assert.deepEqual(acts("끝내 답을 못 들었어요."), ["못 들었어요"]);
  });

  it("finds the stem of a verb behind the ending it is written with", () => {
    const stems: Record<string, string> = {
      쳤어요: "치", 졌어요: "지", 접었어요: "접", 먹였어요: "먹이", 지었어요: "짓", 부었어요: "붓", 깨달았어요: "깨닫", 굴렀어요: "구르", 달랐어요: "다르",
      끊길래: "끊", 던지네요: "던지", 만드니까: "만들", 빼든지: "빼", 알리라고: "알리", 숨기는: "숨기",
      떠밀었어요: "떠밀", 둘러싸였어요: "둘러싸이", 걷어차였어요: "걷어차이", 내몰렸어요: "내몰리", 미워했어요: "미워하",
    };
    for (const [written, stem] of Object.entries(stems)) assert.equal(formOf(written)?.stem, stem, written);
  });

  it("keeps what is written after a verb with it, and a noun for an act with its verb", () => {
    assert.deepEqual(acts("고모가 물건을 던지는 거예요."), ["던지는 거예요"]);
    assert.deepEqual(acts("고모가 제 몸을 만지는 것 같아요."), ["만지는 것 같아요"]);
    assert.deepEqual(acts("저는 돈을 내야 했어요."), ["내야 했어요"]);
    assert.deepEqual(acts("돈을 갚기로 했어요."), ["갚기로 했어요"]);
    assert.deepEqual(acts("반성문까지 쓰게 했대요."), ["쓰게 했대요"]);
    assert.deepEqual(acts("택시를 불러 줬어요."), ["불러 줬어요"]);
    // What befell someone is one act by its name, whatever verb the noun holds.
    assert.deepEqual(acts("저는 중고사기 당했어요."), ["당했어요"]);
    assert.deepEqual(acts("김민수가 부당해고 신고를 했어요."), ["했어요"]);
  });

  it("reads what someone or something is, however the copula is written", () => {
    for (const [text, last] of [["그 사람을 믿은 제가 바보지.", "바보지"], ["상대는 같은 동호회 여자고요.", "여자고요"], ["벌써 석 달째라니까요.", "달째라니까요"], ["그 번호는 결번이래요.", "결번이래요"], ["그건 친한 친구 얘긴데요.", "얘긴데요"]]) assert.equal(acts(text).at(-1), last, text);
    // Every time it comes, not what it is.
    assert.deepEqual(acts("주말이면 집 앞에 찾아와요."), ["찾아와요"]);
  });

  it("joins what one must do, and not what came only then", () => {
    assert.deepEqual(acts("점장님이 새벽에도 나서야 한다고 했어요."), ["나서야 한다고 했어요"]);
    assert.deepEqual(acts("제가 친구 보증을 서야 했어요."), ["서야 했어요"]);
    assert.deepEqual(acts("저는 통장을 보고서야 알았어요."), ["보고서야", "알았어요"]);
  });

  it("tells a noun with 하고 from the verb by what comes after it", () => {
    assert.deepEqual(acts("경찰에 신고하고 병원에 갔어요."), ["신고하고", "갔어요"]);
    assert.deepEqual(acts("김민수가 송금하고 영수증을 보냈어요."), ["송금하고", "보냈어요"]);
    assert.deepEqual(acts("이서연이 편지하고 꽃을 보냈어요."), ["보냈어요"]);
  });

  it("keeps a condition or a reason inside what is said apart from one before the saying", () => {
    assert.deepEqual(acts("김민수가 신고하면 가만 안 두겠다고 했어요."), ["안 두겠다고 했어요"]);
    assert.deepEqual(acts("이서연은 집안에 일이 생겨서 못 온다고 했어요."), ["못 온다고 했어요"]);
    assert.deepEqual(acts("이유를 물어보니까 모른다고 했어요."), ["물어보니까", "모른다고 했어요"]);
    assert.deepEqual(acts("박지훈이 찾아와서 문을 열라고 했어요."), ["찾아와서", "열라고 했어요"]);
  });

  it("takes no one for someone where the word means a thing, a place or anyone at all", () => {
    const people = (sentence: string) => { const tokens = tokenize(sentence); return participantsOf(tokens, findMentions(sentence, tokens)).map((person) => person.text); };
    for (const text of ["지난달에 이사를 갔어요.", "소지품 검사를 받았대요.", "연인 사이에 무슨 돈 얘기냐고 했어요.", "단톡방에 사진이 올라왔어요.", "택배로 돌려보냈어요.", "누구한테 맞았냐고 물었어요."]) assert.deepEqual(people(text), [], text);
    assert.deepEqual(people("담임이 우리 애만 혼냈어요."), ["담임", "우리 애"]);
    assert.deepEqual(people("이사가 저를 밀쳤어요."), ["이사", "저"]);
    assert.deepEqual(people("검사가 저를 불렀어요."), ["검사", "저"]);
  });

  it("knows whoever the statement names only later", () => {
    const [first] = told("어제 또 맞았어요. 남편이 술만 마시면 그래요.");
    assert.deepEqual(first, ["남편 (추정) → 나 (추정)", "또 맞았어요", "reported"]);
  });

  it("reads a long record of many people in a time that grows with its length", () => {
    const names = ["김민수", "이서연", "박지훈", "최유나", "정하윤", "오세준", "한지민", "윤도현", "강예린", "임준호", "서지우", "조은서", "신동욱", "배수아", "문태오", "권나연"];
    const record = Array.from({ length: 96 }, (_, k) => `${names[k % 16]}이 ${names[(k * 7 + 3) % 16]}한테 전화해서 욕을 하고 돈을 달라고 했어요.`).join(" ");
    const started = performance.now();
    assert.ok(relations(record).length > 60);
    assert.ok(performance.now() - started < 12_000, `${Math.round(performance.now() - started)} ms`);
  });
});
