/**
 * Counts who the app shows as the one who did harm, over sentences made from patterns in which someone else only stands
 * by: looks on, steps in, tells of it, is told of it, or hears it. A mistake there puts the blame on the wrong person,
 * so none is allowed.
 *
 *   npm run ai:check-doers                        every group, with how many sentences go wrong
 *   … -- --only=looks,stops --show=20             some of the groups, and the sentences that go wrong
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
type Made = { text: string; by: string | null; to: string | null };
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
type Pattern = [text: string, found: "by" | "none"];
const cross = (patterns: Pattern[], extra: Record<string, string>[] = [{}]): Made[] => {
  const out: Made[] = [];
  for (const [pattern, found] of patterns)
    for (const a of BYSTANDERS) for (const b of /\{B/.test(pattern) ? DOERS : [""]) for (const h of /\{(?:DID|DOES|TRIED|PAST|NOW|GO)/.test(pattern) ? HARMS : [HARMS[0]]) for (const more of extra) {
      if (a === b) continue;
      const words = { A: a, B: b, DID: h.did, DOES: h.does, TRIED: h.tried, PAST: h.past, NOW: h.now, GO: h.go, ...more };
      out.push({ text: fill(pattern, words), by: found === "by" ? b : null, to: "저" });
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

const FIRST = /^(?:나|저|제|내|날|절)$/;
const bare = (word: string | null | undefined) => (word ?? "").replace(/\s+/g, "").replace(/님$/, "");
const same = (a: string | null | undefined, b: string | null | undefined) => (!!a && !!b && FIRST.test(a) && FIRST.test(b)) || (!!a && !!b && bare(a) === bare(b));
/** 폭행·협박 a relation tells to have been done, and not what someone only said of it. */
const harms = (r: { kind: string; polarity: string }) => (r.kind === "violence" || r.kind === "threat") && r.polarity !== "denied";

let bad = 0;
for (const [name, { about, made }] of Object.entries(GROUPS)) {
  if (only.length && !only.includes(name)) continue;
  let wrong = 0, found = 0, wanted = 0;
  const lines: string[] = [];
  for (const { text, by, to } of made) {
    const sentences = splitSentences(text), relations = extractRelations(text, sentences, { knownNames: namesInText(sentences.map((s) => s.text)) });
    // Whoever is shown to have done harm must be the one who did it, and whoever it was done to the one it was done to.
    const blamed = relations.filter((r) => harms(r) && !(by !== null && same(r.actor, by) && (!r.target || same(r.target, to))));
    const right = by !== null && relations.some((r) => harms(r) && same(r.actor, by) && same(r.target, to));
    if (blamed.length) wrong++;
    if (by !== null) { wanted++; if (right) found++; }
    if (lines.length < show && (blamed.length || (by !== null && !right))) lines.push(`   ${blamed.length ? "잘못" : "놓침"} ${text} ⇒ ${relations.map((r) => `${r.actor} → ${r.target ?? "-"} (${r.action} · ${r.kind})`).join(" / ") || "없음"}`);
  }
  bad += wrong;
  console.log(`${name.padEnd(6)} ${about}: 문장 ${made.length} · 잘못 ${wrong} · 찾음 ${found}/${wanted}`);
  if (lines.length) console.log(lines.join("\n"));
}
process.exitCode = bad ? 1 : 0;
