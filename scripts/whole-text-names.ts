/**
 * The names people go by in the marked statements, and the same statements with other names in their place: from these the encoder
 * that reads whole texts learns to tell a name by what is said around it, and not by which name it is.
 */
import { readFileSync } from "node:fs";
import { hasFinal } from "../src/domain/ai/hangul";
import { ANY_SURNAME, COMPOUND_SURNAMES } from "../src/domain/ai/lexicon";
import { wordClass } from "../src/domain/ai/names";
import { personKind } from "../src/domain/ai/people";
import { wholeName } from "../src/domain/ai/whole-names";
import type { MarkedText } from "./statements";

/** A name as the text gives it: with its surname, or the given name alone. */
export type Named = { surname: string; given: string };
export const written = ({ surname, given }: Named) => surname + given;

/** Words that stand for people in the marks and are no name, though nothing else here says so. */
const NO_NAME = new Set(
  (
    "과외 귀하 보건 다른 체육 어머 어떤 동네 아는 배송 청소 친한 귀사 음악 수학 영어 돌봄 선도부 도련 취한 층장 보컬 예전 신임 도배 배차 재무 농구 트럭 망인 김모 방송부 나머지 어린 직속 빌라 과학 우유 반대표 식장 " +
    "스텝 조수석 기관장 지형도 안무 원어민 과대 미술 그집 색시 상담 택시 배달 저희 가해 수리 버스 동거인 피해 아무 한쪽 제수 양쪽 권사 강아지 학주 안전 지역 제부 지휘 지도 오토바이 신고 기준 전기 일부 아저 발신인 " +
    "옆자리 아버 수신인 단골손 아드 투숙객 시설장 며느 아주버 모르는 축구부 약장수 양측 얼음집 경비아저 방앗간집 인사담당 제빵 프리셉터 엑스트라 알선소 양도자 어머이 할아부지 답변인 판매사 공동구매 내담 운전원 " +
    "피심인 할마 사귀던 주인아저 산악대장 위생사 햇살반 바다반 반대편집 총무형 진술인 환자의 복지과 린넨실 작은어머 조명팀 아파트 큰어머 시어머 아들뻘 뒤차 야구부 옆팀 요가반 기타부 체대형 큰도련 작은도련 담탱이 " +
    "선별장 본인 둘 셋 애 걔 얘 쟤 누구 누가 누군가 다들 모두 전부 서로 상대 상대방 하나 한명 두명 세명 몇명 여럿 자신 당신 그쪽 이쪽 저쪽 양가 가해측 그녀 그들 우리 너희 자기"
  ).split(" "),
);
/** Names people go by that are no name of a person, as in a game or a chat room: neither taught nor held against the encoder. */
const NICKNAME = /^(?:검은늑대|북극여우|밤고래|감자왕|빨간모자|바다거북|까치발|단발머리|피아노|콩이|삼색나비|흑룡|백룡)$/;
const NAMES_A_PERSON = /^(?:listed|known|widely|shared|wordlike)$/;
/** 채율이 and 채율: the 이 a given name with a final consonant takes is no part of it. */
const plain = (word: string) => (word.length === 3 && word[2] === "이" && hasFinal(word[1]) ? word.slice(0, 2) : word);

/** What stands after someone's name to say who they are: 구본해 대리, 노서담 선생님. Not 계산대 직원, 생선집 주인, whose first word tells where. */
const AFTER_A_NAME = /^(?:씨|님|군|양|쌤|대리|과장|부장|차장|팀장|실장|사장|원장|이사|주임|사원|선생|여사|회장|총무|감독|코치|교수|박사|변호사|점장|반장|소장|매니저|작가|셰프|간호사|선임|책임|수석|경사|경위|순경|형사|목사|집사|권사|대표|상무|전무|부사장|조교|강사|트레이너)님?$/;
function nameIn(word: string, alone: boolean): Named | null {
  const bare = word.replace(/(?:님|씨)$/, ""), one = plain(bare);
  if (!/^[가-힣]{2,4}$/.test(bare) || NO_NAME.has(bare) || NICKNAME.test(bare) || /[가-힣]쌤$/.test(bare) || personKind(bare) !== null) return null;
  if (one.length === 2 && NAMES_A_PERSON.test(wordClass(one))) return { surname: "", given: one };
  const whole = wholeName(bare);
  if (whole) return { surname: whole.surname, given: whole.given };
  if (!alone) return null;
  const cut = COMPOUND_SURNAMES.has(bare.slice(0, 2)) && bare.length > 2 ? 2 : 1;
  if (bare.length - cut === 2 && one === bare && (cut === 2 || ANY_SURNAME.has(bare[0]))) return { surname: bare.slice(0, cut), given: bare.slice(cut) };
  return one.length === 2 || bare.length === 3 ? { surname: "", given: one } : null;
}
/** The names of whoever the marks of a statement give, and the words for them that may be a name or not. */
export function namesOf(t: MarkedText): { names: Named[]; unsure: string[] } {
  if (t.names) return { names: t.names.filter((name) => /^[가-힣]{2,5}$/.test(name)).map((name) => { const whole = wholeName(name), cut = COMPOUND_SURNAMES.has(name.slice(0, 2)) && name.length > 2 ? 2 : name.length > 2 && name.length < 5 && ANY_SURNAME.has(name[0]) ? 1 : 0; return whole ?? { surname: name.slice(0, cut), given: name.slice(cut) }; }), unsure: [] };
  const names = new Map<string, Named>(), unsure = new Set<string>();
  for (const one of [...t.acts, ...(t.asides ?? [])].flatMap(({ subj, other }) => [subj, other])) {
    if (!one || /^[-?]$/.test(one)) continue;
    const words = one.split(/\s+/), alone = words.length === 1 || (words.length === 2 && AFTER_A_NAME.test(words[1]));
    words.forEach((word, k) => {
      const name = nameIn(word, alone && k === 0);
      if (name) names.set(written(name), name);
      else if (NICKNAME.test(word) || (/^[가-힣]{2,4}$/.test(word) && personKind(word) === null && !NO_NAME.has(word.replace(/(?:님|씨)$/, "")))) unsure.add(word);
    });
  }
  return { names: [...names.values()], unsure: [...unsure] };
}

const isHangul = (c: string | undefined) => !!c && c >= "가" && c <= "힣";
/** Where a text gives a name: at the start of a word, and as a given name also where only its surname is left out. */
export function placesOf(text: string, names: readonly Named[]): Array<[number, number]> {
  const out: Array<[number, number]> = [], ways = [...new Set(names.flatMap((name) => [written(name), ...(name.given.length > 1 ? [name.given] : [])]))].sort((a, b) => b.length - a.length);
  for (let at = 0; at < text.length; at++) {
    if (isHangul(text[at - 1])) continue;
    const found = ways.find((way) => text.startsWith(way, at) && endsWell(text.slice(at + way.length)));
    if (found) { out.push([at, at + found.length]); at += found.length - 1; }
  }
  return out;
}
/** Where a given name that is as well an ordinary word stands with nothing on it: 새벽 두 시에, where someone is called 원새벽. It may be either. */
export const mayBeEither = (text: string, [from, to]: readonly [number, number]) => !isHangul(text[to]) && !/^(?: ?(?:씨|님)|[!?~])/.test(text.slice(to)) && /^(?:everyday|dictionary|wordlike)$/.test(wordClass(text.slice(from, to)));
/** Whether what follows a name is nothing, no letter, or something a name takes: 채율이가, 박서하한테, 유나네. Not 하나뿐인, 가은행. */
const endsWell = (rest: string) =>
  /^(?:[^가-힣]|$|(?:이)?(?:가|는|를|랑|와|한테|에게|께|도|만|의|네|야|며|고|라고|라는|까지|부터|처럼|보다|때문|말|씨|님|군|양|서|나|든|까지도|한테서|에게서|한테는|에게는|이|요|예요|에요|었|였|인|일|입|라)|은|을|과|이|아|으로|로|씨|님|쌤|언니|오빠|형|누나|선배|대리|과장|부장|팀장|엄마|아빠)/.test(rest);

/** What a name takes, changed for one that ends otherwise: 은결이가 → 서아가, 서아는 → 은결은. */
function followedBy(rest: string, before: string, after: string, given: boolean, random: () => number): string {
  const had = hasFinal(before.at(-1)!), has = hasFinal(after.at(-1)!);
  if (had === has) return rest;
  const change = (pairs: Array<[RegExp, string]>) => { for (const [from, to] of pairs) if (from.test(rest)) return rest.replace(from, to); return rest; };
  if (had) return change([[/^이(?=(?:가|는|를|랑|한테|에게|도|만|의|네|야|며|고|라고|라는|까지|부터|처럼|보다|씨|었|예요|에요))/, ""], [/^은(?![가-힣])/, "는"], [/^은(?=요)/, "는"], [/^이(?![가-힣])/, "가"], [/^을(?![가-힣])/, "를"], [/^과(?![가-힣])/, "와"], [/^으로/, "로"], [/^아(?![가-힣])/, "야"]]);
  const linked = given && random() < 0.6 ? "이" : "";
  return change([[/^는(?![가-힣])/, linked ? "이는" : "은"], [/^가(?![가-힣])/, linked ? "이가" : "이"], [/^를(?![가-힣])/, linked ? "이를" : "을"], [/^와(?![가-힣])/, "과"], [/^랑/, "이랑"], [/^로(?![가-힣])/, "으로"], [/^야(?![가-힣])/, "아"], [/^(?=(?:라고|라는|며|네|예요|에요|었))/, "이"], [/^였/, "이었"], [/^(?=(?:한테|에게|도|만|의|까지)(?![가-힣]))/, linked]]);
}

/** Draws names no one of the evaluations has: with a surname that is common or rare, a given name as people have them now or a word, of one syllable now and then, or from abroad. */
export function nameMaker(random: () => number): (like: Named) => Named {
  const read = (file: string) => JSON.parse(readFileSync(file, "utf8")), given = read("ai/data/names.json").given as string[], short = read("ai/data/name-eval.json"), long = read("ai/data/whole-name-eval.json");
  const kept = [...short.names.dev, ...short.names.test, ...[...long.dev, ...long.test].flatMap((row: { people: string[] }) => row.people)] as string[], heldBack = new Set(kept.flatMap((name) => [name, name.slice(-2)]));
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)], common = Array.from("김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노"), rare = [...ANY_SURNAME].filter((s) => !common.includes(s)), twice = [...COMPOUND_SURNAMES];
  const word = "여름 가을 겨울 새벽 노을 달빛 별빛 햇살 구름 바다 이슬 단비 잔디 나무 새봄 하늘 보라 소망 믿음 온유 지혜 은혜 나라 누리 마루 가람 노래 소리 나비 달래 보리 이랑 산들 바위 초롱 보배 하나 두리 다솜 도담 마음 슬기 아람 예술 은별 샛별 한별 보람 기쁨 별하 새롬 우람 아름 한결 늘봄 은솔 꽃님".split(" ");
  const abroad = "응우옌 투안 바트 마이클 제임스 소피아 안나 아흐메드 무하마드 라티파 솜차이 나타샤 이고르 올가 린다 크리스 다니엘 데이비드 마리아 파티마 후옌 짱 흐엉 자야 사이드 유세프 알리 벤 토마스 엘레나 미겔 라지 아유미 유키 켄지 왕웨이 리나 장웨이 에밀리 줄리아".split(" ").filter((name) => name.length > 1);
  return (like) => {
    for (;;) {
      const how = random(), syllables = pick(given)[0] + pick(given)[1], first = how < 0.4 ? pick(given) : how < 0.75 ? syllables : how < 0.95 ? pick(word) : null;
      if (first === null && !like.surname) { const name = pick(abroad); return { surname: "", given: name }; }
      const name = { surname: like.surname ? (random() < 0.1 ? pick(twice) : random() < 0.5 ? pick(common) : pick(rare)) : "", given: like.surname && random() < 0.06 ? pick(given)[1] : first ?? syllables };
      if (!heldBack.has(name.given) && !heldBack.has(written(name))) return name;
    }
  };
}
/** 언니, 팀장, 친구: someone a text calls by what they are, whom it could as well call by name. Not whoever it looks up to (어머니께서, 선생님이), or tells of as one of many (어떤 아저씨가). */
function rolesOf(t: MarkedText): Named[] {
  const roles = new Set([...t.acts, ...(t.asides ?? [])].flatMap(({ subj, other }) => [subj, other]).filter((one): one is string => !!one && /^[가-힣]{2,4}$/.test(one) && personKind(one) === "person" && !/(?:님|들|쌤)$/.test(one) && !NO_NAME.has(one)));
  return [...roles].filter((role) => !new RegExp(`${role}(?:님|들|께)|(?:어떤|모르는|낯선|웬|그|이|저|다른|같은|한|두|세|여러|젊은|옆집|윗집|아랫집|앞집|처음 보는) ?${role}`).test(t.text) && placesOf(t.text, [{ surname: "", given: role }]).length > 0).map((given) => ({ surname: "", given }));
}
/** The same statement with other names, or with names for whoever it calls by what they are; null where it has none or the new ones would run into its words. */
export function renamed(t: MarkedText, make: (like: Named) => Named, random: () => number): { text: MarkedText; names: Named[] } | null {
  const own = namesOf(t).names, roles = own.length ? [] : rolesOf(t).sort(() => random() - 0.5).slice(0, 2), names = own.length ? own : roles, ofGiven = new Map<string, Named>(), changes = new Map<string, string>(), now: Named[] = [];
  if (!names.length) return null;
  // 편도준 and 도준이 are one: whoever has a surname first, so that the given name alone goes with it.
  for (const name of [...names].sort((a, b) => b.surname.length - a.surname.length)) {
    const same = ofGiven.get(name.given), to = same ? { surname: name.surname && same.surname, given: same.given } : make(roles.length && random() < 0.5 ? { surname: "김", given: "" } : name);
    if (!same) { if (t.text.includes(to.given) || now.some((other) => other.given === to.given)) return null; ofGiven.set(name.given, to); }
    changes.set(written(name), written(to));
    if (name.given.length > 1) changes.set(name.given, changes.get(name.given) ?? to.given);
    now.push(to);
  }
  const ways = [...changes.keys()].sort((a, b) => b.length - a.length), alone = new Set(names.map((name) => name.given));
  const change = (text: string) => {
    let out = "";
    for (let at = 0; at < text.length; ) {
      const from = isHangul(text[at - 1]) ? undefined : ways.find((way) => text.startsWith(way, at) && endsWell(text.slice(at + way.length)));
      if (from === undefined) { out += text[at++]; continue; }
      const to = changes.get(from)!, rest = text.slice(at + from.length), next = /^[가-힣]*/.exec(rest)![0], also = /^[^가-힣]?/.exec(rest.slice(next.length))![0];
      out += to + followedBy(next + also, from, to, alone.has(from) && to.length === 2, random); // 규민이가, and not 김규민이가
      at += from.length + next.length + also.length;
    }
    return out;
  };
  const act = <A extends { say: string; subj: string; other: string | null }>(a: A): A => ({ ...a, say: change(a.say), subj: change(a.subj), other: a.other === null ? null : change(a.other) });
  const text = { ...t, text: change(t.text), acts: t.acts.map(act), ...(t.asides ? { asides: t.asides.map(act) } : {}) };
  // The marks have to be found in it as before.
  return [...text.acts, ...(text.asides ?? [])].every(({ say }) => text.text.includes(say)) ? { text, names: now } : null;
}

/** What a company, a shop, a school or a place is called by: a word that looks like a name, and what says it is none. */
const NO_PERSON = "고 여고 중 초 대 대학교 병원 의원 한의원 치과 건설 산업 전자 물산 유통 상사 은행 빌라 아파트 상가 동 리 읍 역 시장 마트 식당 반점 분식 치킨 카페 교회 성당 유치원 어린이집 학원 정비소 모터스 약국 미용실 헬스장 캐피탈 화재 생명 택배 통운 부동산 공업사 인테리어".split(" ");
/**
 * The same statement with other things and other places in it, which are ordinary words and made-up names of companies, schools and towns: 제 전표를
 * 깨뜨렸어요, 나루건설에서 잘렸어요. What is said of them may make no sense, so it teaches only what is no name.
 */
export function swapped(t: MarkedText, random: () => number): string | null {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)], given = (JSON.parse(readFileSync("ai/data/names.json", "utf8")).given as string[]);
  WORDS ??= [...new Set((JSON.parse(readFileSync("ai/data/everyday-words.json", "utf8")).words as string).split(" "))].filter((word) => /^[가-힣]{2,4}$/.test(word) && personKind(word) === null && !NAMES_A_PERSON.test(wordClass(word)) && wholeName(word) === null);
  let out = "", changed = 0;
  for (const part of t.text.split(/(\s+)/)) {
    const [, word, rest] = /^([가-힣]{2,5}?)((?:을|를|이|가|은|는|에|에서|으로|로|와|과|도|만|의|까지|부터)[^가-힣]*)$/.exec(part) ?? [], kind = word ? personKind(word) : null;
    const thing = word && kind === null && /^(?:everyday|dictionary)$/.test(wordClass(word)) && !/^(?:아무|누구|자기|자신|본인|다른|우리|저희|오늘|어제|내일|지금|요즘|아침|점심|저녁|새벽|오전|오후|밤|낮|주말|평일|매일|처음|나중|다음|이번|지난|혼자|서로|모두|전부|때문|정도|이후|이전|사이|동안|때|것|거|수|말|일|중|뒤|앞|옆|안|밖|위|아래|월요일|화요일|수요일|목요일|금요일|토요일|일요일)$/.test(word), place = kind === "office" || kind === "maybe-office";
    if (!(thing || place) || random() < (place ? 0.2 : 0.6)) { out += part; continue; }
    const now = place ? (random() < 0.5 ? pick(given) : pick(given)[0] + pick(given)[1]) + pick(NO_PERSON) : pick(WORDS);
    out += now + followedBy(rest, word, now, false, random); changed++;
  }
  return changed ? out : null;
}
let WORDS: string[] | undefined;
