/**
 * Scores what the engine reads of a statement against the marks: who did what to whom, how it is told, when, where and
 * what sort of event it is.
 *
 *   npm run ai:check-records              the statements of three writers, with a reader taught by the others only
 *   … -- --hold=W2,W4,W5                  other writers
 *   … -- --test                           ai/data/statement-eval.json with the reader the app ships: once, totals only
 *   … -- --show=20 [--only=who|kind|told|words|when|date|where|event]   what was read wrong (never of the test)
 *
 * A relation is right when both of its people are, in the right direction, whether the clause writes them or not.
 * What only a condition tells (때리면) counts neither way.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectText } from "../src/domain/ai/inspect";
import { useWeights } from "../src/domain/ai/parties";
import { sixW } from "../src/domain/ai/sixw";
import { readStatements, WRITTEN_ON, type MarkedAct, type MarkedText } from "./statements";

const args = process.argv.slice(2);
const option = (name: string, otherwise = "") => (args.find((a) => a.startsWith(`--${name}=`)) ?? `=${otherwise}`).split("=").slice(1).join("=");
const test = args.includes("--test"), held = option("hold", "W2,W4,W5").split(","), show = test ? 0 : Number(option("show", "0")), only = option("only", "who");

let texts: MarkedText[];
if (test) texts = readStatements("ai/data/statement-eval.json");
else {
  texts = readStatements("ai/data/statement-supervision.json").filter((t) => held.includes(t.by));
  // The shipped model has seen these writers, so one that has not is taught first.
  const at = mkdtempSync(join(tmpdir(), "acts-")), weights = join(at, "acts.json");
  execFileSync(process.execPath, ["--import", "tsx", "scripts/train-acts.ts", `--hold=${held.join(",")}`, `--out=${weights}`], { stdio: ["ignore", "ignore", "inherit"] });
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

const count: Record<string, number> = {};
const add = (key: string) => { count[key] = (count[key] ?? 0) + 1; };
const shown: string[] = [];
const note = (about: string, line: string) => { if (only === about) shown.push(line); };
for (const { text, event, acts, times, places } of texts) {
  const { relations = [], candidates, classification } = inspectText(text, { referenceDate: WRITTEN_ON });
  let from = 0;
  const marks = acts.map((act) => { const start = text.indexOf(act.say, from), end = start + act.say.length; from = end; return { act, start, end, pair: pairOf(act) }; });
  const found = new Set<number>(), wrong: string[] = [];
  for (const relation of relations) {
    if (!relation.target) { add("alone"); continue; }
    add("read");
    const start = relation.sourceSpan.start + (relation.actionAt ?? 0), end = start + relation.action.length;
    const agrees = (k: number) => {
      const { pair } = marks[k];
      return !!pair && ((same(relation.actor, pair.from) && same(relation.target, pair.to)) || (pair.both && same(relation.actor, pair.to) && same(relation.target, pair.from)));
    };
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
  marks.forEach(({ act, pair }, k) => {
    if (!pair) return;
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

const share = (right: string, all: string) => `${count[right] ?? 0}/${count[all] ?? 0} (${((100 * (count[right] ?? 0)) / Math.max(1, count[all] ?? 0)).toFixed(1)}%)`;
if (show) console.log(shown.slice(0, show).join("\n") + "\n");
count.texts = texts.length;
console.log(`${test ? "test" : `writers ${held.join(", ")}`} · ${texts.length} statements`);
console.log(`누가→누구  정밀도 ${share("right", "read")} · 재현율 ${share("right", "marked")} · 둘 다 쓰인 것 ${share("written.right", "written")} · 생략된 것 ${share("left.right", "left")} · 상대 없는 관계 ${count.alone ?? 0}`);
console.log(`맞은 관계  종류 ${share("kind", "right")} · 말한 방식 ${share("told", "right")} · 문구 ${share("words", "right")}`);
console.log(`언제 ${share("when", "when.all")} · 날짜 ${share("date", "date.all")} · 시각 ${share("clock", "clock.all")} · 기한·시작이 사건 날짜가 된 것 ${count.misdated ?? 0}`);
console.log(`어디서 ${share("where", "where.all")} · 사건 분류 ${share("event", "texts")}`);
