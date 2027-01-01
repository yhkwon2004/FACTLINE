import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspectText } from "./inspect";
import { splitSentences } from "./text";
import { relationLabel, relationPeople } from "./labels";

/** Who to whom, in which words, and how it is told. */
const told = (text: string) => inspectText(text, { referenceDate: "2026-12-20", own: true }).relations.map((r) => [relationPeople(r), relationLabel(r), r.polarity]);
/** Who to whom, and how it is told, whatever the words. */
const people = (text: string) => told(text).map(([who, , how]) => `${who} ${how}`);
/** Whoever is shown to have done harm, by whom the word stands for. */
const harmBy = (text: string) => (inspectText(text, { referenceDate: "2026-12-20", own: true }).relations ?? []).filter((r) => (r.kind === "violence" || r.kind === "threat") && r.polarity !== "denied").map((r) => r.actorIs ?? r.actor);
/** What sort of act each one shown is. */
const kinds = (text: string) => (inspectText(text, { referenceDate: "2026-12-20", own: true }).relations ?? []).map((r) => r.kind);

describe("whoever a clause inside is of", () => {
  it("is not taken for the one who does what the clause around it tells", () => {
    assert.deepEqual(people("제가 자고 있을 때 고모가 제 서랍을 뒤졌어요."), ["고모 → 저 reported"]);
    assert.match(people("고모가 저를 부르기 전에 삼촌이 문을 걷어찼어요.").join(), /^삼촌(?: → 저)? reported$/);
    assert.deepEqual(told("이서연이 못 듣게 김민수가 저한테 욕을 했어요."), [["김민수 → 저", "욕을 했어요", "reported"]]);
    assert.deepEqual(told("고모가 저를 집에 못 들어오게 했어요."), [["고모 → 저", "집에 못 들어오게 했어요", "reported"]]);
  });

  it("is told of what others saw, heard or never thought would happen", () => {
    assert.deepEqual(people("삼촌이 저를 때리는 걸 아무도 못 봤어요."), ["삼촌 → 저 reported"]);
    assert.deepEqual(people("삼촌이 욕하는 소리를 언니가 들었어요."), ["삼촌 reported"]);
    assert.deepEqual(people("삼촌이 저를 때릴 줄은 상상도 못 했어요."), ["삼촌 → 저 reported"]);
    // Taken for what it was not, and seen by no one.
    assert.deepEqual(told("삼촌이 저를 때리는 줄 알았어요."), []);
    assert.deepEqual(people("저는 고모가 동생을 때리는 걸 본 적이 없어요."), ["저 denied"]);
  });
});

describe("whoever only stands by", () => {
  it("is not taken for the one who did it for looking on", () => {
    // Who did it is left out, and is not whoever saw it.
    for (const text of ["딸이 보는 앞에서 저를 밀쳤어요.", "손님들이 다 있는 자리에서 저를 욕했어요.", "고모가 있는 데서 저를 때렸어요.", "반 애들 보는 데서 뺨을 맞았어요.", "동료들 앞에서 욕을 들었어요."]) assert.deepEqual(told(text), [], text);
    assert.deepEqual(people("삼촌이 아기가 자는 옆에서 저를 때렸어요."), ["삼촌 → 저 reported"]);
    assert.deepEqual(people("과장님은 다들 있는 자리에서 저를 욕했어요."), ["과장님 → 저 reported"]);
    assert.deepEqual(people("박지훈이 고모가 보는 앞에서 저를 밀쳤어요."), ["박지훈 → 저 reported"]);
    assert.deepEqual(people("할머니가 보는 앞에서 삼촌한테 맞았어요."), ["삼촌 → 나 (추정) reported"]);
  });

  it("is not taken for the one who did it for stepping in", () => {
    // 고모 stepped in, and someone it does not name went on.
    assert.deepEqual(told("고모가 말렸는데도 저를 때렸어요."), [["고모", "말렸는데도", "reported"]]);
    assert.deepEqual(told("고모가 말렸는데도 저를 밀치려고 했어요."), [["고모", "말렸는데도", "reported"]]);
    assert.deepEqual(people("삼촌은 고모가 말려도 계속 저를 때려요."), ["삼촌 → 저 reported", "고모 → 삼촌 reported"]);
    assert.deepEqual(people("고모가 말렸어요. 그래도 저를 밀쳤어요."), ["고모 → 나 (추정) reported"]);
    assert.equal(people("고모가 말렸는데도 제가 또 때렸어요.")[0], "저 → 고모 reported");
    // Whoever hits while stepping in is another matter.
    assert.deepEqual(people("고모가 말리다가 저를 때렸어요."), ["고모 → 저 reported"]);
  });

  it("is not taken for the one who did it for telling of it", () => {
    assert.deepEqual(told("반장은 최유나가 저를 밀쳤대요."), [["최유나 → 저", "밀쳤대요", "uncertain"], ["반장 → 저", "최유나가 저를 밀쳤대요", "uncertain"]]);
    assert.deepEqual(told("반장은 제가 먼저 밀쳤대요."), [["반장 → 저", "제가 먼저 밀쳤대요", "uncertain"]]);
    assert.deepEqual(told("반장은 최유나가 저를 밀쳤다며 전화했어요."), [["최유나 → 저", "밀쳤다며", "uncertain"], ["반장 → 저", "최유나가 저를 밀쳤다며 전화했어요", "reported"]]);
    // What others say of the one who writes is no account of what they did.
    assert.deepEqual(people("윗집 할아버지가 저한테 맞았다며 신고했어요."), ["윗집 할아버지 → 저 reported"]);
    assert.deepEqual(told("제가 밀쳤다며 신고했어요."), []);
  });
});

describe("a name and the word that points at it", () => {
  it("are one person", () => {
    assert.deepEqual(told("라온이 걔가 저를 밀쳤어요."), [["라온 → 저", "밀쳤어요", "reported"]]);
    assert.deepEqual(told("박지훈 그 인간이 저한테 욕을 했어요."), [["박지훈 → 저", "욕을 했어요", "reported"]]);
    assert.deepEqual(people("삼촌 그 인간한테 맞았어요."), ["삼촌 → 나 (추정) reported"]);
    assert.deepEqual(people("박지훈 이 자식이 저를 밀쳤어요."), ["박지훈 → 저 reported"]);
  });

  it("are two where the second is only of a place, or each has a particle of its own", () => {
    assert.deepEqual(people("윗집 그 사람이 저를 밀쳤어요."), ["윗집 그 사람 → 저 reported"]);
    assert.deepEqual(people("박지훈이랑 그 사람이 저를 밀쳤어요.").length, 2);
  });
});

describe("whoever was not there, or was only talked of", () => {
  it("is not taken for the one who did it", () => {
    for (const text of ["고모가 없을 때 저를 밀쳤어요.", "고모가 나가자마자 저를 밀쳤어요.", "고모가 잠들면 저를 욕해요.", "고모 얘기를 꺼냈더니 저를 밀쳤어요.", "고모 편을 든다고 저를 밀쳤어요.", "고모 집에서 저를 밀쳤어요."])
      assert.ok(!people(text).some((line) => /^고모 → (?:저|나)/.test(line)), `${text} ${people(text)}`);
  });

  it("leaves whoever the sentence says did it", () => {
    assert.deepEqual(people("고모가 없을 때 삼촌이 저를 밀쳤어요."), ["삼촌 → 저 reported"]);
    assert.deepEqual(people("삼촌은 고모가 없으면 저를 욕해요."), ["삼촌 → 저 reported"]);
    assert.deepEqual(people("고모 일로 화가 난 삼촌이 저를 밀쳤어요."), ["삼촌 → 저 reported"]);
    // Whoever goes on to do it was there: 나가면서, 나가더니.
    assert.ok(people("삼촌이 나가면서 저를 밀쳤어요.").includes("삼촌 → 저 reported"));
  });
});

describe("whoever did it after all", () => {
  it("did it to the one it was said to be done to", () => {
    assert.deepEqual(people("고모가 저를 밀친 게 아니라 삼촌이 밀쳤어요."), ["고모 → 저 denied", "삼촌 → 저 reported"]);
  });

  it("is seen doing it to whoever it is done to", () => {
    assert.ok(people("삼촌한테 고모가 맞는 걸 봤어요.").includes("삼촌 → 고모 reported"));
  });
});

describe("two acts told in one breath", () => {
  it("are both denied, feared or only supposed where the second is", () => {
    // What the one who writes denies is never shown as what they did.
    assert.deepEqual(told("저는 최유나를 욕하거나 밀친 적이 없습니다."), [["저 → 최유나", "욕하거나 밀친 적이 없습니다", "denied"]]);
    assert.deepEqual(told("박지훈은 저를 밀치거나 욕하지 않았어요."), [["박지훈 → 저", "밀치거나 욕하지 않았어요", "denied"]]);
    assert.deepEqual(people("박지훈이 저를 밀치거나 욕할까 봐 무서워요."), ["박지훈 → 저 uncertain"]);
    assert.ok(people("박지훈이 저를 밀치거나 욕하면 신고할 거예요.").every((who) => who.startsWith("저")));
    assert.deepEqual(told("욕하거나 밀친 사람은 없었어요."), []);
  });

  it("are both done where nothing denies them", () => {
    assert.deepEqual(told("박지훈이 저를 밀치거나 욕해요."), [["박지훈 → 저", "밀치거나 욕해요", "reported"]]);
    assert.deepEqual(told("저를 욕하거나 밀친 사람은 박지훈이에요."), [["박지훈 → 저", "욕하거나 밀친 사람은 박지훈이에요", "reported"]]);
  });
});

describe("two people in one part", () => {
  it("are both told of, whatever stands between them and the act", () => {
    assert.deepEqual(people("조교가 저와 신병 여준서에게 고함을 질렀습니다.").sort(), ["조교 → 여준서 reported", "조교 → 저 reported"]);
    assert.deepEqual(people("나랑 최유나 둘 다 박지훈한테 등을 맞았어.").sort(), ["박지훈 → 나 reported", "박지훈 → 최유나 reported"]);
    assert.deepEqual(people("박지훈이 최유나랑 정하윤 머리를 때렸어요.").sort(), ["박지훈 → 정하윤 reported", "박지훈 → 최유나 reported"]);
  });

  it("go on together to what the next clause or sentence tells", () => {
    assert.deepEqual(people("고모랑 삼촌이 번갈아 가면서 저한테 욕했어요.").sort(), ["고모 → 저 reported", "삼촌 → 저 reported"]);
    assert.deepEqual(people("고모랑 삼촌이 술을 마시고 저를 밀쳤어요.").sort(), ["고모 → 저 reported", "삼촌 → 저 reported"]);
    for (const who of ["고모 (추정) → 저 reported", "삼촌 (추정) → 저 reported"]) assert.ok(people("고모랑 삼촌이 찾아왔어요. 그리고 저를 밀쳤어요.").includes(who), who);
  });
});

describe("someone before a clause inside another", () => {
  it("is of the clause around it where no one else is", () => {
    assert.ok(people("고모가 동거하는 남자한테 지갑을 뺏겼어요.").some((who) => /남자 → 고모 reported$/.test(who)));
    assert.ok(people("사촌이 만나던 사람한테 돈을 빌려줬어요.").some((who) => /^사촌 → (?:만나던 )?사람 reported$/.test(who)));
    assert.deepEqual(people("그 집 아들이 또 시끄럽게 하면 가만 안 두겠다고 나를 협박했다."), ["그 집 아들 → 나 reported"]);
    // Someone else helps whoever was hurt.
    assert.ok(!people("삼촌이 때린 아이를 병원에 데려갔어요.").includes("삼촌 → 아이 other"));
  });
});

describe("a doer no one knows", () => {
  it("is no one else the text names", () => {
    for (const text of ["누가 제 차를 긁었어요. 고모가 봤대요.", "고모가 있었는데 누가 저를 밀쳤어요.", "모르는 번호로 협박 문자가 왔어요. 고모가 신고하라고 했어요.", "박지훈이 저를 때렸는지 아무도 몰라요."])
      assert.ok(!people(text).some((who) => /^(?:고모|박지훈)(?: \(추정\))? → (?:저|나)[^가-힣]*$/.test(who) && /때|밀|긁|협박/.test(told(text).find(([w]) => who.startsWith(w))?.[1] ?? "")), `${text} ${JSON.stringify(told(text))}`);
  });
});

describe("a name someone goes by online", () => {
  it("is someone in quotation marks, and no words anyone said", () => {
    assert.deepEqual(told("닉네임 '초록우산'이 저를 욕했어요."), [["초록우산 → 저", "욕했어요", "reported"]]);
    assert.deepEqual(told("음성방에서 '파란고래'가 나한테 욕을 했어요."), [["파란고래 → 나", "욕을 했어요", "reported"]]);
    assert.deepEqual(people("박지훈이 '멍청이'라고 했어요."), ["박지훈 → 나 (추정) reported"]);
  });
});

describe("what someone feels about another", () => {
  it("is felt by the one who writes, or whoever it is told of", () => {
    assert.deepEqual(told("고모가 보고 싶어요."), [["나 (추정) → 고모", "보고 싶어요", "planned"]]);
    assert.deepEqual(told("저는 삼촌이 무서워요."), [["저 → 삼촌", "무서워요", "reported"]]);
    assert.ok(people("동생이 무섭대요.").every((line) => line.startsWith("동생")));
  });
});

describe("words that only look like something else", () => {
  it("are read for what they are there", () => {
    // 전: what is fried, and not 저는. 공사장: a place. 나 참: said in passing.
    for (const text of ["설날에 전 부치다가 허리를 다쳤어요.", "공사장이 너무 시끄러워요."]) assert.ok(people(text).every((line) => !/^(?:전|공사장)/.test(line)), text);
    assert.deepEqual(people("박지훈이 나 밀친 거 사과 안 했어.")[0], "박지훈 → 나 reported");
  });
});

describe("what is done to a part of someone", () => {
  it("is done by whoever has 한테 there, and goes with its noun", () => {
    assert.deepEqual(told("삼촌한테 목이 졸려서 병원에 갔어요.")[0], ["삼촌 → 나 (추정)", "삼촌한테 목이 졸려서 병원에 갔어요", "reported"]);
    assert.deepEqual(people("언니가 형부한테 목이 졸렸대요."), ["형부 → 언니 uncertain"]);
  });

  it("is done at a place, and not by it", () => {
    for (const text of ["학원에서 맞았어요.", "직장에서 욕을 들었어요."]) assert.deepEqual(told(text), [], text);
    // What an office does is its own.
    assert.deepEqual(people("회사에서 해고당했어요."), ["회사 → 나 (추정) reported"]);
  });
});

describe("the one who writes", () => {
  it("is never shown to have done the harm they tell of", () => {
    for (const text of ["제가 그만 만나자고 하면 때려요.", "제 우산을 부러뜨렸어요.", "제 도시락을 쏟아 버렸어요.", "저를 멍청이라고 불렀어요.", "저를 술에 취해서 밀쳤어요."])
      assert.deepEqual(told(text), [], text);
  });

  it("is shown to have done what they say they did", () => {
    assert.deepEqual(told("제가 화가 나서 컵을 던졌어요."), [["저", "컵을 던졌어요", "reported"]]);
    assert.deepEqual(people("어쩔 수 없이 고모한테 돈을 줬어요."), ["나 (추정) → 고모 reported"]);
  });
});

describe("who someone turns out to be", () => {
  it("is each of those named, and none for certain where it is one of two", () => {
    assert.deepEqual(people("저를 때린 사람은 김민수, 박지훈, 최유나예요."), ["김민수 → 저 reported", "박지훈 → 저 reported", "최유나 → 저 reported"]);
    assert.deepEqual(people("저를 밀친 사람은 언니랑 오빠 둘이에요."), ["언니 → 저 reported", "오빠 → 저 reported"]);
    assert.deepEqual(people("제 가방을 뒤진 사람은 김민수나 박지훈이에요."), ["김민수 → 저 uncertain", "박지훈 → 저 uncertain"]);
    assert.deepEqual(people("저를 밀친 사람은 고모나 삼촌 중 한 명이에요."), ["고모 → 저 uncertain", "삼촌 → 저 uncertain"]);
  });

  it("is the one meant, by name, by hearsay and by leaving out everyone else", () => {
    assert.deepEqual(people("저를 때린 사람은 태이예요."), ["태이 → 저 reported"]);
    assert.deepEqual(people("저를 때린 사람은 태이라고 들었어요."), ["태이 → 저 uncertain"]);
    assert.deepEqual(people("저를 때린 사람은 김민수가 아니라 박지훈이에요."), ["박지훈 → 저 reported"]);
    // Whoever says so is not told.
    assert.deepEqual(people("저를 민 건 이서연이 아니라고 했어요."), ["이서연 → 저 uncertain"]);
    assert.deepEqual(people("제 지갑을 훔친 사람은 이서연 말고 없어요."), ["이서연 → 저 reported"]);
    assert.deepEqual(people("저를 때린 사람은 고모예요. 아직도 사과를 안 해요."), ["고모 → 저 reported", "고모 (추정) → 나 (추정) denied"]);
  });

  it("goes the way the act goes", () => {
    assert.deepEqual(people("제가 밀친 사람은 박지훈이에요."), ["저 → 박지훈 reported"]);
    assert.deepEqual(people("제가 돈을 빌린 사람은 김민수예요."), ["김민수 → 저 reported"]);
    assert.deepEqual(people("제가 돈을 빌려준 사람은 김민수예요."), ["저 → 김민수 reported"]);
  });
});

describe("a name with its title", () => {
  it("is read as the name alone is", () => {
    assert.deepEqual(people("저를 밀친 사람은 김민수 씨예요."), ["김민수 → 저 reported"]);
    assert.deepEqual(people("김민수 씨랑 박지훈 씨가 저를 밀쳤어요.").sort(), ["김민수 → 저 reported", "박지훈 → 저 reported"]);
    assert.deepEqual(people("김민수 씨나 박지훈 씨가 제 가방을 뒤졌어요.").sort(), ["김민수 → 저 uncertain", "박지훈 → 저 uncertain"]);
    assert.deepEqual(people("김민수 씨께서 저한테 욕을 하셨어요."), ["김민수 → 저 reported"]);
    assert.deepEqual(people("어제 김민수 씨 또 안 옴."), ["김민수 denied"]);
  });

  it("belongs to whoever is told of by it", () => {
    assert.deepEqual(people("김민수 씨 어머니가 저한테 욕을 했어요."), ["김민수 씨 어머니 → 저 reported"]);
    assert.deepEqual(people("김민수 씨의 형이 저를 때렸어요."), ["김민수 씨의 형 → 저 reported"]);
    assert.equal(told("보람 씨의 가방을 제가 열어 봤어요.")[0][1], "보람 씨의 가방을 제가 열어 봤어요");
  });

  it("is of someone else than the one it comes with a word for", () => {
    // The aunt's son, whose name is no name of the aunt's.
    assert.deepEqual(people("고모 아들 박지훈이 술만 마시면 고모한테 손찌검을 해요."), ["박지훈 → 고모 reported"]);
    assert.deepEqual(people("고모 아들 박지훈이 제 차를 긁었어요. 고모는 모른 척했어요."), ["박지훈 → 저 reported", "고모 reported"]);
    assert.equal(people("옆집 아저씨 김민수가 저를 밀쳤어요. 아저씨는 사과도 안 했어요.")[1], "아저씨 (김민수 추정) → 나 (추정) denied");
  });

  it("is not of whoever it is put down to", () => {
    assert.deepEqual(people("저 때문에 누나가 욕을 먹었어요."), ["누나 reported"]);
    assert.deepEqual(people("저 때문에 놀림받는 것 같아요."), []);
    assert.deepEqual(people("이모가 저 때문에 다쳤다고 화를 냈어요.").map((one) => one.split(" ")[0]), ["이모"]);
  });

  it("came from someone else, where what it said is told", () => {
    // Whom they would send it to, and where, is written, and who wrote it is not.
    assert.deepEqual(people("영상을 친구들한테 보낸다고 문자가 왔어요."), []);
    assert.deepEqual(people("돈을 안 보내면 학교에 알리겠다고 메시지가 왔어요."), []);
    assert.deepEqual(people("박지훈한테 돈을 갚으라고 연락이 왔어요."), ["박지훈 → 나 (추정) reported"]);
    assert.deepEqual(people("병원에서 이모가 넘어졌다고 전화가 왔어요."), ["병원 → 나 (추정) reported"]);
  });

  it("tells a manuscript from whoever brings a suit", () => {
    assert.deepEqual(told("이서연이 제 원고를 버렸어요."), [["이서연 → 저", "제 원고를 버렸어요", "reported"]]);
    assert.deepEqual(people("원고 이서연이 저를 때렸어요."), ["이서연 → 저 reported"]);
  });
});

describe("what is said that someone else did", () => {
  it("is known from whoever says so, whichever of the two comes first", () => {
    assert.deepEqual(people("고모는 삼촌이 저를 때렸다고 했어요."), ["삼촌 → 저 uncertain", "고모 → 저 reported"]);
    assert.deepEqual(people("고모는 삼촌이 저를 안 때렸다고 했어요."), ["삼촌 → 저 uncertain", "고모 → 저 reported"]);
    assert.deepEqual(people("고모는 삼촌이 저를 바보라고 불렀다고 했어요."), ["삼촌 → 저 uncertain", "고모 → 저 reported"]);
    assert.deepEqual(people("고모는 엄마랑 아빠가 서로 욕했다고 했어요."), ["엄마 ↔ 아빠 uncertain", "고모 → 나 (추정) reported"]);
  });

  it("is told by the one who writes as it was, and is no account of theirs where it is of them", () => {
    assert.deepEqual(people("저는 경찰에 삼촌이 저를 때렸다고 말했어요."), ["삼촌 → 저 reported", "저 → 경찰 reported"]);
    assert.deepEqual(people("고모는 제가 삼촌을 때렸다고 했어요."), ["고모 → 저 reported"]);
    assert.deepEqual(people("제가 지갑을 훔쳤다고 고모가 의심해요."), ["고모 → 저 reported"]);
  });

  it("gives way to what the one who writes says after it, between the same two", () => {
    assert.deepEqual(told("김민수가 저를 때린 적이 없다고 하는데 분명히 때렸어요."), [["김민수 → 저", "분명히 때렸어요", "reported"]]);
    assert.deepEqual(people("사장님은 월급을 줬다고 하는데 안 줬어요.")[0], "사장님 → 나 (추정) denied");
    assert.deepEqual(told("제가 김민수를 밀쳤다고 하는데 안 밀쳤어요."), [["저 → 김민수", "안 밀쳤어요", "denied"]]);
  });
});

describe("whoever goes on, stops it, is added or had asked", () => {
  it("is the one who came", () => {
    assert.deepEqual(people("경비원이 와서 그 사람을 말렸어요."), ["경비원 → 그 사람 reported"]);
    assert.deepEqual(people("고모가 저를 때리는데 삼촌이 와서 말렸어요."), ["고모 → 저 reported", "삼촌 → 고모 reported"]);
    assert.deepEqual(told("고모가 가게로 찾아와서 제 멱살을 잡았어요."), [["고모 → 저", "가게로 찾아와서 제 멱살을 잡았어요", "reported"]]);
    assert.deepEqual(people("고모가 뛰어와 그 사람을 붙잡았어요."), ["고모 → 그 사람 reported"]);
  });

  it("is not the one who writes, where it comes of what they did", () => {
    for (const text of ["그만하라고 했더니 욕을 했어요.", "거절하자 욕을 했어요.", "그만하라고 하자 고모를 밀쳤어요.", "신고했더니 제 동생을 협박했어요."])
      assert.ok(!people(text).some((line) => /^(?:나|저|제) /.test(line)), `${text} ${people(text)}`);
    assert.deepEqual(people("문을 열자 삼촌이 들어왔어요."), ["삼촌 reported"]);
  });

  it("has the part of the one before", () => {
    assert.deepEqual(people("고모가 저만 욕한 게 아니라 제 동생도 욕했어요."), ["고모 → 저 reported", "고모 → 제 동생 reported"]);
    assert.deepEqual(people("고모만 저를 욕한 게 아니라 삼촌도 욕했어요."), ["고모 → 저 reported", "삼촌 → 저 reported"]);
    assert.deepEqual(people("저만 맞은 게 아니라 누나도 맞았어요."), ["저 reported", "누나 reported"]);
    // Who hit them is left out, and is neither of the two.
    assert.deepEqual(people("저만 때린 게 아니라 누나도 때렸어요."), []);
    assert.deepEqual(people("삼촌이 저를 때렸어요. 저만 때린 게 아니라 누나도 때렸어요.").slice(1), ["삼촌 (추정) → 저 reported", "삼촌 (추정) → 누나 reported"]);
  });

  it("gets what they asked for, and does not give it", () => {
    assert.equal(people("고모가 부탁해서 돈을 빌려줬어요.")[0], "나 (추정) → 고모 reported");
    assert.equal(people("고모가 돈을 빌려 달라고 해서 오십만 원을 보내 줬어요.")[0], "나 (추정) → 고모 reported");
  });

  it("is shown beside two others the sentence tells of", () => {
    assert.deepEqual(people("고모가 준 책을 삼촌이 찢었어요."), ["삼촌 reported", "고모 → 나 (추정) reported"]);
  });
});

describe("what is not done, or not yet", () => {
  it("is denied where there is no mind to do it, and never went so far", () => {
    assert.deepEqual(people("고모가 저한테 사과할 생각이 없어요."), ["고모 → 저 denied"]);
    assert.deepEqual(people("고모가 저를 때리기까지는 안 했어요."), ["고모 → 저 denied"]);
    assert.deepEqual(people("고모가 돈을 안 줄 거예요."), ["고모 → 나 (추정) denied"]);
    assert.deepEqual(people("고모가 돈을 갚기로 했어요."), ["고모 → 나 (추정) planned"]);
  });
});

describe("notes in few words", () => {
  it("are of whoever they name first", () => {
    assert.deepEqual(told("그날 밤 김민수 제 방 문 부숨."), [["김민수 → 저", "제 방 문 부숨", "reported"]]);
    assert.deepEqual(people("고모 저 말고 삼촌한테 전화함."), ["고모 → 삼촌 reported"]);
    assert.deepEqual(people("박지훈한테 전화가 왔어요."), ["박지훈 → 나 (추정) reported"]);
  });

  it("are of the first of two people side by side, and tell what was done to the second", () => {
    assert.deepEqual(told("김민수 박지훈 때림"), [["김민수 → 박지훈", "때림", "reported"]]);
    assert.deepEqual(told("아빠 엄마 때렸어"), [["아빠 → 엄마", "때렸어", "reported"]]);
    assert.deepEqual(people("어제 이서연 최유나 돈 안 갚음"), ["이서연 → 최유나 denied"]);
    assert.deepEqual(told("이서연이 최유나 때렸어요."), [["이서연 → 최유나", "때렸어요", "reported"]]);
    assert.deepEqual(people("이서연이 최유나 안 때렸어요."), ["이서연 → 최유나 denied"]);
    // A list, of whom the last alone may have done it.
    assert.ok(!people("김민수, 박지훈 때림").some((line) => line.startsWith("김민수 → 박지훈")));
  });
});

describe("a noun that names what was done", () => {
  it("is done by whoever does it, and to whoever undergoes it", () => {
    assert.deepEqual(people("사장님이 저를 부당해고했어요."), ["사장님 → 저 reported"]);
    assert.deepEqual(people("저는 사장님한테 부당해고를 당했어요."), ["사장님 → 저 reported"]);
    assert.deepEqual(people("김민수한테 전세사기를 당했어요."), ["김민수 → 나 (추정) reported"]);
  });

  it("tells a dog's bite, a question and a payment apart", () => {
    assert.deepEqual(told("개가 제 다리를 물었어요."), []);
    assert.deepEqual(told("김민수가 저한테 이유를 물었어요."), [["김민수 → 저", "이유를 물었어요", "reported"]]);
    assert.deepEqual(told("고모가 치료비를 물어 줬어요."), [["고모 → 나 (추정)", "치료비를 물어 줬어요", "reported"]]);
  });
});

describe("what is said to be coming", () => {
  it("threatens whoever hears it, and not whom it would go to", () => {
    assert.deepEqual(people("삼촌이 고모한테 제 사진을 보내겠다고 협박했어요."), ["삼촌 → 저 reported"]);
    assert.deepEqual(people("삼촌이 돈을 안 주면 회사에 알리겠다고 협박했어요."), ["삼촌 → 나 (추정) reported"]);
    // With another place for it to go, whoever has 한테 is who hears it.
    assert.deepEqual(people("삼촌이 고모한테 집에 찾아간다고 협박했어요."), ["삼촌 → 고모 reported"]);
    assert.deepEqual(people("삼촌이 고모한테 죽여 버리겠다고 협박했어요."), ["삼촌 → 고모 reported"]);
    // A promise is made to whoever gets what is sent.
    assert.deepEqual(people("최유나는 정하윤에게 영수증을 보내겠다고 말했다."), ["최유나 → 정하윤 planned"]);
  });

  it("is never said to come from the one who writes unless the clause says so", () => {
    for (const text of ["학교에 다 알리겠다고 협박했어요.", "사진을 고모한테 보내겠다고 협박했어요.", "돈을 안 주면 삼촌한테 전화하겠다고 겁을 줬어요."]) assert.deepEqual(people(text), [], text);
    assert.deepEqual(people("제가 고모한테 말하겠다고 했어요."), ["저 → 고모 planned"]);
  });

  it("is not said by whoever would only find out or be told", () => {
    for (const text of ["고모한테 이르면 죽인다고 했어요.", "고모가 알면 큰일 난다고 겁을 줬어요.", "삼촌이 들으면 난리 난다고 했어요."]) assert.deepEqual(people(text), [], text);
    assert.deepEqual(people("삼촌이 고모한테 말하면 가만 안 둔다고 했어요."), ["삼촌 → 나 (추정) reported"]);
    assert.deepEqual(people("박지훈이 이서연이 신고하면 죽이겠다고 했어요."), ["박지훈 → 나 (추정) reported"]);
    assert.deepEqual(people("수업이 끝난 뒤 박지훈이 따라 나와서 또 이르면 가만두지 않겠다고 제게 말했습니다."), ["박지훈 → 저 reported"]);
  });

  it("does nothing yet where someone is only asked not to", () => {
    assert.deepEqual(people("제발 저를 때리지 마세요."), []);
  });
});

describe("a statement that tells of more than one act", () => {
  it("is told by whoever makes it, and done by whoever comes next", () => {
    for (const text of ["정하윤은 박지훈이 자신을 밀치고 욕했다고 말했다.", "정하윤은 박지훈이 욕을 하며 자신을 밀쳤다고 진술했다.", "정하윤은 박지훈이 자기를 때리고 나갔다고 했어요."]) {
      const harm = (inspectText(text, { referenceDate: "2026-12-20", own: true }).relations ?? []).filter((r) => r.kind === "violence" || r.kind === "threat");
      assert.ok(harm.length > 0 && harm.every((r) => r.actor === "박지훈" && r.targetIs === "정하윤" && r.polarity === "uncertain"), text);
    }
  });

  it("is so for the one who writes, and says nothing of what they are only said to have done", () => {
    assert.deepEqual(people("저는 고모가 화를 내며 저를 때렸다고 말했어요."), ["고모 → 저 reported"]);
    assert.ok(!harmBy("고모는 제가 삼촌을 때리고 욕했다고 말했어요.").some((who) => /^(?:나|저|제|고모)$/.test(who)));
  });

  it("leaves to whoever makes it what they say they will do, or what came of it", () => {
    assert.ok(!harmBy("고모는 삼촌이 소리를 질러서 신고하겠다고 말했어요.").includes("고모"));
    assert.deepEqual(harmBy("고모는 삼촌이 때려서 집을 나왔다고 말했어요."), ["삼촌"]);
  });
});

describe("two people told of together", () => {
  it("are both meant by 둘 and 두 사람", () => {
    assert.deepEqual(harmBy("박지훈이랑 최유나가 왔어요. 둘이 같이 저를 놀렸어요.").sort(), ["박지훈", "최유나"]);
    assert.deepEqual(harmBy("박지훈이랑 최유나, 둘 다 저를 놀렸어요.").sort(), ["박지훈", "최유나"]);
    assert.deepEqual(harmBy("박지훈과 그의 친구 최유나가 저를 때렸어요.").sort(), ["박지훈", "최유나"]);
  });

  it("are both sworn at where they were stood up together", () => {
    const targets = (inspectText("박 부장이 저랑 최유나 씨를 세워 놓고 도둑놈들이라고 욕했어요.", { referenceDate: "2026-12-20", own: true }).relations ?? []).filter((r) => r.kind === "threat").map((r) => r.targetIs ?? r.target);
    assert.equal(targets.length, 2);
    assert.ok(targets.includes("최유나"));
  });
});

describe("a note that ends in a noun", () => {
  it("tells what was done by it", () => {
    assert.deepEqual(people("박 부장이 저한테 욕설."), ["박 부장 → 저 reported"]);
    assert.deepEqual(people("박 부장이 \"너 하나 자르는 건 일도 아니다\"라며 협박."), ["박 부장 → 나 (추정) reported"]);
    assert.deepEqual(harmBy("이모가 112에 신고."), []);
  });

  it("denies by 아님 as by 아니에요", () => {
    for (const text of ["고모가 때린 거 아님.", "고모가 때린 거 아니에요.", "고모가 저를 민 거 아냐."]) assert.deepEqual(harmBy(text), [], text);
  });
});

describe("what is only feared, suspected or meant", () => {
  it("is no more certain in what leads up to it", () => {
    const told = (text: string) => (inspectText(text, { referenceDate: "2026-12-20", own: true }).relations ?? []).filter((r) => r.kind === "violence" || r.kind === "threat").map((r) => r.polarity);
    assert.ok(told("박 부장이 화를 내며 소리를 지르실까 걱정돼요.").every((polarity) => polarity === "uncertain"));
    assert.ok(told("박지훈이 제 자전거를 발로 차서 부쉈다고 의심하는 분들이 계세요.").every((polarity) => polarity === "uncertain"));
  });
});

describe("a slip", () => {
  it("is no harm where the next sentence says that it was not meant", () => {
    assert.ok(!(inspectText("조카가 제 안경을 떨어뜨렸어요. 일부러 그런 거 아니에요.", { referenceDate: "2026-12-20", own: true }).relations ?? []).some((r) => r.kind === "violence"));
  });
});

describe("a statement that quotes what was said", () => {
  it("is of whoever threatened or mocked, and not of whoever tells it", () => {
    assert.deepEqual([...new Set(harmBy("정하윤은 박지훈이 \"네 부모님 가게에 찾아가서 다 말하겠다\"고 협박했다고 진술함."))], ["박지훈"]);
    assert.deepEqual([...new Set(harmBy("정하윤은 박지훈이 자신을 '돼지'라고 놀렸다고 진술함."))], ["박지훈"]);
    assert.deepEqual(harmBy("정하윤은 박지훈과 최유나가 번갈아 가며 자신의 팔을 꼬집었다고 진술함.").sort(), ["박지훈", "최유나"]);
  });

  it("tells by whom something was undergone", () => {
    assert.deepEqual(people("정하윤은 박지훈에게 머리채를 잡혔다고 주장함."), ["박지훈 → 정하윤 uncertain"]);
    assert.deepEqual(harmBy("제 자전거를 부순 학생은 박지훈으로 확인됨."), ["박지훈"]);
  });
});

describe("an account put right as it is told", () => {
  it("is of whoever it was after all", () => {
    const read = harmBy("팀장이 저한테 서류철을 던졌어요. 아니 팀장이 아니라 과장이요, 오 과장. 팀장님은 그날 출장이었어요.");
    assert.deepEqual(read, ["오 과장"]);
  });

  it("is of whoever the trouble is said to be with", () => {
    assert.deepEqual(harmBy("고모는 좋은 분이에요. 문제는 고모부인데요. 새벽에 전화해서 저한테 욕을 했어요."), ["고모부"]);
  });
});

describe("whoever stops a hand", () => {
  it("does no harm by it", () => {
    assert.ok(!harmBy("박 부장이 저한테 손을 들려고 하는데 최유나 대리님이 팔을 잡았어요.").some((who) => who.includes("최유나")));
    assert.ok(!harmBy("삼촌이 컵을 던지려 했으나 고모가 팔을 붙잡았습니다.").includes("고모"));
  });
});

describe("what must not be done", () => {
  it("is not done by whoever says so", () => {
    for (const text of ["선생님이 친구를 때리면 안 된다고 하셨어요.", "선생님께서 친구를 때리거나 욕하는 일이 있어서는 안 된다고 말씀하셨습니다."]) assert.deepEqual(harmBy(text), [], text);
  });
});

describe("whoever helps between two harms", () => {
  it("is not the one who goes on with it", () => {
    assert.deepEqual([...new Set(harmBy("박지훈이 저를 밀쳤어요. 최유나가 말려 줬어요. 그래도 제 가방을 던졌어요."))], ["박지훈"]);
    assert.deepEqual([...new Set(harmBy("삼촌이 저한테 욕을 했어요. 고모가 그만하라고 하셨어요. 그런데도 계속 욕을 했어요."))], ["삼촌"]);
    assert.deepEqual([...new Set(harmBy("박 부장이 화를 냈어요. 최유나 대리님은 자리에 계셨어요. 결국 서류를 바닥에 던졌어요."))], ["박 부장"]);
  });

  it("nor is whoever comes out to help the one who waits outside", () => {
    assert.deepEqual(harmBy("전 남자 친구가 학교 앞에서 기다렸어요. 최유나가 같이 나와 줬어요. 그런데도 제 팔을 잡아당겼어요."), ["전 남자 친구"]);
  });

  it("is it where the text says so", () => {
    assert.deepEqual(harmBy("최유나가 저를 도와줬어요. 그런데 어제는 최유나가 저를 때렸어요."), ["최유나"]);
  });
});

describe("what turns out not to be so", () => {
  it("is denied of whoever was thought to have done it", () => {
    assert.deepEqual(harmBy("박지훈이 제 우산을 부쉈다고 생각했는데 알고 보니 바람에 망가진 거였어요."), []);
  });

  it("is of whoever 범인 is said to be", () => {
    assert.deepEqual([...new Set(harmBy("범인은 박지훈이었어요. 제 우산을 발로 찼대요."))], ["박지훈"]);
  });
});

describe("whose what was harmed is", () => {
  it("is whoever has the body or the thing right after them", () => {
    assert.deepEqual(people("박지훈이 하윤이 뺨을 때렸어요."), ["박지훈 → 하윤 reported"]);
    assert.deepEqual(people("최 상병이 정 이병 멱살을 잡았습니다."), ["최 상병 → 정 이병 reported"]);
    assert.deepEqual(people("박지훈이 이서연 뒤통수 때림."), ["박지훈 → 이서연 reported"]);
    assert.deepEqual(people("삼촌이 고모 가방을 발로 찼어요."), ["삼촌 → 고모 reported"]);
    // 이 of a subject is no part of a name.
    assert.deepEqual(people("모르는 사람이 제 손목을 잡았어요."), ["모르는 사람 → 저 reported"]);
  });

  it("may be told by another clause", () => {
    assert.deepEqual(people("고모가 만든 의자를 박지훈이 발로 찼어요."), ["박지훈 → 고모 reported"]);
    assert.deepEqual(people("박지훈이 의자를 던져서 제 휴대폰이 깨졌어요."), ["박지훈 → 저 reported"]);
    assert.deepEqual(people("박지훈이 던진 컵에 제 옆자리 하윤이가 맞았어요.")[0], "박지훈 → 하윤 reported");
    assert.deepEqual(people("박지훈이 떠밀어서 최유나가 넘어졌어요."), ["박지훈 → 최유나 reported"]);
    assert.deepEqual(people("고모 자전거를 타고 나왔는데 관리인이 자전거를 걷어찼어요."), ["관리인 → 고모 reported"]);
  });
});

describe("who is said to have done it after all", () => {
  it("is told by 한 것 같아요, 그랬대요 and 한 게 아니에요", () => {
    assert.deepEqual(people("누가 제 차를 긁었어요. 옆집 아저씨가 한 것 같아요."), ["옆집 아저씨 → 나 (추정) uncertain"]);
    assert.deepEqual(people("고모가 저를 때렸다고 들었는데 사실은 삼촌이 그랬대요."), ["고모 → 저 denied", "삼촌 → 저 uncertain"]);
    assert.deepEqual(people("박지훈이 제 우산을 부러뜨렸다고 들었어요. 그런데 박지훈이 한 게 아니에요."), ["박지훈 → 저 denied", "박지훈 → 나 (추정) denied"]);
    assert.deepEqual(people("알고 보니 삼촌이 저를 욕했어요."), ["삼촌 → 저 reported"]);
  });

  it("is only heard where it is told as what people say", () => {
    assert.deepEqual(people("박지훈이 최유나를 때렸다고 합니다."), ["박지훈 → 최유나 uncertain"]);
    assert.deepEqual(people("박지훈이 고모에게 캔을 던졌다고 합니다."), ["박지훈 → 고모 uncertain"]);
    assert.deepEqual(told("최유나가 뺨을 맞았다고 저한테 털어놓았어요.").map(([who]) => who), ["최유나 → 저"]);
  });

  it("is no one where a sound is only heard, or someone unseen did it", () => {
    assert.deepEqual(people("복도에서 욕하는 소리가 들렸어요."), []);
    assert.deepEqual(people("누군가 뒤에서 제 등을 쳤어요. 옆에 있던 최유나도 놀랐어요.").filter((who) => /→/.test(who)), []);
  });
});

describe("a game, a play and a laugh", () => {
  it("are no harm", () => {
    assert.ok(!kinds("축구를 하다가 박지훈이 찬 공에 맞았어요.").includes("violence"));
    assert.ok(!kinds("고모가 연극에서 저를 때리는 장면이 있어요.").includes("violence"));
    assert.ok(!kinds("최유나가 배꼽을 잡고 웃었어요.").includes("violence"));
    // What comes after the game, or of a quarrel in it, is.
    assert.deepEqual(kinds("축구가 끝나고 박지훈이 저를 때렸어요."), ["violence"]);
    assert.deepEqual(kinds("축구를 하다가 박지훈이 시비를 걸고 저를 때렸어요.").filter((kind) => kind !== "other"), ["violence"]);
  });
});

describe("a record of others", () => {
  it("tells its people apart by what they are called there", () => {
    assert.deepEqual(people("상대 학생이 신고 학생의 가방을 던졌음."), ["상대 학생 → 신고 학생 reported"]);
    assert.deepEqual(people("302호 거주자가 402호 거주자의 현관문을 발로 찼음."), ["302호 거주자 → 402호 거주자 reported"]);
    assert.deepEqual(people("3학년이 제 가방을 던졌어요."), ["3학년 → 저 reported"]);
  });

  it("means whoever says so by 자신, and turns nothing round that was heard or undergone", () => {
    assert.equal(people("정하윤은 박지훈이 자신을 밀쳤다고 말했다.")[0], "박지훈 → 자신 (정하윤 추정) uncertain");
    assert.deepEqual(people("최유나는 고객에게 심한 욕을 들었다고 진술했다."), ["고객 → 최유나 uncertain"]);
    assert.deepEqual(people("최유나는 박지훈에게 \"찾아가서 부숴 버리겠다\"는 말을 들었어요."), ["박지훈 → 최유나 reported"]);
    assert.deepEqual(people("박지훈이 고모를 때렸다는 말이 동네에 돌아요."), ["박지훈 → 고모 uncertain"]);
  });
});

describe("whom harm goes on to", () => {
  it("is whoever was called or asked right before", () => {
    assert.deepEqual(people("팀장님이 박지훈을 불러서 고함을 질렀어요."), ["팀장님 → 박지훈 reported"]);
    assert.equal(people("조카가 울고 있길래 물어보니 박지훈이 돌을 던졌대요.")[0], "박지훈 → 조카 uncertain");
    assert.equal(people("최유나가 울길래 물어보니 박지훈이 자기 머리를 잡아당겼다고 했어요.")[0], "박지훈 → 최유나 uncertain");
  });

  it("is both of two people, whatever stands between them", () => {
    assert.deepEqual(people("삼촌이 저와 제 친구 박지훈한테 고함을 쳤어요.").sort(), ["삼촌 → 박지훈 reported", "삼촌 → 저 reported"]);
  });

  it("is whoever the thing is said to be of afterwards", () => {
    assert.deepEqual(people("박지훈이 의자를 발로 찼어요. 의자는 고모 거예요."), ["박지훈 → 고모 (추정) reported"]);
  });
});

describe("who did it, where the clause leaves them out", () => {
  it("is whoever did harm before, and not who only watched or was to blame for something else", () => {
    assert.equal(people("삼촌이 고모를 밀쳤어요. 이모가 보고 있었어요. 그다음엔 저한테도 욕을 했어요.").at(-1), "삼촌 (추정) → 저 reported");
    assert.equal(people("삼촌한테 욕을 들었어요. 잘못은 고모가 했는데 저한테 그랬어요.").at(-1), "삼촌 (추정) → 저 reported");
  });

  it("is never the one who writes for want of anyone else", () => {
    assert.deepEqual(people("화가 나서 접시를 깨뜨렸어요."), []);
    assert.deepEqual(people("고모가 제 아끼는 컵을 던졌어요."), ["고모 → 나 (추정) reported"]);
  });

  it("is no one a clause only calls someone, or fears in jest", () => {
    assert.deepEqual(people("저를 사기꾼이라고 욕하는 쪽지가 붙어 있었어요."), []);
    assert.ok(!people("엄마한테 맞아 죽겠다고 했어요.").some((who) => who.startsWith("엄마")));
  });

  it("goes on in what someone tells with 거든", () => {
    assert.deepEqual(people("삼촌이 고모한테 컵을 던졌거든, 그래서 제가 치웠어요."), ["삼촌 → 고모 reported"]);
  });
});

describe("what was not meant, or not done", () => {
  it("is no harm", () => {
    assert.deepEqual(kinds("제가 실수로 고모 컵을 깨뜨렸어요."), ["other"]);
    assert.ok(!kinds("저는 옆에서 사다리를 잡고 있었어요.").includes("violence"));
    assert.ok(!kinds("원장님이 저한테 고함을 치거나 때리지 말라고 했어요.").some((kind) => /violence|threat/.test(kind)));
    // Said so by whoever did it, it is only their word.
    assert.equal(kinds("박지훈이 저를 밀쳤어요. 실수였다고 하네요.")[0], "violence");
  });
});

describe("who is named after what they did", () => {
  it("is who did it, in every way it is written", () => {
    for (const text of ["저한테 욕을 한 사람은 김민수예요.", "저한테 욕을 한 건 김민수예요.", "저한테 욕한 사람은 선도부 김민수."]) assert.deepEqual(people(text), ["김민수 → 저 reported"], text);
    assert.deepEqual(people("저를 때린 사람은 옆집 아저씨."), ["옆집 아저씨 → 저 reported"]);
    assert.deepEqual(people("저한테 막말을 한 사람은 고모 본인이에요."), ["고모 → 저 reported"]);
    // One person, and no one who said anything.
    assert.deepEqual(people("그중 한 사람이 저를 밀쳤어요."), ["한 사람 → 저 reported"]);
  });

  it("is no one where it is not known who did it, and not the writer for what goes round", () => {
    for (const text of ["포스터를 찢은 학생은 특정되지 않았어요.", "제가 박지훈을 때렸다는 소문이 돌아요.", "윗집 공사 때문에 벽을 치는 소리가 들려요.", "수학이 나를 때렸다."]) assert.deepEqual(people(text), [], text);
  });

  it("may be known only by what they go by", () => {
    assert.deepEqual(people("천둥이라는 사람이 저를 욕했어요."), ["천둥이라는 사람 → 저 reported"]);
    assert.deepEqual(people("별명이 불도저인 애가 제 필통을 밟았어요."), ["불도저 → 저 reported"]);
    assert.deepEqual(people("조장 '호랑이'가 최유나에게 욕을 했어요."), ["호랑이 → 최유나 reported"]);
    assert.deepEqual(people("서이든이 저를 꼬집었어요."), ["서이든 → 저 reported"]);
  });
});

describe("whom words and blows are for", () => {
  it("is whoever has 한테, unless what is said takes it", () => {
    assert.deepEqual(people("삼촌이 고모한테 가만 안 둔다고 협박했어요."), ["삼촌 → 고모 reported"]);
    assert.deepEqual(people("삼촌이 고모한테 그만두라고 했어요."), ["삼촌 → 고모 reported"]);
    assert.deepEqual(people("점장님이 알바한테 손님들 다 있는데 소리를 질렀어요."), ["점장님 → 알바 reported"]);
    assert.deepEqual(people("옆집 아줌마가 고모한테 \"조용히 해라\" 하면서 소리를 질렀어요."), ["옆집 아줌마 → 고모 reported"]);
    assert.deepEqual(people("박지훈은 이서연에게 팔을 꼬집혔어요."), ["이서연 → 박지훈 reported"]);
  });

  it("is both of those called or named together", () => {
    assert.deepEqual(people("팀장님은 저와 유빛나 씨를 불러서 욕을 했어요.").sort(), ["팀장님 → 유빛나 reported", "팀장님 → 저 reported"]);
    assert.deepEqual(people("삼촌이 저와 제 동생 하윤이의 귀를 잡아당겼어요.").sort(), ["삼촌 → 저 reported", "삼촌 → 하윤 reported"]);
    assert.deepEqual(people("작업반장이 저와 티엔을 밀쳤어요.").sort(), ["작업반장 → 저 reported", "작업반장 → 티엔 reported"]);
  });

  it("is whoever is fond of the thing", () => {
    assert.equal(people("삼촌이 컵을 던졌어요. 컵은 고모가 아끼던 거예요.")[0], "삼촌 → 고모 (추정) reported");
  });
});

describe("whose word it is", () => {
  it("is not taken for who did it", () => {
    assert.deepEqual(told("고모가 전화로 알려 주기를, 삼촌이 이모에게 컵을 던졌다고 합니다."), [["삼촌 → 이모", "컵을 던졌다고 합니다", "uncertain"]]);
    assert.ok(!people("애들이 제가 박지훈을 때렸다고 해요. 저는 안 때렸어요.").some((who) => who.startsWith("애들 → 박지훈")));
    assert.deepEqual(people("저와 최유나가 자리를 바꿨다는 이유로 서류를 던졌어요."), []);
  });

  it("threatens or insults where it is given word for word", () => {
    assert.deepEqual(kinds("사장님이 저한테 \"야 이놈아\" 하셨어요."), ["threat"]);
    assert.deepEqual(kinds("팀장님이 저한테 \"일 못 하게 만들겠다\"고 했어요."), ["threat"]);
    // Nor is it harm to bump into someone, to act in a play, or to be told not to.
    assert.ok(!kinds("어떤 분이랑 세게 부딪쳤어요.").includes("violence"));
    assert.ok(!kinds("조카가 연극에서 악당 역을 맡았어요. 친구를 밀치는 장면을 연습해요.").includes("violence"));
    assert.ok(!kinds("원장님이 절대 욕하지 말고 손대지 말라고 했어요.").some((kind) => /violence|threat/.test(kind)));
  });

  it("owns up to what is told next", () => {
    assert.equal(people("제가 잘못했어요. 화가 나서 고모 등을 떠밀었어요.").at(-1), "나 (추정) → 고모 reported");
  });
});

describe("a story with more than one other person in it", () => {
  it("goes on with whoever did harm, over the one who stood in between, gave or lent", () => {
    assert.deepEqual(harmBy("박지훈이 제 우산을 부러뜨렸어요. 이서연이 새 우산을 빌려줬어요. 그다음 날에는 제 등을 밀쳤어요."), ["박지훈", "박지훈"]);
    assert.deepEqual(harmBy("박지훈이 제 어깨를 쳤어요. 최유나가 두 사람 사이를 막아섰어요. 그래도 멈추지 않고 제 가방을 던졌어요."), ["박지훈", "박지훈"]);
    assert.deepEqual(harmBy("고모부가 던진 컵에 맞았어요. 고모가 달려와 고모부를 떼어 놓았어요. 그 뒤로도 저를 죽이겠다고 협박했어요."), ["고모부", "고모부"]);
    assert.deepEqual(harmBy("박지훈이 저를 때렸어요. 최유나는 옆에서 그걸 들었어요. 그 뒤에도 제 자료를 지우겠다고 협박했어요."), ["박지훈", "박지훈"]);
    // Whoever was just brought up, and whoever a home was shared with.
    assert.deepEqual(harmBy("지난달에 새로 온 박 부장님이 제 자리를 옮겼어요. 최유나가 같이 따져 줬어요. 어제는 제 컵을 바닥에 던졌어요."), ["박 부장님"]);
    assert.deepEqual(harmBy("저번에 말한 염 과장 있잖아. 오늘 또 나한테 상자를 던졌어."), ["염 과장"]);
    assert.deepEqual(harmBy("최유나와 1년 만나다 헤어졌어요. 고모가 저희 집에 와서 같이 지냈어요. 고모는 밤마다 문단속을 해 줬어요. 그 뒤로 하루에 서른 번씩 전화하고, 안 만나 주면 회사로 찾아가겠다고 문자를 보냈어요."), ["최유나"]);
  });

  it("names no one but the one it was, or no one where that cannot be told", () => {
    assert.ok(harmBy("저는 고3 조카를 키우는 삼촌입니다. 조카는 편의점에서 일합니다. 점장이 월급을 안 줬답니다. 같이 일하는 누나는 그만뒀대요. 조카가 따지자 까분다며 욕을 했답니다.").every((who) => who === "점장"));
  });

  it("keeps to the one the sentence is told of, over a clause of someone else's", () => {
    assert.deepEqual(harmBy("박지훈은 최유나가 말렸는데도 저를 때렸어요."), ["박지훈"]);
    assert.deepEqual(people("시누이는 시아버지가 부르면 저를 욕해요."), ["시누이 → 저 reported"]);
    assert.deepEqual(harmBy("박지훈 말고 최유나가 제 우산을 부러뜨렸어요."), ["최유나"]);
  });
});

describe("what was taken back", () => {
  it("is no longer told as done", () => {
    assert.deepEqual(harmBy("처음에는 박지훈이 저를 밀었다고 했어요. 다시 물어보니 서로 부딪쳤대요."), []);
    assert.deepEqual(harmBy("같은 반 아이가 박지훈이 때렸다고 신고했어요. 나중에 착각했다며 사과했어요."), []);
    assert.deepEqual(people("최유나가 정하윤을 때렸다는 소문이 돌았어요. 알고 보니 잘못 들은 말이었어요."), ["최유나 → 정하윤 denied"]);
  });

  it("is denied by whoever says it was never done", () => {
    assert.deepEqual(people("박지훈이 저를 때린 적 없다고 했어요."), ["박지훈 → 저 denied"]);
    assert.deepEqual(people("박지훈이 저를 때리지 않았다고 했어요."), ["박지훈 → 저 denied"]);
    assert.deepEqual(people("박지훈은 최유나를 때리지 않았다고 진술했다."), ["박지훈 → 최유나 denied"]);
    // Being run down is none of that, nor is a threat with 않겠다.
    assert.deepEqual(people("사장님이 손님들 앞에서 저한테 못 배웠다고 하셨어요."), ["사장님 → 저 reported"]);
    assert.deepEqual(people("박지훈이 안 갚으면 가만두지 않겠다고 했어요."), ["박지훈 → 나 (추정) reported"]);
  });
});

describe("what is done for someone, in play or by name only", () => {
  it("is no harm", () => {
    for (const text of ["고모가 저를 일으켜 의자에 앉혔어요.", "박지훈이 차 안을 같이 뒤져 주었어요.", "고모가 활짝 웃으며 떡을 주셨어요.", "외가 사촌들이랑 눈싸움을 했어요. 박지훈이 큰 눈덩이를 저한테 던졌어요.", "박지훈이랑 피구를 했어요. 저는 공에 맞았어요.", "박지훈이 저를 형이라고 불렀어요."]) assert.deepEqual(harmBy(text), [], text);
  });

  it("is harm all the same where the words say so", () => {
    assert.deepEqual(harmBy("박지훈이 저를 월급 도둑이라고 불렀어요."), ["박지훈"]);
    assert.deepEqual(harmBy("최유나가 저를 보고 낄낄 웃었어요."), ["최유나"]);
    assert.deepEqual(harmBy("외가 사촌들이랑 눈싸움을 했어요. 박지훈이 일부러 돌을 넣은 눈덩이를 저한테 던졌어요."), ["박지훈"]);
    assert.deepEqual(harmBy("박지훈이랑 피구를 했어요. 박지훈이 제 얼굴을 때렸어요."), ["박지훈"]);
  });
});

describe("who someone is, by a name no list has or by how they look", () => {
  it("is read beside a post, a rank or a friend", () => {
    assert.deepEqual(harmBy("피건호 병장이 저한테 욕을 했어요."), ["피건호 병장"]);
    assert.deepEqual(harmBy("국판돌 어르신이 저한테 소리를 질렀어요."), ["국판돌 어르신"]);
    assert.deepEqual(harmBy("친구 장보늬가 저를 놀렸어요."), ["장보늬"]);
    assert.deepEqual(harmBy("추 사장이라는 분이 저한테 욕을 했어요."), ["추 사장"]);
    assert.deepEqual(people("키 큰 형이 제 가방을 뺏었어요."), ["키 큰 형 → 저 reported"]);
  });

  it("is no one where the word is a thing", () => {
    assert.deepEqual(people("제가 부친 전을 고모가 버렸어요."), ["고모 → 저 reported"]);
    assert.deepEqual(people("흰 차가 서 있었어요."), []);
    assert.deepEqual(people("박지훈이 등을 떠밀었어요."), ["박지훈 → 나 (추정) reported"]);
    assert.deepEqual(people("창문 너머로 박지훈이 제 멱살을 잡았어요."), ["박지훈 → 저 reported"]);
  });
});

describe("whom a story goes on with", () => {
  it("is whoever I had just spoken to, after 그러자 and 그랬더니", () => {
    assert.deepEqual(harmBy("오빠가 술을 마시고 들어왔어요. 현관에서 신발장을 발로 찼어요. 엄마는 방에서 나오지 않았어요. 저는 오빠한테 그만 자라고 했어요. 그러자 제 팔을 꽉 잡고 거실로 끌고 갔어요."), ["오빠", "오빠"]);
  });

  it("is not whoever helped, only passed it on, or had the same done to them", () => {
    assert.deepEqual(harmBy("박지훈 팀장은 1월부터 제 메일에 답을 안 해요. 후배 최유나는 회신 내용을 저한테 보여 줬어요. 지난 금요일에는 전 직원 앞에서 저를 월급 도둑이라고 불렀어요."), ["박지훈 팀장"]);
    assert.deepEqual(harmBy("박지훈이 저를 밀쳤어요. 경비 아저씨가 박지훈을 꾸짖었어요. 제 가방도 걷어찼어요."), ["박지훈", "박지훈"]);
    assert.deepEqual(harmBy("네가 조심하라고 했던 박지훈 말이야. 이제는 과제까지 해 달래. 최유나는 지난 학기에 돈까지 줬대. 내가 싫다고 하니까 졸업 못 하게 해 준다고 협박했어."), ["박지훈"]);
  });

  it("is whoever was just named or asked after", () => {
    assert.deepEqual(harmBy("새 조리장 이름은 진삼례입니다. 영양사 선생님은 순번대로 하라고 했습니다. 동료 언니도 제 편을 들어 주었습니다. 그래도 저를 솥 앞에 세우고 꾀병이라며 비웃었습니다."), ["진삼례"]);
    assert.ok(harmBy("우리 과 복학생 여상훈 알지? 어제 술자리에서 후배 뒤통수를 때렸어.").every((who) => who === "여상훈"));
    assert.deepEqual(harmBy("담당자는 박지훈 씨예요. 저한테 소리를 질렀어요."), ["박지훈"]);
  });

  it("may be the one a thing belongs to, whose name ends as a subject does", () => {
    assert.deepEqual(harmBy("삼촌이 요즘 동생 하윤이한테 소리를 지르세요. 고모가 와서 타이르고 가셨어요. 그날 밤에는 하윤이 책가방을 마당에 던지셨어요."), ["삼촌", "삼촌"]);
    assert.deepEqual(people("고모가 준 책을 삼촌이 찢었어요.")[0], "삼촌 reported");
  });
});

describe("what is said or done with no harm in it", () => {
  it("is a quarrel, a hand held in kindness, or a word to keep someone from it", () => {
    for (const text of ["동생이랑 또 싸웠어요.", "고모가 퇴근길에 제 손을 잡고 병원에 가 보자고 했어요.", "고모는 신고하면 둘 다 잘린다고 저를 말렸어요.", "언니 나 상담 좀.", "어제는 답장이 늦었다고 핸드폰을 벽에 던졌어요."]) assert.deepEqual(harmBy(text), [], text);
  });

  it("is what an office or whoever was told says it will do", () => {
    assert.deepEqual(harmBy("박지훈이 초소 유리를 깼어요. 소장이 와서 유리값을 청구하겠다고 했어요."), ["박지훈"]);
    assert.deepEqual(harmBy("새벽에 박지훈이 저를 밀쳤어요. 센터장님께 전화로 보고했어요. 센터장님은 날이 밝으면 오겠다고 하셨어요."), ["박지훈"]);
  });

  it("is harm where the words tell of it, whatever it was for", () => {
    assert.deepEqual(harmBy("오전에 박지훈이 문을 늦게 열었다고 저한테 반말로 욕을 했어요."), ["박지훈"]);
  });

  it("was not so, once the one who writes says it", () => {
    assert.deepEqual(harmBy("최유나는 박지훈이 정하윤을 밀었다고 했어요. 박지훈은 정하윤을 때린 적이 없어요."), []);
    assert.deepEqual(harmBy("박지훈이 학급비를 가져갔다는 소문이 돌았어요. 이서연은 박지훈이 봉투를 뒤졌다고 말했어요. 박지훈은 아무것도 가져가지 않았어요."), []);
  });
});

describe("who is called something, and by whom", () => {
  it("is not the one who writes, who was called so", () => {
    assert.ok(!harmBy("박지훈이 저를 친구 목록에서 지웠어요. 게시판에는 내가 거지라고 써 놓았어요.").some((who) => /^(?:나|내|저|제)$/.test(who)));
    assert.deepEqual(harmBy("저는 박지훈이 도둑이라고 했어요."), []);
    assert.deepEqual(people("제가 도둑이라고 박지훈이 소문냈어요."), ["박지훈 → 저 reported"]);
  });

  it("is not whoever the letter is written to", () => {
    assert.deepEqual(people("서윤아, 전에 네가 조심하라고 했던 박지훈 말이야. 어제 나를 협박했어."), ["박지훈 (추정) → 나 reported"]);
  });
});

describe("a text that leaves no one to have done it", () => {
  it("is read to its end all the same", () => {
    const odd = ["둘이 서로 그랬대요.", "두 사람 다 아니래요.", "누가 누구를 때렸는지 모르겠어요.", "저랑 저는 아니에요.", "그 사람이 그 사람을 불렀어요.", "언니가 말렸는데도 둘이 싸웠어요.", "제가 저를 때렸어요.", "셋이서 둘을 밀쳤대요.", "박지훈 말고 최유나 말고 고모요.", "그러자 그랬더니 그랬어요."];
    for (const first of odd) for (const then of odd) assert.doesNotThrow(() => inspectText(`${first} ${then} 제 가방을 던졌어요.`, { referenceDate: "2026-12-20", own: true }), `${first} ${then}`);
  });
});

describe("harm done back, and to whoever steps in", () => {
  it("is mine where I say so, and theirs who did it before otherwise", () => {
    assert.deepEqual(people("고모가 저를 꼬집어서 저도 꼬집었어요."), ["고모 → 저 reported", "저 → 고모 reported"]);
    assert.deepEqual(people("삼촌이 저를 밀쳤고 저도 맞받아 밀쳤어요."), ["삼촌 → 저 reported", "저 → 삼촌 reported"]);
    assert.deepEqual(harmBy("삼촌이 저를 밀쳤어요. 고모가 삼촌을 말렸어요. 그러다 고모까지 밀쳤어요."), ["삼촌", "삼촌"]);
    assert.deepEqual(harmBy("박지훈이 저를 꼬집었고 최유나도 저를 꼬집었어요."), ["박지훈", "최유나"]);
  });
  it("came from me where someone says it did, as they say", () => {
    assert.deepEqual(people("박지훈이 저한테 꼬집혔다고 우겨요."), ["저 → 박지훈 uncertain"]);
    assert.deepEqual(people("이모부로부터 구타를 당했습니다."), ["이모부 → 나 (추정) reported"]);
    assert.deepEqual(people("박지훈은 저를 꼬집은 적 없대요."), ["박지훈 → 저 denied"]);
  });
});

describe("words that stop harm, and words that are harm", () => {
  it("are told apart by whom they are said to, and by who did harm before", () => {
    assert.deepEqual(harmBy("이서연이 왔어요. 박지훈이 저한테 비키라고 고함을 쳤어요. 그러고는 제 우산을 부러뜨렸어요."), ["박지훈", "박지훈"]);
    assert.deepEqual(harmBy("박지훈이 저를 꼬집었어요. 이서연이 하지 말라고 소리쳤어요. 그런데도 또 꼬집었어요."), ["박지훈", "박지훈"]);
    assert.deepEqual(harmBy("이서연이 전화했어요. 고모가 저한테 신고하지 말라고 소리를 질렀어요. 밤에는 제 컵을 던졌어요."), ["고모", "고모"]);
  });
  it("are no threat where nothing in them is, though they stand in quotation marks and are said to me", () => {
    for (const said of ['"우산 챙겨"라고', "“거실 불 좀 꺼 줘”라고", "'주말에 뭐 해?'라고", '"택배가 왔네"라고', "버스가 늦는다고", "고맙다고", "창문은 그냥 두라고"]) assert.deepEqual(harmBy(`이서연이 저한테 ${said} 했어요.`), [], said);
    for (const said of ['"너 같은 건 없어도 돼"라고', "“가만 안 둬”라고", "'머리는 폼이야?'라고", "가만두지 않겠다고", "쓰레기 같다고"]) assert.deepEqual(kinds(`박지훈이 저한테 ${said} 했어요.`), ["threat"], said);
    assert.deepEqual(kinds("고모가 저를 번개라고 불렀어요."), ["communication"]);
    assert.deepEqual(kinds("고모가 저를 똥개라고 불렀어요."), ["threat"]);
  });
  it("are about whoever they are of, and not whoever hears them", () => {
    assert.deepEqual(people("고모가 삼촌한테 제 흉을 봤어요."), ["고모 → 저 reported"]);
    assert.deepEqual(people("박지훈이 이서연한테 저를 욕했어요."), ["박지훈 → 저 reported"]);
    assert.deepEqual(people("이서연이 박지훈을 학교에 신고했어요."), ["이서연 → 박지훈 reported"]);
  });
});

describe("an account of harm", () => {
  it("stands though something else is denied after it", () => {
    for (const after of ["박지훈은 한 번도 미안하다고 하지 않았어요.", "박지훈은 약값을 준 적이 없어요.", "경찰이 저한테 다시 물어봤어요.", "박지훈은 제가 착각했다고 해요.", "그전에는 그런 일이 없었어요."])
      assert.equal(people(`이서연이 박지훈이 저를 꼬집었다고 신고했어요. ${after}`)[0], "박지훈 → 저 uncertain", after);
  });
  it("is taken back by what becomes of it, in one sentence or two", () => {
    assert.deepEqual(people("박지훈이 저를 꼬집었다는 말이 돌았지만 사실이 아니었어요."), ["박지훈 → 저 denied"]);
    assert.equal(people("고모가 저를 밀었다고 했는데 알고 보니 제가 미끄러진 거였어요.")[0], "고모 → 저 denied");
    assert.equal(people("이서연이 고모가 저를 밀었다고 했어요. 그런데 사실이 아니었어요.")[0], "고모 → 저 denied");
    assert.equal(people("고모가 제 우산을 부러뜨렸다고 오해했어요.")[0], "고모 → 저 denied");
  });
  it("is no doing of whoever passes it on", () => {
    assert.deepEqual(harmBy("최유나가 박지훈이 이서연을 꼬집었다고 했어요. 선생님은 모르셨어요."), ["박지훈"]);
    assert.deepEqual(harmBy("이서연이 제 우산을 부러뜨린 건 박지훈이라고 했어요."), ["박지훈"]);
    assert.deepEqual(harmBy("저를 꼬집은 애는 박지훈이에요."), ["박지훈"]);
    assert.deepEqual(harmBy("제 우산을 부러뜨린 가해자는 최유나입니다."), ["최유나"]);
  });
});

describe("harm that only looks like a game, a scene or a slip", () => {
  it("is harm where the word is of something else, or of whoever it was done to", () => {
    for (const text of [
      "박지훈이 야구방망이로 제 우산을 쳤어요.", "박지훈이 배구화로 저를 걷어찼어요.", "고모가 저를 꼬집었고 그 장면이 복도 CCTV에 찍혔어요.", "박지훈이 저를 걷어찼어요. 저는 미끄러져서 무릎을 다쳤어요.",
      "제가 실수로 물을 엎었는데 고모가 제 뺨을 때렸어요.", "박지훈이 저를 꼬집었어요. 일부러 그런 건 아니라고 변명했어요.", "고모가 제 멱살을 잡고 나갔어요.", "고모가 제 손을 거칠게 잡고 약값을 내라고 했어요.",
    ]) assert.ok(kinds(text).includes("violence"), text);
  });
  it("is none where it was played, or not meant by whoever did it", () => {
    for (const text of ["농구를 하다가 박지훈이 제 팔을 쳤어요.", "눈싸움을 하다가 고모가 저한테 눈을 던졌어요.", "고모가 팔꿈치로 제 얼굴을 쳤어요. 실수였어요.", "박지훈이 제 우산을 밟았어요. 실수로 그런 거라 괜찮다고 했어요.", "고모가 제 손을 꼭 잡고 같이 울었어요."])
      assert.ok(!kinds(text).includes("violence"), text);
  });
});

describe("whoever comes, is called or is met", () => {
  it("is not the one who did the harm before", () => {
    assert.deepEqual(harmBy("손님이 저를 밀쳤어요. 고모가 경찰을 불렀어요. 끌려 나가면서 욕을 했어요."), ["손님", "손님"]);
    assert.deepEqual(harmBy("박지훈이 저를 꼬집었어요. 다음 날 최유나를 만났어요. 어깨를 토닥이면서 괜찮냐고 물었어요."), ["박지훈"]);
    assert.deepEqual(harmBy("박지훈이 저를 꼬집었어요. 다음 날 최유나를 만났어요. 그 뒤로도 저를 꼬집었어요."), ["박지훈", "박지훈"]);
    assert.deepEqual(kinds("삼촌이 고모를 때렸어요. 제가 삼촌을 밀어냈어요."), ["violence", "other"]);
    assert.deepEqual(harmBy("모르는 번호로 전화가 왔는데 받자마자 \"밤길 조심해\" 하고 끊었어요. 고모가 옆에 있었어요."), []);
  });
  it("is threatened aloud by whoever says so, though not sure whom it was said to", () => {
    assert.deepEqual(harmBy("박지훈이 최유나를 자르겠다고 협박했어요. 인사팀이 조사했어요."), ["박지훈"]);
    assert.equal(people("박지훈이 저를 꼬집은 게 맞나요?")[0], "박지훈 → 저 uncertain");
    assert.deepEqual(people("박지훈이 나 꼬집음 ㅠㅠ"), ["박지훈 → 나 reported"]);
    assert.equal(kinds("고모한테 따돌림을 당했어요.")[0], "other");
    assert.equal(kinds("고모에게 사과받았어요.")[0], "communication");
    assert.equal(kinds("고모한테 밀려서 넘어졌어요.")[0], "violence");
  });
});

describe("the words between quotation marks", () => {
  it("point at whoever says them and whoever hears them", () => {
    assert.deepEqual(people("고모가 \"나 삼촌한테 맞았어\"라고 했어요."), ["삼촌 → 고모 (추정) uncertain"]);
    assert.deepEqual(people("최유나가 저한테 \"정하윤이 제 우산을 부러뜨렸어요\"라고 했어요."), ["정하윤 → 최유나 (추정) uncertain", "최유나 → 저 reported"]);
    assert.deepEqual(people("이서연이 저한테 \"정하윤이 네 우산을 부러뜨렸어\"라고 했어요."), ["정하윤 → 나 (추정) uncertain", "이서연 → 저 reported"]);
    assert.deepEqual(people("제가 이모한테 \"저 고모한테 맞았어요\"라고 했어요."), ["고모 → 저 reported", "저 → 이모 reported"]);
    assert.deepEqual(harmBy("고모가 저한테 \"네가 먼저 밀쳤잖아\"라고 했어요."), []);
    assert.equal(people("삼촌은 병원에 갔어요. 하윤이가 울면서 왔어요. \"나 삼촌한테 맞았어\"라고 했어요.").at(-1), "삼촌 → 하윤 (추정) uncertain");
  });
  it("threaten whoever hears them, and come from whoever says them", () => {
    for (const said of ["오늘 맞을래?", "맞고 싶어?", "우산 부러뜨릴 거야", "꼬집어 줄까?", "너 가만 안 둘 거야"]) {
      const text = `박지훈이 저한테 "${said}"라고 했어요.`;
      assert.deepEqual([people(text), kinds(text)], [["박지훈 → 저 reported"], ["threat"]], text);
    }
    assert.deepEqual(people("고모부가 이서연한테 \"너 맞을래?\"라고 했어요."), ["고모부 → 이서연 reported"]);
    assert.deepEqual(people("고모부가 저한테 맞았다고 우겨요."), ["저 → 고모부 uncertain"]);
    assert.deepEqual(kinds("고모부가 \"두고 보자\"라며 전화를 끊었어요."), ["threat"]);
    for (const text of ["고모가 \"잘 자\"라며 전화를 끊었어요.", "박지훈이 저한테 \"우산 빌려 줄까?\"라고 했어요.", "이모가 \"옷 잘 샀다\" 이러더라고요.", "이모가 죽고 싶다고 했어요.", "이서연이 \"걱정 마, 내가 버려 줄게\"라고 했어요."])
      assert.ok(!kinds(text).includes("threat"), text);
  });
  it("run over several sentences and are still of whoever says them", () => {
    assert.deepEqual([people("고모부가 \"설거지는 다 했니? 너 같은 놈은 나가\"라고 했어요."), kinds("고모부가 \"설거지는 다 했니? 너 같은 놈은 나가\"라고 했어요.")], [["고모부 → 나 (추정) reported"], ["threat"]]);
    assert.deepEqual(kinds("이모가 \"설거지는 다 했니? 고마워\"라고 했어요."), ["communication"]);
  });
  it("refuse without denying anything that was done", () => {
    for (const text of ["고모부가 \"월세 못 줘\"라고 했어요.", "이모가 \"이제 안 갈 거야\"라고 했어요.", "고모부가 돈 못 준다며 전화를 끊었어요."]) assert.match(people(text).join(), / reported$/, text);
    assert.match(people("고모부가 \"안 꼬집었어\"라고 했어요.").join(), / denied$/);
  });
  it("take someone to task where another has done harm", () => {
    assert.deepEqual(harmBy("삼촌이 이모를 밀쳤어요. 제가 \"삼촌!\" 하고 소리쳤어요."), ["삼촌"]);
    assert.deepEqual(harmBy("삼촌이 저를 꼬집었어요. 이모가 와서 \"당신 미쳤어요?\"라고 소리쳤어요."), ["삼촌"]);
    assert.deepEqual(harmBy("삼촌이 저한테 \"너 뭐 하는 거야\"라고 소리쳤어요."), ["삼촌"]);
  });
});

describe("what was not done after all, and what was", () => {
  it("is told apart by whoever says so and by how close it came", () => {
    assert.deepEqual(people("고모부가 저를 밀칠 뻔했어요."), ["고모부 → 저 denied"]);
    assert.ok(!people("고모부가 제 팔을 붙잡고 놔주지 않았어요.").some((line) => / denied$/.test(line)));
    // What the one who writes tells of stands beside what the other says of it.
    assert.deepEqual(told("고모부가 저를 꼬집었는데 안 꼬집었대요.").map(([, , how]) => how), ["reported", "denied"]);
    assert.equal(people("삼촌이 저를 꼬집었어요. 아니, 고모부가 꼬집었어요.")[0], "삼촌 → 저 denied");
    assert.equal(people("삼촌이 저를 꼬집었어요. 제가 잘못 봤어요. 고모부였어요.")[0], "삼촌 → 저 denied");
    assert.equal(people("저는 삼촌이 저를 밀쳤다고 했어요. 알고 보니 제가 미끄러진 거였어요.")[0], "삼촌 → 저 denied");
    assert.equal(people("삼촌이 저를 꼬집었어요. 아니 진짜 꼬집었다니까요.")[0], "삼촌 → 저 reported");
    assert.equal(people("고모가 이모를 밀쳤다는 소문이 돌았어요. 이모는 잘못 안 했어요.")[0], "고모 → 이모 uncertain");
  });
});

describe("whoever a clause leaves out", () => {
  it("is not whoever it was done to as well, or only told of it", () => {
    assert.deepEqual(harmBy("저를 꼬집고 이모까지 꼬집었어요."), []);
    assert.deepEqual(harmBy("이모까지 저한테 욕했어요."), ["이모"]);
    assert.deepEqual(harmBy("고모부가 제 우산을 부러뜨렸어요. 이모가 저한테 전화해 줬어요. 제가 가서 \"왜 그러세요\"라고 따졌어요. 그러자 저를 밀쳤어요."), ["고모부", "고모부"]);
    assert.deepEqual(harmBy("고모부가 저를 밀쳤어요. 가게 주인이 내쫓았어요. 그러자 밖에서 저를 꼬집었어요."), ["고모부", "고모부"]);
    assert.equal(people("고모부가 저를 꼬집었어요. 이모가 경찰을 불렀어요. 집에 돌아가서 최유나한테 말했어요.").at(-1), "나 (추정) → 최유나 reported");
    assert.deepEqual(people("고모부가 제 짝을 꼬집었어요."), ["고모부 → 제 짝 reported"]);
  });
  it("did harm though a rescue, a game, a toy or a slip is told of beside it", () => {
    for (const text of [
      "고모부가 저를 걷어찼어요. 이모가 저를 구해 줬어요.", "대사를 까먹었다고 연극 선생님이 저를 꼬집었어요.", "물총을 잃어버렸다고 고모부가 저를 꼬집었어요.", "농구 중계를 보다가 고모부가 저한테 리모컨을 던졌어요.",
      "실수로 물을 엎었는데 고모부가 저를 꼬집었어요.", "고모부가 제 멱살을 잡아서 계단에서 떨어질 뻔했어요.",
    ]) assert.ok(kinds(text).includes("violence"), text);
    for (const text of ["실수로 이서연이 제 발을 밟았어요.", "연극에서 박지훈이 저를 밀치는 역할이에요.", "이모가 제 손을 잡았어요. 손이 따뜻했어요.", "이모가 넘어질 뻔한 저를 붙잡았어요."]) assert.ok(!kinds(text).includes("violence"), text);
  });
});

describe("harm in every way it is said", () => {
  it("is of whoever did it, whatever the verb ends in", () => {
    for (const said of ["찢기 시작했어요.", "찢기도 했어요.", "찢었단 말이에요.", "찢었어여", "찢었슴다", "찢었습니당", "찢곤 했어요.", "찢은 뒤에 나갔어요.", "찢어 버렸어요.", "찢었다니까요."])
      assert.deepEqual([people(`고모부가 제 공책을 ${said}`)[0], kinds(`고모부가 제 공책을 ${said}`)[0]], ["고모부 → 저 reported", "violence"], said);
    for (const said of ["저를 폭행했단 말이에요.", "제 휴대폰을 던지기까지 했어요.", "저를 발로 찬 뒤에 나갔어요.", "저한테 주먹질을 했어요."]) assert.deepEqual([people(`고모부가 ${said}`)[0], kinds(`고모부가 ${said}`)[0]], ["고모부 → 저 reported", "violence"], said);
  });
  it("is by whoever one went through it from", () => {
    for (const said of ["두들겨 맞았어요.", "얻어맞았어요.", "걷어차였어요.", "발로 차였어요.", "폭행을 당했어요."])
      for (const by of ["고모부한테", "고모부에게서", "고모부에 의해"]) assert.deepEqual([people(`저는 ${by} ${said}`), kinds(`저는 ${by} ${said}`)], [["고모부 → 저 reported"], ["violence"]], by + said);
    for (const said of ["욕먹었어요.", "욕을 들었던 거예요.", "놀림당했어요.", "모욕을 당했어요.", "협박 문자를 받았어요."]) assert.deepEqual([people(`저는 고모부한테 ${said}`), kinds(`저는 고모부한테 ${said}`)], [["고모부 → 저 reported"], ["threat"]], said);
  });
  it("is of whoever the copula names, with what tells which one that is", () => {
    for (const who of ["같은 반 박지훈", "모르는 아저씨", "하윤이 아빠"]) assert.match(people(`저를 꼬집은 건 ${who}예요.`.replace("훈예요", "훈이에요"))[0] ?? "", / → 저 reported$/, who);
  });
  it("is not of whoever only saw someone do it, or tells of it", () => {
    assert.deepEqual(harmBy("고모가 누가 이모를 꼬집는 걸 봤다고 하셨어요."), []);
    assert.deepEqual(harmBy("고모가 누군가 제 차를 긁는 걸 봤대요."), []);
    assert.deepEqual(harmBy("이모가 삼촌이 맨날 욕을 한다고 했어요."), ["삼촌"]);
    assert.equal(people("하윤이가 힘들어했어요. 물어봤더니 부장이 욕을 한다고 했어요.").find((line) => / uncertain$/.test(line)), "부장 → 하윤 (추정) uncertain");
  });
  it("is threatened on a condition of mine, and offered where it is a favour", () => {
    assert.deepEqual([people("고모부가 제가 신고하면 죽이겠다고 했어요."), kinds("고모부가 제가 신고하면 죽이겠다고 했어요.")], [["고모부 → 저 reported"], ["threat"]]);
    assert.deepEqual(kinds("이모가 필요하면 확인서도 써 주시겠다고 하셨어요."), ["communication"]);
  });
  it("is none where a thing is pushed along, and none of mine where the clause writes what was struck", () => {
    assert.deepEqual(kinds("휠체어를 밀던 분이 인사했어요.").filter((kind) => kind === "violence"), []);
    assert.ok(!people("고모부가 벽을 때렸어요.").some((line) => /→ 나/.test(line)));
    assert.deepEqual(people("컵을 깬 건 최유나인데 욕은 제가 먹었어요.").filter((line) => /최유나 →/.test(line)), []);
  });
  it("is said to whom a record is of, and not to whoever keeps it", () => {
    assert.equal(people("박지훈이 신고 학생의 가방을 던짐. 이어 \"선생님한테 말하면 죽는다\"고 말함.").at(-1), "박지훈 → 신고 학생 reported");
  });
});

describe("someone no list of names has", () => {
  it("is who did it, and not whoever helped, saw it or was there", () => {
    for (const who of ["마이클이", "다나카가", "벤이", "502호가"]) {
      const name = who.replace(/[이가]$/, "");
      assert.deepEqual(harmBy(`${who} 저를 꼬집었고 이모가 말렸어요.`), [name], who);
      assert.deepEqual(harmBy(`이모는 ${who} 저를 꼬집는 걸 봤어요.`), [name], who);
    }
    assert.ok(!people("고모부가 마이클한테 욕을 했어요.").some((line) => /→ (?:나|저)/.test(line)));
    assert.ok(!people("고모부가 강아지한테 욕했어요.").some((line) => /→ (?:나|저)/.test(line)));
  });
  it("is no beast, no machine and no wind", () => {
    for (const what of ["고양이가", "오토바이가", "태풍이", "까마귀가"]) assert.deepEqual(harmBy(`${what} 화분을 깨뜨려서 이모가 웃었어요.`), [], what);
    assert.deepEqual(harmBy("까치가 저한테 공책을 던졌어요."), ["까치"]);
  });
});

describe("words that stand before a person", () => {
  it("are not made into their name", () => {
    assert.deepEqual([harmBy("돈은 고모부가 찢었어요."), harmBy("병을 고모부가 저한테 던졌어요."), harmBy("구두를 신고 고모부가 저를 걷어찼어요."), harmBy("아니 고모부가 저를 꼬집었어요.")], [["고모부"], ["고모부"], ["고모부"], ["고모부"]]);
    assert.deepEqual(harmBy("상은이가 저를 꼬집었어요."), ["상은"]);
    assert.deepEqual([harmBy("박현지 간호사가 저를 꼬집었어요."), harmBy("고은서 팀장이 저를 꼬집었어요.")], [["박현지 간호사"], ["고은서 팀장"]]);
  });
  it("say what a post is for, and make no two people of one", () => {
    for (const text of ["환자 담당 간호사를 밀쳤어요.", "손님 응대 직원에게 소리를 질렀어요.", "고객 상담 직원에게 욕설함."]) assert.deepEqual(harmBy(text), [], text);
    assert.deepEqual(people("단골 손님 간호사에게 욕설함."), ["단골 손님 → 간호사 reported"]);
    assert.deepEqual(people("고모부(영업팀)가 이서연(회계팀)을 꼬집었어요."), ["고모부 → 이서연 reported"]);
  });
  it("tell what a thing is like, and whose it is", () => {
    assert.deepEqual([people("고모부가 고장 난 문을 고쳤어요.").filter((line) => /^나/.test(line)), harmBy("고모부가 금 난 유리를 고쳤어요.")], [[], []]);
    assert.equal(people("고모부가 보람이 가방을 던졌어요.")[0], "고모부 → 보람 reported");
    assert.equal(people("고모부가 제 보라 가방을 던졌어요.")[0], "고모부 → 저 reported");
    assert.deepEqual([people("고모부가 제 통장을 찢었어요."), people("고모부가 이모 통장을 찢었어요.")], [["고모부 → 저 reported"], ["고모부 → 이모 reported"]]);
    assert.deepEqual(harmBy("박지훈 이서연이 저를 꼬집었어요.").sort(), ["박지훈", "이서연"]);
  });
});

describe("who it was, said afterwards", () => {
  it("is who did all that is told along with it", () => {
    assert.deepEqual(harmBy("이모가 옆에 있었어요. 제 팔을 꼬집으면서 욕을 한 사람은 고모부예요."), ["고모부"]);
    assert.deepEqual(people("이모가 욕을 들었어요. 상대는 고모부였어요.").slice(0, 1), ["고모부 (추정) → 이모 reported"]);
    assert.deepEqual(people("욕한 사람은 고모부이고 들은 사람은 이모예요.").slice(0, 1), ["고모부 → 이모 reported"]);
    assert.deepEqual(harmBy("협박 전화를 받았어요. 번호를 바꾸라고 알려 준 사람은 이모예요."), []);
  });
  it("is who was hurt of it, and whose the thing was", () => {
    assert.equal(people("고모부가 밀어서 무릎이 까졌어요.")[0], "고모부 → 나 (추정) reported");
    assert.equal(people("고모부가 화분을 던졌어요. 할머니 화분이었어요.")[0], "고모부 → 할머니 (추정) reported");
    assert.equal(people("이모 우산이 부러져 있었어요. 고모부가 우산을 던졌대요.").at(-1), "고모부 → 이모 (추정) uncertain");
    assert.ok(!people("고모부가 컵을 던졌어요. 이모가 사 준 컵이었어요.")[0].includes("이모"));
  });
  it("is the child who tells of it, as a guess", () => {
    assert.equal(people("아들이 그러는데 짝꿍이 화가 나서 꼬집었대요.").find((line) => /uncertain$/.test(line)), "짝꿍 → 아들 uncertain");
  });
});

describe("what was meant, feared or never done", () => {
  it("is not told as done", () => {
    for (const text of ["고모부가 저를 꼬집으려고 한 건 아니에요.", "고모부가 저를 꼬집으면 어떡하죠?", "고모부가 저를 절대 비웃지 않는다고 했어요.", "고모부가 저를 걷어차지는 않았어요."]) assert.deepEqual(harmBy(text), [], text);
    assert.deepEqual(people("고모부가 저를 꼬집을 것 같아서 도망쳤어요.").filter((line) => / reported$/.test(line) && /고모부 →/.test(line)), []);
    assert.deepEqual(harmBy("고모부가 저를 보더니 꼬집었어요."), ["고모부"]);
  });
});

describe("whoever only came into it", () => {
  it("did no harm by stopping, holding or reporting the one who did", () => {
    for (const did of ["말린", "신고한", "붙잡은", "나무란", "내보낸"]) for (const harm of ["저를 꼬집은", "저한테 욕을 한"]) assert.deepEqual(harmBy(`${harm} 고모부를 ${did} 건 이모였어요.`), ["고모부"], `${harm} ${did}`);
    assert.deepEqual(people("고모부가 왔어요. 이모가 돌아가라고 했는데 제 화분을 깨뜨렸어요.").filter((line) => /이모 →/.test(line) && !/uncertain|denied/.test(line) && /깨/.test(line)), []);
    assert.deepEqual(harmBy("고모부가 저를 꼬집었어요. 이모는 분명히 욕도 했다고 했어요.").filter((who) => who === "이모"), []);
  });
  it("is not the other one called by the same word", () => {
    assert.equal(people("윗집 언니 최유나가 와서 언니를 밀쳤어요.")[0], "최유나 → 언니 reported");
    assert.equal(people("집주인 동생 박지훈 씨가 술에 취해 동생을 밀쳤어요.").at(-1), "박지훈 → 동생 reported");
  });
  it("is told from who goes on after what was only seen", () => {
    assert.deepEqual(harmBy("고모부가 이모를 꼬집는 걸 봤어요. 이모가 울었어요. 고모부가 저를 봤어요. 다가와서 제 안경을 부러뜨렸어요."), ["고모부", "고모부"]);
    assert.equal(people("고모부가 이모를 꼬집었어요. 고모부가 저에게 전화해서 \"신고하면 가만두지 않겠다\"고 했어요.").at(-1), "고모부 → 저 reported");
  });
});

describe("a message, a note and a quotation of several sentences", () => {
  it("ends where the tears or the laughter do", () => {
    assert.deepEqual(harmBy("고모부가 나 꼬집음ㅠㅠ 이모가 말려줌"), ["고모부"]);
    assert.deepEqual(harmBy("팀장이 내 공책 찢음ㅋㅋ 언니가 신고함"), ["팀장"]);
    assert.equal(splitSentences("팀장이 나 때렸다ㅋㅋ 하면서 웃었어").length, 1);
  });
  it("tells who came and who saw to them", () => {
    assert.deepEqual(harmBy("고객 환불 요구. 직원 최유나 응대. 컵을 던짐. 팀장 박지훈 사과."), ["고객"]);
    assert.deepEqual(people("직원 최유나 손님에게 폭행당함."), ["손님 → 최유나 reported"]);
    assert.deepEqual(people("승객 이OO 기사 박지훈 폭행."), ["승객 → 박지훈 reported"]);
  });
  it("tells each of the sentences it quotes, as whoever says it has it", () => {
    assert.equal(people("이모가 \"고모부가 저를 밀쳤어요. 너무 아파요\"라고 했어요.")[0], "고모부 → 이모 (추정) uncertain");
    assert.equal(people("선생님은 \"하윤이가 유나한테 맞았다고 해요\"라고 하셨어요.")[0], "유나 → 하윤 uncertain");
    assert.deepEqual(people("딸이 \"유나가 내 공책 찢었어. 그래서 나도 밀었어\"라고 했어요."), ["유나 → 딸 (추정) uncertain", "딸 → 유나 (추정) uncertain"]);
    const [first] = inspectText("이모가 \"고모부가 저를 밀쳤어요. 너무 아파요\"라고 했어요.", { referenceDate: "2026-12-20", own: true }).relations;
    assert.equal(first.quote.slice(first.actionAt, first.actionAt! + first.action.length), first.action);
    assert.equal(kinds("고모부가 \"너 이름 뭐야? 밤길 조심해라\"라고 했어요.")[0], "threat");
  });
});

describe("what is told and is no harm", () => {
  it("is a denial asked back, care, praise, an errand or what comes easy", () => {
    for (const said of ['"내가 언제 꼬집었어?"라고 했어요.', '"누가 때리면 말해"라고 했어요.', '"모기 잡아 줄까?"라고 했어요.', "야경이 죽인다고 했어요.", "밤길 조심해서 들어가라고 했어요.", "이사하는 건 일도 아니라고 했어요.", "이모를 꼬집으라고 시켰어요."])
      assert.deepEqual(harmBy(`고모부가 저한테 ${said}`), [], said);
    for (const said of ['"내가 왜 못 때려?"라고 했어요.', '"너 하나 자르는 건 일도 아니야"라고 했어요.', "밤길 조심하라고 했어요.", '"한 대 때려 줄까?"라고 했어요.']) assert.deepEqual(harmBy(`고모부가 저한테 ${said}`), ["고모부"], said);
  });
  it("is mending, cooking, care or a rescue", () => {
    for (const text of ["고모부가 의자를 고쳤어요.", "이모가 이불을 털었어요.", "간호사가 제 팔을 잡고 주사를 놓았어요.", "고모가 축하한다며 제 등을 쳤어요.", "차에 치일 뻔한 저를 고모부가 잡아당겼어요.", "이모가 놀라서 소리를 질렀어요."]) assert.deepEqual(harmBy(text), [], text);
    assert.deepEqual([harmBy("고모부가 제 이불을 찢었어요."), harmBy("고모부가 저한테 공을 던졌어요.")], [["고모부"], ["고모부"]]);
  });
  it("is what one has among friends, and what a notice asks no one to do", () => {
    for (const text of ["주말에 이모랑 피자 한 판 때렸어요.", "고모부가 낮잠을 세 시간이나 때렸어요.", "직원에게 욕설을 하지 말아 주시기 바랍니다.", "옆집 아저씨에게 소리를 지르지 않으시기를 부탁드립니다."]) assert.deepEqual(harmBy(text), [], text);
    assert.deepEqual([harmBy("고모부가 저녁에 저를 때렸어요."), harmBy("고모부가 제 피자를 던졌어요.")], [["고모부"], ["고모부"]]);
  });
  it("is what two words mean together, or what is done with a thing in use", () => {
    for (const text of ["이모가 저한테 욕심을 부렸어요.", "고모가 적금을 깼어요.", "사촌 형이 사고를 쳤어요.", "구청에서 과태료를 때렸어요.", "고모부가 벽에 못을 박았어요.", "이모가 낙엽을 밟았어요.", "이모가 손목에 시계를 찼어요."])
      assert.deepEqual(harmBy(text), [], text);
    // Nor is it taken back where it says whose it was, at whom it was done, or that it was done roughly; or where it is only what was said.
    for (const text of ["고모부가 제 화분을 깼어요.", "고모부가 제 시계를 발로 찼어요.", "고모부가 저한테 돌을 던졌어요.", "고모부가 분위기 깬다고 저한테 소리를 질렀어요."])
      assert.deepEqual(harmBy(text), ["고모부"], text);
  });
  it("is of a story, a game on a screen, an order, a jest or a mishap", () => {
    for (const text of ["어제 본 영화에서 형사가 범인을 때렸어요.", "드라마에서 시어머니가 며느리 뺨을 때리더라고요.", "게임에서 친구가 저를 죽였어요.", "팀장님이 낡은 의자를 부수래서 부쉈어요.", "가만 안 둔다고 이모가 농담했어요.", "이모가 화분을 옮기다가 깨뜨렸어요.", "고모부가 뒤로 넘어지면서 저를 밀었어요."])
      assert.deepEqual(harmBy(text), [], text);
    for (const text of ["고모부가 영화를 보다가 저를 때렸어요.", "고모부가 게임에서 졌다고 저를 때렸어요.", "고모부가 장난이라며 저를 때렸어요.", "고모부가 가만 안 둔다고 했어요."])
      assert.deepEqual(harmBy(text), ["고모부"], text);
  });
  it("is what is right or fits, and a thing that hits a wall", () => {
    for (const text of ["제 잘못 맞아요.", "그거 장난 맞나요?", "아 맞다 계약서 얘기를 안 했네요.", "이모랑 저는 성격이 잘 맞아요.", "컵은 벽에 맞고 떨어졌어요."]) assert.deepEqual([harmBy(text), inspectText(text, {}).candidates.some((c) => c.leftOpen || c.doer)], [[], false], text);
    assert.deepEqual([people("저 고모부한테 맞았어요.")[0], people("사실은 제가 맞았어요.")[0]], ["고모부 → 저 reported", "저 reported"]);
  });
  it("cannot have been, was dreamt, was taken back or is only asked", () => {
    for (const text of ["고모부가 저를 꼬집었을 리가 없어요.", "고모부가 저를 꼬집기는커녕 안아 줬어요.", "꿈에서 고모부가 저를 꼬집었어요.", "고모부가 저를 꼬집었어요. 꿈이었어요.", "고모부가 저를 꼬집었다고요? 아니에요.", "고모부가 저를 밀었어요. 아니, 제가 혼자 넘어졌어요."]) assert.deepEqual(harmBy(text), [], text);
    assert.equal(people("고모부가 저를 안 꼬집었을 리가 없어요.")[0], "고모부 → 저 reported");
    assert.equal(people("고모부가 저를 꼬집었어요. 아니 이모도 저를 꼬집었어요.")[0], "고모부 → 저 reported");
  });
  it("may have been or may yet be", () => {
    assert.deepEqual([people("고모부가 저를 꼬집었을 수도 있어요.")[0], people("고모부가 저를 꼬집겠죠.")[0], people("고모부가 저한테 꼬집혔다고 신고했어요.")[0]], ["고모부 → 저 uncertain", "고모부 → 저 planned", "저 → 고모부 uncertain"]);
    assert.equal(people("근데 고모부가 나를 확 꼬집는 거야.")[0], "고모부 → 나 reported");
  });
});

describe("whose the thing was", () => {
  it("is whoever stands bare before it, by a name and a title, a name with 이 or a word for someone", () => {
    for (const [form, who] of [["지훈 씨 앞치마를", "지훈 씨"], ["지훈 선배 명찰을", "지훈 선배"], ["이서연 씨 도시락을", "이서연 씨"], ["지훈이 접시를", "지훈"], ["사촌 형 이름표를", "사촌 형"], ["제 동생 충전기를", "동생"]])
      assert.ok(people(`고모부가 ${form} 집어던졌어요.`)[0].replace(" 씨 reported", " reported").startsWith(`고모부 → ${who.replace(" 씨", "")}`), `${form} ${people(`고모부가 ${form} 집어던졌어요.`)[0]}`);
    // 화나서: whoever was angry did it, and not the one whose 이 is a part of the name.
    assert.equal(people("점장이 화나서 직원 지훈이 앞치마를 찢었어요.").at(-1), "점장 → 지훈 reported");
    assert.equal(people("이모가 화나서 지훈이가 울었어요.").some((line) => line.startsWith("지훈")), true);
  });
  it("tells damage from what the verb alone would be", () => {
    assert.deepEqual([harmBy("고모부가 이모 계정을 지웠어요."), harmBy("고모부가 제 소매를 물어 뜯었어요."), harmBy("고모부가 제 필통을 쓰레기통에 처박았어요.")], [["고모부"], ["고모부"], ["고모부"]]);
    assert.deepEqual([harmBy("이모가 계정을 지웠어요."), harmBy("이모가 잠을 깼어요."), harmBy("제가 적금을 깼어요.")], [[], [], []]);
  });
});

describe("who did it, by what the rest of the text says", () => {
  it("is no one the text names, where it says that no one knows", () => {
    // 한별's glasses, then, and no one's doing that the text names.
    assert.deepEqual(harmBy("우리 반 한별이 안경을 밟아서 부러뜨렸대요. 누가 그랬는지는 아무도 몰라요."), []);
    assert.deepEqual(people("이모가 왔어요. 제 화분이 엎어져 있었어요. 누가 제 화분을 깨뜨렸는데 범인은 아직 못 잡았어요.").filter((line) => line.startsWith("이모 →")), []);
    assert.equal(people("고모부가 제 화분을 깨뜨렸어요. 누가 그랬는지 모른다고 잡아뗐어요.")[0], "고모부 → 저 reported");
  });
  it("is left unnamed again after someone unknown did harm, until someone is told of", () => {
    assert.deepEqual(harmBy("점장님이 새로 왔어요. 지난주에 누가 제 자전거를 긁어 놨어요. 어제는 제 사물함을 부숴 놨어요."), []);
    assert.deepEqual(harmBy("누가 제 차를 긁었어요. 박지훈한테 따졌더니 저를 밀쳤어요."), ["박지훈"]);
    assert.deepEqual(harmBy("누가 제 차를 긁었어요. 박지훈이 왔어요. 저를 밀쳤어요."), ["박지훈"]);
  });
  it("is not whoever was busy meanwhile, or whoever asked and was refused", () => {
    assert.deepEqual(people("박지훈한테 항의했어요. 이모가 계약서를 찾는 사이에 제 화분을 걷어찼어요.")[1], "박지훈 (추정) → 저 reported");
    assert.deepEqual(people("박지훈이 사귀자고 해서 싫다고 했어요.")[1], "나 (추정) → 박지훈 reported");
    assert.deepEqual(people("이모가 돈을 빌려 달라고 했어요. 안 된다고 했더니 욕을 했어요.").filter((line) => line.startsWith("이모")).length, 2);
  });
  it("is whoever 이 or 가 stands on, past the one it is told of, and again to the same", () => {
    assert.deepEqual(people("박지훈은 이모가 말려도 계속 저를 꼬집어요."), ["박지훈 → 저 reported", "이모 → 박지훈 reported"]);
    assert.deepEqual(harmBy("박지훈이 저를 꼬집었어요. 이모가 하지 말라고 소리쳤어요. 그런데도 또 꼬집었어요."), ["박지훈", "박지훈"]);
  });
  it("is not left open by a day, by what happened to a thing or by a word of how", () => {
    assert.equal(people("고모부가 화를 냈어요. 다음 날 제 화분을 깨뜨렸어요.")[1], "고모부 (추정) → 저 reported");
    assert.equal(people("박지훈이 욕을 했어요. 다음 날 아침에는 제 우산을 걷어찼어요.")[1], "박지훈 (추정) → 저 reported");
    assert.equal(people("고모부한테 하소연했는데 오히려 저를 나무랐어요.")[1], "고모부 → 저 reported");
    // 이번 시험 진짜 나를 두들겨 패네: a noun with nothing on it right before 나를 is no one.
    assert.deepEqual(harmBy("이번 시험 진짜 나를 두들겨 패네."), []);
  });
  it("is both who came together, though the clause names neither, and not two who fell out", () => {
    assert.deepEqual(harmBy("이모와 고모가 놀러 왔어요. 다음 날 제 화분을 깨뜨렸어요.").sort(), ["고모", "이모"]);
    assert.deepEqual(harmBy("이모와 고모가 다퉜어요. 그러다 제 화분을 깨뜨렸어요."), []);
  });
  it("is whom a form gives, to whom it gives, until someone else is told of", () => {
    const text = "상담 사유: 폭행\n가해자: 반장 박지훈\n피해자: 저와 동생 정하윤\n내용: 작업이 늦다며 하윤이의 뺨을 때렸습니다. 제 가슴도 밀쳤습니다.";
    assert.deepEqual(people(text).slice(-2), ["박지훈 (추정) → 하윤 (정하윤 추정) reported", "박지훈 (추정) → 저 reported"]);
  });
  it("is who did harm before, and not whoever was kind or stepped in", () => {
    assert.equal(people("박지훈이 저를 밀쳤어요. 최유나가 물을 가져다줬어요. 그 뒤로도 제 가방을 던졌어요.")[2], "박지훈 (추정) → 저 reported");
    assert.equal(people("7번 손님이 컵을 던졌어요. 9번 손님이 말렸어요.")[1], "9번 손님 → 7번 손님 (추정) reported");
    assert.deepEqual(harmBy("박지훈 말고 이서연이 저를 때렸어요."), ["이서연"]);
  });
  it("is whoever withheld what was due, once one has taken it up with them, and not whoever is told of in between", () => {
    for (const between of ["사촌 형은 모른대요.", "같이 일하던 정하윤은 그만뒀어요."]) {
      const text = `고모부가 수리비를 안 줬어요. ${between} 달라고 했더니 저를 밀쳤어요.`;
      assert.deepEqual([harmBy(text), people(text).filter((line) => line.startsWith("저 → "))], [["고모부"], ["저 → 고모부 (추정) planned"]], text);
    }
    assert.deepEqual(harmBy("고모부가 수리비를 안 줬어요. 달라고 했더니 사촌 형이 저를 밀쳤어요."), ["사촌 형"]);
  });
  it("is never whoever was only turned to", () => {
    for (const text of ["경찰에 신고했더니 저를 밀쳤어요.", "회사에 알리겠다고 하자 제 우산을 꺾었어요.", "병원에 갔더니 저한테 욕을 했어요."]) assert.deepEqual(harmBy(text), [], text);
    assert.deepEqual([harmBy("경찰이 저를 밀쳤어요."), [...new Set(harmBy("고모부가 저를 꼬집었어요. 경찰에 신고했더니 저를 밀쳤어요."))], harmBy("윗집에서 시끄럽다고 해요. 저한테 욕도 했어요.")], [["경찰"], ["고모부"], ["윗집"]]);
  });
  it("was done to whoever tells of it, where others are said to have told", () => {
    assert.equal(people("조카가 그러는데 반장이 머리를 때렸대요. 조카는 무서워서 학교를 못 가요.")[0], "반장 → 조카 uncertain");
  });
});
