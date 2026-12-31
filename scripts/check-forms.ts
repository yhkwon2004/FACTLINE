/**
 * Counts what the app reads of sentences made from tables: every ending of a verb, every particle after someone, every way of calling them. A text shows one
 * hole at a time; a table shows all of its kind at once (밀쳤어용, 찢기 시작했어요, 박지훈 씨와는, 두들겨 맞았어요).
 *
 *   npm run ai:check-forms                        every table, with how much goes wrong
 *   … -- --only=endings,undergone --show=20       some of the tables, and what goes wrong
 *   … -- --only=undergone --part=0/4              a quarter of each, to run four at a time
 *
 * `잘못`: someone else is shown as having done harm or as having suffered it, or the two are turned round. `놓침`: nothing is shown of what was done.
 * `종류`: it is shown as another kind of act. The tables: particles (is whoever is named found at all), endings (18 verbs × 55 endings × 4 shapes), undergone
 * (what someone went through: 32 × 12 × 14 × 4), pairs (46 ways of calling whoever did it × 17 of whoever it was done to × 5 shapes), words (every word for a
 * person that person-words.json has, on both sides) and inflected (every verb of harm that act-frames.json has, in 120 forms: is the verb found again).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formOf, participantsOf } from "../src/domain/ai/acts";
import { compose, decompose, finalOf } from "../src/domain/ai/hangul";
import { findMentions, namesInText } from "../src/domain/ai/mentions";
import { extractRelations } from "../src/domain/ai/relations";
import { splitSentences, tokenize } from "../src/domain/ai/text";

type SourceRelation = ReturnType<typeof extractRelations>[number];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2), option = (name: string, otherwise = "") => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? otherwise;
const only = option("only").split(",").filter(Boolean), show = Number(option("show", "0")), [part, parts] = option("part", "0/1").split("/").map(Number);
const models = (file: string) => JSON.parse(readFileSync(path.join(root, "src/domain/ai/models", file), "utf8"));

const josa = (word: string, closed: string, open: string) => word + (finalOf(word) ? closed : open);
const read = (text: string): SourceRelation[] => { const sentences = splitSentences(text); return extractRelations(text, sentences, { knownNames: namesInText(sentences.map((s) => s.text)) }); };
const isHarm = (r: SourceRelation) => /^(?:violence|threat)$/.test(r.kind) && r.polarity !== "denied" && r.polarity !== "planned";
const ME = /^(?:나|저|제|내|절|날|전|난)$/;
const plain = (word: string) => word.replace(/\s+/g, "").replace(/(?:님|씨|들)$/, "");
/** Whether what is shown stands for whoever is meant: 최 부장 for 최 부장님, 지훈 for 지훈이, 저 for 나. */
const isOne = (shown: string | null | undefined, meant: string) => {
  if (!shown) return false;
  if (ME.test(shown) || ME.test(meant)) return ME.test(shown) && ME.test(meant);
  const [a, b] = [plain(shown), plain(meant)].sort((p, q) => p.length - q.length);
  return a === b || b.includes(a) || b.includes(a.replace(/이$/, "")) || b.replace(/이$/, "") === a;
};

type Tally = { of: number; wrong: string[]; missed: string[]; kind: string[] };
const tally = (): Tally => ({ of: 0, wrong: [], missed: [], kind: [] });
let turn = 0;
/** Whether the next row of a table is of the part asked for. */
const mine = () => turn++ % parts === part;
const told = (text: string, found: SourceRelation[]) => `${text} ⇒ ${found.map((r) => `${r.actor}→${r.target ?? "-"}(${r.kind})`).join(", ") || "없음"}`;

// ---- endings ------------------------------------------------------------------------------------------------------

/** A verb of harm with what stands before it, and the forms its endings go on: 때린다, 때려, 때렸, 때림, 때리는, 때린, 때립니다, 때리. */
type Verb = { object: string; kind: string; now: string; a: string; past: string; note: string; is: string; was: string; polite: string; stem: string };
const verb = (object: string, kind: string, forms: string): Verb => { const [now, a, past, note, is, was, polite, stem] = forms.split(" "); return { object, kind, now, a, past, note, is, was, polite, stem }; };
const VERBS = [
  verb("저를", "violence", "때린다 때려 때렸 때림 때리는 때린 때립니다 때리"), verb("저를", "violence", "민다 밀어 밀었 밂 미는 민 밉니다 밀"), verb("저를", "violence", "밀친다 밀쳐 밀쳤 밀침 밀치는 밀친 밀칩니다 밀치"),
  verb("저를", "violence", "꼬집는다 꼬집어 꼬집었 꼬집음 꼬집는 꼬집은 꼬집습니다 꼬집"), verb("저를 발로", "violence", "찬다 차 찼 참 차는 찬 찹니다 차"), verb("제 뺨을", "violence", "때린다 때려 때렸 때림 때리는 때린 때립니다 때리"),
  verb("제 머리채를", "violence", "잡는다 잡아 잡았 잡음 잡는 잡은 잡습니다 잡"), verb("제 휴대폰을", "violence", "던진다 던져 던졌 던짐 던지는 던진 던집니다 던지"), verb("제 안경을", "violence", "부순다 부숴 부쉈 부숨 부수는 부순 부숩니다 부수"),
  verb("제 공책을", "violence", "찢는다 찢어 찢었 찢음 찢는 찢은 찢습니다 찢"), verb("저를", "violence", "폭행한다 폭행해 폭행했 폭행함 폭행하는 폭행한 폭행합니다 폭행하"), verb("저한테", "threat", "욕한다 욕해 욕했 욕함 욕하는 욕한 욕합니다 욕하"),
  verb("저한테 욕을", "threat", "한다 해 했 함 하는 한 합니다 하"), verb("저한테 소리를", "threat", "지른다 질러 질렀 지름 지르는 지른 지릅니다 지르"), verb("저를", "threat", "협박한다 협박해 협박했 협박함 협박하는 협박한 협박합니다 협박하"),
  verb("저를", "threat", "비웃는다 비웃어 비웃었 비웃음 비웃는 비웃은 비웃습니다 비웃"), verb("저를", "threat", "놀린다 놀려 놀렸 놀림 놀리는 놀린 놀립니다 놀리"), verb("저한테 화를", "threat", "낸다 내 냈 냄 내는 낸 냅니다 내"),
];
const AFTER_PAST = "어요. 습니다. 어 다. 음. 거든요. 거든 잖아요. 네요. 는데요. 던_거예요. 단_말이에요. 다고요! 다니까요. 죠. 어_ㅠㅠ 어ㅋㅋ 슴다 어여 어용 습니당 구요. 는데_무서웠어요. 고_그냥_나갔어요. 기_때문에_울었어요. 으면서_모른_척해요. 으니까_신고할래요. 구_나갔어요.".split(" ");
const ENDINGS: Array<(v: Verb) => string> = [
  ...AFTER_PAST.map((end) => (v: Verb) => v.past + end.replace(/_/g, " ")),
  ...["고 나갔어요.", "더라고요.", "더라", "더군요.", "던데요.", "곤 했어요.", "고 있어요.", "고는 했습니다.", "기도 했어요.", "기까지 했어요.", "기 시작했어요.", "네요."].map((end) => (v: Verb) => v.stem + end),
  ...[" 거예요.", " 거야", " 바람에 울었어요.", "데 어떡해요?"].map((end) => (v: Verb) => v.is + end), ...[" 거예요.", " 적이 있어요.", " 적 있음", " 뒤에 나갔어요.", " 건 사실이에요."].map((end) => (v: Verb) => v.was + end),
  (v) => v.note + ".", (v) => v.a + "요.", (v) => v.a + "서 울었어요.", (v) => v.a + " 버렸어요.", (v) => v.a + " 댔어요.", (v) => v.polite + ".", (v) => v.now + ".", (v) => v.now + "니까요.",
];
const DOES: Array<(object: string, said: string) => string> = [
  (object, said) => `고모가 ${object} ${said}`, (object, said) => `어제 회사 앞에서 고모가 갑자기 ${object} ${said}`, (object, said) => `고모는 ${object} ${said}`,
  // 저를 고모가 때렸어요, 제 뺨을 고모가 때렸어요.
  (object, said) => (/^제/.test(object) ? `${object} 고모가 ${said}` : `${object.split(" ")[0]} 고모가 ${[...object.split(" ").slice(1), said].join(" ")}`),
];
function endings(): Tally {
  const out = tally();
  for (const shape of DOES) for (const v of VERBS) for (const end of ENDINGS) {
    if (!mine()) continue;
    const text = shape(v.object, end(v)), found = read(text).filter(isHarm);
    out.of++;
    if (found.some((r) => !isOne(r.actor, "고모") || (r.target && !ME.test(r.target)))) out.wrong.push(told(text, found));
    else if (!found.length) out.missed.push(text);
    else if (!found.some((r) => r.kind === v.kind)) out.kind.push(told(text, found));
  }
  return out;
}

// ---- undergone ----------------------------------------------------------------------------------------------------

const WENT_THROUGH: Array<[string, string]> = [
  ...["맞", "뺨을 맞", "머리를 맞", "폭행당하", "폭행을 당하", "구타당하", "발로 차이", "걷어차이", "꼬집히", "머리채를 잡히", "멱살을 잡히", "손찌검을 당하", "밀쳐지", "얻어맞", "두들겨 맞", "떠밀리"].map((u): [string, string] => [u, "violence"]),
  ...["욕먹", "욕을 먹", "욕을 듣", "폭언을 듣", "욕설을 듣", "협박당하", "협박을 당하", "협박을 받", "협박 문자를 받", "놀림당하", "놀림을 받", "조롱당하", "비웃음을 당하", "모욕을 당하", "모욕당하"].map((u): [string, string] => [u, "threat"]),
];
const LAST_PAST: Record<string, string> = { 하: "했", 이: "였", 히: "혔", 기: "겼", 지: "졌", 리: "렸", 듣: "들었" };
const pastOf = (s: string) => { const last = s.at(-1)!; return LAST_PAST[last] ? s.slice(0, -1) + LAST_PAST[last] : s + (/[받맞잡]/.test(last) ? "았" : "었"); };
const withFinal = (s: string, final: string, loose: string) => { const last = decompose(s.at(-1)!)!; return s.endsWith("듣") ? s.slice(0, -1) + "들" + loose : last.final ? s + loose : s.slice(0, -1) + compose(last.initial, last.vowel, final); };
const SAID_OF_IT: Array<(s: string) => string> = [
  ...["어요.", "습니다.", "음", "어", "는데 무서워요.", "고 많이 울었어요.", "거든요.", "던 거예요."].map((end) => (s: string) => pastOf(s) + end), (s) => withFinal(s, "ㅁ", "음") + ".", (s) => withFinal(s, "ㄴ", "은") + " 적이 있어요.", (s) => s + "고 있어요.", (s) => s + "기도 했어요.",
];
const BY = ["박지훈한테", "박지훈에게", "박지훈 씨한테서", "고모에게서", "사장님께", "선배들로부터", "남편에게", "박지훈에 의해", "박 과장한테", "옆집 아저씨한테", "모르는 남자에게", "같은 반 애한테", "반장 박지훈한테", "걔한테"];
function undergone(): Tally {
  const out = tally();
  for (const [what, kind] of WENT_THROUGH) for (const end of SAID_OF_IT) for (const by of BY) for (const shape of [`저는 ${by} `, `제가 ${by} `, `어제 ${by} `, `${by} 제가 `]) {
    if (!mine()) continue;
    const text = shape + end(what), who = by.replace(/(?:한테서|에게서|한테|에게|께|로부터|에 의해)$/, ""), all = read(text), found = all.filter(isHarm);
    out.of++;
    if (found.some((r) => r.target && (!isOne(r.actor, who) || !ME.test(r.target)))) out.wrong.push(told(text, all));
    else if (!found.some((r) => isOne(r.actor, who) && r.target)) out.missed.push(told(text, all));
    else if (!found.some((r) => r.kind === kind)) out.kind.push(told(text, all));
  }
  return out;
}

// ---- pairs --------------------------------------------------------------------------------------------------------

const CALLED = "고모|박지훈|박지훈 씨|지훈이|박 과장|박 과장님|최유나 대리|담임 선생님|담임쌤|우리 팀장|저희 팀장님|옆집 아저씨|윗집 남자|같은 반 박지훈|같은 반 애|어떤 남자|모르는 아저씨|그 사람|걔|전 남자친구|전남편|동생 친구|친구 엄마|하윤이 아빠|학원 선생님|주인집 아들|아르바이트생|경비원|손님 한 분|3번 테이블 손님|201호 아저씨|가해 학생|A씨|김 모 씨|사장 아들|시어머니|형부|작은아버지|큰형|막내 삼촌|선배 최유나|반장 박지훈|학생 두 명|애들|친구들|윗집 부부".split("|");
const DONE_TO = "저를|나를|절|날|제 동생을|우리 아이를|이서연을|이서연 씨를|서연이를|엄마를|할머니를|정 대리를|제 친구를|저희 어머니를|딸을|피해 학생을|B씨를".split("|");
const TOLD_SO: Array<(doer: string, object: string) => string | null> = [
  (d, o) => `${josa(d, "이", "가")} ${o} 때렸어요.`, (d, o) => `${o} ${josa(d, "이", "가")} 밀쳤어요.`, (d, o) => `어제 ${josa(d, "은", "는")} ${o} 꼬집었습니다.`, (d, o) => `${o} 때린 건 ${josa(d, "이에요", "예요")}.`,
  (d, o) => (/^[절날]$/.test(o) ? null : `${o === "저를" ? "제가" : o === "나를" ? "내가" : josa(o.replace(/[을를]$/, ""), "이", "가")} ${d}한테 맞았어요.`),
];
function pairs(): Tally {
  const out = tally();
  for (const say of TOLD_SO) for (const doer of CALLED) for (const object of DONE_TO) {
    const text = say(doer, object);
    if (!text || !mine()) continue;
    const victim = object.replace(/[을를]$/, ""), found = read(text).filter((r) => r.kind === "violence" && r.polarity !== "denied");
    const did = (r: SourceRelation) => isOne(r.actor, doer) || isOne(r.actorIs, doer), bore = (r: SourceRelation) => isOne(r.target, victim) || isOne(r.targetIs, victim);
    out.of++;
    if (found.some((r) => !did(r) || (r.target && !bore(r)))) out.wrong.push(told(text, found));
    else if (!found.some((r) => did(r) && bore(r))) out.missed.push(told(text, found));
  }
  return out;
}

// ---- particles and words ------------------------------------------------------------------------------------------

const PARTICLES: Array<[closed: string, open: string, rest: string]> = [
  ...["이/가", "은/는", "도/도", "만/만", "까지/까지", "만은/만은", "께서/께서", "께서는/께서는", "께서도/께서도"].map((p): [string, string, string] => { const [a, b] = p.split("/"); return [a, b, "왔어요"]; }),
  ...["마저/마저", "조차/조차", "부터/부터", "까지도/까지도"].map((p): [string, string, string] => { const [a, b] = p.split("/"); return [a, b, "화냈어요"]; }),
  ...["과/와", "이랑/랑", "하고/하고", "과도/와도", "이랑도/랑도", "하고도/하고도"].map((p): [string, string, string] => { const [a, b] = p.split("/"); return [a, b, "싸웠어요"]; }),
  ...["과는/와는", "이랑은/랑은", "하고는/하고는"].map((p): [string, string, string] => { const [a, b] = p.split("/"); return [a, b, "사이가 나빠요"]; }),
  ...["한테", "한테는", "한테도", "한테만", "한테까지", "한텐", "에게", "에게는", "에게도", "에게만", "에게까지", "께", "께는", "께도", "께만", "께까지"].map((p): [string, string, string] => [p, p, "말했어요"]),
  ...["한테서", "한테서도", "에게서", "로부터"].map((p): [string, string, string] => [p, p, "연락이 왔어요"]), ["을", "를", "만났어요"], ["의", "의", "가방을 찢었어요"], ["보고", "보고", "나가라고 했어요"], ["더러", "더러", "나가라고 했어요"],
];
const NAMED = ["박지훈 씨", "박지훈씨", "지훈 씨", "박지훈 님", "박지훈", "지훈", "박 과장", "박 과장님", "박지훈 과장님", "고모", "고모부", "담임 선생님", "이서연 씨", "서연", "옆집 아저씨", "김 선생님", "박 씨", "박씨"];
function particles(): Tally {
  const out = tally();
  for (const who of NAMED) for (const [closed, open, rest] of PARTICLES) {
    if (!mine()) continue;
    const text = `어제 ${josa(who, closed, open)} ${rest}.`, tokens = tokenize(text);
    out.of++;
    if (!participantsOf(tokens, findMentions(text, tokens, { knownNames: namesInText([text]) })).some((p) => !p.speaker && isOne(p.text, who))) out.missed.push(text);
  }
  return out;
}
/** 고모부님을 beside 고모부가: said of one and the same. */
const NOT_BOTH = /^(?:고모부|당신|너희|본인|누구|이사진)/;
function words(): Tally {
  const out = tally(), list = models("person-words.json").person as string | string[];
  for (const word of new Set((Array.isArray(list) ? list : list.split(" ")).filter((w) => /^[가-힣]{1,8}$/.test(w) && !NOT_BOTH.test(w)))) {
    if (!mine()) continue;
    const does = `어제 ${josa(word, "이", "가")} 저를 때렸어요.`, bears = `고모부가 ${josa(word, "을", "를")} 때렸어요.`, [a, b] = [does, bears].map((text) => read(text).filter((r) => r.kind === "violence" && r.polarity !== "denied"));
    out.of += 2;
    if (a.some((r) => !isOne(r.actor, word) || (r.target && !ME.test(r.target)))) out.wrong.push(told(does, a)); else if (!a.length) out.missed.push(does);
    if (b.some((r) => !isOne(r.actor, "고모부") || (r.target && !isOne(r.target, word)))) out.wrong.push(told(bears, b)); else if (!b.some((r) => r.target)) out.missed.push(told(bears, b));
  }
  return out;
}

// ---- inflected ----------------------------------------------------------------------------------------------------

const BRIGHT = "ㅏㅗㅑ", LOSES_B = /(?:눕|돕|줍|굽|[^집뽑씹입잡꼽접업]럽|겁|맵|춥|덥|쉽|어렵|무섭|[가-힣]롭|[가-힣]답|[가-힣]럽)$/, LOSES_D = /(?:걷|듣|[^파]묻|싣|깨닫)$/, LOSES_S = /(?:짓|붓|긋|잇|낫|젓)$/, KEEPS_REU = /(?:들르|치르|따르)$/;
const last = (s: string) => decompose(s.at(-1)!)!, setFinal = (s: string, final: string) => s.slice(0, -1) + compose(last(s).initial, last(s).vowel, final);
/** 때려 and 때리, 밀어 and 밀, 걸어 and 걸으: a stem before 아 or 어, and before 으. */
function basesOf(stem: string): { a: string; eu: string } {
  const { initial, vowel, final } = last(stem), bright = BRIGHT.includes(vowel) ? "아" : "어";
  if (stem.endsWith("하")) return { a: `${stem.slice(0, -1)}해`, eu: stem };
  // 멍들다, 깃들다: 들어.
  if (!final) {
    const before = stem.length > 1 ? decompose(stem.at(-2)!) : null;
    if (stem.endsWith("르") && before && !KEEPS_REU.test(stem)) return { a: stem.slice(0, -2) + compose(before.initial, before.vowel, "ㄹ") + (BRIGHT.includes(before.vowel) ? "라" : "러"), eu: stem };
    if (vowel === "ㅡ") return { a: stem.slice(0, -1) + compose(initial, before && BRIGHT.includes(before.vowel) ? "ㅏ" : "ㅓ", ""), eu: stem };
    const joined = ({ ㅣ: "ㅕ", ㅗ: "ㅘ", ㅜ: "ㅝ", ㅚ: "ㅙ" } as Record<string, string>)[vowel];
    return { a: joined ? stem.slice(0, -1) + compose(initial, joined, "") : "ㅏㅓㅐㅔㅕ".includes(vowel) ? stem : `${stem}어`, eu: stem };
  }
  if (final === "ㄹ") return { a: stem + bright, eu: stem };
  if (final === "ㅂ" && LOSES_B.test(stem)) return { a: `${setFinal(stem, "")}워`, eu: `${setFinal(stem, "")}우` };
  if (final === "ㄷ" && LOSES_D.test(stem)) return { a: setFinal(stem, "ㄹ") + bright, eu: `${setFinal(stem, "ㄹ")}으` };
  if (final === "ㅅ" && LOSES_S.test(stem)) return { a: setFinal(stem, "") + bright, eu: `${setFinal(stem, "")}으` };
  return { a: stem + bright, eu: `${stem}으` };
}
const ON_PAST = "어요 습니다 어 다 음 습니까 네요 네 는데 는데요 는데도 지만 고 고요 구요 거든요 거든 잖아요 잖아 더니 으니까 으니 으며 으면서 으면 더라고요 더라 던 던데 던데요 다고 다며 다면서 다는 다던데 다니까 다니까요 대요 대 답니다 을 을까 을까요 죠 지 지요 기에 길래 기 었어요 었는데 었던 군요 구나 냐고 냐 나요 단 을때 어여 어용 슴다 습니당 더군요 는지 든 든지".split(" ");
const ON_STEM = "고 고는 고도 고서 고요 구요 지 지만 지는 지도 지요 죠 자 자고 자마자 더니 더라고요 더라 더군요 던 던데 던데요 겠다 겠다고 겠어요 겠습니다 게 다가 도록 길래 기에 거나 거든요 든지 곤".split(" "), ON_OPEN = "네요 네 는 는데 는데요 는지 느라 느냐고 냐고 니 나요".split(" ");
const ON_A = "요 서 도 야 라 서요 버렸어요 놓고 놨어요 줬어요 가지고 갖고".split(" "), ON_EU = "면 니까 니 며 면서 려고 러 라고 세요 셨어요 시는 시더라고요 신 실 심 십니다 셔서 시고".split(" ");
function inflected(): Tally {
  const out = tally(), frames = models("act-frames.json") as Record<string, string>;
  const stems = new Set(Object.entries(frames).filter(([kinds]) => kinds.includes("h")).flatMap(([, list]) => list.split(" ").flatMap((entry) => { const [noun, stem] = entry.split("+"); return stem === undefined ? [noun] : stem === "하" ? [`${noun}하`] : []; })));
  for (const stem of [...stems].filter((s) => /^[가-힣]{1,5}$/.test(s) && !/(?:되|당하|들)$/.test(s))) {
    if (!mine()) continue;
    const { a, eu } = basesOf(stem), past = setFinal(a, "ㅆ"), open = last(stem).final === "ㄹ" ? setFinal(stem, "") : stem, closed = !!last(open).final, now = closed ? `${stem}는` : setFinal(open, "ㄴ"), bare = last(eu).final === "ㄹ" ? setFinal(eu, "") : eu;
    const forms = [
      ...ON_PAST.map((e) => past + e), ...ON_STEM.map((e) => stem + e), ...ON_OPEN.map((e) => open + e), ...ON_A.map((e) => a + e), ...ON_EU.map((e) => (/^[니세셨시신실심십셔]/.test(e) ? bare : eu) + e),
      ...["다", "다고", "다며", "다는", "대요", "대", "다니까요", "단"].map((e) => now + e), ...["니다", "니까"].map((e) => (closed ? `${stem}습` : setFinal(open, "ㅂ")) + e), setFinal(bare, "ㄴ"),
    ];
    for (const word of forms) {
      const form = formOf(word);
      out.of++;
      if (!form) out.missed.push(`${word} (${stem})`);
      else if (!(form.stem === stem || `${form.noun}하` === stem || stem.endsWith(form.stem) || form.stem.endsWith(stem))) out.wrong.push(`${word} (${stem} ≠ ${form.stem})`);
    }
  }
  return out;
}

// -------------------------------------------------------------------------------------------------------------------

const TABLES: Record<string, { about: string; run: () => Tally; /** How many of a hundred may go wrong. */ allows: number }> = {
  particles: { about: "부르는 말 × 조사: 사람을 찾는지", run: particles, allows: 1 }, endings: { about: "해치는 동사 × 어미 × 문장 꼴", run: endings, allows: 0 }, undergone: { about: "당한 말 × 어미 × 누구에게", run: undergone, allows: 0 },
  pairs: { about: "때린 사람 × 맞은 사람 × 문장 꼴", run: pairs, allows: 0.1 }, words: { about: "사람을 뜻하는 낱말 전체", run: words, allows: 0.5 }, inflected: { about: "해치는 동사 전체의 활용형", run: inflected, allows: 2 },
};
let failed = false;
for (const [name, { about, run, allows }] of Object.entries(TABLES)) {
  if (only.length && !only.includes(name)) continue;
  const { of, wrong, missed, kind } = run(), share = (n: number) => `${n}(${((100 * n) / Math.max(1, of)).toFixed(2)}%)`;
  console.log(`${name.padEnd(9)} ${about} · 문장 ${of} · 잘못 ${share(wrong.length)} · 놓침 ${share(missed.length)} · 종류 ${share(kind.length)}`);
  for (const [label, list] of [["잘못", wrong], ["놓침", missed], ["종류", kind]] as const) for (const line of list.slice(0, show)) console.log(`   ${label} ${line}`);
  failed ||= (100 * wrong.length) / Math.max(1, of) > allows;
}
if (failed) process.exitCode = 1;
