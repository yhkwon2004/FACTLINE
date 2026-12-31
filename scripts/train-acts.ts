/**
 * Trains the models of src/domain/ai/parties.ts: who a clause is about, who the act is done to, by or with, and in
 * which direction it goes, for the clauses that name no one as well.
 *
 *   npm run ai:acts
 *   node --import tsx scripts/train-acts.ts [--cv [--folds=8]] [--hold=W2,W4] [--out=FILE] [--l2=4] [--l2k=0.5] [--epochs=100]
 *
 * Every predicate of ai/data/statement-supervision.json was marked by hand with its subject, its counterpart, the
 * direction, its sort and the way it is told. The models are log-linear over a few plain facts of a clause, so they are
 * small and can be read. `--cv` leaves writers out in turn and scores the reading of those left out; `--hold` learns
 * without some writers, whose statements scripts/check-records.ts then scores.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { NO_ONE_IN_PARTICULAR, standsApart, type Frame } from "../src/domain/ai/acts";
import { harmTold,
  aboutAtLast, ACT_KINDS, advance, aheadOf, around, asideParties, directionFeatures, DIRECTIONS, factsOf, factsWith, freshDiscourse, hashOf, otherChoices, readActs, scoresOf, subjectChoices, tellingFeatures, TELLINGS, unpack, forLabel, takeNote, type Act, type ActWeights, type Choice, type Direction, type NetPart, type StoredWeights, toldOf, type Told,
} from "../src/domain/ai/parties";
import { toldWithForm } from "../src/domain/ai/form-lines";
import { NET_SETTINGS, trainNets, type NetLesson } from "./party-nets";
import { findMentions, namesInText } from "../src/domain/ai/mentions";
import { toBase64 } from "../src/domain/ai/softmax";
import { splitSentences, tokenize } from "../src/domain/ai/text";
import { readStatements, type MarkedAct, type MarkedText } from "./statements";

const args = process.argv.slice(2);
const option = (name: string, otherwise: string) => (args.find((a) => a.startsWith(`--${name}=`)) ?? `=${otherwise}`).split("=").slice(1).join("=");
const files = args.filter((a) => !a.startsWith("--")), held = option("hold", "").split(",").filter(Boolean);
const L2 = Number(option("l2", "4")), EPOCHS = Number(option("epochs", "100")), SHOW = Number(option("show", "0"));
const texts = (files.length ? files : ["ai/data/statement-supervision.json"]).flatMap(readStatements).filter((t) => !held.includes(t.by));

// ---- matching the marks to what the reader finds ------------------------------------------------------------------

const FIRST = /^(?:나|저|제|내|제가|내가|우리|저희|본인|난|전|날|절)$/;
const plain = (name: string) => name.normalize("NFC").replace(/\s+/g, "").replace(/(?:님|씨)$/, "");
/** Whether two ways of writing someone may be one: 김 과장님 and 과장님, 같은 반 애들 and 애들. */
export function sameOne(a: string, b: string) {
  if (FIRST.test(a.trim()) || FIRST.test(b.trim())) return FIRST.test(a.trim()) && FIRST.test(b.trim());
  const x = plain(a), y = plain(b);
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 2 ? long.includes(short) : long.endsWith(short) || long.startsWith(short);
}
type Read = { by: string; text: string; sentences: Array<{ start: number; text: string } & Told>; marks: Array<{ act: MarkedAct; start: number; end: number; aside: boolean }>; asides: boolean };
function readText(t: MarkedText): Read {
  const sentences = splitSentences(t.text);
  const context = { knownNames: namesInText(sentences.map((s) => s.text)) };
  const placed = (acts: MarkedAct[], aside: boolean) => {
    let from = 0;
    return acts.map((act) => {
      const start = t.text.indexOf(act.say, from);
      if (start >= 0) from = start + act.say.length;
      return { act, start, end: start + act.say.length, aside };
    });
  };
  const marks = [...placed(t.acts, false), ...placed(t.asides ?? [], true)];
  let lately: "me" | "other" | null = null;
  return {
    by: t.by, text: t.text, marks, asides: !!t.asides,
    sentences: sentences.map((s) => {
      const tokens = tokenize(s.text);
      // As the app reads it: with whoever stands in a sentence of no act, and quoted words told (quoted-words.ts).
      const told = toldWithForm(s.text, tokens, findMentions(s.text, tokens, context), context, lately);
      lately = aboutAtLast(told) ?? lately;
      return { start: s.start, text: s.text, ...told };
    }),
  };
}
const spanOf = (tokens: ReturnType<typeof tokenize>, frame: Frame, start: number) => ({
  start: start + tokens[frame.nounAt ?? frame.predicate.first].start,
  end: start + tokens[frame.predicate.last].end,
});
/** The mark each frame of a text answers to, by how much they share. */
function align(read: Read) {
  const pairs: Array<{ s: number; f: number; m: number; shared: number }> = [];
  read.sentences.forEach((sentence, s) => sentence.frames.forEach((frame, f) => {
    // Where a text is marked without the acts inside other clauses, nothing is known of them.
    if (frame.aside && !read.asides) return;
    // 때렸다고 (엄마가 알려 줬어요): the mark on it all is of the telling.
    const ofTelling = !!frame.teller;
    const span = spanOf(sentence.tokens, frame, sentence.start);
    read.marks.forEach((mark, m) => {
      const shared = Math.min(span.end, mark.end) - Math.max(span.start, mark.start);
      if (mark.start >= 0 && shared > 0 && !(ofTelling && !mark.aside)) pairs.push({ s, f, m, shared: shared + (mark.aside === !!frame.aside ? 0.5 : 0) });
    });
  }));
  // The verb of the act stands at its end: a frame that ends with the mark is preferred to one that only touches it.
  pairs.sort((a, b) => b.shared - a.shared);
  const frames = new Map<string, number>(), taken = new Set<number>();
  for (const { s, f, m } of pairs) if (!frames.has(`${s}.${f}`) && !taken.has(m)) { frames.set(`${s}.${f}`, m); taken.add(m); }
  return { frames, missed: read.marks.map((_, m) => m).filter((m) => !taken.has(m) && !read.marks[m].aside), passed: read.marks.map((_, m) => m).filter((m) => !taken.has(m) && read.marks[m].aside) };
}
/** 누군가, 다들, 아무도: marked as someone unknown, whoever the sentence calls so. */
const inParticular = (text: string | null | undefined) => !!text && !NO_ONE_IN_PARTICULAR.test(text);
const answers = (choice: Choice, name: string | null) =>
  name === null ? choice.kind === "none" : name === "-" ? choice.kind === "thing" : name === "?" ? choice.kind === "unknown" : !!choice.person && (sameOne(choice.person.text, name) || (!!choice.here && sameOne(choice.here.text, name)));
function goldChoice(choices: Choice[], name: string | null) {
  if (name === "?") {
    const said = choices.findIndex((c) => !!c.here && !inParticular(c.here.text));
    if (said >= 0) return said;
  }
  const exact = choices.findIndex((c) => c.person && name && plain(c.person.text) === plain(name));
  return exact >= 0 ? exact : choices.findIndex((c) => answers(c, name));
}

// ---- learning ------------------------------------------------------------------------------------------------------

/** `before`: what each choice is worth already, on top of which the weights are learned. */
type Instance = { choices: number[][]; gold: number; before?: number[] };
type Within = { choices: Choice[]; facts: string[]; gold: number };
type Lessons = { whose: Record<NetPart, Within[]>; subject: Instance[]; other: Instance[]; direction: Instance[]; kind: Instance[]; telling: Instance[]; denied: Instance[]; nets: Record<NetPart, NetLesson[]>; lost: string[] };
const labelled = (labels: readonly string[], features: number[], gold: string): Instance => ({ choices: labels.map((l) => forLabel(l, features)), gold: labels.indexOf(gold) });
function lessonsOf(reads: Read[]): Lessons {
  const lessons: Lessons = { whose: { subject: [], other: [] }, subject: [], other: [], direction: [], kind: [], telling: [], denied: [], nets: { subject: [], other: [] }, lost: [] };
  for (const read of reads) {
    const { frames } = align(read);
    const discourse = freshDiscourse(read.sentences);
    read.sentences.forEach((sentence, s) => {
      takeNote(sentence, discourse);
      let before: Frame | null = null;
      sentence.frames.forEach((frame, f) => {
        const m = frames.get(`${s}.${f}`);
        discourse.ahead = aheadOf(read.sentences, s, f);
        const facts = factsOf(frame, sentence.tokens, discourse, before), among = around(read.sentences, s, f, discourse);
        if (!standsApart(frame)) before = frame;
        if (m === undefined) return void (standsApart(frame) || advance(discourse, frame, facts, ...(frame.aside ? asideParties(frame, discourse) : [discourse.subject, discourse.other] as const)));
        const { act } = read.marks[m];
        const about = tellingFeatures(frame, facts, sentence.tokens, sentence.frames.filter((other) => !other.aside).at(-1) ?? null);
        lessons.kind.push(labelled(ACT_KINDS, about, act.kind));
        lessons.telling.push(labelled(TELLINGS, about, act.as));
        lessons.denied.push({ choices: [about, []], gold: act.neg ? 0 : 1 });
        const subjects = subjectChoices(frame, facts, discourse);
        const subject = goldChoice(subjects, act.subj);
        if (subject < 0) {
          lessons.lost.push(`${act.subj} ← ${read.text}`);
          return void (standsApart(frame) || advance(discourse, frame, facts, null, null));
        }
        const learnFrom = (part: NetPart, choices: Choice[], facts: string[], gold: number) => {
          if (frame.aside === "whose") return void lessons.whose[part].push({ choices, facts, gold });
          if (frame.aside === "when") return;
          lessons[part].push({ choices: choices.map((c) => c.features), gold });
          lessons.nets[part].push({ facts: facts.map(hashOf), choices: choices.map((c) => c.states), gold });
        };
        learnFrom("subject", subjects, [...facts, ...among], subject);
        const others = otherChoices(frame, facts, discourse, subjects[subject]);
        const other = goldChoice(others, act.other);
        if (other >= 0) {
          learnFrom("other", others, [...factsWith(facts, subjects[subject], frame), ...among], other);
          if (act.dir && others[other].kind !== "none") {
            const features = directionFeatures(frame, facts, subjects[subject], others[other]);
            lessons.direction.push(labelled(DIRECTIONS, features, act.dir));
          }
        } else lessons.lost.push(`${act.other} (상대) ← ${read.text}`);
        if (!standsApart(frame)) advance(discourse, frame, facts, subjects[subject].person ? subjects[subject].key : null, other >= 0 && others[other].person ? others[other].key : null, harmTold(frame, act.kind, act.as, act.neg));
      });
    });
  }
  return lessons;
}
/** Maximum-likelihood weights of a choice among candidates, held back by L2, by full-batch gradient steps scaled per weight. */
function fit(instances: Instance[], l2: number): Map<number, number> {
  let count = 0, rows = 0;
  for (const { choices } of instances) for (const features of choices) { rows++; count += features.length; }
  // Every feature of every choice in one run of numbers: choice c holds data[starts[c]] … data[starts[c + 1]].
  const index = new Map<number, number>(), data = new Int32Array(count), starts = new Int32Array(rows + 1), firsts = new Int32Array(instances.length + 1), golds = new Int32Array(instances.length), known = new Float64Array(rows);
  let at = 0, row = 0;
  instances.forEach(({ choices, gold, before }, k) => {
    firsts[k] = row;
    golds[k] = row + gold;
    for (const [c, features] of choices.entries()) {
      known[row] = before?.[c] ?? 0;
      starts[row++] = at;
      for (const f of features) { let i = index.get(f >>> 8); if (i === undefined) index.set(f >>> 8, (i = index.size)); data[at++] = i; }
    }
  });
  starts[row] = at; firsts[instances.length] = row;
  const size = index.size, w = new Float64Array(size), m = new Float64Array(size), v = new Float64Array(size), g = new Float64Array(size), z = new Float64Array(rows);
  for (let epoch = 1; epoch <= EPOCHS; epoch++) {
    for (let k = 0; k < size; k++) g[k] = l2 * w[k];
    for (let k = 0; k < golds.length; k++) {
      let top = -Infinity, total = 0;
      for (let c = firsts[k]; c < firsts[k + 1]; c++) { let sum = known[c]; for (let i = starts[c]; i < starts[c + 1]; i++) sum += w[data[i]]; z[c] = sum; if (sum > top) top = sum; }
      for (let c = firsts[k]; c < firsts[k + 1]; c++) total += z[c] = Math.exp(z[c] - top);
      for (let c = firsts[k]; c < firsts[k + 1]; c++) { const d = z[c] / total - (c === golds[k] ? 1 : 0); if (d > 1e-6 || d < -1e-6) for (let i = starts[c]; i < starts[c + 1]; i++) g[data[i]] += d; }
    }
    const rate = 0.1 * Math.min(1, (EPOCHS - epoch + 1) / (EPOCHS / 2)), forward = 1 - 0.9 ** epoch, spread = 1 - 0.999 ** epoch;
    for (let k = 0; k < size; k++) {
      m[k] = 0.9 * m[k] + 0.1 * g[k];
      v[k] = 0.999 * v[k] + 0.001 * g[k] * g[k];
      w[k] -= (rate * (m[k] / forward)) / (Math.sqrt(v[k] / spread) + 1e-8);
    }
  }
  return new Map([...index].map(([feature, i]) => [feature, w[i]]));
}
/** --nets=0 leaves the networks out; --width, --units, --netepochs, --drop and --least try others. */
const NETS = { members: Number(option("nets", String(NET_SETTINGS.members))), width: Number(option("width", String(NET_SETTINGS.width))), units: Number(option("units", String(NET_SETTINGS.units))), epochs: Number(option("netepochs", String(NET_SETTINGS.epochs))), drop: Number(option("drop", String(NET_SETTINGS.drop))), least: Number(option("least", String(NET_SETTINGS.least))) };
/** Weights smaller than this are left out, which changes next to no reading and keeps the file small: of the choices among people, and among labels. */
const KEEP = Number(option("keep", "0.04")), KEEP_LABELS = Number(option("keepk", "0.1"));
/** A model as the app keeps it (StoredWeights in parties.ts). */
function stored(model: Map<number, number>, least: number): StoredWeights["subject"] {
  const kept = [...model].filter(([, w]) => Math.abs(w) >= least).sort((a, b) => a[0] - b[0]);
  const unit = Math.ceil((1e6 * kept.reduce((most, [, w]) => Math.max(most, Math.abs(w)), 0)) / 127) / 1e6 || 1;
  const steps: number[] = [];
  let last = 0;
  for (const [feature] of kept) {
    let step = feature - last;
    last = feature;
    for (; step > 127; step >>>= 7) steps.push((step & 127) | 128);
    steps.push(step);
  }
  return { unit, features: toBase64(Uint8Array.from(steps)), weights: toBase64(new Uint8Array(Int8Array.from(kept, ([, w]) => Math.round(w / unit)).buffer)) };
}
function learn(reads: Read[], l2 = L2): { model: StoredWeights; lessons: Lessons } {
  const lessons = lessonsOf(reads);
  const plain = Number(option("l2k", "0.5"));
  const part = (name: "subject" | "other" | "direction" | "kind" | "telling" | "denied", held: number) => stored(fit(lessons[name], held), held === plain ? KEEP_LABELS : KEEP);
  const model: StoredWeights = {
    subject: part("subject", l2), other: part("other", l2), direction: part("direction", l2), kind: part("kind", plain), telling: part("telling", plain), denied: part("denied", plain), ...(NETS.members ? { nets: { subject: trainNets(lessons.nets.subject, NETS), other: trainNets(lessons.nets.other, NETS) } } : {}),
  };
  // 저를 때린 사람: what those teach is learned on top of what the clauses of their own say, and changes the reading of none of these.
  const base = unpack(model), more = Number(option("l2w", "4"));
  const apart = (name: NetPart) => stored(fit(lessons.whose[name].map(({ choices, facts, gold }) => ({ choices: choices.map((c) => c.features), gold, before: scoresOf(base, name, choices, facts) })), more), KEEP);
  if (lessons.whose.subject.length) model.whose = { subject: apart("subject"), other: apart("other") };
  return { model, lessons };
}

// ---- scoring -------------------------------------------------------------------------------------------------------

type Tally = Record<string, number>;
const curve: Array<{ p: number; right: boolean; kind: string; both: boolean; stated: boolean }> = [];
/** The same for the likeliest pair of each clause (Act.edge), over every way the clause may be read. */
const edges: Array<{ p: number; right: boolean; stated: boolean }> = [];
const isSomeone = (name: string | null | undefined) => !!name && name !== "-" && name !== "?";
function edgeOf(from: string, to: string, dir: Direction | null) {
  return dir === "<" ? { from: to, to: from, both: false } : { from, to, both: dir === "=" };
}
function score(reads: Read[], model: ActWeights, tally: Tally, shown: string[]) {
  const add = (key: string, by = 1) => { tally[key] = (tally[key] ?? 0) + by; };
  for (const read of reads) {
    const { frames, missed, passed } = align(read);
    add("marks", read.marks.filter((m) => !m.aside).length); add("missed", missed.length);
    add("asides", read.marks.filter((m) => m.aside).length); add("asides.passed", passed.length);
    for (const m of passed) { const { act } = read.marks[m]; if (isSomeone(act.subj) && isSomeone(act.other)) add("asides.edges"); }
    const notes = missed.map((m) => `   놓친 술어 [${read.marks[m].act.say}]`);
    const people = new Set(read.sentences.flatMap((s) => s.frames.flatMap((f) => f.people.filter((p) => !p.speaker).map((p) => p.text))));
    const readings = readActs(read.sentences, model);
    for (const m of missed) { const { act } = read.marks[m]; if (act.as !== "if" && isSomeone(act.subj) && isSomeone(act.other)) { add("edges"); if (act.subjHere && act.otherHere) add("edges.said"); } }
    read.sentences.forEach((sentence, s) => {
      readings[s].forEach((act, f) => {
        const m = frames.get(`${s}.${f}`);
        const said = sentence.text.slice(sentence.tokens[act.frame.nounAt ?? act.predicate.first].start, sentence.tokens[act.predicate.last].end);
        const named = (party: Act["subject"]) => (party && !inParticular(party.text) ? "?" : party?.text);
        const from = act.thing ? "-" : named(act.subject) ?? "?", to = named(act.other) ?? null;
        if (act.edge && from !== "?" && to !== "?" && (m === undefined || read.marks[m].act.as !== "if")) {
          const wanted = m === undefined || !isSomeone(read.marks[m].act.subj) || !isSomeone(read.marks[m].act.other) ? null : edgeOf(read.marks[m].act.subj, read.marks[m].act.other!, read.marks[m].act.dir);
          const is = (party: { name: string; text: string }, name: string) => [party.name, party.text].some((n) => sameOne(name, n));
          const { from, to, both } = act.edge;
          const right = !!wanted && both === wanted.both && ((is(from, wanted.from) && is(to, wanted.to)) || (both && is(from, wanted.to) && is(to, wanted.from)));
          edges.push({ p: act.edge.sure, right, stated: from.here && to.here });
        }
        if (m === undefined) {
          if (act.frame.aside) { add("extra.aside"); if (isSomeone(from) && to) add("extra.aside.pairs"); return; }
          add("extra");
          if (isSomeone(from) && to) { curve.push({ p: act.sure.subject * act.sure.other, right: false, kind: "extra", both: false, stated: !!act.subject?.here && !!act.other?.here }); add("pairs"); notes.push(`   + 정답에 없는 술어 [${said}] ${from} ${act.dir} ${to}`); }
          return;
        }
        const gold = read.marks[m].act;
        add("kind"); add(`kind=${gold.kind}`); add(`kind~${act.kind.label}`); if (act.kind.label === gold.kind) { add("kind.right"); add(`kind+${gold.kind}`); } else add(`~K ${gold.kind} → ${act.kind.label}`);
        add(`as=${gold.as}`); add(`as~${act.telling.label}`); if (act.telling.label === gold.as) { add("as.right"); add(`as+${gold.as}`); } else add(`~A ${gold.as} → ${act.telling.label}`);
        if (gold.neg) add("neg="); if (act.denied.is) add("neg~"); if (gold.neg && act.denied.is) add("neg+");
        const names = (party: Act["subject"], text: string | null) => (party ? [party.name, party.text] : [text]).filter((n): n is string => !!n);
        const matches = (name: string | null, party: Act["subject"], text: string | null) => name === text || (isSomeone(name) && isSomeone(text) && names(party, text).some((n) => sameOne(name!, n)));
        const ok = matches(gold.subj, act.subject, from);
        const okOther = matches(gold.other, act.other, to);
        const kindOf = (name: string | null) => name === null ? "none" : name === "-" ? "thing" : name === "?" ? "unknown" : FIRST.test(name) ? "me" : "one";
        const known = (name: string | null) => !!name && [...people].some((p) => sameOne(p, name));
        if (!ok) add(`~S ${gold.subjHere ? "쓰임" : "생략"} ${kindOf(gold.subj)}${kindOf(gold.subj) === "one" && !known(gold.subj) ? "(후보에 없음)" : ""} → ${kindOf(from)}`);
        if (ok && !okOther) add(`~O ${gold.other ? (gold.otherHere ? "쓰임" : "생략") : ""} 주어 ${kindOf(from)}: ${kindOf(gold.other)}${kindOf(gold.other) === "one" && !known(gold.other) ? "(후보에 없음)" : ""} → ${kindOf(to)}`);
        if (ok) add(`=O 주어 ${kindOf(from)}: ${kindOf(gold.other)}`); add(`=S ${gold.subjHere ? "쓰임" : "생략"} ${kindOf(gold.subj)}`);
        const where = gold.subjHere ? "here" : "left";
        add(`subject.${where}`); if (ok) add(`subject.${where}.right`);
        if (gold.other) { const w = gold.otherHere ? "here" : "left"; add(`other.${w}`); if (okOther) add(`other.${w}.right`); } else { add("other.none"); if (okOther) add("other.none.right"); }
        if (gold.dir && okOther && ok) { add("dir"); if (gold.dir === act.dir) add("dir.right"); }
        const wanted = isSomeone(gold.subj) && isSomeone(gold.other) ? edgeOf(gold.subj, gold.other!, gold.dir) : null;
        const got = isSomeone(from) && to ? edgeOf(from, to, act.dir) : null;
        const crossed = matches(gold.subj, act.other, to) && matches(gold.other, act.subject, from);
        const agree = !!wanted && !!got && (gold.dir === act.dir ? ok && okOther : false || (gold.dir === "=" || act.dir === "=" ? (ok && okOther) || crossed : crossed));
        if (read.marks[m].aside) {
          if (wanted) { add("asides.edges"); if (agree) add("asides.edges.right"); }
          if (got) { add("asides.pairs"); if (agree) add("asides.pairs.right"); }
          if (!agree && (wanted || got)) notes.push(`   ✗ (안) [${said}] ${from}${act.subject?.here ? "" : "°"} ${act.dir ?? ""} ${to ?? "·"} — 정답 ${gold.subj}${gold.subjHere ? "" : "°"} ${gold.dir ?? ""} ${gold.other ?? "·"}`);
          return;
        }
        if (gold.as !== "if" && got) {
          const kind = agree ? "right" : !wanted ? (isSomeone(gold.subj) ? "none" : "thing") : !ok && !okOther ? "both" : !ok ? "subject" : !okOther ? "other" : "dir";
          curve.push({ p: act.sure.subject * act.sure.other, right: agree, kind, both: gold.subjHere && gold.otherHere, stated: !!act.subject?.here && !!act.other?.here });
        }
        if (gold.as !== "if") {
          if (wanted) { add("edges"); if (gold.subjHere && gold.otherHere) add("edges.said"); if (agree) { add("edges.right"); if (gold.subjHere && gold.otherHere) add("edges.said.right"); } }
          if (got) { add("pairs"); if (agree) add("pairs.right"); }
        }
        if (!ok || !okOther || (gold.dir && gold.dir !== act.dir)) notes.push(`   ✗ [${said}] ${from}${act.subject?.here ? "" : "°"} ${act.dir ?? ""} ${to ?? "·"} — 정답 ${gold.subj}${gold.subjHere ? "" : "°"} ${gold.dir ?? ""} ${gold.other ?? "·"}`);
      });
    });
    if (notes.length) shown.push(read.text + "\n" + notes.join("\n"));
  }
}
const percent = (tally: Tally, right: string, all: string) => `${tally[right] ?? 0}/${tally[all] ?? 0} (${((100 * (tally[right] ?? 0)) / Math.max(1, tally[all] ?? 0)).toFixed(1)}%)`;
function report(name: string, t: Tally) {
  const right = ["subject.here.right", "subject.left.right"].reduce((a, k) => a + (t[k] ?? 0), 0), all = ["subject.here", "subject.left"].reduce((a, k) => a + (t[k] ?? 0), 0);
  console.log(`${name}  술어 놓침 ${t.missed ?? 0}/${t.marks} · 더 읽음 ${t.extra ?? 0} | 주어 ${right}/${all} (${((100 * right) / Math.max(1, all)).toFixed(1)}%) 쓰임 ${percent(t, "subject.here.right", "subject.here")} 생략 ${percent(t, "subject.left.right", "subject.left")}`);
  console.log(`   상대 쓰임 ${percent(t, "other.here.right", "other.here")} 생략 ${percent(t, "other.left.right", "other.left")} 없음 ${percent(t, "other.none.right", "other.none")} | 방향 ${percent(t, "dir.right", "dir")}`);
  console.log(`   누가→누구 정밀도 ${percent(t, "pairs.right", "pairs")} 재현율 ${percent(t, "edges.right", "edges")} (둘 다 쓰임 ${percent(t, "edges.said.right", "edges.said")})`);
  if (t.asides) console.log(`   다른 말 안의 행위 ${t.asides} (못 찾음 ${t["asides.passed"] ?? 0}, 더 읽음 ${t["extra.aside"] ?? 0}): 누가→누구 정밀도 ${percent(t, "asides.pairs.right", "asides.pairs")} 재현율 ${percent(t, "asides.edges.right", "asides.edges")}`);
  tellings(t);
}
/** How well the sort of each act, the way it is told and its denial are read. */
function tellings(t: Tally) {
  const of = (mark: string, label: string) => `${label} ${percent(t, `${mark}+${label}`, `${mark}~${label}`)}/${percent(t, `${mark}+${label}`, `${mark}=${label}`)}`;
  console.log(`   종류 ${percent(t, "kind.right", "kind")} 정밀도/재현율: ${ACT_KINDS.map((k) => of("kind", k)).join(" · ")}`);
  console.log(`   말한 방식 ${percent(t, "as.right", "kind")}: ${TELLINGS.map((k) => of("as", k)).join(" · ")} | 부정 ${percent(t, "neg+", "neg~")}/${percent(t, "neg+", "neg=")}`);
}

const reads = texts.map(readText);
// --on=FILE: learned from the statements above, scored on those of another file, by writer.
const on = option("on", "");
if (on) {
  const { model } = learn(reads), others = readStatements(on).map(readText), total: Tally = {}, shown: string[] = [];
  if (option("save", "")) writeFileSync(option("save", ""), JSON.stringify(model) + "\n");
  for (const by of [...new Set(others.map((r) => r.by))]) {
    const tally: Tally = {};
    score(others.filter((r) => r.by === by), unpack(model), tally, shown);
    report(by, tally);
    for (const [key, value] of Object.entries(tally)) total[key] = (total[key] ?? 0) + value;
  }
  report("모두", total);
  if (SHOW) console.log(shown.slice(0, SHOW).join("\n"));
} else if (args.includes("--cv")) {
  // --part=1/4: a quarter of the writers, so that four processes may share the work (see cv.sh).
  const [part, parts] = option("part", "1/1").split("/").map(Number);
  // --of=W1,W2: only these writers are scored, learned from all the others.
  const of = option("of", "").split(",").filter(Boolean);
  // --folds=8: the writers in eight groups, each scored by what the other seven teach; without it, one writer at a time.
  const everyone = [...new Set(reads.map((r) => r.by))];
  const folds = Number(option("folds", String(everyone.length)));
  const groups = Array.from({ length: folds }, (_, f) => everyone.filter((_, k) => k % folds === f)).filter((_, f) => f % parts === part - 1);
  const total: Tally = {}, shown: string[] = [], each: Record<string, Tally> = {};
  for (const group of groups) {
    const scored = group.filter((w) => !of.length || of.includes(w));
    if (!scored.length) continue;
    const tally: Tally = {};
    const share = Number(option("share", "1"));
    let k = 0;
    // --models=FILE: what each fold learned is kept in FILE.<fold>.json, and read back where it is there already.
    const kept = option("models", "") && `${option("models", "")}.${everyone.indexOf(group[0])}.json`;
    const model: StoredWeights = kept && existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) : learn(reads.filter((r) => !group.includes(r.by)).filter(() => (k++ * 0.6180339887) % 1 < share)).model;
    if (kept) writeFileSync(kept, JSON.stringify(model));
    for (const by of args.includes("--by") ? scored : [null]) {
      const own: Tally = {};
      score(reads.filter((r) => (by ? r.by === by : scored.includes(r.by))), unpack(model), own, shown);
      report(by ?? scored.join(" "), own);
      if (by) each[by] = own;
      for (const [key, value] of Object.entries(own)) tally[key] = (tally[key] ?? 0) + value;
    }
    for (const [key, value] of Object.entries(tally)) total[key] = (total[key] ?? 0) + value;
  }
  if (parts > 1) {
    writeFileSync(option("out", "cv-part.json"), JSON.stringify({ total, curve, edges, shown, each }));
    process.exit(0);
  }
  report("모두", total);
  for (const mark of ["~S", "=S", "~O", "=O"]) console.log(Object.entries(total).filter(([k]) => k.startsWith(mark)).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join("\n"));
  const kinds: Tally = {};
  for (const c of curve) kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
  console.log(JSON.stringify(kinds));
  curve.sort((a, b) => b.p - a.p);
  let right = 0;
  const line: string[] = [];
  curve.forEach((c, k) => { right += Number(c.right); if ((k + 1) % 75 === 0) line.push(`${k + 1}: p≥${c.p.toFixed(2)} 정밀도 ${(100 * right / (k + 1)).toFixed(0)}% 재현율 ${(100 * right / total.edges).toFixed(0)}%`); });
  console.log(line.join("\n"));
  if (SHOW) console.log(shown.slice(0, SHOW).join("\n"));
} else {
  const { model, lessons } = learn(reads);
  writeFileSync(option("out", "src/domain/ai/models/acts.json"), JSON.stringify(model) + "\n");
  console.log(`글 ${texts.length} · 주어 ${lessons.subject.length} · 상대 ${lessons.other.length} · 방향 ${lessons.direction.length} · 후보에 없던 사람 ${lessons.lost.length}`);
  const { nets, whose, ...tables } = model, sizes = { ...tables, ...(whose ? { "안의 주어": whose.subject, "안의 상대": whose.other } : {}) };
  console.log(`가중치 ${Object.entries(sizes).map(([name, part]) => `${name} ${Math.floor((part.weights.length * 3) / 4)}`).join(" · ")}${nets ? ` | 신경망 ${Object.entries(nets).map(([name, net]) => `${name} ${net.members.length}×${Math.floor(((net.members[0].facts.length + net.members[0].weights.length) * 3) / 4)}`).join(" · ")}` : ""}`);
  if (SHOW) console.log(lessons.lost.slice(0, SHOW).join("\n"));
}
