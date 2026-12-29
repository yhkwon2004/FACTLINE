import assert from "node:assert/strict";
import { test } from "node:test";
import { caseKnownNames, eventBacking, sourceTitle, writerLabel } from "../../presentation/components/case-ai";
import { inspectText } from "../ai/inspect";
import { indexCase, whoAppears } from "./CaseIndex";
import { isOwnWords, newCase, validateState, type DeviceEvidence } from "./DeviceWorkspaceState";
import { adoptDiagram } from "./DiagramAdopt";
import { emptyDiagram } from "./DiagramDocument";
import { composeBoard } from "./DiagramLayout";
import { calledBy, SELF_ID, type Writer } from "./RelationshipGraph";

const REFERENCE = "2026-12-07";
const record = (id: string, text: string, more: Partial<DeviceEvidence> = {}): DeviceEvidence => ({
  id, name: id + ".txt", type: "text/plain", hash: "0", size: text.length, text, date: REFERENCE, createdAt: "2026-12-07T00:00:00.000Z",
  analysis: inspectText(text, { referenceDate: REFERENCE, own: more.origin === "chat" || !!more.writer?.me }), ...more,
});
const told = (id: string, text: string) => record(id, text, { origin: "chat" });
const by = (id: string, text: string, writer?: Writer, more: Partial<DeviceEvidence> = {}) => record(id, text, { ...(writer ? { writer } : {}), ...more });
const caseOf = (...evidence: DeviceEvidence[]) => ({ ...newCase("합성 사건"), evidence });
const cards = (item: ReturnType<typeof caseOf>) => indexCase(item).graph.nodes.filter((node) => node.kind !== "action");
const names = (item: ReturnType<typeof caseOf>) => cards(item).map((node) => node.label).sort();

test("notes the user wrote are told by the one ‘나’ of the conversation", () => {
  const texts = ["남편이 휴대폰을 던졌어요. 저는 방에 있었고 남편이 저를 밀쳤어요.", "제가 동생에게 말했어요. 남편이 저한테 욕을 했어요."];
  const untold = caseOf(told("t", "남편이 저를 밀쳤어요."), ...texts.map((text, k) => by("memo" + k, text)));
  assert.deepEqual(names(untold).filter((name) => name !== "동생"), ["글쓴이", "글쓴이", "나", "남편", "남편", "남편"]);
  const mine = caseOf(told("t", "남편이 저를 밀쳤어요."), ...texts.map((text, k) => by("memo" + k, text, { me: true })));
  assert.deepEqual(names(mine), ["나", "남편", "동생"]);
  assert.ok(mine.evidence.every((file) => isOwnWords(mine, file)) && !untold.evidence.slice(1).some((file) => isOwnWords(untold, file)));
  // What a sentence leaves out is told of the user only where the words are the user's.
  const left = "남편이 술을 마시고 들어왔어요. 욕을 했어요.";
  assert.ok(indexCase(caseOf(by("a", left, { me: true }))).graph.nodes.every((node) => node.writes === undefined));
});

test("whatever word the user has for one of theirs, the records tell of one person", () => {
  const mine = (...texts: string[]) => caseOf(...texts.map((text, k) => told("t" + k, text)));
  assert.deepEqual(names(mine("제 남편이 저를 밀쳤어요.", "신랑이 저한테 욕을 했어요.", "우리 남편이 제 휴대폰을 던졌어요.")), ["나", "남편"]);
  assert.deepEqual(names(mine("저희가 신고했어요. 윗집 할머니가 저를 밀쳤어요.", "윗집할머니가 저한테 욕을 했어요.")), ["나", "윗집 할머니"]);
  assert.deepEqual(names(mine("김OO 부장이 저한테 서류를 던졌어요.", "김○○이 저를 해고했어요.")), ["김OO 부장", "나"]);
  // Whoever was one before, or is somebody else's, is another person.
  assert.deepEqual(names(mine("전남편이 저를 찾아왔어요.", "남편이 저를 도와줬어요.")), ["나", "남편", "전남편"]);
  assert.deepEqual(names(mine("건물주 남편이 저를 밀쳤어요.", "남편이 저를 병원에 데려갔어요.")), ["건물주 남편", "나", "남편"]);
  assert.equal(cards(mine("친구가 저를 때렸어요.", "친구가 저를 도와줬어요.")).filter((node) => node.label === "친구").length, 2);
});

test("whom a record introduces by name is meant where the others use the word", () => {
  const mine = (...texts: string[]) => caseOf(...texts.map((text, k) => told("t" + k, text)));
  assert.deepEqual(names(mine("남편 최도윤이 저를 때렸어요.", "남편이 저한테 욕을 했어요.", "도윤이가 제 가방을 던졌어요.")), ["나", "최도윤"]);
  assert.deepEqual(names(mine("오세준 과장이 저한테 욕을 했어요.", "오 과장이 저를 밀쳤어요.", "과장님이 저를 불렀어요.")), ["나", "오세준"]);
  // With two of them, 과장님 may be either.
  assert.deepEqual(names(mine("오세준 과장이 저한테 욕을 했어요.", "정 과장이 저를 말렸어요.", "과장님이 저를 불렀어요.")).length, 4);
  assert.deepEqual(names(mine("이서연이 저를 때렸어요.", "서연이 엄마가 저한테 욕을 했어요.", "이서연의 엄마가 저한테 전화했어요.")), ["나", "서연이 엄마", "이서연"]);
});

test("the timeline and the summary know the people the cards stand for", () => {
  const item = caseOf(told("a", "제 남편이 저를 밀쳤어요. 신랑이 욕도 했어요."), told("b", "남편이 저를 때렸어요."), told("c", "건물주 남편이 저를 밀쳤어요. 건물주가 저한테 욕을 했어요.")), index = indexCase(item);
  assert.deepEqual(index.people.map((person) => person.name).filter((name) => name !== "미확인").sort(), ["건물주", "건물주 남편", "나", "남편"]);
  assert.deepEqual(whoAppears(index), [{ name: "남편", mentions: 3 }, { name: "건물주 남편", mentions: 1 }, { name: "건물주", mentions: 1 }]);
  assert.deepEqual(whoAppears(index, 1).map((person) => person.name), ["남편"]);
});

test("whom the user names as the writer of a record is that person of the case", () => {
  const hit = told("t", "김도현이 저를 때렸어요.");
  for (const name of ["김도현", "도현", "김도현 씨", "도현이", " 김도현  팀장님 "]) {
    const item = caseOf(hit, by("letter", "제가 그날 이서연을 때렸습니다.", { me: false, name })), { nodes, edges } = indexCase(item).graph;
    assert.deepEqual(nodes.filter((node) => node.kind !== "action").map((node) => node.label).sort(), ["김도현", "나", "이서연"], name);
    assert.equal(edges.find((edge) => edge.evidenceId === "letter")!.source, "person:김도현", name);
  }
  // 남편: whoever the user's own records mean by the word. A school is an organization, and the word the user wrote is kept.
  assert.deepEqual(names(caseOf(told("t", "남편이 저를 때렸어요."), by("sms", "제가 이서연을 때렸어. 미안해.", { me: false, name: "남편" }))), ["나", "남편", "이서연"]);
  assert.deepEqual(cards(caseOf(by("notice", "저는 이서연에게 안내문을 보냈습니다.", { me: false, name: "한빛초등학교" }))).map(({ label, kind }) => [label, kind]), [["한빛초등학교", "organization"], ["이서연", "person"]]);
  assert.deepEqual(names(caseOf(by("chat", "제가 이서연에게 물건을 보냈습니다.", { me: false, name: "중고나라 판매자" }))), ["이서연", "중고나라 판매자"]);
  // Named by the user, a name is one of the case, though no list has it; a word for somebody is none.
  assert.ok(caseKnownNames(caseOf(by("x", "제가 봤습니다.", { me: false, name: "라온" }))).includes("라온"));
  assert.ok(!caseKnownNames(caseOf(by("x", "제가 봤습니다.", { me: false, name: "남편" }))).includes("남편"));
  assert.deepEqual([calledBy("채율이").text, calledBy("엄마").ambiguous, calledBy("한빛상사").text], ["채율", true, "한빛상사"]);
  assert.deepEqual(calledBy("주식회사 한빛"), { text: "주식회사 한빛", kind: "organization", ambiguous: false });
});

test("a writer nobody has named keeps a card that says which record it is of", () => {
  const item = caseOf(by("쪽지", "제가 이서연을 봤습니다."), by("녹음", "제가 이서연을 불렀습니다.", { me: false }, { type: "audio/mp4", name: "녹음.m4a" })), { graph } = indexCase(item);
  assert.deepEqual(graph.nodes.filter((node) => node.writes !== undefined).map(({ label, writes, evidenceIds }) => [label, writes, evidenceIds]), [["글쓴이", "쪽지.txt", ["쪽지"]], ["말한 사람", "녹음.m4a", ["녹음"]]]);
  assert.deepEqual(composeBoard(graph, emptyDiagram()).nodes.filter((node) => node.label !== "이서연").map((node) => node.subtitle), ["누구인지 미확인 · 쪽지", "누구인지 미확인 · 녹음"]);
});

test("what was set on the card of a writer stays when the user says who that is", () => {
  const text = "제가 이서연을 때렸습니다.", before = caseOf(told("t", "김도현이 저를 때렸어요."), by("letter", text)), writer = cards(before).find((node) => node.writes !== undefined)!;
  const document = emptyDiagram();
  document.nodes[writer.id] = { x: 700, y: 40, color: "violet" };
  const adopted = (who: Writer) => adoptDiagram(indexCase(caseOf(before.evidence[0], by("letter", text, who))).graph, document).nodes;
  assert.deepEqual(adopted({ me: false, name: "도현" }), { "person:김도현": { x: 700, y: 40, color: "violet" } });
  assert.deepEqual(adopted({ me: true }), { [SELF_ID]: { x: 700, y: 40, color: "violet" } });
  // The published version knew the writer by each word for the first person.
  const published = emptyDiagram();
  published.nodes["person:제:letter"] = { x: 12, y: 34 };
  assert.deepEqual(adoptDiagram(indexCase(caseOf(by("letter", text, { me: true }))).graph, published).nodes, { [SELF_ID]: { x: 12, y: 34 } });
});

test("a name held back or shortened, and a part in the case, is one person in all the user wrote", () => {
  const twice = (first: string, second: string, writer?: Writer) => cards(caseOf(by("m1", first + " 저를 밀쳤어요.", writer), by("m2", "어제도 " + second + " 저를 밀쳤어요.", writer))).filter((node) => !node.self && node.writes === undefined).length;
  for (const [first, second] of [["A씨가", "A가"], ["김씨가", "김 씨가"], ["이 부장님이", "이부장이"], ["상대방이", "상대방이"], ["가해자가", "가해자가"], ["판매자가", "판매자가"], ["서○○이", "서○○ 부장이"], ["서OO이", "서ㅇㅇ이"], ["서 모 씨가", "서모씨가"]]) {
    assert.equal(twice(first, second, { me: true }), 1, first);
    // In what others wrote it may be somebody else each time.
    assert.equal(twice(first, second), 2, first);
  }
  // Friends are many, and so are those of whom only 모 씨 is left.
  for (const word of ["친구가", "모 씨가", "○○이"]) assert.equal(twice(word, word, { me: true }), 2, word);
  // 이모 씨 is a Lee, and 이모 an aunt.
  assert.equal(twice("이모 씨가", "이모가", { me: true }), 2);
});

test("a school or a company is one place in all the user wrote, and one institution reads the same wherever it stands", () => {
  const places = (writer: Writer | undefined, ...texts: string[]) => cards(caseOf(...texts.map((text, k) => by("m" + k, text, writer)))).filter((node) => node.kind === "organization").map((node) => [node.label, !!node.ambiguous]);
  const school = ["제가 학교에 알렸어요.", "학교가 저에게 연락했어요.", "학교에서 저한테 안내문을 보냈어요."];
  assert.deepEqual(places({ me: true }, ...school), [["학교", true]]);
  assert.equal(places(undefined, ...school).length, 3);
  assert.deepEqual(places(undefined, "경찰서가 저에게 연락했어요.", "경찰서에서 저한테 안내문을 보냈어요."), [["경찰서", false]]);
  assert.deepEqual(cards(caseOf(by("m1", "제가 경찰에 신고했어요.", { me: true }), by("m2", "경찰이 저에게 연락했어요.", { me: true }))).map((node) => node.label).sort(), ["경찰", "나"]);
});

test("the user's own notes are no backing for what they say", () => {
  const item = caseOf(told("t", "남편이 저를 밀쳤어요."), by("memo", "남편이 저를 밀쳤어요.", { me: true }), by("voice", "남편이 저를 밀쳤어요.", { me: true }, { type: "audio/mp4", name: "말.m4a" }), by("sms", "제가 밀쳤어요.", { me: false, name: "남편" }));
  assert.deepEqual(item.evidence.map((file) => sourceTitle(item, file.id)), ["글 기록", "내가 쓴 글 · memo.txt", "내가 한 말 · 말.m4a", "근거 · sms.txt"]);
  assert.deepEqual(item.evidence.map(({ id }) => eventBacking(item, { evidenceId: id }).endsWith("근거 자료 미연결")), [true, true, true, false]);
  assert.deepEqual([writerLabel(undefined, false), writerLabel({ me: false }, false), writerLabel({ me: false, name: "남편" }, true)], ["", "", "남편의 말"]);
});

test("a vault that says whose words a record is opens, and one from before does too", () => {
  const state = (writer?: unknown) => ({ version: 1, cases: [{ ...caseOf(by("memo", "남편이 저를 밀쳤어요.")), ...{} }].map((item) => ({ ...item, evidence: item.evidence.map((file) => ({ ...file, ...(writer === undefined ? {} : { writer }) })) })) });
  for (const writer of [undefined, { me: true }, { me: false }, { me: false, name: "남편" }]) assert.doesNotThrow(() => validateState(state(writer) as never), JSON.stringify(writer));
  assert.throws(() => validateState(state("나") as never));
});

test("one's own husband and 저희 are one card however the user writes them", () => {
  const own = (...texts: string[]) => caseOf(...texts.map((text, k) => told("own" + k, text)));
  assert.deepEqual(names(own("제 남편이 저를 밀쳤어요.", "남편이 저한테 욕을 했어요.", "우리 남편이 생활비를 안 줘요.")), ["나", "남편"]);
  assert.deepEqual(names(own("우리 팀장님이 저한테 소리를 질렀어요.", "팀장님이 저를 불렀어요.")), ["나", "팀장님"]);
  // 저희 집에, 우리를: the user among others is still the user of the map.
  assert.deepEqual(names(own("저희가 경찰에 신고했어요.", "이서연이 저희 집에 찾아왔어요.", "이서연이 우리를 협박했어요.")), ["경찰", "나", "이서연"]);
  // 전 남편 is someone else, and 우리 애 keeps the word that tells whose child it is.
  assert.deepEqual(names(own("남편이 저를 말렸어요.", "전 남편이 저를 밀쳤어요.")), ["나", "남편", "전 남편"]);
  assert.deepEqual(names(own("이서연이 우리 애를 때렸어요.")), ["우리 애", "이서연"]);
});
