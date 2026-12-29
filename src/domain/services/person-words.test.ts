import assert from "node:assert/strict";
import { test } from "node:test";
import { oldSpellings, oneOfTheirs, oneThroughout, ownless, postOf, spelled } from "./PersonWords";

/** Whether all of the words are spelled the one way, which is returned. */
const one = (...words: string[]) => { const ways = [...new Set(words.map(spelled))]; assert.equal(ways.length, 1, `${words.join(", ")} → ${ways.join(", ")}`); return ways[0]; };

test("words for the same one of the writer's people are spelled one way", () => {
  assert.equal(one("남편", "제 남편", "우리 남편", "저희 남편", "울남편", "신랑", "현 남편", "남편분"), "남편");
  assert.equal(one("아내", "제 아내", "와이프", "집사람", "마누라"), "아내");
  assert.equal(one("전 남편", "전남편", "구남편"), "전남편");
  assert.equal(one("전처", "전 아내", "전 와이프", "전부인"), "전아내");
  assert.equal(one("남친", "남자친구", "제 남자친구"), "남자친구");
  assert.equal(one("시어머니", "시어머님", "우리 시어머니"), "시어머니");
  assert.equal(one("담임", "담임 선생님", "담임쌤", "우리 담임"), "담임");
  assert.equal(one("우리 아이", "저희 애", "제 아이"), "우리 아이");
  assert.equal(one("윗집 할머니", "윗집할머니"), "윗집할머니");
  // Whoever was one before, or is another's, is told apart.
  assert.notEqual(spelled("전 남편"), spelled("남편"));
  assert.notEqual(spelled("큰언니"), spelled("작은언니"));
  assert.notEqual(spelled("친정엄마"), spelled("시어머니"));
});

test("a name held back, shortened or numbered is one name however it is written", () => {
  assert.equal(one("김○○", "김OO", "김 ○○ 씨", "김ㅇㅇ 부장"), "김○○");
  assert.equal(one("박 모 씨", "박모씨", "박모 군"), "박모씨");
  assert.equal(one("B씨", "B 씨", "B"), "B");
  assert.equal(one("친구2", "친구 2"), "친구2");
  assert.equal(one("을", "을측"), "을");
  assert.equal(one("이 과장", "이 과장님", "이과장"), "이과장");
  // 이모 and 부모님 hold no name back.
  assert.equal(spelled("이모"), "이모");
  assert.equal(spelled("부모님"), "부모");
});

test("an uncle or a teacher is one, in one word or two", () => {
  assert.equal(one("작은 아버지", "작은아버지", "작은아빠"), "작은아버지");
  assert.equal(one("큰 엄마", "큰어머니", "큰어머님"), "큰어머니");
  assert.equal(one("새 엄마", "새어머니"), "새어머니");
  assert.equal(one("과학쌤", "과학 선생님", "과학샘", "과학 교사"), "과학선생");
  assert.notEqual(spelled("아버지"), spelled("작은 아버지"));
});

test("whoever drives or delivers may be another one the next time", () => {
  for (const word of ["버스 기사님", "택배 아저씨", "대리 기사", "택시기사님"]) assert.ok(!oneThroughout(word), word);
  for (const word of ["과학쌤", "검도 관장님", "학원선생님"]) assert.ok(oneThroughout(word), word);
});

test("only words that mean one person every time tie the records of a writer together", () => {
  for (const word of ["남편", "제 딸", "집주인", "팀장님", "최 과장", "C씨", "가해자", "경찰", "아랫집 아주머니", "학원 원장님", "경비아저씨", "우리 애"]) assert.ok(oneThroughout(word), word);
  // How someone was the once tells no one apart, but where the word itself does.
  assert.ok(!oneThroughout("술 취한 손님"));
  for (const word of ["친구", "애", "그 사람", "다른 직원", "어떤 아저씨", "모르는 남자", "한 손님", "처음 보는 분", "모 씨", "○○"]) assert.ok(!oneThroughout(word), word);
});

test("제, 우리 and 저희 are left off only where the writer has one of them", () => {
  assert.deepEqual(["제 남편", "우리 엄마", "저희 팀장님", "내 여자친구"].map(ownless), ["남편", "엄마", "팀장님", "여자친구"]);
  assert.deepEqual(["우리 애", "제 친구", "우리 손님", "제3자"].map(ownless), ["우리 애", "제 친구", "우리 손님", "제3자"]);
});

test("the spellings maps were saved under before are still known", () => {
  assert.deepEqual(oldSpellings("제 남편"), ["제 남편", "남편", "제남편"]);
  assert.deepEqual(oldSpellings("우리 팀장님"), ["우리 팀장", "팀장", "우리팀장님"]);
  assert.deepEqual(oldSpellings("신랑"), ["신랑"]);
});

test("a post is told apart from whoever holds it", () => {
  assert.deepEqual(postOf("박성호 부장님"), { post: "부장", surname: "", name: "박성호" });
  assert.deepEqual(postOf("박 부장"), { post: "부장", surname: "박", name: "" });
  assert.deepEqual(postOf("우리 부장님"), { post: "부장", surname: "", name: "" });
  assert.equal(postOf("그 부장")?.name ?? "", "");
  assert.equal(postOf("남편"), null);
  // 인사 팀장님 and 영업부 부장님 hold theirs in one part of the place, so neither is just 팀장님 or 부장님.
  assert.deepEqual(postOf("인사 팀장님"), { post: "팀장", surname: "", name: "", place: "인사" });
  assert.deepEqual(postOf("행정실장님"), { post: "실장", surname: "", name: "", place: "행정" });
  assert.equal(one("총무 과장님", "총무과장님", "총무과장"), "총무과장");
  for (const word of ["총무 과장님", "총무과장님", "영업팀장", "현 팀장"]) assert.ok(oneThroughout(word), word);
  // 전 팀장 was one before, 구 팀장 is one called 구, and 현 팀장 is 팀장.
  assert.deepEqual(["전 팀장", "구 팀장", "현 팀장"].map(spelled), ["전팀장", "구팀장", "팀장"]);
  assert.deepEqual(["남편", "제 큰언니", "집주인", "전 남친"].map(oneOfTheirs), [true, true, true, true]);
  // One may have several brothers or children, and an office more than one 팀장.
  assert.deepEqual(["형", "제 동생", "딸", "팀장님", "친구"].map(oneOfTheirs), [false, false, false, false, false]);
});
