/**
 * Who does what to whom in each clause, the one a clause leaves out included.
 *
 * A clause of a statement names its people with particles (남편이 저를 때렸어요) or leaves them to what was said before
 * (때려서 신고했어요). Both are read here by the same three small log-linear models, trained on statements whose every
 * predicate was marked with its subject, its counterpart and the direction of the act (scripts/train-acts.ts):
 * one picks the subject among the speaker, the people of the text, a thing and no one; one the counterpart; one the
 * direction. Whoever no word of the clause names is marked `here: false`.
 */
import { COUNTLESS, framesOf, kindOfPredicate, participantsOf, type Frame, type Participant, type Predicate } from "./acts";
import { finalOf } from "./hangul";
import { verbConcepts } from "./lexicon";
import type { Mention } from "./mentions";
import { fromBase64, hashFeature } from "./softmax";
import weights from "./models/acts.json";
import type { Eojeol } from "./text";

export type Party = {
  /** As the text writes them where they were last told of; 나 for a speaker no word stands for. */
  text: string;
  /** What the text first called them: 윗집 아저씨 for a later 그 사람. */
  name: string;
  speaker: boolean;
  office: boolean;
  /** Written in the clause of the act. Otherwise worked out from the clauses around it. */
  here: boolean;
  /** Written in another clause of the sentence (남편이 술만 마시면 저를 때려요): the words for them there. */
  near?: { text: string; start: number; end: number };
  /** Who they are among the people of the text. */
  key: string;
  /** Where the words for them stand in the sentence, when they do. */
  span?: { start: number; end: number };
  particle?: string;
  mention?: Mention;
};
/** ">": the subject did it to the other; "<": the other did it to the subject; "=": the two did it together. */
export type Direction = ">" | "<" | "=";
export type Act = {
  frame: Frame;
  predicate: Predicate;
  subject: Party | null;
  /** What the predicate is about is a thing or an event (휴대폰이 깨졌어요). */
  thing: boolean;
  other: Party | null;
  dir: Direction | null;
  /** How sure the choice of the subject and of the other is, from 0 to 1. */
  sure: { subject: number; other: number };
  /** What sort of act it is, whether it is told as a fact, heard, planned, guessed or supposed, and whether it is denied. */
  kind: { label: ActKind; sure: number };
  telling: { label: Telling; sure: number };
  denied: { is: boolean; sure: number };
  /** Who did it to whom, however the clause puts it (남편이 때렸어요, 남편한테 맞았어요), and how likely that is; null when no two people are likely. */
  edge: { from: Party; to: Party; both: boolean; sure: number } | null;
};

export const ACT_KINDS = ["payment", "violence", "threat", "communication", "family", "work", "other"] as const;
export type ActKind = (typeof ACT_KINDS)[number];
/** 했어요; 했대요; 할 거예요, 하려고; 한 것 같아요; 하면: how an act is told. */
export const TELLINGS = ["fact", "heard", "plan", "maybe", "if"] as const;
export type Telling = (typeof TELLINGS)[number];

/** Someone the text tells of, under the words it last used for them. */
export type Person = { key: string; text: string; speaker: boolean; office: boolean; seen: number; aka: Set<string>; mention?: Mention };
/** What the text has told so far. */
export type Discourse = {
  people: Person[]; subject: string | null; other: string | null; stem: string; clock: number;
  /** Whom the text last named as the subject or the topic of a clause. */
  topic: string | null;
  /** Who each participant of the clause being read is, as far as the text has told. */
  who: Map<Participant, string>;
  /** Whoever the clauses after the one being read name, with how far off: 1 the next clause, 2 the same sentence, 3 the next. */
  ahead: Array<{ person: Participant; far: number }>;
  /** Whether the one who writes may be someone in it where no word says so: not in a record of others that never says 저 or 나. */
  writer: boolean;
};
export const freshDiscourse = (writer = true): Discourse => ({ people: [], subject: null, other: null, stem: "", clock: 0, topic: null, who: new Map(), ahead: [], writer });
export const ME = "나";
const bare = (text: string) => text.replace(/\s+/g, "").replace(/(?:님|씨|분)$/, "") || text;
export const keyOf = (p: { text: string; speaker: boolean }) => (p.speaker ? ME : bare(p.text));

// ---- who a word stands for ----------------------------------------------------------------------------------------

const SEVERAL = /(?:들|네|무리|패거리|일행)$/;
/** 그 사람, 그분, 그놈: a noun that says no more than that it is someone. */
const ANYONE = /^(?:사람|사람들|분|분들|애|애들|아이|아이들|놈|놈들|녀석|녀석들|인간|새끼|자식|양반|자|남자|여자|친구|이|년|)$/;
/** The person of the text a participant is: the same word, its other name, the one 걔 or 그 사람 points at, or null for someone new. */
const knownAs = (p: Participant, discourse: Discourse) => known(p, discourse, []);
function known(p: Participant, discourse: Discourse, others: string[]): string | null {
  const word = bare(p.text);
  const people = discourse.people.filter((k) => !k.speaker).sort((a, b) => b.seen - a.seen);
  const same = people.find((k) => k.key === word || k.aka.has(word));
  if (same) return same.key;
  const last = (k: Person) => bare(k.text.split(" ").at(-1)!);
  if (p.points !== undefined) {
    const free = people.filter((k) => !others.includes(k.key));
    const crowd = SEVERAL.test(p.text) && !/^(?:자기네|자기들)$/.test(p.text);
    const noun = bare(p.points);
    if (noun && !ANYONE.test(p.points) && !ANYONE.test(noun)) {
      // 그 아주머니, 그 학생: the last one called so, or one the word may stand for.
      const called = free.find((k) => last(k) === noun || last(k).endsWith(noun) || k.aka.has(noun));
      if (called) return called.key;
      const kind = classOf({ text: noun, speaker: false, office: false });
      return (free.find((k) => classOf(k) === kind) ?? (free.filter((k) => !k.office).length === 1 ? free.filter((k) => !k.office)[0] : undefined))?.key ?? null;
    }
    const fit = free.filter((k) => !k.office && SEVERAL.test(k.text) === crowd);
    return (fit.find((k) => k.key === discourse.subject) ?? fit.find((k) => k.key === discourse.topic) ?? fit[0] ?? free.find((k) => !k.office))?.key ?? null;
  }
  // 둘째 오빠 … 오빠에게, 김도훈 … 도훈이가, 임대인 한경수 … 임대인은: the shorter word for one told of before.
  const shorter = people.find((k) => (k.text.includes(" ") && last(k) === word) || (k.key.length === 3 && word.length === 2 && k.key.endsWith(word) && !!k.mention));
  if (shorter) return shorter.key;
  // 도훈이가 … 김도훈은: and the longer.
  if (p.mention && word.length === 3) { const longer = people.find((k) => k.key.length === 2 && word.endsWith(k.key) && !!k.mention); if (longer) return longer.key; }
  return null;
}
/** Finds out who each participant of a clause is, before anything is chosen among them. */
function identify(frame: Frame, discourse: Discourse) {
  const named: string[] = [];
  for (const p of [...frame.people].sort((a, b) => Number(a.points !== undefined) - Number(b.points !== undefined))) {
    const key = p.speaker ? ME : known(p, discourse, named) ?? keyOf(p);
    discourse.who.set(p, key);
    if (!p.speaker) named.push(key);
  }
}
const whoIs = (p: Participant, discourse: Discourse) => discourse.who.get(p) ?? keyOf(p);

// ---- what is known of a clause ------------------------------------------------------------------------------------

const ENDINGS: Array<[string, RegExp]> = [
  ["asks", /(?:주세요|주십시오|줘요?|바랍니다|부탁드려요|부탁드립니다|달라고)$/],
  ["want", /싶(?:어요?|습니다|은데요?|다|음|네요?|지만|은|어서)$/],
  ["will", /(?:[가-힣]게요?|려고요?|려구요?|겠어요?|겠습니다|래요?|을게요?|까요?|려고\s?합니다|예정이에요|예정입니다)$/],
  ["said", /(?:[다라자냐]대요?|대요|래요|재요|냬요|답니다|랍니다|다던데요?|다네요?|[가-힣]대)$/],
  ["saw", /(?:더라고요?|더라구요?|더라|던데요?|더군요?|더라니까요?|더니)$/],
  ["seems", /(?:같아요?|같습니다|봐요?|듯해요?|듯|모양이에요?)$/],
  ["notes", /(?:네요?|군요?|구나)$/],
  ["asked", /(?:나요|가요|까|니|냐|습니까)$/],
];
/** What the last word of a predicate says of how it is told. */
export function endingOf(word: string) {
  // 할게요, 갈게요: before 게, ㄹ. 찾을래요 asks or wills, and 온대요 tells on.
  for (const [name, pattern] of ENDINGS) if (pattern.test(word)) return name;
  return /[했었았였겠갔왔됐났냈샀섰썼졌켰쳤폈컸렸겼혔]/.test(word.slice(-4)) ? "past" : "told";
}
/**
 * What a clause ends in, close enough to tell how it goes on: 했더니 (I did, and saw) from 하더니 (they did, and then), 하길래,
 * 하니까, 하자, 하다가, 하면서, 하려고. The tense before it is told apart, since 았더니 and 더니 are said of different people.
 */
const TAILS = [
  "자마자", "더니만", "더니", "길래", "기에", "으니까", "니까", "으니", "니", "는데도", "은데도", "는데", "은데", "던데", "ㄴ데", "데", "다가도", "다가", "면서도", "으면서", "면서", "려고", "러", "지만", "으면", "면", "거든", "도록", "게", "어도", "아도", "여도", "해도", "도",
  "고서는", "고서", "고는", "고도", "고", "어서", "아서", "해서", "여서", "서", "자", "든지", "든", "느라", "느라고", "므로", "으며", "며", "거나", "나", "던", "는", "ㄴ지", "지",
  "대요", "래요", "냬요", "재요", "대", "래", "더라고요", "더라고", "더라구요", "더라", "거든요", "잖아요", "네요", "네", "나요", "까요", "을까", "까", "어요", "아요", "해요", "에요", "예요", "습니다", "입니다", "음", "함", "됨", "임", "다", "어", "아", "해", "지요", "죠",
].sort((a, b) => b.length - a.length);
export function tailOf(word: string): string {
  const said = word.replace(/[ㅋㅎㅠㅜ~.!?]+$/, "");
  const tail = TAILS.find((t) => said.endsWith(t) && said.length > t.length) ?? "";
  const before = said.slice(0, said.length - tail.length).slice(-1);
  const tense = /^(?:니|니까|으니|더니|더니만|는데|데|지만|거든|거든요|다|다가|다가도|던|어요|어|습니다|음|고|네요|네|는데도|더라고요|더라고|더라구요|더라|던데|죠|지요|면|으면|나요|잖아요)$/.test(tail) && before && finalOf(before) === "ㅆ" ? "았" : "";
  return tense + tail;
}
/** 그랬더니, 그래서, 그러자: a sentence that goes on from the one before it as a clause ending would. */
const JOINTS: Array<[string, RegExp]> = [
  ["았더니", /^그랬더니/], ["더니", /^그러더니/], ["자", /^그러자/], ["면서", /^그러면서/], ["니까", /^(?:그러니까|그니까|그러니)/], ["아서", /^(?:그래서|그래가지고|그래갖고|이래서|저래서|따라서)/],
  ["는데", /^(?:그런데|근데|근대)$/], ["는데도", /^(?:그런데도|그래도)/], ["다가", /^(?:그러다|이러다)/], ["고", /^(?:그러고|그리고|그리구|또한|게다가)/], ["지만", /^(?:하지만|그러나|그렇지만|그치만)/], ["면", /^(?:그러면|그럼)/],
];
const HONORIFIC = /(?:시고|시는|시던|시면|시니|시길|시더|시네|시죠|시지|신다|신대|셔서|셨|세요|십니|실\s|신\s|시잖|시거든)/;
const QUOTE_KIND = /([다라자냐대래재달])(?:라)?고(?:는|도|만)?$/;

const flags: Array<[string, RegExp]> = [
  // 때려 줬어요, 빌려줬어요, 말해 줬어요: done for someone.
  ["for", /[려해여와어아켜쳐춰] ?(?:주|줘|줬|준|줄|드리|드려|드렸)/],
  // 빌려 갔어요, 뺏어 갔어요, 가져갔어요.
  ["off", /[려해여어아져] ?(?:가|갔|간|갈)(?:$|[^가-힣]|[고서요는던더니면지])/],
  ["undergone", /당(?:하|해|했|함|한|할|합)|(?:욕|한소리|잔소리)(?:을|도)? ?먹/],
  ["go on", /(?:고|구) ?(?:있|계시|계셨|계세)/],
  ["try", /려고 ?(?:하|했|해|들|그러|그랬)/],
  ["fear", /까 ?봐/],
];

/** Who someone is to the one who writes, by the word for them. */
const CLASSES: Array<[string, RegExp]> = [
  ["crowd", /(?:들|네|무리|패거리|일행|식구|가족|부부|남매|형제|자매)$/],
  ["partner", /(?:남편|아내|와이프|남친|여친|남자친구|여자친구|애인|신랑|신부|연인|영감|마누라|집사람|배우자|썸남|썸녀|애아빠|애엄마)$/],
  ["child", /(?:아들|딸|애|아이|아기|손주|손자|손녀|조카|며느리|사위|딸내미|아들놈|막내|첫째|둘째|셋째|꼬마)$/],
  ["kin", /(?:엄마|아빠|어머니|아버지|어머님|아버님|할머니|할아버지|언니|오빠|누나|형|형님|동생|이모|이모부|고모|고모부|삼촌|숙모|사촌|시누이|시누|시동생|처남|처제|매형|형부|올케|부모님|부모|장모님|장인어른|큰아버지|작은아버지|큰엄마|작은엄마)$/],
  ["school", /(?:선생님|선생|쌤|샘|담임|교수님|교수|교장|교감|코치|감독|강사|조교)$/],
  ["boss", /(?:사장|사장님|팀장|팀장님|부장|부장님|과장|과장님|대리|대리님|차장|차장님|원장|원장님|점장|점장님|실장|실장님|이사|이사님|대표|대표님|본부장|상사|상무|전무|국장|소장|반장|주임|매니저|선배|사수|점주|본부장님|소장님)$/],
  ["peer", /(?:친구|동료|동창|동기|후배|룸메|룸메이트|짝꿍|동업자|지인|팀원|회원|신입|알바생|알바|직원)$/],
  ["home", /(?:집주인|주인|세입자|임대인|임차인|아저씨|아줌마|아주머니|이웃|옆집|윗집|아랫집|앞집|뒷집|위층|아래층|관리소장|경비원|경비)$/],
  ["trade", /(?:판매자|구매자|손님|고객|기사|업자|업체|중개사|상담원|직원분|설계사|브로커|채권자|채무자|보증인|투자자|거래처)$/],
];
export function classOf(person: { text: string; speaker: boolean; office: boolean; mention?: Mention }): string {
  if (person.speaker) return "me";
  const word = person.text.split(" ").at(-1)!;
  for (const [name, pattern] of CLASSES) if (pattern.test(word)) return name;
  if (person.office) return "office";
  return person.mention && person.mention.kind === "person" && !person.mention.ambiguous ? "name" : "one";
}
/** The facts of a clause a choice may turn on, whoever is chosen. */
export function factsOf(frame: Frame, tokens: Eojeol[], discourse: Discourse, before: Frame | null): string[] {
  identify(frame, discourse);
  const { predicate, noun } = frame;
  const { stem } = predicate.form;
  const facts = [`v:${stem}`];
  if (noun) facts.push(`n:${noun}`, `nv:${noun}+${stem}`);
  if (predicate.form.copula) facts.push("copula");
  for (const object of frame.objects) facts.push(`o:${object}`);
  for (const k of kindOfPredicate(stem, noun) ?? ["?"]) facts.push(`k:${k}`);
  const words = frame.words;
  const concepts = new Set(words.flatMap((word) => verbConcepts(word)));
  if (noun) for (const concept of verbConcepts(noun + "하다")) concepts.add(concept);
  for (const concept of concepts) facts.push(`c:${concept}`);
  // 때린 게 한두 번이 아니에요: often, not never.
  const said = words.join(" ").replace(COUNTLESS, "");
  for (const [name, pattern] of flags) if (pattern.test(said)) facts.push(`f:${name}`);
  if (HONORIFIC.test(said + " ") && !/주(?:세요|시|십)/.test(said)) facts.push("honour");
  const last = tokens[predicate.last].text;
  facts.push(`e:${endingOf(last)}`);
  if (/^(?:안|못)$/.test(words[0]) || predicate.form.denied || /(?:지|지를|지도|지는) ?(?:않|못|말)/.test(said) || /없/.test(said)) facts.push("denied");
  if (predicate.quote !== undefined) {
    facts.push("quoting", `q:${QUOTE_KIND.exec(tokens[predicate.quote].text)?.[1] ?? "“"}`, `sv:${last.slice(0, 2)}`);
  }
  facts.push(`x:${tailOf(last)}`);
  if (before) facts.push(`lx:${tailOf(tokens[before.predicate.last].text)}`);
  if (before) facts.push(`l:${before.predicate.link}`, `lv:${before.predicate.form.stem}`);
  else facts.push(discourse.clock ? "l:sentence" : "l:first");
  for (const person of frame.people) if (person.speaker) facts.push(`me@${frame.nested.has(person) ? "nested" : person.part}`);
  const others = frame.people.filter((p) => !p.speaker && !frame.nested.has(p));
  for (const part of new Set(others.map((p) => p.part))) facts.push(`they@${part}`);
  if (frame.thing) facts.push("thing", `t:${frame.thing}`, `tv:${frame.thing}+${stem}`);
  if (frame.innerThing) facts.push("inner-thing");
  if (frame.joint) facts.push(`j:${JOINTS.find(([, words]) => words.test(frame.joint!))?.[0] ?? "other"}`);
  // 두 달 됐는데, 2년 지났어, 12월까지인데: a length of time goes by, and no one does it.
  {
    const near = tokens.slice(Math.max(frame.from, predicate.first - 2), predicate.last + 1).map((t) => t.text).join(" ");
    if (/(?:년|달|개월|주|주일|일|시간|분|해|학기|째)(?:이|은|도|가|를|을|은요)? ?(?:넘|지나|지났|됐|되|돼|된|흘|걸)/.test(near) || /(?:년|달|개월|주일|일|시간|분|번|째|월|까지|부터|쯤|만원|만 원)(?:인데|이에요|예요|입니다|이었|이고|이라|임|이야|이다)/.test(near)) facts.push("lapse");
  }
  return facts;
}

// ---- the choices ---------------------------------------------------------------------------------------------------

export type Choice = { key: string; kind: "me" | "person" | "office" | "thing" | "unknown" | "none"; person?: Person; here?: Participant; features: number[] };
const PART_RANK = ["subject", "topic", "loose", "object", "dative", "source", "comitative", "genitive", "place"];

type Standing = { person: Person; here: Participant[]; nested: boolean; recency: number; later: number };
/** Everyone the text has told of up to this clause, and whoever the clause itself names, the last told first. */
function standings(frame: Frame, discourse: Discourse): Standing[] {
  const here = new Map<string, Participant[]>();
  for (const p of frame.people) here.set(whoIs(p, discourse), [...(here.get(whoIs(p, discourse)) ?? []), p]);
  const known = new Map(discourse.people.map((p) => [p.key, p]));
  for (const [key, list] of here) if (!known.has(key)) known.set(key, { key, text: list[0].text, speaker: list[0].speaker, office: list[0].office, seen: -1, aka: new Set(list[0].aka), mention: list[0].mention });
  if (!known.has(ME) && discourse.writer) known.set(ME, { key: ME, text: ME, speaker: true, office: false, seen: -1, aka: new Set() });
  // 그만두겠다고 했더니 사장님이: whom the text names only later may be the one told or acted on here.
  const later = new Map<string, number>();
  for (const { person, far } of discourse.ahead) {
    if (person.speaker) continue;
    const key = knownAs(person, discourse) ?? keyOf(person);
    if (!later.has(key)) later.set(key, far);
    if (!known.has(key) && person.points === undefined) known.set(key, { key, text: person.text, speaker: false, office: person.office, seen: -1, aka: new Set(person.aka), mention: person.mention });
  }
  // 채율이 대신 제가 혼났어요: 채율 is not one the clause is about.
  for (const p of frame.out) { const key = whoIs(p, discourse); if (key !== ME && here.get(key)?.every((other) => frame.out.has(other))) known.delete(key); }
  const told = [...known.values()].filter((p) => !p.speaker && p.seen >= 0).sort((a, b) => b.seen - a.seen).map((p) => p.key);
  return [...known.values()].map((person) => {
    const written = (here.get(person.key) ?? []).slice().sort((a, b) => PART_RANK.indexOf(a.part) - PART_RANK.indexOf(b.part));
    const free = written.filter((p) => !frame.nested.has(p));
    return { person, here: free.length ? free : written, nested: !free.length && !!written.length, recency: told.indexOf(person.key), later: later.get(person.key) ?? 0 };
  });
}
/** How a candidate stands: what it is, the particle it has here and what part it had just before. */
function statesOf(s: Standing, discourse: Discourse, count = 0): string[] {
  const kind = s.person.speaker ? "me" : s.person.office ? "office" : "one";
  const part = s.here.length ? (s.nested ? `in-${s.here[0].part}` : s.here[0].part) : "no";
  const past = discourse.subject === s.person.key ? "S" : discourse.other === s.person.key ? "O" : s.person.seen >= 0 ? "seen" : s.here.length ? "new" : s.later ? `ahead${s.later}` : "never";
  const states = [kind, `${kind}@${part}`, `${kind}<${past}`, `${kind}@${part}<${past}`];
  if (!s.person.speaker && s.recency >= 0) states.push(`${kind}#${Math.min(2, s.recency)}`);
  // Who they are, and how many there are to choose from.
  if (!s.person.speaker) states.push(`:${classOf(s.person)}`, `:${classOf(s.person)}@${part}`);
  states.push(`${kind}/${Math.min(3, count)}`, `${kind}/${Math.min(3, count)}<${past}`);
  return states;
}
/** The states told apart by the facts of the clause: what the candidate is, its particle here and its part before; and, for the plainer facts, who they are. */
const CROSSES = (state: string, k: number) => k < 3 || state.startsWith(":");
/** The facts a candidate's kind of person is weighed by; the words of the clause are too many to tell apart by that as well. */
const COARSE = /^(?:j|inner-thing|k|c|f|e|l|x|lx|pk|nx|out|q|s|honour|denied|quoting|copula|thing|lapse|who|they@|me@)/;
/**
 * A feature is a number of 24 bits: the hash of its wording, or of a state of a candidate and a fact of the clause
 * together. The models hold these numbers and no words, so they are small, and a clause is weighed quickly.
 */
const HASHES = new Map<string, number>();
export function hashOf(text: string): number {
  let hash = HASHES.get(text);
  if (hash === undefined) {
    hash = hashFeature(text, 0x100000000);
    if (HASHES.size > 60_000) HASHES.clear();
    HASHES.set(text, hash);
  }
  return hash;
}
function together(a: number, b: number): number {
  let hash = Math.imul(a ^ ((b << 13) | (b >>> 19)), 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  return (hash ^ (hash >>> 13)) >>> 0;
}
type Hashed = { all: number[]; coarse: number[] };
const hashed = (facts: string[]): Hashed => ({ all: facts.map(hashOf), coarse: facts.filter((f) => COARSE.test(f)).map(hashOf) });
/** The states of a candidate, and the first of them told apart by the facts of the clause. */
function crossed(states: string[], facts: Hashed): number[] {
  const out = states.map(hashOf);
  states.forEach((state, k) => {
    if (CROSSES(state, k)) for (const fact of k < 3 ? facts.all : facts.coarse) out.push(together(out[k], fact));
  });
  return out;
}

/** Who or what the predicate of a clause may be about. */
export function subjectChoices(frame: Frame, said: string[], discourse: Discourse): Choice[] {
  const facts = hashed(said);
  const all = standings(frame, discourse), count = all.filter((s) => !s.person.speaker).length;
  const choices: Choice[] = all.map((s) => ({
    key: s.person.key, kind: s.person.speaker ? "me" : s.person.office ? "office" : "person", person: s.person, here: s.nested ? undefined : s.here[0],
    features: crossed(statesOf(s, discourse, count), facts),
  }));
  choices.push({ key: "-", kind: "thing", features: crossed(["thing"], facts) });
  choices.push({ key: "?", kind: "unknown", features: crossed(["unknown"], facts) });
  return choices;
}
/** Whom the act may be done to, by or with, the subject chosen. */
export function otherChoices(frame: Frame, facts: string[], discourse: Discourse, subject: Choice): Choice[] {
  const about = hashed([...facts, `s:${subject.kind}`, `s:${subject.kind}@${subject.here?.part ?? "no"}`, `s:${subject.kind}+${frame.predicate.form.stem}`]);
  const all = standings(frame, discourse), count = all.filter((s) => !s.person.speaker).length;
  const choices: Choice[] = all
    .filter((s) => s.person.key !== subject.key)
    .map((s) => ({
      key: s.person.key, kind: s.person.speaker ? "me" : s.person.office ? "office" : "person", person: s.person, here: s.nested ? undefined : s.here[0],
      features: crossed(statesOf(s, discourse, count), about),
    }));
  choices.push({ key: "", kind: "none", features: crossed(["none"], about) });
  return choices;
}
/** What tells the direction of an act between a subject and its counterpart. */
export function directionFeatures(frame: Frame, facts: string[], subject: Choice, other: Choice): number[] {
  const part = other.here?.part ?? "no";
  const at = hashOf(`o@${part}`);
  return ["bias", ...facts, `${subject.kind}-${other.kind}`].map(hashOf).concat(at, facts.filter((f) => /^(?:v|nv|n|f|c|q|sv):/.test(f)).map((f) => together(at, hashOf(f))));
}
export const DIRECTIONS: Direction[] = [">", "<", "="];
/** What tells the sort of an act, how it is told and whether it is denied: the facts of its clause and the words of its predicate. */
export function tellingFeatures(frame: Frame, facts: string[], tokens: Eojeol[]): number[] {
  const { words, predicate } = frame;
  const last = words.at(-1)!.replace(/[ㅋㅎㅠㅜ~.!?]+$/, "");
  const next = tokens[predicate.last + 1]?.text;
  const clause: string[] = [];
  {
    const people = new Set(frame.people.flatMap((p) => Array.from({ length: p.at - p.from + 1 }, (_, k) => p.from + k)));
    for (let k = frame.from; k <= frame.to; k++) {
      if (people.has(k)) continue;
      const token = tokens[k];
      clause.push(`b:${token.stem}`);
      if (k < predicate.first) for (const concept of verbConcepts(token.text)) clause.push(`bc:${concept}`);
    }
    for (const p of frame.people) clause.push(`p:${classOf(p)}`, `p:${classOf(p)}@${p.part}`);
  }
  return ["bias", ...new Set(clause), ...facts, ...words.map((w) => `w:${w}`), `w3:${last.slice(-3)}`, `w2:${last.slice(-2)}`, ...(words.length > 1 ? [`ww:${words.at(-2)!.slice(-1)} ${last.slice(0, 2)}`] : []), ...(next ? [`+:${next}`] : ["+."])].map(hashOf);
}

// ---- reading -------------------------------------------------------------------------------------------------------

/** What each feature a model holds is worth. */
export type Weights = { get(feature: number): number | undefined };
export type ActWeights = { subject: Weights; other: Weights; direction: Weights; kind: Weights; telling: Weights; denied: Weights };
const sum = (table: Weights, features: number[]) => {
  let total = 0;
  for (const f of features) total += table.get(f >>> 8) ?? 0;
  return total;
};
/** A feature as it counts for one label of a choice among fixed labels. */
export const forLabel = (label: string, features: number[]) => { const h = hashOf(label); return features.map((f) => together(h, f)); };
const sumFor = (table: Weights, label: string, features: number[]) => {
  const h = hashOf(label);
  let total = 0;
  for (const f of features) total += table.get(together(h, f) >>> 8) ?? 0;
  return total;
};
/**
 * A model as it is stored: its features in rising order, each as how far it is from the one before (seven bits a byte,
 * the lowest first, the eighth set while more follow), and their weights in whole numbers from -127 to 127 of `unit`.
 */
export type StoredWeights = Record<keyof ActWeights, { unit: number; features: string; weights: string }>;
export function unpack(stored: StoredWeights): ActWeights {
  const read = ({ unit, features, weights }: StoredWeights["subject"]) => {
    const steps = fromBase64(features), worth = fromBase64(weights), table = new Map<number, number>();
    let feature = 0, step = 0, shift = 0, at = 0;
    for (const byte of steps) {
      step |= (byte & 127) << shift;
      if (byte & 128) { shift += 7; continue; }
      feature += step;
      table.set(feature, ((worth[at++] << 24) >> 24) * unit);
      step = shift = 0;
    }
    return table;
  };
  return Object.fromEntries(Object.entries(stored).map(([name, part]) => [name, read(part)])) as unknown as ActWeights;
}
let loaded: ActWeights | null = null;
const trained = () => (loaded ??= unpack(weights as unknown as StoredWeights));
/** Reads with other weights from here on: scripts/check-records.ts scores a model that never saw the writers it is scored on. */
export const useWeights = (model: StoredWeights) => void (loaded = unpack(model));
const shares = (scores: number[]) => { const top = Math.max(...scores), exps = scores.map((s) => Math.exp(s - top)), total = exps.reduce((a, b) => a + b, 0); return exps.map((e) => e / total); };
function best(scores: number[]): { index: number; share: number } {
  let index = 0;
  for (let k = 1; k < scores.length; k++) if (scores[k] > scores[index]) index = k;
  const top = scores[index];
  return { index, share: 1 / scores.reduce((total, s) => total + Math.exp(s - top), 0) };
}
/** Who an act told inside another clause is of, by its particles: 남편 and 나 of 남편이 저를 때린 걸, for a text whose marks leave such acts out. */
export function asideParties(frame: Frame, discourse: Discourse): [string | null, string | null] {
  const by = frame.people.filter((p) => /^(?:subject|topic)$/.test(p.part)).at(-1), to = frame.people.filter((p) => p !== by && /^(?:object|dative|genitive)$/.test(p.part)).at(-1);
  return [by ? whoIs(by, discourse) : discourse.subject, to ? whoIs(to, discourse) : null];
}
/** Brings what the text has told so far up to date with one act. */
export function advance(discourse: Discourse, frame: Frame, subject: string | null, other: string | null) {
  discourse.clock += 1;
  for (const p of frame.people) {
    const key = whoIs(p, discourse);
    const known = discourse.people.find((k) => k.key === key);
    const words = [...(p.aka ?? []).map(bare), ...(p.points === undefined && !p.speaker ? [bare(p.text)] : [])];
    if (known) { known.seen = discourse.clock + p.at / 1000; for (const word of words) known.aka.add(word); }
    else discourse.people.push({ key, text: p.speaker ? ME : p.text, speaker: p.speaker, office: p.office, seen: discourse.clock + p.at / 1000, aka: new Set(words), mention: p.mention });
  }
  for (const key of [other, subject]) {
    const known = key && discourse.people.find((k) => k.key === key);
    if (known) known.seen = Math.max(known.seen, discourse.clock + (key === subject ? 0.9 : 0.8));
  }
  discourse.subject = subject;
  discourse.other = other;
  discourse.stem = frame.predicate.form.stem;
  const named = frame.people.filter((p) => !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part)).at(-1);
  if (named) discourse.topic = whoIs(named, discourse);
}
const partyOf = (choice: Choice): Party => ({
  key: choice.key, text: choice.here ? choice.here.text : choice.person!.text, name: choice.person!.text,
  speaker: choice.kind === "me", office: choice.kind === "office", here: !!choice.here,
  ...(choice.here ? { span: { start: choice.here.start, end: choice.here.end }, particle: choice.here.particle } : {}),
  ...(choice.here?.mention ?? choice.person?.mention ? { mention: choice.here?.mention ?? choice.person?.mention } : {}),
});

export type Told = { tokens: Eojeol[]; frames: Frame[] };
/** Whoever the clauses after one name: those of its sentence and of the two sentences after it. */
export function aheadOf(text: Told[], s: number, f: number): Discourse["ahead"] {
  const out: Discourse["ahead"] = [];
  text[s].frames.slice(f + 1).forEach((frame, k) => out.push(...frame.people.map((person) => ({ person, far: k ? 2 : 1 }))));
  for (const [k, next] of text.slice(s + 1, s + 3).entries()) for (const frame of next.frames) out.push(...frame.people.map((person) => ({ person, far: 3 + k })));
  return out;
}
/** The clauses of a sentence with whoever stands in them. */
export const toldOf = (tokens: Eojeol[], mentions: Mention[]): Told => ({ tokens, frames: framesOf(tokens, participantsOf(tokens, mentions)) });

/**
 * The acts of each sentence of a text, with who did each to whom, the text read from its first sentence to its last.
 * `own` tells that the one who writes tells what they went through (때렸어요 is mostly of them); a document of a case that
 * never says 저 or 나 is of the people it names alone.
 */
export function readActs(text: Told[], model: ActWeights = trained(), own = true): Act[][] {
  const discourse = freshDiscourse(own || text.some(({ frames }) => frames.some((frame) => frame.people.some((p) => p.speaker))));
  return text.map((_, s) => readSentence(text, s, discourse, model));
}
/** The likeliest pair of doer and receiver of a clause, over every way it may be read. */
function likelyEdge(frame: Frame, facts: string[], discourse: Discourse, subjects: Choice[], likely: number[], model: ActWeights): Act["edge"] {
  const edges = new Map<string, { from: Choice; to: Choice; both: boolean; sure: number }>();
  subjects.forEach((subject, s) => {
    if (!subject.person || likely[s] < 0.01) return;
    const others = otherChoices(frame, facts, discourse, subject);
    const odds = shares(others.map((c) => sum(model.other, c.features)));
    others.forEach((other, k) => {
      if (!other.person || odds[k] * likely[s] < 0.005) return;
      const features = directionFeatures(frame, facts, subject, other);
      const ways = shares(DIRECTIONS.map((d) => sumFor(model.direction, d, features)));
      DIRECTIONS.forEach((d, w) => {
        const both = d === "=", [from, to] = d === "<" ? [other, subject] : [subject, other];
        const key = both ? "=" + [from.key, to.key].sort().join("\u0000") : [from.key, to.key].join("\u0000");
        const edge = edges.get(key), share = likely[s] * odds[k] * ways[w];
        if (edge) edge.sure += share;
        else edges.set(key, { from, to, both, sure: share });
      });
    });
  });
  let top: { from: Choice; to: Choice; both: boolean; sure: number } | null = null;
  for (const edge of edges.values()) if (!top || edge.sure > top.sure) top = edge;
  return top && { from: partyOf(top.from), to: partyOf(top.to), both: top.both, sure: top.sure };
}
function readSentence(text: Told[], s: number, discourse: Discourse, model: ActWeights): Act[] {
  const acts: Act[] = [];
  let before: Frame | null = null;
  const { tokens, frames } = text[s];
  for (const [at, frame] of frames.entries()) {
    discourse.ahead = aheadOf(text, s, at);
    const facts = factsOf(frame, tokens, discourse, before);
    const subjects = subjectChoices(frame, facts, discourse);
    const subjectScores = subjects.map((c) => sum(model.subject, c.features));
    const chosen = best(subjectScores);
    const subject = subjects[chosen.index];
    const others = otherChoices(frame, facts, discourse, subject);
    const o = best(others.map((c) => sum(model.other, c.features)));
    const other = others[o.index];
    const features = other.kind === "none" ? null : directionFeatures(frame, facts, subject, other);
    const dir: Direction | null = features ? DIRECTIONS[best(DIRECTIONS.map((d) => sumFor(model.direction, d, features))).index] : null;
    const edge = likelyEdge(frame, facts, discourse, subjects, shares(subjectScores), model);
    const about = tellingFeatures(frame, facts, tokens);
    const kind = best(ACT_KINDS.map((k) => sumFor(model.kind, k, about))), telling = best(TELLINGS.map((k) => sumFor(model.telling, k, about))), denial = sum(model.denied, about);
    acts.push({
      frame, predicate: frame.predicate,
      subject: subject.person ? partyOf(subject) : null, thing: subject.kind === "thing",
      other: other.person ? partyOf(other) : null, dir,
      sure: { subject: chosen.share, other: o.share }, edge,
      kind: { label: ACT_KINDS[kind.index], sure: kind.share },
      telling: frame.aside ? { label: frame.aside === "heard" ? "heard" : "fact", sure: 1 } : { label: TELLINGS[telling.index], sure: telling.share },
      denied: { is: denial > 0, sure: 1 / (1 + Math.exp(-Math.abs(denial))) },
    });
    advance(discourse, frame, subject.person ? subject.key : null, other.person ? other.key : null);
    before = frame;
  }
  const written = frames.flatMap((frame) => frame.people);
  for (const act of acts)
    for (const party of [act.subject, act.other, act.edge?.from, act.edge?.to]) {
      if (!party || party.here) continue;
      const word = written.find((p) => whoIs(p, discourse) === party.key);
      if (word) party.near = { text: word.text, start: word.start, end: word.end };
    }
  return acts;
}
