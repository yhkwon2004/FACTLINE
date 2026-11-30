/**
 * Words the assistant's replies with the language model in this folder.
 *
 * The model was trained from scratch on the sentences in utterances.ts and
 * writes one character at a time, conditioned on a dialogue act. Three things
 * keep what it writes safe to show:
 *   1. Decoding is constrained so every four-token window also occurs in the
 *      corpus of that act: the model chooses how sentences continue, but each
 *      local step is one a person wrote.
 *   2. The finished sentence must contain each required slot exactly once and
 *      have the shape of its act (a question asks once, a statement does not).
 *   3. If no sample passes, an authored sentence is used as written.
 * Names, amounts and dates never come from the model: slots are filled
 * afterwards with text copied from the record.
 */
import { fromBase64, mulberry32 } from "../softmax";
import { createDecoder, parameterShapes, type Parameters, type TransformerConfig } from "./transformer";
import { ACTS, SLOTS, UTTERANCES, requiredSlots, type Act, type Slot } from "./utterances";
import weights from "../models/generator.json";

export const GUARD_ORDER = 4;
const EOS = "<EOS>";

export type SerializedGenerator = {
  config: TransformerConfig;
  acts: string[];
  characters: string;
  corpusHash: string;
  tensors: Record<string, { scale: number; data: string }>;
};

/** FNV-1a over the corpus, so stale weights are never used with changed sentences. */
export function corpusHash() {
  let hash = 0x811c9dc5;
  const text = JSON.stringify(UTTERANCES);
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function corpusCharacters() {
  const characters = new Set<string>();
  for (const act of ACTS)
    for (const sentence of UTTERANCES[act]) {
      let text: string = sentence;
      for (const slot of SLOTS) text = text.split(slot).join("");
      for (const char of text) characters.add(char);
    }
  return [...characters].sort().join("");
}

export type Vocabulary = {
  size: number;
  act: (act: Act) => number;
  eos: number;
  slotIds: Map<Slot, number>;
  encode: (act: Act, sentence: string) => number[];
  decode: (tokens: number[]) => string;
};

export function createVocabulary(characters: string, acts: readonly string[] = ACTS): Vocabulary {
  const symbols = [...acts.map((a) => `<${a}>`), ...SLOTS, EOS, ...characters];
  const ids = new Map(symbols.map((symbol, index) => [symbol, index]));
  const eos = ids.get(EOS)!;
  const slotIds = new Map(SLOTS.map((slot) => [slot, ids.get(slot)!]));
  return {
    size: symbols.length,
    eos,
    slotIds,
    act: (act) => ids.get(`<${act}>`)!,
    encode(act, sentence) {
      const out = [ids.get(`<${act}>`)!];
      for (let i = 0; i < sentence.length; ) {
        const slot = SLOTS.find((s) => sentence.startsWith(s, i));
        const symbol = slot ?? sentence[i];
        const id = ids.get(symbol);
        if (id === undefined) throw new Error(`character outside the vocabulary: ${symbol}`);
        out.push(id);
        i += symbol.length;
      }
      out.push(eos);
      return out;
    },
    decode: (tokens) => tokens.map((t) => symbols[t]).join(""),
  };
}

/** Every window of GUARD_ORDER tokens that occurs in the corpus of one act. */
export function guardFor(vocabulary: Vocabulary, act: Act, order = GUARD_ORDER) {
  const windows = new Set<string>();
  for (const sentence of UTTERANCES[act]) {
    const tokens = vocabulary.encode(act, sentence);
    for (let i = 0; i + order <= tokens.length; i++) windows.add(tokens.slice(i, i + order).join(","));
    // Short prefixes, so the first tokens after the act are constrained too.
    for (let n = 2; n < order; n++) windows.add(tokens.slice(0, n).join(","));
  }
  return windows;
}

/** A sentence cut where a person would pause: after a comma or at the end of a sentence. */
export const clausesOf = (sentence: string) => sentence.split(/(?<=[.?!,])\s+/).filter(Boolean);

const grammars = new Map<Act, Map<number, Array<Set<string>>>>();
/**
 * What may stand at each position of an act's reply, read off the authored
 * sentences: for replies of n clauses, the clauses a person wrote at position
 * i. A generated reply has to fit this, so every clause is one a person wrote
 * and each still does its job: the warning stays where the warning goes.
 */
function grammarFor(act: Act) {
  let grammar = grammars.get(act);
  if (!grammar) {
    grammar = new Map();
    for (const sentence of UTTERANCES[act]) {
      const clauses = clausesOf(sentence);
      let positions = grammar.get(clauses.length);
      if (!positions) grammar.set(clauses.length, (positions = clauses.map(() => new Set<string>())));
      clauses.forEach((clause, i) => positions![i].add(clause));
    }
    grammars.set(act, grammar);
  }
  return grammar;
}

/** Does a finished sentence have the shape its act requires? */
export function wellFormed(act: Act, sentence: string) {
  const clauses = clausesOf(sentence);
  const positions = grammarFor(act).get(clauses.length);
  if (!positions || !clauses.every((clause, i) => positions[i].has(clause))) return false;
  const required = requiredSlots(act);
  for (const slot of SLOTS) {
    const count = sentence.split(slot).length - 1;
    if (count !== (required.includes(slot) ? 1 : 0)) return false;
  }
  const authored = UTTERANCES[act] as readonly string[];
  const longest = Math.max(...authored.map((s) => s.length));
  if (sentence.length < 6 || sentence.length > longest + 12) return false;
  const questions = sentence.split("?").length - 1;
  const asks = authored.every((s) => s.includes("?"));
  if (asks ? questions !== 1 : questions > 0 && !authored.some((s) => s.includes("?"))) return false;
  // At most as many sentences as the longest authored variant: no run-ons from looping.
  const count = (text: string) => text.split(/[.?!]\s/).length;
  if (count(sentence) > Math.max(...authored.map(count))) return false;
  // The same clause twice is a loop through shared wording.
  return new Set(clauses).size === clauses.length;
}

export function loadParameters(model: SerializedGenerator): Parameters {
  const parameters: Parameters = {};
  for (const [name, size] of parameterShapes(model.config)) {
    const tensor = model.tensors[name];
    if (!tensor) throw new Error("missing tensor " + name);
    const bytes = fromBase64(tensor.data);
    if (bytes.length !== size) throw new Error("wrong tensor size " + name);
    const values = new Float64Array(size);
    for (let i = 0; i < size; i++) values[i] = ((bytes[i] << 24) >> 24) * tensor.scale;
    parameters[name] = values;
  }
  return parameters;
}

export type Generator = {
  /** One sentence for an act, with slots still in place; null when no sample passed. */
  sample: (act: Act, random: () => number, attempts?: number) => string | null;
};

export function createGenerator(model: SerializedGenerator, temperature = 0.9, order = GUARD_ORDER, margin = 3.5): Generator | null {
  // Weights trained on a different corpus would be asked for sentences they never saw.
  if (model.corpusHash !== corpusHash() || model.acts.join() !== ACTS.join()) return null;
  const vocabulary = createVocabulary(model.characters, model.acts);
  const parameters = loadParameters(model);
  const guards = new Map<Act, Set<string>>();
  return {
    sample(act, random, attempts = 4) {
      let guard = guards.get(act);
      if (!guard) guards.set(act, (guard = guardFor(vocabulary, act, order)));
      for (let attempt = 0; attempt < attempts; attempt++) {
        const decoder = createDecoder(model.config, parameters);
        const tokens = [vocabulary.act(act)];
        for (;;) {
          if (tokens.length >= model.config.context) break;
          const logProbabilities = decoder.step(tokens[tokens.length - 1]);
          const recent = tokens.slice(-(order - 1));
          // Only continuations a person wrote in this local context.
          const allowed: Array<[token: number, weight: number]> = [];
          let best = -Infinity;
          for (let token = 0; token < vocabulary.size; token++) {
            if (!guard.has([...recent, token].join(","))) continue;
            allowed.push([token, logProbabilities[token]]);
            if (logProbabilities[token] > best) best = logProbabilities[token];
          }
          if (!allowed.length) break;
          // Drop continuations the model finds far-fetched, then sample by temperature.
          let total = 0;
          const kept = allowed
            .filter(([, logP]) => logP > best - margin)
            .map(([token, logP]) => {
              const weight = Math.exp((logP - best) / temperature);
              total += weight;
              return [token, weight] as [number, number];
            });
          let pick = random() * total;
          let chosen = kept[kept.length - 1][0];
          for (const [token, weight] of kept) {
            pick -= weight;
            if (pick <= 0) {
              chosen = token;
              break;
            }
          }
          tokens.push(chosen);
          if (chosen === vocabulary.eos) break;
        }
        if (tokens[tokens.length - 1] !== vocabulary.eos) continue;
        const sentence = vocabulary.decode(tokens.slice(1, -1));
        if (wellFormed(act, sentence)) return sentence;
      }
      return null;
    },
  };
}

let shared: Generator | null | undefined;
function generator() {
  if (shared === undefined) {
    try {
      shared = createGenerator(weights as unknown as SerializedGenerator);
    } catch {
      shared = null;
    }
  }
  return shared;
}

const clean = (value: string, limit: number) => {
  const text = value.replace(/\s+/g, " ").replace(/[‘’{}<>]/g, "").trim();
  return text.length > limit ? text.slice(0, limit) + "…" : text;
};

export type SlotValues = Partial<Record<"Q" | "F" | "D", string>>;

function fill(sentence: string, slots: SlotValues) {
  return sentence
    .replace("{Q}", clean(slots.Q ?? "", 70))
    .replace("{F}", clean(slots.F ?? "", 40))
    .replace("{D}", clean(slots.D ?? "", 40));
}

export type Realized = { text: string; source: "model" | "authored" };

/**
 * One sentence for a dialogue act. The same seed gives the same sentence, so
 * a reply can be reproduced; different messages get different wording.
 */
export function realize(act: Act, slots: SlotValues = {}, seed = 1): Realized {
  const random = mulberry32(seed);
  const sampled = generator()?.sample(act, random) ?? null;
  if (sampled) return { text: fill(sampled, slots), source: "model" };
  const authored = UTTERANCES[act];
  return { text: fill(authored[Math.floor(random() * authored.length)], slots), source: "authored" };
}

/** Stable seed from text, so wording varies by message but not by reload. */
export function seedFrom(text: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
