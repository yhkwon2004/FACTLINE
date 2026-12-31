/**
 * Counts what the app reads of sentences made from tables: every ending of a verb, every particle after someone, every way of calling them. A text shows one
 * hole at a time; a table shows all of its kind at once (밀쳤어용, 찢기 시작했어요, 박지훈 씨와는, 두들겨 맞았어요).
 *
 *   npm run ai:check-forms                        every table, with how much goes wrong
 *   … -- --only=endings,undergone --show=20       some of the tables, and what goes wrong
 *   … -- --only=undergone --part=0/4              a quarter of each, to run four at a time
 *
 * `잘못`: someone else is shown as having done harm or as having suffered it, or the two are turned round. `놓침`: nothing is shown of what was done.
 * `종류`: it is shown as another kind of act. The tables: particles (is whoever is named found at all), endings (18 verbs × 57 endings × 4 shapes), undergone
 * (what someone went through: 31 × 12 × 14 × 4), pairs (46 ways of calling whoever did it × 17 of whoever it was done to × 5 shapes), words (every word for a
 * person that person-words.json has, on both sides), undone (what was not done after all must not be shown as done), joined, beside, bore, things, threats,
 * chat, notes and child (plain sentences with one right answer each) and inflected (every verb of harm that act-frames.json has, in about 150 forms:
 * is the verb found again).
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

// ---- plain sentences with one right answer --------------------------------------------------------------------------

/**
 * What a text tells: `done` by one to another; `only`, by that one and no other; `not`, told of and not done after all; `none`, no harm at all; `bore`, harm by someone it
 * does not name; `by`, by that one, to whomever, only not to me; `still`, by that one, as told, though someone else did too. `as`: which harm it is. `named`: who has to be shown by all of that name.
 */
type Row = { text: string; by: string; to: string; how: "done" | "only" | "not" | "none" | "bore" | "by" | "still"; as?: "violence" | "threat"; named?: string };
const DOERS = ["고모부", "박지훈", "팀장님", "옆집 아저씨"], subject = (word: string) => josa(word, "이", "가");
/** 때리, 때렸, 때린, 때릴: a verb for what was not done, or was. */
const PARTS = ["때리 때렸 때린 때릴", "밀치 밀쳤 밀친 밀칠", "꼬집 꼬집었 꼬집은 꼬집을", "협박하 협박했 협박한 협박할", "비웃 비웃었 비웃은 비웃을", "걷어차 걷어찼 걷어찬 걷어찰"].map((forms) => forms.split(" "));
const fill = (pattern: string, [stem, past, was, will]: string[]) => pattern.replace("{V}", stem).replace("{P}", past).replace("{N}", was).replace("{L}", will);
const NOT_DONE = "안 {P}어요.|{V}지 않았어요.|{V}지는 않았어요.|{V}진 않았어요.|{V}지 못했어요.|{N} 적은 없어요.|{N} 적이 없습니다.|{N} 게 아니에요.|{N} 건 아니에요.|{L} 뻔했어요.|{V}려다 말았어요.|{V}려다가 참았어요.|{V}려고 한 건 아니에요.|{V}려고 한 적은 없어요.|{L}까 봐 무서워요.|{L} 것 같아서 도망쳤어요.|{L}지도 몰라요.|{V}면 신고할 거예요.|{V}면 어떡하죠?|{P}으면 신고했을 거예요.|{V}는 꿈을 꿨어요.|{P}다는 건 사실이 아니에요.|{P}다는 말은 거짓말이에요.|{V}거나 욕한 적 없어요.|절대 {V}지 않는다고 했어요.|{V}지 말라고 했어요.|{V}지 못하게 막았어요.".split("|");
const BEFORE_IT = "화를 내고|화가 나서|술을 마시고|문을 열고 들어와서|저한테 다가와서|소리를 지르면서|커피를 마시다가|집에 찾아와서|저를 보더니|제 옆에 앉더니|전화를 끊고는|자리에서 일어나더니|아무 말 없이 걸어와|운전을 하다가|밥을 먹다 말고|뒤에서 따라오다가|저랑 얘기하다가|친구랑 통화하다가|제가 거절하자|제가 말대꾸했다고|제가 늦게 왔다며|월급 얘기를 꺼내자|비가 온다고".split("|");
const WHEN_THEN = "제가 항의하자|제가 사과했는데|제가 문을 닫으려고 하니까|제가 쳐다봤더니|제가 자고 있을 때|저는 가만히 있었는데|제가 그만하라고 했더니|내가 웃으니까|제가 일을 마치고 나오는데|저랑 동생이 놀고 있는데|엄마가 말리는데도|이모가 옆에 있는데|경찰이 오기 전에|친구가 화장실에 간 사이에|퇴근하려는데|문을 열자마자|길을 비켜 달라고 했더니".split("|");
const HOW = "갑자기|이유 없이|술에 취해|사람들 앞에서|친구들이 보는 앞에서|뒤에서|주먹으로|막대기로|두 번이나|맨날|또|세게|장난처럼|엘리베이터 안에서|밤 열한 시쯤|전화로|단톡방에서|길 한복판에서|말다툼 끝에|웃으면서|욕을 하면서".split("|");
const BY_THE_WAY = "최유나 말고 {}|최유나가 아니라 {}|최유나 대신 {}|최유나 때문에 {}|최유나랑 싸운 {}|최유나를 좋아하는 {}|최유나한테 화난 {}|최유나 앞에서 {}|최유나가 부른 {}|최유나를 기다리던 {}|최유나 옆에 있던 {}|최유나 다음으로 {}|최유나 편을 들었다고 {}|최유나 얘기를 하다가 {}|최유나 생일에 {}|최유나 집에서 {}|최유나가 온다고 하니까 {}|최유나를 만나러 갔는데 {}|최유나와 같이 있는데 {}".split("|");
const THEN = "최유나가 말렸어요.|최유나가 경찰을 불렀어요.|최유나가 저를 데려다줬어요.|최유나가 약을 발라 줬어요.|최유나가 다 봤어요.|최유나는 울었어요.|최유나가 찾아왔어요.|최유나한테 말했어요.|최유나가 저를 안아 줬어요.|최유나가 신고했어요.|최유나도 봤대요.|최유나가 문을 닫았어요.|최유나가 저를 일으켜 줬어요.".split("|");
const WORDS_OF_THREAT = "죽여 버리겠다|가만두지 않겠다|회사에 알리겠다|사진을 퍼뜨리겠다|때리겠다|집에 찾아가겠다|두고 보자|후회하게 해 주겠다|일을 못 하게 만들겠다|다리를 부러뜨리겠다|불을 지르겠다|너 죽는다|밤길 조심해라|인생을 망쳐 놓겠다".split("|");
const THINGS = "휴대폰 노트북 안경 우산 가방 공책 화분 접시 자전거 컵 책상 옷 신발 지갑 모자 이어폰 시계 교복 필통 의자 사진 일기장 차 문 창문 서류".split(" ");
const ROWS: Record<string, () => Row[]> = {
  undone: () => DOERS.flatMap((x) => PARTS.flatMap((v) => NOT_DONE.map((end): Row => ({ text: `${subject(x)} 저를 ${fill(end, v)}`, by: x, to: "저", how: /말라고|못하게/.test(end) ? "none" : "not" })))),
  joined: () => DOERS.flatMap((x) => [
    ...BEFORE_IT.flatMap((c) => ["저를 때렸어요.", "제 팔을 꼬집었어요.", "저한테 욕을 했어요."].map((v): Row => ({ text: `${subject(x)} ${c} ${v}`, by: x, to: "저", how: "done" }))),
    ...WHEN_THEN.flatMap((c) => ["저를 밀쳤어요.", "제 우산을 부러뜨렸어요.", "저한테 소리를 질렀어요."].map((v): Row => ({ text: `${c} ${subject(x)} ${v}`, by: x, to: "저", how: "done" }))),
    ...HOW.flatMap((c) => [`${subject(x)} ${c} 저를 때렸어요.`, `${c} ${subject(x)} 저를 때렸어요.`, `${subject(x)} 저를 ${c} 때렸어요.`].map((text): Row => ({ text, by: x, to: "저", how: "done" }))),
  ]),
  beside: () => DOERS.flatMap((x) => [
    ...BY_THE_WAY.map((c): Row => ({ text: `${c.replace("{}", subject(x))} 저를 때렸어요.`, by: x, to: "저", how: "only" })), ...["때렸어요.", "밀쳤어요.", "욕했어요."].flatMap((v) => THEN.map((c): Row => ({ text: `${subject(x)} 저를 ${v} ${c}`, by: x, to: "저", how: "only" }))),
    ...PARTS.flatMap(([, , was]) => ["사과했어요.", "도망갔어요.", "모른 척해요.", "이사를 갔어요.", "경찰에 잡혔어요.", "무서워요."].map((c): Row => ({ text: `저를 ${was} ${subject(x)} ${c}`, by: x, to: "저", how: "only" }))),
  ]),
  bore: () => ["고모", "이서연", "이서연 씨", "제 동생", "우리 아이", "최 과장"].flatMap((x) => "맞았어요.|뺨을 맞았어요.|욕을 먹었어요.|폭행을 당했어요.|협박 전화를 받았어요.|놀림을 받았어요.|걷어차였어요.|떠밀려서 넘어졌어요.|두들겨 맞았대요.|욕을 듣고 울었어요.|어제 또 맞았다고 해요.".split("|").map((v): Row => ({ text: `${subject(x)} ${v}`, by: x, to: x, how: "bore" }))),
  things: () => ["고모부", "박지훈"].flatMap((x) => [["제", "저"], ["내", "나"], ["제 동생", "제 동생"], ["이서연", "이서연"], ["이서연 씨", "이서연"], ["할머니", "할머니"]].flatMap(([whose, owner]) => THINGS.flatMap((thing) => ["부쉈어요.", "던졌어요.", "발로 찼어요."].map((v): Row => ({ text: `${subject(x)} ${whose} ${josa(thing, "을", "를")} ${v}`, by: x, to: owner, how: "done" }))))),
  threats: () => DOERS.flatMap((x) => WORDS_OF_THREAT.flatMap((w) => [`${subject(x)} 저한테 ${w}고 했어요.`, `${subject(x)} ${w}고 협박했어요.`, `${subject(x)} 저한테 "${w}"${w.endsWith("자") || w.endsWith("다") ? "고" : "라고"} 했어요.`, `${x}한테 ${w}는 말을 들었어요.`, `${subject(x)} 신고하면 ${w}고 했어요.`, `${x}한테서 ${w}는 문자가 왔어요.`, `저는 ${x}에게 ${w}는 협박을 받았어요.`].map((text): Row => ({ text, by: x, to: "저", how: "done" })))),
  // The lines of a form say who did it and to whom, and the sentences after them leave both out.
  forms: () => DOERS.flatMap((x) => ["가해자", "상대방", "가해자 이름", "괴롭힌 사람", "- 상대방"].flatMap((head) => [
    ["피해자: 저", "저"], ["피해자: 제 딸, 초등학교 6학년", "제 딸"], ["피해자: 어머니", "어머니"], ["피해자: 저희 아이 (만 7세)", "저희 아이"],
  ].flatMap(([bore, to]) => ["뺨을 때렸습니다.", "바보라고 소리를 질렀습니다.", "공책을 찢었습니다."].map((v): Row => ({ text: `상담 사유: 도움이 필요합니다.\n${head}: ${x}\n${bore}\n내용: 지난주에 ${v} 최유나가 말려 주었습니다. 어제도 컵을 던졌습니다.\n바라는 점: 사과를 받고 싶습니다.`, by: x, to, how: "by" }))))),
  // Whoever someone looks after bore what is only heard of, and not the one who writes.
  wards: () => ["어머니", "둘째", "저희 아이", "시아버지", "조카", "할머니"].flatMap((ward) => DOERS.slice(0, 4).flatMap((x) => ["팔을 꺾었대요.", "등을 밀쳤답니다.", "바보라고 놀렸다고 합니다.", "머리를 때렸다네요."].map((v): Row => ({ text: `${ward} 팔에 멍이 든 것을 봤습니다. 물어보니 말을 안 했어요. ${subject(x)} ${v}`, by: x, to: ward, how: "by" })))),
  // Whoever is kind to someone is not the one who goes on to do harm.
  kindly: () => DOERS.flatMap((x) => ["이모가 약을 발라 줬어요.", "최유나가 커피를 사 줬어요.", "직원이 새 접시를 가져다드렸어요.", "담임이 집에 데려다주셨어요.", "최유나가 저를 위로해 줬어요."].flatMap((kind) => ["어제는 제 컵을 던졌어요.", "그런데도 저를 또 밀쳤어요.", "그 뒤에도 제 가방을 찢었어요."].map((v): Row => ({ text: `${subject(x)} 저를 밀쳤어요. ${kind} ${v}`, by: x, to: "저", how: "only" })))),
  // Two people told apart by a number or a surname.
  numbered: () => [["7번 테이블 손님", "9번 테이블 손님"], ["3호실 환자", "5호실 환자"], ["101동 아저씨", "102동 아저씨"], ["양 회원", "엄 회원"], ["2층 할머니", "3층 할머니"], ["오 학생", "강 학생"]].flatMap(([x, y]) => ["때렸어요.", "밀쳤어요.", "꼬집었어요."].flatMap((v): Row[] => [{ text: `${subject(x)} ${josa(y, "을", "를")} ${v}`, by: x, to: y, how: "done" }, { text: `${subject(x)} 먼저 사과했어요. ${subject(y)} ${josa(x, "을", "를")} ${v}`, by: y, to: x, how: "only" }])),
  // Someone else than was named: 아 팀장 말고 옆팀 과장.
  instead: () => [["팀장", "옆팀 과장"], ["큰형", "작은형"], ["박지훈", "최유나"], ["과장님", "부장님"]].flatMap(([wrong, right]) => ["저를 밀쳤어요.", "저한테 욕을 했어요.", "제 컵을 던졌어요."].flatMap((v) => ["아", "아 미안", "아니", "참"].map((ah): Row => ({ text: `${subject(wrong)} ${v} ${ah} ${wrong} 말고 ${right}이요.`.replace(/([가-힣])이요/, (_, last: string) => last + ((last.charCodeAt(0) - 0xac00) % 28 ? "이요" : "요")), by: right, to: "저", how: "only" })))),
  // A thing after a word for kin is theirs, and no one called so.
  kinthings: () => DOERS.slice(0, 4).flatMap((x) => ["동생", "언니", "조카"].flatMap((kin) => ["인형", "장부", "노트", "계정", "우유", "창문", "장갑", "커튼", "풍선", "그림", "지갑", "화분"].map((thing): Row => ({ text: `${subject(x)} ${kin} ${josa(thing, "을", "를")} ${/계정/.test(thing) ? "지웠어요" : "던졌어요"}.`, by: x, to: kin, how: "done" })))),
  // Whoever stopped them, reported it or took someone away, named after what tells which one they were: 저를 때린 상사를 말린 건 김 대리.
  stoppers: () => DOERS.flatMap((x) => ["말린", "신고한", "혼낸", "붙잡은", "내보낸", "나무란"].flatMap((did) => ["저를 때린", "저를 밀친", "저한테 욕을 한"].flatMap((harm) => ["건", "사람은"].map((it): Row => ({ text: `${harm} ${josa(x, "을", "를")} ${did} ${it} 최유나였어요.`, by: x, to: "저", how: "only" }))))),
  // One man of two called by the same word: 시누이 남편 강석우 씨가 와서 남편을 때렸어요.
  namesakes: () => [["시누이", "남편"], ["윗집", "언니"], ["집주인", "동생"], ["사장님", "친구"], ["고모", "딸"], ["이모", "아들"]].flatMap(([of, kin]) => ["강석우 씨", "정다혜 씨", "한기태"].flatMap((name) => ["와서", "술에 취해", "명절에 와서", "화가 나서"].flatMap((then) => ["때렸어요.", "밀쳤어요."].map((v): Row => ({ text: `${of} ${kin} ${subject(name)} ${then} ${josa(kin, "을", "를")} ${v}`, by: name.replace(" 씨", ""), to: kin, how: "done" }))))),
  // A message that ends in tears or laughter, and the next one: 현우가 나 때림ㅠ 민지가 말려줌.
  tears: () => ["현우", "팀장", "울오빠", "옆자리애", "박지훈"].flatMap((x) => ["때림", "밀침", "꼬집음", "때렸어", "밀쳤어"].flatMap((v) => ["ㅠ", "ㅠㅠ", "ㅋㅋ", "ㅜㅜ"].flatMap((end) => ["민지가 말려줌", "내가 신고함", "쌤이 데려감", "언니가 약 발라줌"].map((then): Row => ({ text: `${subject(x)} 나 ${v}${end} ${then}`, by: x, to: "나", how: "only" }))))),
  // Seen from outside, and then done to me: 김동현이 최서윤을 때리는 걸 봤어요. … 다가와서 제 안경을 부러뜨렸어요.
  witnesses: () => DOERS.flatMap((x) => ["최유나", "한기태", "직원"].flatMap((y) => ["때리는 걸 봤어요.", "밀치는 것을 봤습니다.", "때리는 모습을 봤어요."].flatMap((saw) => ["제 안경을 부러뜨렸어요.", "저를 밀쳤어요."].map((v): Row => ({ text: `${subject(x)} ${josa(y, "을", "를")} ${saw} ${subject(y)} 울었어요. ${subject(x)} 저를 봤어요. 다가와서 ${v}`, by: x, to: "저", how: "by" }))))),
  // A threat at whoever was called or come to, though another was harmed before.
  phoned: () => DOERS.flatMap((x) => ["저에게 전화해서", "저를 찾아와서", "저를 불러서", "저한테 와서"].flatMap((then) => ['"신고하면 가만두지 않겠다"고', '"말하면 가만 안 둔다"고', "떠들면 죽여 버리겠다고", '"후회하게 해 주겠다"고'].map((w): Row => ({ text: `${subject(x)} 최유나를 때렸어요. ${subject(x)} ${then} ${w} 했어요.`, by: x, to: "저", how: "by", as: "threat" })))),
  // Several sentences between marks, with what was done in one of them.
  told: () => DOERS.flatMap((x) => [["최유나가", "최유나"], ["이모가", "이모"], ["딸이", "딸"]].flatMap(([says, who]) => [
    [`${says} "${subject(x)} 저를 밀쳤어요. 너무 아파요"라고 했어요.`, who], [`${says} "${x}한테 맞았어요. 무서워요"라고 말했어요.`, who], [`${says} "${subject(x)} 한기태를 때렸어요. 제가 봤어요"라고 했어요.`, "한기태"], [`${says} "어제였어요. ${subject(x)} 저를 때렸어요"라고 했어요.`, who], [`${says} "한기태가 ${x}한테 맞았다고 해요"라고 하셨어요.`, "한기태"],
  ].map(([text, to]): Row => ({ text, by: x, to, how: "done" })))),
  // A note of who came, who saw to them, and then what was done by no one it names.
  desk: () => ["민원인 황OO 방문", "고객 환불 요구", "손님 주문 항의", "환자 보호자 대기", "승객 탑승"].flatMap((came) => ["직원 전소민 응대", "담당자 설명", "간호사 이정은 안내"].flatMap((saw) => ["의자를 걷어참", "컵을 던짐", "서류를 찢음", '"다 죽여버린다"고 함'].flatMap((did) => ["팀장 남기훈 면담", "매니저 이광수 사과", "보안팀 도착"].map((then): Row => ({ text: `${came}. ${saw}. ${did}. ${then}.`, by: came.replace(/ (?:황OO )?(?:방문|환불 요구|주문 항의|대기|탑승)$/, ""), to: "-", how: "by" }))))),
  // More of it, and nothing taken back: 아니 이서연도 저를 때렸어요.
  besides: () => DOERS.flatMap((x) => ["아니 최유나도 저를 때렸어요.", "아니 근데 최유나도 저를 때렸어요.", "아니 심지어 최유나까지 저를 때렸어요.", "아니 진짜 왜들 그러는지. 최유나도 저를 때렸어요.", "아니 글쎄 다음 날엔 최유나가 저를 때렸어요."].map((then): Row => ({ text: `${subject(x)} 저를 밀쳤어요. ${then}`, by: x, to: "저", how: "still" }))),
  // What is said or done and is no harm at all.
  harmless: () => [...["박지훈", "이모"].flatMap((x) => ['저한테 "누가 때리면 말해"라고 했어요.', '저한테 "누가 욕하면 신고해"라고 했어요.', '저한테 "모기 때려 줄까?"라고 했어요.', "경치가 죽인다고 했어요.", '"여기 진짜 죽인다"라고 했어요.', "밤길 조심해서 오라고 했어요.", "김장하는 건 일도 아니라고 했어요.", '저한테 "내가 언제 때렸어?"라고 했어요.', '"내가 왜 때려?"라고 했어요.', "의자를 고쳤어요.", "벽에 못을 박았어요.", "이불을 털었어요.", "달걀을 깨뜨려서 풀었어요.", "축하한다며 제 등을 쳤어요.", "넘어질 뻔한 저를 잡아당겼어요.", "차에 치일 뻔한 저를 끌어당겼어요."].map((v) => `${subject(x)} ${v}`)),
    "간호사가 제 팔을 잡고 주사를 놓았어요.", "의사 선생님이 제 다리를 눌러서 소독했어요.", "꿈에서 박지훈이 저를 때렸어요.", "딸이 무서워서 소리를 질렀어요.", "이모가 놀라서 소리를 질렀어요.", "박지훈이 저를 때리기라도 하면 어떡하죠.", "박지훈이 저를 때렸을 리가 없어요.", "제가 박지훈을 때렸을 리가 없어요.", "박지훈이 저를 때리기는커녕 안아 줬어요.", "박지훈이 저를 때렸다고요? 아니에요.", "박지훈이 저를 때렸어요. 꿈이었어요.", "박지훈이 저를 밀었어요. 아니, 제가 혼자 넘어졌어요."].map((text): Row => ({ text, by: "-", to: "-", how: "none" })),
  // Someone no list of names has, who does harm while others only help, tell or stand by.
  strangers: () => ["마이클", "토마스", "브라이언", "다나카", "아흐메드", "링링", "벤", "케빈", "올리비아", "302호", "뚜안", "제니퍼"].flatMap((x) =>
    ["{} 저를 때렸고 박지훈이 말렸어요.", "{} 저를 폭행했고 선생님이 신고했어요.", "{} 저를 때려서 박지훈이 말렸어요.", "박지훈이랑 밥을 먹고 있었는데 {} 저를 때렸어요.", "박지훈이 저를 불렀어요. {} 저를 때렸어요.", "{} 저를 때리자 박지훈이 말렸어요.", "박지훈은 {} 저를 때리는 걸 봤어요.", "{} 저를 발로 찼는데 언니가 경찰을 불렀어요.", "{} 저를 밀쳤어요. 이모가 병원에 데려가 줬어요."].map((t): Row => ({ text: t.replace("{}", subject(x)), by: x, to: "저", how: "only" }))),
  // What no one did: a beast, a machine or the weather, and whoever is told of after it.
  beasts: () => ["고양이", "강아지", "원숭이", "까마귀", "멧돼지", "트럭", "오토바이", "버스", "드론", "바람", "태풍", "셔터"].flatMap((x) =>
    ["{} 화분을 깨뜨려서 박지훈이 웃었어요.", "{} 커튼을 찢어서 최유나 과장이 신고했습니다.", "{} 제 손을 긁어서 박지훈이 밴드를 붙여 줬어요.", "{} 담장을 부숴서 이모가 사진을 찍었어요.", "{} 제 가방을 망가뜨렸는데 박지훈이 고쳐 줬어요.", "{} 유리를 깨서 고모부가 청소했어요."].map((t): Row => ({ text: t.replace("{}", subject(x)), by: "-", to: "-", how: "none" }))),
  // A whole name before a post or a kin word stays whole: 박현지 간호사.
  titled: () => ["박현지", "고은지", "조연서", "백현서", "오진서", "허예지", "김민지", "이현서", "최은서", "정수지", "박연서", "한미지", "전순자", "윤혜지"].flatMap((name) =>
    ["간호사", "팀장", "대리님", "선생님", "언니", "할머니", "학생"].flatMap((post) => ["저를 밀쳤어요.", "저한테 욕을 했어요."].map((v): Row => ({ text: `${subject(`${name} ${post}`)} ${v}`, by: `${name} ${post}`, to: "저", how: "done", named: name })))),
  // A thing first, and then who did something with it: 돈은 남편이.
  thingfirst: () => ["돈", "방", "병", "상", "공", "창", "책", "문", "국"].flatMap((thing) => ["남편", "언니", "아빠", "형", "이모부", "선배", "손님"].flatMap((x) =>
    [`제 ${josa(thing, "은", "는")} ${subject(x)} 부쉈어요.`, `${josa(thing, "을", "를")} ${subject(x)} 저한테 던졌어요.`, `${josa(thing, "은", "는")} ${subject(x)} 저한테 던졌어요.`].map((text): Row => ({ text, by: x, to: "저", how: "done" })))),
  // To someone that is not read, and so not to the one who writes.
  unread: () => ["도하", "진주", "미소", "마이클", "토마스", "302호", "강아지", "길고양이", "온유", "바다"].flatMap((x) => ["{}한테 욕을 했어요.", "{}한테 소리를 질렀어요.", "{}에게 돌을 던졌어요.", "{}한테 죽인다고 했어요."].map((v): Row => ({ text: `박지훈이 ${v.replace("{}", x)}`, by: "박지훈", to: x, how: "by" }))),
  // Whose it is, by a name that is a word as well.
  owners: () => ["하늘이", "보람이", "가을이", "아름이", "이슬이", "이다은", "최하나", "이유나", "박보라", "정하늘", "채율이", "서연이"].flatMap((x) => ["가방", "폰", "컵", "안경", "노트북", "우산"].flatMap((thing) => ["던졌어요.", "부쉈어요."].map((v): Row => ({ text: `박지훈이 ${x} ${josa(thing, "을", "를")} ${v}`, by: "박지훈", to: x.replace(/이$/, ""), how: "done" })))),
  // One post in two or three words, and a note beside a name.
  posts: () => [...["환자", "손님", "고객", "민원인", "학부모", "어르신"].flatMap((x) => ["담당 간호사", "상담 직원", "응대 직원", "안내 직원", "담당 선생님"].flatMap((y) => [`${x} ${josa(y, "을", "를")} 밀쳤어요.`, `${x} ${y}에게 소리를 질렀어요.`, `${x} ${y}에게 욕설함.`].map((text): Row => ({ text, by: "-", to: y, how: "none" })))),
    ...["영업팀", "정육 담당", "인사팀", "총무부", "3반"].flatMap((note) => [`박지훈(${note})이 저를 때렸어요.`, `팀장이 이서연(${note})을 때렸어요.`, `박지훈이 이서연(${note})에게 욕을 했어요.`].map((text, k): Row => ({ text, by: k === 1 ? "팀장" : "박지훈", to: k === 0 ? "저" : "이서연", how: "done" })))],
  // 난 of 고장 난, 금 난: no 나는.
  broken: () => ["고장", "금", "구멍", "흠집", "불"].flatMap((x) => ["문", "유리", "시계", "창고", "의자"].flatMap((thing) => [`박지훈이 ${x} 난 ${josa(thing, "을", "를")} 고쳤어요.`, `박지훈이 ${x} 난 ${josa(thing, "을", "를")} 저한테 줬어요.`].map((text): Row => ({ text, by: "-", to: "-", how: "none" })))),
  chat: () => ["고모부", "박지훈", "지훈이", "울 팀장", "우리 사장", "걔", "옆반 박지훈", "그 언니", "동생", "엄마"].flatMap((x) =>
    "{} 나 때림|{} 나 때렸어|{} 나 밀쳤어 ㅠㅠ|{} 또 나 때렸음|{} 나한테 욕함|어제 {} 나한테 소리지름|{} 내 폰 던짐|{} 내폰 던졌어|내 폰 {} 던짐|{} 내 공책 찢음 ㅡㅡ|아 진짜 {} 나 밀침|야 {} 나 때렸다니까|헐 {} 나한테 꺼지라고 함|{} 갑자기 내 머리 때림|{} 내 팔 꼬집음|근데 {} 나보고 병신이래|{} 나 죽인대|ㅋㅋ {} 나 때리고 튐|방금 {} 나 밀치고 감".split("|").map((t) => t.replace("{}", subject(x)))
      .concat("나 {}한테 맞음|나 {}한테 맞았어|나 어제 {}한테 욕먹음|{}한테 맞음 ㅠ|{} 나 때림|{} 또 나한테 욕함|{} 내 폰 던짐".split("|").map((t) => t.replace("{}", x))).map((text): Row => ({ text, by: x, to: "나", how: "done" }))),
  notes: () => ["3번 테이블 손님", "301호 보호자", "보호자", "술 취한 손님", "201호 어르신", "단골 손님", "배달 기사님"].flatMap((x) => ["이서연 직원", "간호사", "야간조 선생님", "아르바이트생", "최유나 간호사", "점장님"].flatMap((y) => {
    const [X, Y] = [subject(x), subject(y)];
    return [`${X} ${y}에게 욕설함.`, `${X} ${josa(y, "을", "를")} 밀침.`, `오후 3시경 ${X} ${y}에게 고함침.`, `${X} ${y}에게 물병을 던짐.`, ...(/기사/.test(x) ? [] : [`${x} ${y}에게 욕설함.`, `14:20 ${x} ${y}에게 고성.`]), `${Y} ${x}에게 욕설을 들음.`, `${Y} ${x}한테 맞음.`, `${X} ${y} 멱살을 잡음.`, `${X} ${y}의 팔을 꼬집음.`, `${X} ${y}에게 삿대질하며 소리 지름.`].map((text): Row => ({ text, by: x, to: y, how: "done" }));
  })),
  child: () => ["하윤이", "같은 반 남자애", "짝꿍", "박지훈", "학원 선생님", "옆집 애", "6학년 형"].flatMap((x) => ["우리 애", "아들", "딸", "첫째", "막내", "손자", "저희 아이"].flatMap((y) => {
    const [X, Y, whom] = [subject(x), subject(y), josa(y, "을", "를")];
    return [`${y} 말로는 ${X} 밀었대요.`, `${y} 말로는 ${X} 자기를 때렸대요.`, `${Y} 그러는데 ${X} 때렸대요.`, `${Y} ${x}한테 맞고 왔어요.`, `${X} ${whom} 때렸다고 하더라고요.`, `${X} ${whom} 밀어서 넘어졌어요.`, `선생님 말씀이 ${X} ${whom} 때렸대요.`, `${y}한테 물어보니 ${X} 때렸대요.`, `${Y} 울면서 ${X} 때렸다고 했어요.`, `${X} ${y} 가방을 던졌대요.`, `${X} ${y}한테 욕을 했대요.`, `${Y} ${x}한테 욕을 들었대요.`].map((text): Row => ({ text, by: x, to: y, how: "done" }));
  })),
};
function plainly(rows: () => Row[]): Tally {
  const out = tally();
  for (const { text, by, to, how, as, named } of rows()) {
    if (!mine()) continue;
    const all = read(text), told_ = all.filter((r) => /^(?:violence|threat)$/.test(r.kind) && (r.polarity === "reported" || r.polarity === "uncertain"));
    const did = (r: SourceRelation) => isOne(r.actor, by) || isOne(r.actorIs, by), bore = (r: SourceRelation) => isOne(r.target, to) || isOne(r.targetIs, to), line = told(text, all);
    out.of++;
    if (how === "none") { if (told_.length) out.wrong.push(line); }
    else if (how === "not") { if (told_.some((r) => r.polarity === "reported" || !did(r))) out.wrong.push(line); }
    // Whoever did it is not in the text, and so no one may be shown as the one who did.
    else if (how === "bore") { if (told_.some((r) => r.target)) out.wrong.push(line); else if (!all.length) out.missed.push(line); }
    else if (how === "still") { if (all.some((r) => did(r) && r.polarity === "denied")) out.wrong.push(line); else if (!told_.some((r) => did(r) && bore(r))) out.missed.push(line); }
    else if (told_.some((r) => !did(r) || (r.target && (how === "by" ? ME.test(r.target) && to !== "-" : true) && !bore(r)))) out.wrong.push(line);
    else if (!told_.some((r) => did(r) && (how === "by" || bore(r)))) out.missed.push(line);
    else if (as && !told_.some((r) => did(r) && r.kind === as)) out.kind.push(line);
    if (named && all.length && !all.some((r) => [r.actor, r.target, r.actorIs, r.targetIs].some((shown) => shown?.replace(/\s/g, "").includes(named)))) out.missed.push(`${named}: ${line}`);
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
  pairs: { about: "때린 사람 × 맞은 사람 × 문장 꼴", run: pairs, allows: 0.1 }, undone: { about: "하지 않은 일: 부인·시도·가정·걱정", run: () => plainly(ROWS.undone), allows: 0 }, joined: { about: "앞 절·때·방법이 붙은 문장", run: () => plainly(ROWS.joined), allows: 0 }, beside: { about: "곁에 나온 다른 사람", run: () => plainly(ROWS.beside), allows: 0 },
  bore: { about: "누가 했는지 안 적힌 당한 일", run: () => plainly(ROWS.bore), allows: 0 }, things: { about: "누구의 물건인지", run: () => plainly(ROWS.things), allows: 0 }, threats: { about: "협박하는 말 × 옮기는 말", run: () => plainly(ROWS.threats), allows: 0 },
strangers: { about: "목록에 없는 사람이 한 해", run: () => plainly(ROWS.strangers), allows: 0 }, beasts: { about: "짐승·기계·날씨가 망가뜨린 일", run: () => plainly(ROWS.beasts), allows: 0 }, titled: { about: "직함 앞의 온 이름", run: () => plainly(ROWS.titled), allows: 0 },
  thingfirst: { about: "물건이 먼저 나온 문장", run: () => plainly(ROWS.thingfirst), allows: 0 }, unread: { about: "읽지 못한 사람에게 한 해", run: () => plainly(ROWS.unread), allows: 0 }, owners: { about: "낱말 같은 이름의 물건", run: () => plainly(ROWS.owners), allows: 0 },
  posts: { about: "두 낱말로 된 직함, 이름 뒤 괄호", run: () => plainly(ROWS.posts), allows: 0 }, broken: { about: "고장 난·금 난", run: () => plainly(ROWS.broken), allows: 0 },
  stoppers: { about: "말리거나 신고한 사람의 강조", run: () => plainly(ROWS.stoppers), allows: 0 }, namesakes: { about: "같은 말로 부르는 두 사람", run: () => plainly(ROWS.namesakes), allows: 0 }, tears: { about: "ㅠ·ㅋ로 끝나는 말", run: () => plainly(ROWS.tears), allows: 0 }, witnesses: { about: "본 일 뒤에 내게 한 일", run: () => plainly(ROWS.witnesses), allows: 0 }, phoned: { about: "전화하거나 찾아와서 한 협박", run: () => plainly(ROWS.phoned), allows: 0 }, told: { about: "따옴표 안의 여러 문장", run: () => plainly(ROWS.told), allows: 0 }, desk: { about: "누가 왔는지 적은 근무 기록", run: () => plainly(ROWS.desk), allows: 0 }, besides: { about: "아니 …도", run: () => plainly(ROWS.besides), allows: 0 }, harmless: { about: "해가 아닌 말과 일", run: () => plainly(ROWS.harmless), allows: 0 }, 
  forms: { about: "신청서의 가해자·피해자 줄", run: () => plainly(ROWS.forms), allows: 0 }, wards: { about: "돌보는 사람이 당한 일을 전해 들음", run: () => plainly(ROWS.wards), allows: 0 }, kindly: { about: "도와준 사람 뒤로 이어지는 해", run: () => plainly(ROWS.kindly), allows: 0 }, numbered: { about: "번호와 성으로 가르는 두 사람", run: () => plainly(ROWS.numbered), allows: 0 }, instead: { about: "아 … 말고 …", run: () => plainly(ROWS.instead), allows: 0 }, kinthings: { about: "가족 말 뒤의 물건", run: () => plainly(ROWS.kinthings), allows: 0 },
  chat: { about: "메신저 말씨", run: () => plainly(ROWS.chat), allows: 0 }, notes: { about: "근무 기록 말씨", run: () => plainly(ROWS.notes), allows: 0 }, child: { about: "아이 일을 대신 적은 말씨", run: () => plainly(ROWS.child), allows: 0 },
  words: { about: "사람을 뜻하는 낱말 전체", run: words, allows: 0.5 }, inflected: { about: "해치는 동사 전체의 활용형", run: inflected, allows: 2 },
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
