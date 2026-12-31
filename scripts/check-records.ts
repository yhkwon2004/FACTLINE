/**
 * Scores what the engine reads of a statement against the marks: who did what to whom, how it is told, when, where and
 * what sort of event it is.
 *
 *   npm run ai:check-records              the statements of three writers, with a reader taught by the others only
 *   … -- --hold=W2,W4,W5                  other writers
 *   … -- --folds=4 [--models=PREFIX]      every writer, in four groups, each read by what the other three teach; the statements
 *                                         written to teach one pattern each (W46 on) are learned from and not scored
 *   … -- --test                           ai/data/statement-eval.json with the reader the app ships: once, totals only
 *   … -- --show=20 [--only=who|alone|kind|told|words|when|date|where|event]   what was read wrong (never of the test)
 *
 * A relation is right when both of its people are, in the right direction, whether the clause writes them or not.
 * What only a condition tells (때리면) counts neither way. One of a single person (남편이 술을 마셨어요) is scored apart:
 * by whom it is told of. So is one read of an act inside another clause (저를 때린 사람은) in a text whose marks leave
 * those out, for which nothing says whether it is right, and one read of an act that only tells when or why (때린 뒤로,
 * 욕할 때마다), which the marks leave out everywhere. An act of two people named side by side counts once.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { framesOf, participantsOf } from "../src/domain/ai/acts";
import { inspectText } from "../src/domain/ai/inspect";
import { findMentions, namesInText } from "../src/domain/ai/mentions";
import { useWeights } from "../src/domain/ai/parties";
import { sixW } from "../src/domain/ai/sixw";
import { splitSentences, tokenize } from "../src/domain/ai/text";
import type { SourceRelation } from "../src/domain/services/RelationshipGraph";
import { readStatements, WRITTEN_ON, type MarkedAct, type MarkedText } from "./statements";

const args = process.argv.slice(2);
const option = (name: string, otherwise = "") => (args.find((a) => a.startsWith(`--${name}=`)) ?? `=${otherwise}`).split("=").slice(1).join("=");
const test = args.includes("--test"), held = option("hold", "W2,W4,W5").split(","), show = test ? 0 : Number(option("show", "0")), only = option("only", "who");

const count: Record<string, number> = {};
/** Written to teach one pattern each, so that they say little of what people write. */
const TAUGHT = /^W(?:4[6-9]|[5-9]\d)$/, folds = Number(option("folds", "0")), models = option("models");
let texts: MarkedText[] = [];
if (folds) {
  const everyone = [...new Set(readStatements("ai/data/statement-supervision.json").map((t) => t.by))];
  const parts = await Promise.all(Array.from({ length: folds }, (_, f) => new Promise<Record<string, number>>((done, fail) => {
    const flags = [`--hold=${everyone.filter((_, k) => k % folds === f).join(",")}`, "--counts", ...(models ? [`--model=${models}.${f}.json`] : [])];
    execFile(process.execPath, ["--import", "tsx", "scripts/check-records.ts", ...flags], { maxBuffer: 1 << 24 }, (error, out) => (error ? fail(error) : done(JSON.parse(out))));
  })));
  for (const part of parts) for (const [key, value] of Object.entries(part)) count[key] = (count[key] ?? 0) + value;
} else if (test) texts = readStatements("ai/data/statement-eval.json");
else {
  texts = readStatements("ai/data/statement-supervision.json").filter((t) => held.includes(t.by) && !(args.includes("--counts") && TAUGHT.test(t.by)));
  // The shipped model has seen these writers, so one that has not is taught first; with --model=FILE it is kept, and read back later.
  const kept = option("model"), at = mkdtempSync(join(tmpdir(), "acts-")), weights = kept || join(at, "acts.json");
  if (!existsSync(weights)) execFileSync(process.execPath, ["--import", "tsx", "scripts/train-acts.ts", `--hold=${held.join(",")}`, `--out=${weights}`], { stdio: ["ignore", "ignore", "inherit"] });
  useWeights(JSON.parse(readFileSync(weights, "utf8")));
  rmSync(at, { recursive: true });
}

const FIRST = /^(?:나|저|제|내|제가|내가|우리|저희|본인|난|전|날|절)$/;
const bare = (word: string) => word.normalize("NFC").replace(/\s+/g, "").replace(/(?:님|씨)$/, "");
/** Whether two ways of writing someone may be one: 김 과장님 and 과장님, 같은 반 애들 and 애들. */
function same(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return !a && !b;
  const mine = FIRST.test(a.trim()), theirs = FIRST.test(b.trim());
  if (mine || theirs) return mine && theirs;
  const [short, long] = [bare(a), bare(b)].sort((x, y) => x.length - y.length);
  return short === long || (short.length >= 2 ? long.includes(short) : long.endsWith(short) || long.startsWith(short));
}
const isSomeone = (name: string | null): name is string => !!name && name !== "-" && name !== "?";
/** Who to whom a mark tells, the way a relation of the app is told. */
function pairOf(act: MarkedAct) {
  if (!isSomeone(act.subj) || !isSomeone(act.other) || act.as === "if") return null;
  return act.dir === "<" ? { from: act.other, to: act.subj, both: false } : { from: act.subj, to: act.other, both: act.dir === "=" };
}

/** 때린 뒤로, 욕할 때마다: whether a relation is told by an act that only tells when or why. */
function tellsWhen(relation: SourceRelation, knownNames: Set<string>) {
  const tokens = tokenize(relation.quote), start = relation.actionAt ?? 0, end = start + relation.action.length;
  const told = framesOf(tokens, participantsOf(tokens, findMentions(relation.quote, tokens, { knownNames }))).filter(({ predicate }) => tokens[predicate.verb].start >= start && tokens[predicate.verb].start < end);
  return told[0]?.aside === "when";
}

const add = (key: string) => { count[key] = (count[key] ?? 0) + 1; };
const shown: string[] = [];
const note = (about: string, line: string) => { if (only === about) shown.push(line); };
for (const { text, event, acts, asides, times, places } of texts) {
  const { relations = [], candidates, classification } = inspectText(text, { referenceDate: WRITTEN_ON });
  const placed = (list: MarkedAct[], aside: boolean) => {
    let from = 0;
    return list.map((act) => { const start = text.indexOf(act.say, from), end = start + act.say.length; from = end; return { act, start, end, pair: pairOf(act), aside }; });
  };
  const marks = [...placed(acts, false), ...placed(asides ?? [], true)].sort((a, b) => a.start - b.start || a.end - b.end);
  const found = new Set<number>(), wrong: string[] = [], names = namesInText(splitSentences(text).map((s) => s.text));
  const between = (relation: SourceRelation, pair: ReturnType<typeof pairOf>) =>
    !!pair && ((same(relation.actor, pair.from) && same(relation.target, pair.to)) || (pair.both && same(relation.actor, pair.to) && same(relation.target, pair.from)));
  for (const relation of relations) {
    const start = relation.sourceSpan.start + (relation.actionAt ?? relation.quote.lastIndexOf(relation.action)), end = start + relation.action.length;
    // 김민수랑 박지훈이 저를 때렸어요: the one of the two the mark gives, or the first where it gives neither.
    if (relation.beside) {
      const each = relations.filter((r) => r.beside && r.candidateId === relation.candidateId && r.actionAt === relation.actionAt);
      if (relation !== (each.find((r) => marks.some((mark) => mark.start < end && mark.end > start && between(r, mark.pair))) ?? each[0])) continue;
    }
    const near = marks.filter((mark) => mark.start < end && mark.end > start);
    if (tellsWhen(relation, names) && !near.some((mark) => between(relation, mark.pair))) { add("when.told"); continue; }
    if (!relation.target) {
      if (!near.length && !asides) { add("unmarked"); continue; }
      if (near.length && near.every(({ act }) => act.as === "if")) continue;
      add("alone");
      const mine = near.find(({ act }) => act.as !== "if" && same(relation.actor, act.subj));
      if (mine) add("alone.right"); else note("alone", `${text}\n  ${relation.actor} — · ${relation.action}`);
      continue;
    }
    if (!near.length && !asides) { add("unmarked"); continue; }
    add("read");
    const agrees = (k: number) => between(relation, marks[k].pair);
    const touching = marks.flatMap((mark, k) => (!found.has(k) && mark.start < end && mark.end > start ? [k] : []));
    const k = touching.find(agrees) ?? touching[0];
    if (k !== undefined && marks[k].act.as === "if") { count.read--; continue; }
    if (k === undefined || !agrees(k)) { wrong.push(`  ✗ ${relation.actor} → ${relation.target} · ${relation.action}`); continue; }
    found.add(k);
    add("right");
    const { act } = marks[k];
    if (relation.kind === act.kind) add("kind"); else note("kind", `${relation.action}: ${relation.kind}, marked ${act.kind}`);
    // A refusal or a threat (못 준다고 했어요, 가만 안 두겠다고 했어요) tells of what is to come or was said, and is no denial.
    const wanted = act.as === "heard" || act.as === "maybe" ? "uncertain" : act.neg ? "denied" : act.as === "plan" ? "planned" : "reported";
    const promised = relation.polarity === "planned" && wanted === "reported" && /(?:겠다|달라|자|기로|게|거라|려)(?:고|구|며|면서|는)/.test(act.say);
    if (wanted === relation.polarity || promised || (relation.polarity === "planned" && act.kind === "threat")) add("told"); else note("told", `${relation.action}: ${relation.polarity}, marked ${wanted}`);
    // The words of the caption end before what someone else did.
    const others = marks.filter((mark, i) => i !== k && mark.start >= start && mark.end <= end && !same(mark.act.subj, act.subj));
    if (!others.length) add("words"); else note("words", `${relation.action}: goes on to ${others.map((mark) => mark.act.say).join(", ")}`);
  }
  marks.forEach(({ act, pair, aside }, k) => {
    if (!pair) return;
    if (aside) { add("inner"); if (found.has(k)) add("inner.right"); }
    const both = act.subjHere && act.otherHere ? "written" : "left";
    add("marked"); add(both);
    if (found.has(k)) add(`${both}.right`); else wrong.push(`  – ${pair.from} ${pair.both ? "—" : "→"} ${pair.to} · ${act.say}`);
  });
  if (wrong.length) note("who", `${text}\n${wrong.join("\n")}`);

  const laid = (say: string) => {
    const at = text.indexOf(say), candidate = candidates.find((c) => c.sourceSpan!.start <= at && at < c.sourceSpan!.end);
    if (!candidate) return null;
    return { candidate, six: sixW(candidate.quote, relations.filter((r) => r.candidateId === candidate.id), { timeText: candidate.approximateTimeText, location: candidate.location }) };
  };
  for (const time of times) {
    const read = laid(time.say);
    if (!read) continue;
    const { candidate, six } = read;
    if (time.role !== "at") {
      // 다음 주까지, 작년부터: when something is due or began is not when it happened.
      if (candidate.datetime && !times.some((other) => other.role === "at" && other.date === candidate.datetime!.slice(0, 10))) { add("misdated"); note("date", `${text}\n  “${time.say}” → ${candidate.datetime}`); }
      continue;
    }
    add("when.all");
    if (six.when && bare(six.when) === bare(time.say)) add("when"); else note("when", `${text}\n  “${time.say}”, read “${six.when}”`);
    if (time.date?.length === 10) { add("date.all"); if (candidate.datetime?.slice(0, 10) === time.date) add("date"); else note("date", `${text}\n  “${time.say}” ${time.date}, read ${candidate.datetime}`); }
    if (time.clock) { add("clock.all"); if (candidate.datetime?.slice(11, 16) === time.clock) add("clock"); }
  }
  for (const place of places) {
    const read = laid(place.say);
    if (!read) continue;
    add("where.all");
    const where = read.six.where ? bare(read.six.where) : "";
    if (where && (where.includes(bare(place.say)) || bare(place.say).includes(where))) add("where"); else note("where", `${text}\n  “${place.say}”, read “${read.six.where}”`);
  }
  if (classification[0]?.label === event) add("event"); else note("event", `${text}\n  ${event}, read ${classification[0]?.label}`);
}

if (args.includes("--counts")) { console.log(JSON.stringify({ ...count, texts: texts.length })); process.exit(0); }
const share = (right: string, all: string) => `${count[right] ?? 0}/${count[all] ?? 0} (${((100 * (count[right] ?? 0)) / Math.max(1, count[all] ?? 0)).toFixed(1)}%)`;
if (show) console.log(shown.slice(0, show).join("\n") + "\n");
if (!folds) count.texts = texts.length;
const f1 = (200 * (count.right ?? 0)) / Math.max(1, (count.read ?? 0) + (count.marked ?? 0));
console.log(`${folds ? `every writer, in ${folds} groups` : test ? "test" : `writers ${held.join(", ")}`} · ${count.texts} statements`);
console.log(`누가→누구  정밀도 ${share("right", "read")} · 재현율 ${share("right", "marked")} · F1 ${f1.toFixed(1)} · 둘 다 쓰인 것 ${share("written.right", "written")} · 생략된 것 ${share("left.right", "left")}${count.inner ? ` · 다른 절 안의 것 ${share("inner.right", "inner")}` : ""}`);
console.log(`상대 없는 관계  누가 ${share("alone.right", "alone")} · 표시하지 않은 행위에서 읽은 관계 ${count.unmarked ?? 0} · 때·까닭만 알리는 절에서 읽은 관계 ${count["when.told"] ?? 0}`);
console.log(`맞은 관계  종류 ${share("kind", "right")} · 말한 방식 ${share("told", "right")} · 문구 ${share("words", "right")}`);
console.log(`언제 ${share("when", "when.all")} · 날짜 ${share("date", "date.all")} · 시각 ${share("clock", "clock.all")} · 기한·시작이 사건 날짜가 된 것 ${count.misdated ?? 0}`);
console.log(`어디서 ${share("where", "where.all")} · 사건 분류 ${share("event", "texts")}`);
