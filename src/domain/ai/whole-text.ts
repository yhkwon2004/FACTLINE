/**
 * What an encoder that has read a whole text makes of who did each thing in it, and to whom.
 *
 * The act reader (parties.ts) weighs whoever may have done an act by the words of its clause and by what the clauses before it told. Who is
 * meant often shows only in what makes sense: 청년이 할머니께 막말을 했다. 봉사자가 할머니를 의자로 모셨다. 그 와중에 지팡이를 발로 밀어 버렸다. A small
 * encoder that has read much Korean, taught further on the marked statements (ai/whole_text), reads the text at once and
 * says how likely each person is, and that is weighed with the reader's own answer. It rules no one out and brings no one in. It is
 * optional: without it every text reads as it did.
 */
import type { Pieces } from "./wordpiece";

/** The weights that turn what the encoder makes of each piece of a word into how likely each person is; they come with the encoder. */
export type WholeTextHead = { width: number; inner: number; weights: Record<string, { shape: number[]; values: Float32Array }> };
/** A stretch of a text as the encoder has read it: what it makes of each piece, and where in the text the piece starts and ends. */
export type ReadStretch = { states: Float32Array; offsets: Int32Array };
export type WholeText = { text: string; head: WholeTextHead; stretches: ReadStretch[] };
/** What the encoder has made of texts, by the exact text. */
export type WholeTexts = ReadonlyMap<string, WholeText>;
/** What is asked of it: each clause by the words of its act, and each person by every place the text names them. */
export type Asked = { clauses: Array<{ id: string; start: number; end: number }>; people: ReadonlyMap<string, ReadonlyArray<readonly [number, number]>> };
export type Side = { people: Map<string, number>; fixed: number[]; here: number[] };
/** Of one clause: who is its subject, who its other, and what kind of act it tells of, each kind by the logarithm of its share. */
export type Opinion = { subject: Side; other: Side; kind: Record<string, number> };
export type Opinions = Map<string, Opinion>;

/** The encoder the app carries (public/whole-text): which one it is, so that a browser drops an older one, and how much there is to fetch. */
export const WHOLE_TEXT = { version: "1", bytes: 15_502_817, source: "monologg/koelectra-small-v3-discriminator", licence: "Apache-2.0" } as const;

/** Whoever is no person the text names, in the order the encoder was taught them. */
const FIXED = ["me", "thing", "unknown", "none", "office"] as const;
/** The kinds of act, in the order the encoder was taught them. */
const KINDS = ["violence", "threat", "payment", "work", "family", "communication", "other"] as const;
/** How much its answer counts against the reader's own, and how little it may ever leave to one of the choices. */
const WEIGHT = 0.75, LEAST = 0.02;
/** How many pieces before and after an act go with it. */
const BEFORE = 12, AFTER = 4;
/** How many pieces are read at once, and how many of them were read in the stretch before. */
export const STRETCH = 510, SHARED = 255;

/** The stretches a long text is read in, by the pieces they begin and end with (the marks that open and close it left out). */
export function stretchesOf(pieces: number, most = STRETCH, shared = SHARED): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let from = 0; ; from += most - shared) {
    out.push([from, Math.min(pieces, from + most)]);
    if (from + most >= pieces) return out;
  }
}
/** What to feed the encoder for each stretch: its pieces between the marks that open and close a text. */
export function stretchesToRead({ ids, offsets }: Pieces): Pieces[] {
  const inside = ids.length - 2;
  return stretchesOf(inside).map(([from, to]) => ({
    ids: Int32Array.from([ids[0], ...ids.subarray(from + 1, to + 1), ids[ids.length - 1]]),
    offsets: Int32Array.from([0, 0, ...offsets.subarray(2 * (from + 1), 2 * (to + 1)), 0, 0]),
  }));
}

/** The head as it is kept: whole numbers of sixteen bits, and what to multiply them by. */
export type StoredHead = { width: number; inner: number; weights: Record<string, { shape: number[]; scale: number; data: string }> };
export function readHead(stored: StoredHead): WholeTextHead {
  const weights: WholeTextHead["weights"] = {};
  for (const [name, { shape, scale, data }] of Object.entries(stored.weights)) {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    weights[name] = { shape, values: Float32Array.from(new Int16Array(bytes.buffer), (v) => v * scale) };
  }
  return { width: stored.width, inner: stored.inner, weights };
}

const addLogs = (a: number, b: number) => Math.max(a, b) + Math.log1p(Math.exp(-Math.abs(a - b)));
/** How far before an act a person is named, or after it, in the steps the encoder was taught. */
function farness(pieces: number): number {
  if (pieces >= -1) return pieces <= 2 ? 0 : pieces <= 6 ? 1 : pieces <= 12 ? 2 : pieces <= 24 ? 3 : pieces <= 48 ? 4 : pieces <= 96 ? 5 : 6;
  return 8 + Math.min(5, Math.floor(Math.log2(-pieces)));
}
const gelu = (x: number) => 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x * x * x)));

/** What the encoder makes of each clause: how likely each person of the text is its subject, and its other. */
export function opinionsOf({ head, stretches }: Pick<WholeText, "head" | "stretches">, asked: Asked): Opinions {
  const { width, inner, weights } = head, out: Opinions = new Map();
  /** The first piece of a stretch of the text and the one after its last, or null where this stretch does not have it. */
  const piecesOf = (offsets: Int32Array, start: number, end: number): [number, number] | null => {
    let first = -1, last = -1;
    for (let k = 0; 2 * k < offsets.length; k++) if (offsets[2 * k + 1] > start && offsets[2 * k] < end && offsets[2 * k + 1] > offsets[2 * k]) { if (first < 0) first = k; last = k; }
    return first < 0 ? null : [first, last + 1];
  };
  /** Of the rows from one to another of W, what x makes of them: x · W[from…]. */
  const times = (x: Float32Array, name: string, from: number, y: Float32Array) => {
    const { shape: [, columns], values } = weights[name];
    for (let i = 0, row = from * columns; i < x.length; i++, row += columns) { const v = x[i]; for (let j = 0; j < columns; j++) y[j] += v * values[row + j]; }
    return y;
  };
  const dense = (x: Float32Array, name: string) => times(x, `${name}.0`, 0, Float32Array.from(weights[`${name}.1`].values)).map(Math.tanh);
  const mean = (states: Float32Array, from: number, to: number, into: Float32Array, at: number) => {
    for (let k = from; k < to; k++) for (let d = 0; d < width; d++) into[at + d] += states[k * width + d];
    for (let d = 0; d < width; d++) into[at + d] /= to - from;
  };
  // Each clause is judged in the stretch that has most of what was told before it, and something of what comes after.
  const judged = stretches.map((): Array<{ id: string; first: number; last: number }> => []);
  for (const { id, start, end } of asked.clauses) {
    let best = -1, room = -1, place: [number, number] | null = null;
    stretches.forEach(({ offsets }, k) => {
      const at = piecesOf(offsets, start, end);
      if (!at) return;
      const here = Math.min(k ? at[0] : Infinity, k < stretches.length - 1 ? 4 * (offsets.length / 2 - at[1]) : Infinity);
      if (here > room) { best = k; room = here; place = at; }
    });
    if (place) judged[best].push({ id, first: place[0], last: place[1] });
  }
  stretches.forEach(({ states, offsets }, k) => {
    if (!judged[k].length) return;
    const pieces = offsets.length / 2;
    /** Every place someone is named here: what the act has to be set against, once for the subject and once for the other. */
    const named = [...asked.people].flatMap(([key, places]) => places.flatMap(([start, end]) => {
      const at = piecesOf(offsets, start, end);
      if (!at) return [];
      const x = new Float32Array(width);
      mean(states, at[0], at[1], x, 0);
      const set = (part: "S" | "O") => { const who = dense(x, `${part}.c`); return { who, mixed: times(who, `${part}.out.0`, inner, new Float32Array(inner)) }; };
      return [{ key, first: at[0], S: set("S"), O: set("O") }];
    }));
    for (const { id, first, last } of judged[k]) {
      const x = new Float32Array(2 * width);
      mean(states, first, last, x, 0);
      mean(states, Math.max(0, first - BEFORE), Math.min(pieces, last + AFTER), x, width);
      const side = (part: "S" | "O"): Side => {
        const act = dense(x, `${part}.f`), fixed = times(x, `${part}.fb`, 0, new Float32Array(FIXED.length)), fix = weights[`${part}.fix`].values;
        for (let f = 0; f < FIXED.length; f++) for (let d = 0; d < inner; d++) fixed[f] += act[d] * fix[f * inner + d];
        const ofAct = times(act, `${part}.out.0`, 0, Float32Array.from(weights[`${part}.out.1`].values)), v = weights[`${part}.v`].values, far = weights[`${part}.dist`].values, both = new Float32Array(inner), people = new Map<string, number>();
        for (const one of named) {
          const { who, mixed } = one[part], y = new Float32Array(inner);
          let score = 0;
          for (let d = 0; d < inner; d++) { both[d] = act[d] * who[d]; score += both[d]; y[d] = ofAct[d] + mixed[d]; }
          score = (score / Math.sqrt(inner)) * 4 + far[farness(first - one.first)];
          times(both, `${part}.out.0`, 2 * inner, y);
          for (let d = 0; d < inner; d++) score += gelu(y[d]) * v[d];
          const before = people.get(one.key);
          people.set(one.key, before === undefined ? score : addLogs(before, score));
        }
        return { people, fixed: [...fixed], here: [...weights[`${part}.here`].values] };
      };
      const kinds = times(x, "K.0", 0, Float32Array.from(weights["K.1"].values)), top = Math.max(...kinds), total = Math.log(kinds.reduce((sum, v) => sum + Math.exp(v - top), 0));
      out.set(id, { subject: side("S"), other: side("O"), kind: Object.fromEntries(KINDS.map((kind, i) => [kind, kinds[i] - top - total])) });
    }
  });
  return out;
}

/** What the encoder takes for a name of someone's own (구본해, 규민), where it stands in the text, and how sure it is of it. */
export type NameSeen = { start: number; end: number; sure: number };
/** How sure the encoder has to be that a name begins. */
const NAME_SURE = 0.9;
/** The names of a text by the encoder: a piece it takes for the start of one, with those that go on from it. */
export function namesSeen({ head, stretches }: Pick<WholeText, "head" | "stretches">, least = NAME_SURE): NameSeen[] {
  const { width, weights } = head, rows = weights["N.0"]?.values, more = weights["N.1"]?.values, found = new Map<number, NameSeen & { room: number }>();
  if (!rows) return [];
  stretches.forEach(({ states, offsets }, s) => {
    const pieces = offsets.length / 2;
    /** The shares of no name, the start of one and what goes on from it. */
    const shares = (k: number) => {
      const y = [0, 1, 2].map((c) => { let sum = more[c]; for (let d = 0; d < width; d++) sum += states[k * width + d] * rows[d * 3 + c]; return sum; }), top = Math.max(...y), all = y.reduce((sum, v) => sum + Math.exp(v - top), 0);
      return y.map((v) => Math.exp(v - top) / all);
    };
    for (let k = 1; k < pieces - 1; k++) {
      const [, begins] = shares(k);
      if (begins < least) continue;
      let last = k;
      while (last + 1 < pieces - 1 && offsets[2 * last + 2] === offsets[2 * last + 1] && shares(last + 1)[2] > 0.5) last++;
      // In a text read in stretches a name is taken from the one that has more around it.
      const start = offsets[2 * k], end = offsets[2 * last + 1], room = Math.min(s ? k : Infinity, s < stretches.length - 1 ? pieces - last : Infinity), before = found.get(start);
      if (!before || before.room < room) found.set(start, { start, end, sure: begins, room });
      k = last;
    }
  });
  return [...found.values()].sort((a, b) => a.start - b.start).map(({ start, end, sure }) => ({ start, end, sure }));
}
/** The shares of some choices by their scores, and by how likely the encoder takes each to be, weighed together as logarithms. */
function weighed(scores: number[], opinions: number[]): number[] {
  const most = Math.max(...scores), all = scores.reduce((sum, s) => sum + Math.exp(s - most), 0);
  return scores.map((s, k) => (s === -Infinity ? s : Math.log(Math.max(Math.exp(s - most) / all, 1e-12)) + WEIGHT * Math.log((1 - LEAST) * opinions[k] + LEAST / scores.length)));
}
/** The scores of the choices of a clause with the encoder's opinion of each weighed in. */
export function weighedWith(scores: number[], choices: ReadonlyArray<{ key: string; kind: string; here?: unknown }>, side: Side | undefined): number[] {
  if (!side || choices.length < 2) return scores;
  const said = choices.map(({ key, kind, here }) => {
    const named = side.people.get(key), known = side.fixed[Math.max(0, FIXED.indexOf(kind as (typeof FIXED)[number]))];
    // Whoever writes may be named nowhere, and whoever else the text names may be too far off to have been read along.
    return (kind === "me" ? (named === undefined ? known : addLogs(known, named)) : kind === "person" || kind === "office" ? named ?? side.fixed[4] : known) + side.here[here ? 1 : 0];
  });
  const top = Math.max(...said), total = said.reduce((sum, o) => sum + Math.exp(o - top), 0);
  return weighed(scores, said.map((o) => Math.exp(o - top) / total));
}
/**
 * The scores of the kinds of act a clause may tell of, with the encoder's opinion weighed in. A kind that was ruled out stays so, and what the
 * reader takes for no harm is made none by it: it knows the words (낮잠을 때렸다), and the encoder what came of it.
 */
export function kindsWith(scores: number[], kinds: readonly string[], opinion: Opinion | undefined): number[] {
  if (!opinion) return scores;
  const both = weighed(scores, kinds.map((kind) => Math.exp(opinion.kind[kind]))), harm = (of: number[]) => { const top = Math.max(...of), share = (k: number) => Math.exp(of[k] - top); return kinds.reduce((sum, kind, k) => sum + (/^(?:violence|threat)$/.test(kind) ? share(k) : 0), 0) / of.reduce((sum, _, k) => sum + share(k), 0); };
  return harm(scores) < 0.5 && harm(both) >= 0.5 ? scores : both;
}
