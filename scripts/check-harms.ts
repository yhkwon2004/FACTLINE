/**
 * Scores who the app shows as having done harm, and to whom, over texts written by others in many voices and marked twice
 * (ai/data/harm-eval.json). check-doers.ts asks the same of sentences made from patterns; these are written as people do.
 *
 *   npm run ai:check-harms                     dev split, round by round
 *   … -- --round=3 --show=20                   one round, and the texts that go wrong or miss something
 *   … -- --test                                the texts kept apart, totals only
 *   … -- --whole                               with the encoder that reads the whole of each text (public/whole-text)
 *   … -- --short                               short texts of a few sentences (ai/data/harm-short-eval.json), with any of the above
 *   … -- --talk                                conversations saved from a messenger (ai/data/talk-eval.json)
 *
 * `틀린 글`: a text in which someone is shown to have done harm who did not, or the wrong one is shown as harmed. `맞음`:
 * of the harms shown, those the marks agree with. `찾음`: of the harms the marks name someone for, those that are shown
 * with both. A harm shown without whom it was done to is right where the marks name its doer; whoever is written only as
 * 사람 or 누군가, what is only planned or denied, and a blow told only by the one it hit (맞았어요) blame no one.
 *
 * The dev texts were read while the rules were mended, so what they score is better than what new texts would. What new
 * texts score is told in ai/training/README.md, each round as it was before anyone read it.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectText } from "../src/domain/ai/inspect";
import { wholeTextReader } from "./whole-text-node";

type Harm = { by: string | null; to: string | null; kind: "violence" | "threat"; how: "fact" | "heard" | "denied"; words: string };
type Row = { round: number; text: string; harms: Harm[]; /** In a conversation: what it calls whoever keeps it. */ me?: string };

const args = process.argv.slice(2);
const option = (name: string) => Number(args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) || "0");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(readFileSync(path.join(root, args.includes("--talk") ? "ai/data/talk-eval.json" : args.includes("--short") ? "ai/data/harm-short-eval.json" : "ai/data/harm-eval.json"), "utf8")) as { dev: Row[]; test: Row[] };
const held = args.includes("--test"), rows = (held ? data.test : data.dev).filter((row) => !option("round") || row.round === option("round"));

const whole = args.includes("--whole") ? await (await wholeTextReader(path.join(root, "public/whole-text")))(rows.map((row) => row.text)) : null;

const FIRST = /^(?:나|저|제|내|내가|제가|우리|저희|본인|난|전|날|절)$/;
/** 도훈이 and 도훈, 방 과장님 and 방 과장: the same one, however they are written. */
const bare = (word: string) => {
  const plain = word.replace(/\s+/g, "").replace(/(?:님|씨)$/, "");
  return /^[가-힣]{3,}이$/.test(plain) && (plain.charCodeAt(plain.length - 2) - 0xac00) % 28 > 0 ? plain.slice(0, -1) : plain;
};
const same = (one: string | null | undefined, other: string | null | undefined) => {
  if (!one || !other) return false;
  if (FIRST.test(one) || FIRST.test(other)) return FIRST.test(one) && FIRST.test(other);
  const [short, long] = [bare(one), bare(other)].sort((a, b) => a.length - b.length);
  return short === long || (short.length >= 2 ? long.includes(short) : long.endsWith(short) || long.startsWith(short));
};
const isOne = (word: string | null | undefined, is: string | undefined, who: string | null) => same(word, who) || same(is, who);
/** 맞았어요, 욕을 먹었어요, 떠밀렸어요: told of the one it was done to, with no one shown to have done it. */
const UNDERGONE = /(?:떠밀[려렸]|꼬집[혀혔]|차였|뜯겼|긁혔|놀림을? ?받|받았다|맞았|맞은|맞는|맞고|맞아서|먹었|먹은|먹고|먹는|들었|들은|당했|당한|당하|혼났|뺏겼|빼앗겼|물렸|잡혔|밀렸|깨졌|다쳤)/;

type Count = { texts: number; wrong: number; shown: number; right: number; doer: number; victim: number; wanted: number; found: number };
const none = (): Count => ({ texts: 0, wrong: 0, shown: 0, right: 0, doer: 0, victim: 0, wanted: 0, found: 0 });
const byRound = new Map<number, Count>(), all = none(), lines: string[] = [];
for (const { round, text, harms, me } of rows) {
  const call = (name: string | null) => (me && name === me ? "나" : name), gold = harms.filter((h) => h.how !== "denied").map((h) => ({ ...h, by: call(h.by), to: call(h.to) }));
  const shown = (inspectText(text, { referenceDate: "2026-12-20", own: true, whole, self: me }).relations ?? []).map((r) => (me ? { ...r, actor: call(r.actor)!, target: call(r.target) } : r)).filter((r) =>
    (r.kind === "violence" || r.kind === "threat") && r.polarity !== "denied" && r.polarity !== "planned" && !(!r.target && UNDERGONE.test(r.action)) &&
    !/^(?:사람|누군가|다들|애|놈)$/.test(r.actor) && !/려고|려다|뻔|까 봐/.test(r.action) && !(r.polarity === "uncertain" && /아니/.test(r.action)));
  const notes: string[] = [], count = byRound.get(round) ?? none();
  byRound.set(round, count);
  const tally = (key: keyof Count) => { count[key]++; all[key]++; };
  tally("texts");
  for (const r of shown) {
    tally("shown");
    if (gold.some((h) => isOne(r.actor, r.actorIs, h.by) && (!h.to || !r.target || isOne(r.target, r.targetIs, h.to)))) { tally("right"); continue; }
    const doer = gold.some((h) => isOne(r.actor, r.actorIs, h.by));
    tally(doer ? "victim" : "doer");
    notes.push(`${doer ? "당한 사람" : "가해자"} 틀림: ${r.actor} → ${r.target ?? "-"} (${r.action})`);
  }
  if (notes.length) tally("wrong");
  for (const h of gold) if (h.by) {
    tally("wanted");
    if (shown.some((r) => isOne(r.actor, r.actorIs, h.by) && (!h.to || isOne(r.target, r.targetIs, h.to)))) tally("found");
    else notes.push(`놓침: ${h.by} → ${h.to ?? "-"} (${h.words})`);
  }
  if (notes.length) lines.push(`■ ${text}\n${notes.map((note) => `    ${note}`).join("\n")}`);
}
const share = (a: number, b: number) => `${a}/${b} (${((100 * a) / Math.max(1, b)).toFixed(1)}%)`;
const report = (name: string, c: Count) =>
  console.log(`${name} 글 ${c.texts} · 틀린 글 ${c.wrong} (${((100 * c.wrong) / Math.max(1, c.texts)).toFixed(1)}%) · 맞음 ${share(c.right, c.shown)} · 가해자 틀림 ${c.doer} · 당한 사람 틀림 ${c.victim} · 찾음 ${share(c.found, c.wanted)}`);
if (!held && option("show")) console.log(lines.slice(0, option("show")).join("\n"));
if (!held) for (const [round, count] of [...byRound].sort((a, b) => a[0] - b[0])) report(`${round}차`, count);
report(held ? "떼어 둔 글" : "모두", all);
