/**
 * Trains the small networks of src/domain/ai/party-net.ts: which candidate a clause is of, from the facts of the clause
 * and how each candidate stands. Plain arithmetic on one thread, the same from run to run: the beginnings, the order of
 * the lessons and what is left out of each come from a counter, not from chance.
 */
import { NET_PARTS, partSizes, type NetParts, type StoredNet } from "../src/domain/ai/party-net";

/** One choice to learn from: the hashes of what the clause says and of how each candidate stands, and the right one. */
export type NetLesson = { facts: number[]; choices: number[][]; gold: number };
export type NetSettings = { width: number; units: number; members: number; epochs: number; drop: number; least: number };
export const NET_SETTINGS: NetSettings = { width: 8, units: 32, members: 3, epochs: 5, drop: 0.3, least: 5 };
const BATCH = 48, RATE = 0.003, DECAY = 0.01;

/** Numbers between 0 and 1 that follow from a seed (mulberry32). */
function numbersFrom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, normal: () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()) };
}
/** The hashes seen at least so often, in rising order, each with its row. */
function rowsOf(lists: Iterable<number[]>, least: number) {
  const seen = new Map<number, number>();
  for (const list of lists) for (const f of list) seen.set(f >>> 8, (seen.get(f >>> 8) ?? 0) + 1);
  return new Map([...seen].filter(([, n]) => n >= least).map(([f]) => f).sort((a, b) => a - b).map((f, row) => [f, row]));
}
export const toSteps = (sorted: number[]) => {
  const steps: number[] = [];
  let last = 0;
  for (const f of sorted) {
    let step = f - last;
    last = f;
    for (; step > 127; step >>>= 7) steps.push((step & 127) | 128);
    steps.push(step);
  }
  return Buffer.from(steps).toString("base64");
};

type Rows = { facts: Int32Array; choices: Int32Array[]; gold: number };
function train(lessons: Rows[], facts: number, states: number, seed: number, { width: d, units: h, epochs, drop }: NetSettings): NetParts {
  const { next, normal } = numbersFrom(seed), sizes = partSizes(d, h, facts, states);
  const make = () => Object.fromEntries(NET_PARTS.map((name) => [name, new Float32Array(sizes[name])])) as NetParts;
  const w = make(), g = make(), first = make(), second = make();
  const spread: Partial<Record<keyof NetParts, number>> = { facts: 0.1, states: 0.1, fromFacts: 1 / Math.sqrt(d), fromStates: 1 / Math.sqrt(d), fromBoth: 1 / Math.sqrt(d), out: 1 / Math.sqrt(h) };
  for (const name of NET_PARTS) if (spread[name]) for (let k = 0; k < w[name].length; k++) w[name][k] = normal() * spread[name]!;
  const order = lessons.map((_, k) => k), steps = Math.ceil(lessons.length / BATCH) * epochs, kept = 1 / (1 - drop);
  const most = lessons.reduce((n, l) => Math.max(n, l.choices.length), 0);
  const f = new Float32Array(d), df = new Float32Array(d), s = new Float32Array(most * d), units = new Float32Array(most * h), scores = new Float64Array(most), ds = new Float32Array(d);
  let step = 0;
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(next() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
    for (let from = 0; from < order.length; from += BATCH) {
      const batch = order.slice(from, from + BATCH);
      for (const name of NET_PARTS) g[name].fill(0);
      for (const index of batch) {
        const lesson = lessons[index], said = lesson.facts.filter(() => next() >= drop), count = lesson.choices.length;
        f.fill(0); df.fill(0); s.fill(0, 0, count * d);
        for (const row of said) for (let k = 0; k < d; k++) f[k] += w.facts[row * d + k] * kept;
        let top = -Infinity, total = 0;
        for (let c = 0; c < count; c++) {
          let score = 0;
          const at = c * d;
          for (const row of lesson.choices[c]) { score += w.own[row]; for (let k = 0; k < d; k++) s[at + k] += w.states[row * d + k]; }
          for (let u = 0; u < h; u++) {
            let unit = 0;
            // A unit left out of this lesson weighs nothing in it.
            if (next() >= drop) {
              unit = w.bias[u];
              for (let k = 0; k < d; k++) unit += f[k] * w.fromFacts[k * h + u] + s[at + k] * w.fromStates[k * h + u] + f[k] * s[at + k] * w.fromBoth[k * h + u];
            }
            units[c * h + u] = unit > 0 ? unit * kept : 0;
            score += units[c * h + u] * w.out[u];
          }
          scores[c] = score;
          if (score > top) top = score;
        }
        for (let c = 0; c < count; c++) total += scores[c] = Math.exp(scores[c] - top);
        for (let c = 0; c < count; c++) {
          const off = (scores[c] / total - (c === lesson.gold ? 1 : 0)) / batch.length, at = c * d;
          if (Math.abs(off) < 1e-9) continue;
          ds.fill(0);
          for (let u = 0; u < h; u++) {
            if (!units[c * h + u]) continue;
            g.out[u] += off * units[c * h + u];
            const du = off * w.out[u] * kept;
            g.bias[u] += du;
            for (let k = 0; k < d; k++) {
              const fk = f[k], sk = s[at + k], wf = k * h + u;
              g.fromFacts[wf] += du * fk; g.fromStates[wf] += du * sk; g.fromBoth[wf] += du * fk * sk;
              df[k] += du * (w.fromFacts[wf] + sk * w.fromBoth[wf]);
              ds[k] += du * (w.fromStates[wf] + fk * w.fromBoth[wf]);
            }
          }
          for (const row of lesson.choices[c]) { g.own[row] += off; for (let k = 0; k < d; k++) g.states[row * d + k] += ds[k]; }
        }
        for (const row of said) for (let k = 0; k < d; k++) g.facts[row * d + k] += df[k] * kept;
      }
      step++;
      const rate = RATE * Math.min(1, (steps - step + 1) / (steps / 2)), a = 1 - 0.9 ** step, b = 1 - 0.999 ** step;
      for (const name of NET_PARTS) {
        const at = w[name], gs = g[name], m = first[name], v = second[name], held = name === "bias" || name === "own" ? 1 : 1 - rate * DECAY;
        for (let k = 0; k < at.length; k++) {
          m[k] = 0.9 * m[k] + 0.1 * gs[k];
          v[k] = 0.999 * v[k] + 0.001 * gs[k] * gs[k];
          at[k] = (at[k] - (rate * (m[k] / a)) / (Math.sqrt(v[k] / b) + 1e-8)) * held;
        }
      }
    }
  }
  return w;
}
/** A part in whole numbers of its unit, from -most to most; with few steps to write them in, the largest one in two hundred are cut to the most. */
function whole(numbers: Float32Array, most: number) {
  const sizes = Float32Array.from(numbers, Math.abs).sort(), top = sizes[most < 127 ? Math.floor(sizes.length * 0.995) : sizes.length - 1];
  const unit = Math.ceil((1e6 * top) / most) / 1e6 || 1;
  return { unit, weights: Int8Array.from(numbers, (w) => Math.max(-most, Math.min(most, Math.round(w / unit)))) };
}
/** Numbers from -7 to 7, two to a byte. */
const inPairs = (numbers: Int8Array) => Uint8Array.from({ length: Math.ceil(numbers.length / 2) }, (_, k) => ((numbers[2 * k] + 8) << 4) | ((numbers[2 * k + 1] ?? 0) + 8));
export function trainNets(lessons: NetLesson[], settings: NetSettings = NET_SETTINGS): StoredNet {
  const facts = rowsOf(lessons.map((l) => l.facts), settings.least), states = rowsOf(lessons.flatMap((l) => l.choices), settings.least);
  const rows = (list: number[], table: Map<number, number>) => Int32Array.from(list.flatMap((f) => table.get(f >>> 8) ?? []));
  const seen: Rows[] = lessons.map((l) => ({ facts: rows(l.facts, facts), choices: l.choices.map((c) => rows(c, states)), gold: l.gold }));
  return {
    width: settings.width, units: settings.units, facts: toSteps([...facts.keys()]), states: toSteps([...states.keys()]),
    members: Array.from({ length: settings.members }, (_, seed) => {
      const parts = train(seen, facts.size, states.size, seed + 1, settings), stored = NET_PARTS.map((name) => whole(parts[name], name === "facts" ? 7 : 127));
      return { unit: stored.map((p) => p.unit), facts: Buffer.from(inPairs(stored[0].weights)).toString("base64"), weights: Buffer.concat(stored.slice(1).map((p) => Buffer.from(p.weights.buffer))).toString("base64") };
    }),
  };
}
