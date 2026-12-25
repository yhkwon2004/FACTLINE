/**
 * Small networks that weigh, beside the tables of parties.ts, who an act is of and whom it is done to.
 *
 * A table weighs each fact of a clause for a candidate by itself. A network turns the facts of the clause and the
 * states of the candidate into two short rows of numbers and weighs those together, so that what tells little alone (a
 * verb that seldom names its subject, a condition before it, who acted two clauses ago) tells more side by side. A few
 * are trained alike from different beginnings (scripts/train-acts.ts), and what they say is averaged: each is wrong in
 * its own way. They run on the device in plain arithmetic, a few hundred steps for each candidate.
 */
import { fromBase64 } from "./softmax";

/** The parts of a network, in the order they are stored in: how a fact and a state are written as numbers, how those lead to the units between, and what each unit and each state is worth. */
export type NetParts = { facts: Float32Array; states: Float32Array; fromFacts: Float32Array; fromStates: Float32Array; fromBoth: Float32Array; bias: Float32Array; out: Float32Array; own: Float32Array };
export const NET_PARTS = ["facts", "states", "fromFacts", "fromStates", "fromBoth", "bias", "out", "own"] as const;
export type Net = {
  /** How many numbers a fact or a state is written as, and how many units weigh them. */
  width: number; units: number;
  /** The row of each fact and each state the training saw often enough, by the first 24 bits of its hash. */
  facts: Map<number, number>; states: Map<number, number>;
  members: NetParts[];
};
export const partSizes = (width: number, units: number, facts: number, states: number): Record<(typeof NET_PARTS)[number], number> => ({
  facts: facts * width, states: states * width, fromFacts: width * units, fromStates: width * units, fromBoth: width * units, bias: units, out: units, own: states,
});

/** What the networks make of each candidate, on average: `facts` are hashes of what the clause says, and each candidate the hashes of how it stands. */
export function netScores(net: Net, facts: number[], candidates: number[][]): number[] {
  const { width, units } = net, scores = candidates.map(() => 0);
  const said = facts.flatMap((f) => net.facts.get(f >>> 8) ?? []), stands = candidates.map((states) => states.flatMap((s) => net.states.get(s >>> 8) ?? []));
  const f = new Float32Array(width), s = new Float32Array(width);
  for (const part of net.members) {
    f.fill(0);
    for (const row of said) for (let k = 0; k < width; k++) f[k] += part.facts[row * width + k];
    stands.forEach((rows, c) => {
      s.fill(0);
      let score = 0;
      for (const row of rows) { score += part.own[row]; for (let k = 0; k < width; k++) s[k] += part.states[row * width + k]; }
      for (let u = 0; u < units; u++) {
        let unit = part.bias[u];
        for (let k = 0; k < width; k++) unit += f[k] * part.fromFacts[k * units + u] + s[k] * part.fromStates[k * units + u] + f[k] * s[k] * part.fromBoth[k * units + u];
        if (unit > 0) score += unit * part.out[u];
      }
      scores[c] += score / net.members.length;
    });
  }
  return scores;
}

/**
 * A network as it is stored: the hashes of its facts and states in rising order, as steps (see StoredWeights); the rows
 * of the facts, which are most of it, in whole numbers from -7 to 7 of a unit, two to a byte; and the parts after them in
 * whole numbers from -127 to 127 of a unit each.
 */
export type StoredNet = { width: number; units: number; facts: string; states: string; members: Array<{ unit: number[]; facts: string; weights: string }> };
/** The numbers written as steps, seven bits a byte, the lowest first, the eighth set while more follow. */
export function fromSteps(stored: string): number[] {
  const out: number[] = [];
  let at = 0, step = 0, shift = 0;
  for (const byte of fromBase64(stored)) {
    step |= (byte & 127) << shift;
    if (byte & 128) { shift += 7; continue; }
    out.push((at += step));
    step = shift = 0;
  }
  return out;
}
export function unpackNet(stored: StoredNet): Net {
  const { width, units } = stored, facts = fromSteps(stored.facts), states = fromSteps(stored.states), sizes = partSizes(width, units, facts.length, states.length);
  return {
    width, units, facts: new Map(facts.map((f, row) => [f, row])), states: new Map(states.map((s, row) => [s, row])),
    members: stored.members.map((member) => {
      const pairs = fromBase64(member.facts), worth = new Int8Array(fromBase64(member.weights).buffer);
      let from = 0;
      return Object.fromEntries(NET_PARTS.map((name, k) => [name, name === "facts"
        ? Float32Array.from({ length: sizes.facts }, (_, at) => (((pairs[at >> 1] >> (at & 1 ? 0 : 4)) & 15) - 8) * member.unit[k])
        : Float32Array.from(worth.subarray(from, (from += sizes[name])), (w) => w * member.unit[k])])) as NetParts;
    }),
  };
}
