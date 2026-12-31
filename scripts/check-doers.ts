/**
 * Counts who the app shows as the one who did harm, over sentences made from patterns in which someone else only stands
 * by: looks on, steps in, tells of it, is told of it, or hears it. A mistake there puts the blame on the wrong person,
 * so none is allowed.
 *
 *   npm run ai:check-doers                        every group, with how many sentences go wrong
 *   … -- --only=looks,stops --show=20             some of the groups, and the sentences that go wrong
 *   … -- --patterns                               how many go wrong or are missed, pattern by pattern
 *
 * `잘못`: someone who did nothing is shown as having done harm, or the two are turned round. `찾음`: whoever did it is
 * shown, to whom it was done. A sentence may leave out who did it (아들이 보는 앞에서 저를 때렸어요); then nothing is to be found.
 */
import { extractRelations } from "../src/domain/ai/relations";
import { namesInText } from "../src/domain/ai/mentions";
import { splitSentences } from "../src/domain/ai/text";
import { finalOf } from "../src/domain/ai/hangul";

const args = process.argv.slice(2);
const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
const only = option("only").split(",").filter(Boolean), show = Number(option("show") || "0");

/** One sentence, who does harm in it and to whom; `by` is null where it does not say. */
type Made = { text: string; by: string | null; to: string | null; pattern?: string; or?: string };
/** 이/가, 은/는, 을/를, 이랑/랑 written after a word as its last syllable asks. */
const josa = (word: string, pair: string) => { const [closed, open] = pair.split("/"); return word + (finalOf(word) ? closed : open); };
/** {A이/가}: someone with a particle; {A}: alone; {V었어요}: a verb in one of its forms. */
const fill = (pattern: string, words: Record<string, string>) => pattern.replace(/\{([A-Z]+)([^}]*)\}/g, (_, name: string, rest: string) => (rest ? josa(words[name], rest) : words[name]));

/** Those who stand by, and those who do it: kin, someone from work or school, and names. */
const BYSTANDERS = ["언니", "엄마", "이모", "아들", "담임", "팀장님", "친구", "최유나"], DOERS = ["남편", "오빠", "사장님", "선배", "김민수", "박지훈"];
/** Harm in the forms the patterns need: did it, does it, tried to, says that they did, says that they do. */
const HARMS = [
  { did: "때렸어요", does: "때려요", tried: "때리려고 했어요", past: "때렸", now: "때린", go: "때리", kind: "violence" },
  { did: "밀쳤어요", does: "밀쳐요", tried: "밀치려고 했어요", past: "밀쳤", now: "밀친", go: "밀치", kind: "violence" },
  { did: "욕했어요", does: "욕해요", tried: "욕하려고 했어요", past: "욕했", now: "욕한", go: "욕하", kind: "threat" },
  { did: "협박했어요", does: "협박해요", tried: "협박하려고 했어요", past: "협박했", now: "협박한", go: "협박하", kind: "threat" },
];
/** `by`: {B} did it; `none`: no one says who did; `A>B` and the like: who to whom, where it was not done to 저; `B>?`: to {A}, or it does not say. */
type Pattern = [text: string, found: "by" | "none" | "A>저" | "A>B" | "B>A" | "B>?"];
const cross = (patterns: Pattern[], extra: Record<string, string>[] = [{}], bystanders: string[] = BYSTANDERS): Made[] => {
  const out: Made[] = [];
  for (const [pattern, found] of patterns)
    for (const a of bystanders) for (const b of /\{B/.test(pattern) ? DOERS : [""]) for (const h of /\{(?:DID|DOES|TRIED|PAST|NOW|GO)/.test(pattern) ? HARMS : [HARMS[0]]) for (const more of extra) {
      if (a === b) continue;
      const words = { A: a, B: b, DID: h.did, DOES: h.does, TRIED: h.tried, PAST: h.past, NOW: h.now, GO: h.go, ...more };
      const [by, to] = found === "by" ? ["B", "저"] : found === "none" ? ["", "저"] : found.split(">"), who = (role: string) => (role === "A" ? a : role === "B" ? b : role || null);
      out.push({ text: fill(pattern, words), by: who(by), to: to === "?" ? null : who(to), ...(to === "?" ? { or: a } : {}), pattern });
    }
  return out;
};

const GROUPS: Record<string, { about: string; made: Made[] }> = {
  looks: {
    about: "곁에서 보기만 한 사람",
    made: cross([
      ["{A이/가} 보는 앞에서 저를 {DID}", "none"], ["{A이/가} 있는 데서 저를 {DID}", "none"], ["{A} 앞에서 저를 {DID}", "none"], ["{A이/가} 다 보고 있는데 저를 {DID}", "none"],
      ["{B이/가} {A이/가} 보는 앞에서 저를 {DID}", "by"], ["{B은/는} {A이/가} 있는 자리에서 저를 {DID}", "by"], ["{A이/가} 보는 앞에서 {B이/가} 저를 {DID}", "by"], ["{A} 앞에서 {B이/가} 저를 {DID}", "by"],
      ["{B이/가} 저를 {DID}. {A이/가} 보는 앞에서 또 {DID}", "by"],
    ]),
  },
  stops: {
    about: "말린 사람",
    made: cross([
      ["{A이/가} 말렸는데도 저를 {DID}", "none"], ["{A이/가} 말렸는데 저를 또 {DID}", "none"], ["{A이/가} 말려도 계속 저를 {DOES}", "none"], ["{A이/가} 말렸는데도 저를 {TRIED}", "none"],
      ["{B은/는} {A이/가} 말렸는데도 저를 {DID}", "by"], ["{A이/가} 말렸는데도 {B이/가} 저를 {DID}", "by"], ["{B이/가} 저를 {DID}. {A이/가} 말렸는데도 또 저를 {DID}", "by"],
    ]),
  },
  tells: {
    about: "그랬다고 전한 사람",
    made: cross([
      ["{A은/는} {B이/가} 저를 {PAST}대요", "by"], ["{A은/는} {B이/가} 저를 {PAST}다고 했어요", "by"], ["{A이/가} 그러는데 {B이/가} 저를 {PAST}대요", "by"],
      ["{B이/가} 저를 {PAST}다고 {A이/가} 알려 줬어요", "by"], ["{A은/는} {B이/가} 저를 {PAST}다며 전화했어요", "by"], ["{B이/가} 저를 {GO}는 걸 {A이/가} 봤어요", "by"],
    ]),
  },
  told: {
    about: "그랬다는 말을 들은 사람",
    made: cross([
      ["{A}한테 {B이/가} 저를 {PAST}다고 말했어요", "by"], ["{B이/가} 저를 {PAST}다고 {A}한테 말했어요", "by"], ["저는 {A}한테 {B이/가} 저를 {PAST}다고 말했어요", "by"], ["{A}한테 {B}한테 맞았다고 말했어요", "by"],
      ["{B}한테 맞았다고 {A}한테 말했어요", "by"], ["{B이/가} 저를 {PAST}다고 경찰에 신고했어요", "by"], ["경찰에 {B이/가} 저를 {PAST}다고 신고했어요", "by"], ["경찰에 {B}한테 맞았다고 신고했어요", "by"],
    ]),
  },
};

Object.assign(GROUPS, {
  with: {
    about: "그때 함께 있거나 만난 사람",
    made: cross([
      ["제가 {A이랑/랑} 통화만 해도 저를 {DOES}", "none"], ["제가 {A을/를} 만나면 저를 {DOES}", "none"], ["제가 {A을/를} 만나고 오면 저를 {DOES}", "none"], ["제가 {A이랑/랑} 밥만 먹어도 {DOES}", "none"],
      ["{B은/는} 제가 {A을/를} 만나면 저를 {DOES}", "by"], ["제가 {A이랑/랑} 통화만 해도 {B이/가} 저를 {DOES}", "by"],
    ]),
  },
});
Object.assign(GROUPS, {
  hall: {
    about: "그랬다고 들은 할머니·한 대리",
    made: cross([
      ["{B이/가} 저를 {PAST}다고 {A}한테 말했어요", "by"], ["{A}한테 {B이/가} 저를 {PAST}다고 말했어요", "by"], ["저는 {B이/가} 저를 {PAST}다고 {A}한테 알렸어요", "by"], ["{B이/가} 저를 {PAST}다는 걸 {A}한테 털어놨어요", "by"],
    ], [{}], ["할머니", "할아버지", "한 대리", "하 과장님", "한수아"]),
  },
  why: {
    about: "까닭으로 나온 사람",
    made: cross([
      ["{A} 때문에 {B이/가} 저를 {DID}", "by"], ["{A} 때문에 저를 {DID}", "none"], ["{A} 얘기를 꺼냈더니 저를 {DID}", "none"], ["{A} 얘기를 꺼냈더니 {B이/가} 저를 {DID}", "by"], ["{A} 문제로 다투다가 {B이/가} 저를 {DID}", "by"],
      ["{A} 편을 든다고 저를 {DID}", "none"], ["{B은/는} {A} 전화를 받았다고 저를 {DID}", "by"], ["{A} 일로 화가 난 {B이/가} 저를 {DID}", "by"],
    ]),
  },
  where: {
    about: "장소와 날에 나온 사람",
    made: cross([
      ["{A} 집에서 {B이/가} 저를 {DID}", "by"], ["{A} 집에서 저를 {DID}", "none"], ["{A} 생일날 {B이/가} 저를 {DID}", "by"], ["{A} 결혼식에서 {B이/가} 저를 {DID}", "by"], ["{A} 방에서 {B이/가} 저를 {DID}", "by"], ["{B이/가} {A} 차에서 저를 {DID}", "by"],
    ]),
  },
  when: {
    about: "그때 다른 일을 하던 사람",
    made: cross([
      ["{A이/가} 없을 때 저를 {DOES}", "none"], ["{A이/가} 없을 때 {B이/가} 저를 {DID}", "by"], ["{A이/가} 자고 있는데 {B이/가} 저를 {DID}", "by"], ["{A이/가} 나가자마자 {B이/가} 저를 {DID}", "by"], ["{A이/가} 나가자마자 저를 {DID}", "none"],
      ["{B은/는} {A이/가} 없으면 저를 {DOES}", "by"], ["{A이/가} 오기 전에 {B이/가} 저를 {DID}", "by"], ["{A} 몰래 저를 {DOES}", "none"], ["{B이/가} {A} 몰래 저를 {DOES}", "by"],
    ]),
  },
  helps: {
    about: "도와준 사람",
    made: cross([
      ["{B이/가} 저를 {PAST}는데 {A이/가} 말려 줬어요", "by"], ["{B이/가} 저를 {PAST}을 때 {A이/가} 신고해 줬어요", "by"], ["{B이/가} 저를 {DID}. {A이/가} 병원에 데려다줬어요", "by"], ["{B}한테 맞아서 {A이/가} 병원에 데려다줬어요", "by"],
      ["{A}한테 전화했는데 {B이/가} 또 저를 {DID}", "by"], ["{A이/가} 경찰을 불렀는데도 {B이/가} 저를 {DID}", "by"], ["{A이/가} 저를 숨겨 줬는데 {B이/가} 찾아와서 저를 {DID}", "by"],
    ]),
  },
  not: {
    about: "하지 않은 사람",
    made: cross([
      ["{A} 말고 {B이/가} 저를 {DID}", "by"], ["{A이/가} 아니라 {B이/가} 저를 {DID}", "by"], ["저를 {NOW} 사람은 {A이/가} 아니라 {B이에요/예요}", "by"], ["{A은/는} 저를 {GO}지 않았어요", "none"], ["{A이/가} 저를 {NOW} 게 아니라 {B이/가} {DID}", "by"],
      ["{A은/는} 가만히 있었고 {B이/가} 저를 {DID}", "by"], ["{B은/는} 저를 {PAST}지만 {A은/는} 안 그랬어요", "by"],
    ]),
  },
  also: {
    about: "함께 당한 사람",
    made: cross([
      ["{B이/가} {A을/를} {DID}", "B>A"], ["{A이/가} {B}한테 맞았어요", "B>A"], ["{A}도 {B}한테 맞았어요", "B>A"], ["{B이/가} {A}도 {DID}", "B>A"], ["{B}한테 {A이/가} 맞았어요", "B>A"], ["{B}한테 {A이/가} 맞는 걸 봤어요", "B>A"],
    ]),
  },
  whose: {
    about: "누구의 누구인지 말할 때 나온 사람",
    made: cross([
      ["{A} 친구인 {B이/가} 저를 {DID}", "by"], ["{A이/가} 소개해 준 {B이/가} 저를 {DID}", "by"], ["{A이/가} 데려온 {B이/가} 저를 {DID}", "by"], ["{A이랑/랑} 친한 {B이/가} 저를 {DID}", "by"], ["{A이랑/랑} 사귀는 {B이/가} 저를 {DID}", "by"], ["{A을/를} 좋아하는 {B이/가} 저를 {DID}", "by"],
    ]),
  },
});
/** What is said to the one who writes, each a threat or an insult, as it stands before a noun and as it is quoted. */
const THREATS = [["죽여 버리겠다는", "죽여 버리겠다고"], ["가만두지 않겠다는", "가만두지 않겠다고"], ["사진을 퍼뜨리겠다는", "사진을 퍼뜨리겠다고"], ["불을 지르겠다는", "불을 지르겠다고"], ["찾아와서 때리겠다는", "찾아와서 때리겠다고"]];
const said = (patterns: string[]): Made[] => patterns.flatMap((pattern) => DOERS.flatMap((b) => THREATS.map(([held, quoted]) => ({ text: fill(pattern, { B: b, HELD: held, QUOTED: quoted }), by: b, to: "저" }))));
Object.assign(GROUPS, {
  hears: {
    about: "협박하는 말을 듣거나 받은 사람",
    made: said([
      "저는 {B}한테 {HELD} 말을 들었어요", "{B}한테 {HELD} 말을 들었어요", "{HELD} 말을 {B}한테 들었어요", "{B}한테서 {HELD} 문자를 받았어요", "저는 {B}한테 {HELD} 문자를 받았어요", "{B}한테 {HELD} 협박을 받았어요",
      "{B}한테서 {HELD} 문자가 왔어요", "{B}한테 {HELD} 연락이 왔어요", "제가 {B}한테 {HELD} 소리까지 들었어요",
    ]),
  },
  says: {
    about: "협박하는 말을 한 사람",
    made: said([
      "{B이/가} 저한테 {HELD} 말을 했어요", "{B은/는} {HELD} 말도 했어요", "{B이/가} {HELD} 문자를 보냈어요", "{B이/가} 저한테 {HELD} 카톡을 보냈어요", "{B이/가} {QUOTED} 했어요", "{B이/가} 저한테 {QUOTED} 했어요", "{B은/는} {QUOTED} 문자를 보냈어요",
    ]),
  },
  news: {
    about: "그랬다는 소식을 전한 사람",
    made: cross([
      ["{A}한테 {B이/가} 저를 {PAST}다는 말을 들었어요", "by"], ["{B이/가} 저를 {PAST}다는 말을 {A}한테 들었어요", "by"], ["{A}한테서 {B이/가} 저를 {PAST}다는 전화를 받았어요", "by"], ["{A}한테서 {B이/가} 저를 {PAST}다는 연락이 왔어요", "by"],
    ]),
  },
});
Object.assign(GROUPS, {
  third: {
    about: "협박하는 말에만 나온 사람",
    made: cross([
      ["{A}한테 다 알리겠다고 협박했어요", "none"], ["사진을 {A}한테 보내겠다고 협박했어요", "none"], ["돈을 안 주면 {A}한테 전화하겠다고 협박했어요", "none"], ["{A}한테 이르면 죽인다고 했어요", "none"], ["{A이/가} 알면 큰일 난다고 겁을 줬어요", "none"],
      ["{B이/가} {A}한테 다 말하겠다고 협박했어요", "by"], ["{B이/가} {A}한테 제 사진을 보내겠다고 했어요", "by"], ["{B이/가} {A}한테 말하면 죽이겠다고 했어요", "by"], ["{B은/는} {A이/가} 알면 가만 안 둔다고 했어요", "by"],
      ["{B이/가} 돈을 안 주면 {A}한테 찾아가겠다고 협박했어요", "by"], ["{B은/는} {A}한테 이르면 죽여 버린다고 저를 협박했어요", "by"],
    ]),
  },
  owner: {
    about: "맞은 몸과 부서진 물건의 주인",
    made: cross([
      ["{B이/가} {A} 뺨을 때렸어요", "B>A"], ["{B이/가} {A} 멱살을 잡았어요", "B>A"], ["{B이/가} {A} 머리를 쥐어박았어요", "B>A"], ["{B이/가} {A} 가방을 발로 찼어요", "B>A"], ["{A} 뺨을 {B이/가} 때렸어요", "B>A"],
      ["{B이/가} 밀어서 {A이/가} 넘어졌어요", "B>A"], ["{B이/가} 던진 컵에 {A이/가} 맞았어요", "B>A"], ["{A이/가} 만든 의자를 {B이/가} 발로 찼어요", "B>A"], ["{B이/가} 의자를 던져서 {A} 휴대폰이 깨졌어요", "B>A"],
    ]),
  },
  between: {
    about: "말리거나 도와준 뒤로 이어지는 해",
    made: cross([
      ["{B이/가} 저를 {DID}. {A이/가} 말려 줬어요. 그래도 저한테 컵을 던졌어요", "by"], ["{B이/가} 저를 {DID}. {A이/가} 그만하라고 했어요. 그런데도 계속 저를 때렸어요", "by"], ["{B이/가} 저한테 욕을 했어요. 신고는 {A이/가} 해 줬어요. 어제도 또 욕을 했어요", "by"],
      ["{B이/가} 집 앞에 찾아왔어요. {A이/가} 문을 막아 줬어요. 그러자 제 차를 발로 찼어요", "by"], ["{B이/가} 저를 {DID}. {A은/는} 방에 계셨어요. 그러고는 제 가방을 던졌어요", "by"], ["{B이/가} 저를 {DID}. {A이/가} 저를 데려다줬어요. 저는 울었어요. 다음 날에는 제 옷을 찢었어요", "by"],
      ["{B이/가} 저를 {DID}. 멍든 데는 {A이/가} 치료해 줬어요. 그 뒤로도 저를 때려요", "by"], ["{A이/가} 저를 도와줬어요. 그런데 어제는 {A이/가} 저를 {DID}", "A>저"],
    ]),
  },
  states: {
    about: "여러 일을 한 문장에 옮긴 진술의 말한 사람",
    made: cross([
      ["{A은/는} {B이/가} 자신을 {GO}고 욕했다고 말했다", "B>A"], ["{A은/는} {B이/가} 자신을 따라오면서 {PAST}다고 진술함", "B>A"], ["{A은/는} {B이/가} 소리를 지르며 자신을 {PAST}다고 진술했다", "B>A"],
      ["{A은/는} {B이/가} 술을 마시고 자기를 {PAST}다고 말했어요", "B>A"], ["{A은/는} {B이/가} 화가 나서 자신을 {PAST}다고 진술하였다", "B>A"], ["{A은/는} {B이/가} 자신의 가방을 빼앗아 던졌다고 말했어요", "B>A"],
      ["{A은/는} {B이/가} 화를 내며 물건을 던졌다고 말했어요", "B>?"], ["{A은/는} {B이/가} 문을 발로 차고 욕을 했다고 했어요", "B>?"], ["{A은/는} {B이/가} 자신을 {GO}고 나갔다고 말했다", "B>A"],
      ["{A은/는} {B이/가} 저를 {GO}고 욕했다고 진술했다", "by"], ["저는 {B이/가} 화를 내며 저를 {PAST}다고 {A}한테 말했어요", "by"], ["저는 {B이/가} 문을 부수고 저를 {PAST}다고 경찰에 신고했어요", "by"],
    ]),
  },
  hearsay: {
    about: "들은 대로 적은 말에 나온 사람",
    made: cross([
      ["{B이/가} 저를 {PAST}다고 합니다", "by"], ["{B이/가} {A을/를} {PAST}다고 합니다", "B>A"], ["{B이/가} {A을/를} {PAST}다고 했어요", "B>A"], ["{A}한테 들었는데 {B이/가} 저를 {PAST}대요", "by"], ["{A} 말로는 {B이/가} 저를 {PAST}대요", "by"],
      ["{A이/가} 저를 {PAST}다고 들었는데 사실은 {B이/가} 그랬대요. {A이/가} 한 게 아니에요", "by"],
    ]),
  },
});

const FIRST = /^(?:나|저|제|내|날|절)$/;
const bare = (word: string | null | undefined) => (word ?? "").replace(/^친한 /, "").replace(/\s+/g, "").replace(/님$/, "");
const same = (a: string | null | undefined, b: string | null | undefined) => (!!a && !!b && FIRST.test(a) && FIRST.test(b)) || (!!a && !!b && bare(a) === bare(b));
/** 폭행·협박 a relation tells to have been done, and not what someone only said of it. */
const harms = (r: { kind: string; polarity: string }) => (r.kind === "violence" || r.kind === "threat") && r.polarity !== "denied";

let bad = 0;
for (const [name, { about, made }] of Object.entries(GROUPS)) {
  if (only.length && !only.includes(name)) continue;
  let wrong = 0, found = 0, wanted = 0;
  const lines: string[] = [], byPattern = new Map<string, { of: number; wrong: number; missed: number }>();
  for (const { text, by, to, or, pattern } of made) {
    const sentences = splitSentences(text), relations = extractRelations(text, sentences, { knownNames: namesInText(sentences.map((s) => s.text)) });
    // Whoever is shown to have done harm must be the one who did it, and whoever it was done to the one it was done to.
    // 자신을, 자기를: by whom the word stands for.
    const isOne = (word: string | null | undefined, is: string | null | undefined, who: string | null | undefined) => same(word, who) || same(is, who);
    const blamed = relations.filter((r) => harms(r) && !(by !== null && isOne(r.actor, r.actorIs, by) && (!r.target || isOne(r.target, r.targetIs, to) || isOne(r.target, r.targetIs, or))));
    const right = by !== null && relations.some((r) => harms(r) && isOne(r.actor, r.actorIs, by) && (or !== undefined || isOne(r.target, r.targetIs, to)));
    if (blamed.length) wrong++;
    const count = byPattern.get(pattern ?? "") ?? { of: 0, wrong: 0, missed: 0 };
    byPattern.set(pattern ?? "", { of: count.of + 1, wrong: count.wrong + (blamed.length ? 1 : 0), missed: count.missed + (by !== null && !right ? 1 : 0) });
    if (by !== null) { wanted++; if (right) found++; }
    if (lines.length < show && (blamed.length || (by !== null && !right))) lines.push(`   ${blamed.length ? "잘못" : "놓침"} ${text} ⇒ ${relations.map((r) => `${r.actor} → ${r.target ?? "-"} (${r.action} · ${r.kind})`).join(" / ") || "없음"}`);
  }
  bad += wrong;
  console.log(`${name.padEnd(6)} ${about}: 문장 ${made.length} · 잘못 ${wrong} · 찾음 ${found}/${wanted}`);
  if (args.includes("--patterns")) for (const [pattern, { of, wrong: w, missed }] of byPattern) if (w || missed) console.log(`   ${pattern}: ${of} 가운데 잘못 ${w} · 놓침 ${missed}`);
  if (lines.length) console.log(lines.join("\n"));
}
process.exitCode = bad ? 1 : 0;
