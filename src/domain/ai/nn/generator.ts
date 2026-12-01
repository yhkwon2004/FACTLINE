/**
 * Words the assistant's replies with the language model in this folder.
 *
 * The model was trained from scratch on the sentences in utterances.ts and
 * writes one character at a time, conditioned on a dialogue act. Three things
 * keep what it writes safe to show:
 *   1. Decoding is constrained to the act's sentence grammar: at every step
 *      only characters that continue a sentence a person wrote for that
 *      position of that act are allowed. The model chooses which sentences to
 *      say and how to combine them; it cannot write a sentence nobody wrote,
 *      and the sentence that carries a warning stays where the warning goes.
 *   2. The finished reply must contain each required slot exactly once, have
 *      the shape of its act (a question asks once, a statement does not) and,
 *      when it is a new combination, not say the same thing twice.
 *   3. If no sample passes, an authored reply is used as written.
 * Names, amounts and dates never come from the model: slots are filled
 * afterwards with text copied from the record.
 */
import { fromBase64, mulberry32 } from "../softmax";
import { createDecoder, parameterShapes, type Parameters, type TransformerConfig } from "./transformer";
import { ACTS, SLOTS, UTTERANCES, requiredSlots, type Act, type Slot } from "./utterances";
import weights from "../models/generator.json";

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

/**
 * A reply cut into its sentences. Sentences are the unit of recombination: a
 * clause that ends in a comma depends on what follows it ("여기서 쉬거나, …"),
 * so it is never separated from the rest of its sentence.
 */
export const sentencesOf = (reply: string) => reply.split(/(?<=[.?!])\s+/).filter(Boolean);

const grammars = new Map<Act, Map<number, Array<Set<string>>>>();
/**
 * What may stand at each position of an act's reply, read off the authored
 * replies: for replies of n sentences, the sentences a person wrote at
 * position i. A generated reply has to fit this, so every sentence is one a
 * person wrote and each still does its job: the warning stays where the
 * warning goes.
 */
function grammarFor(act: Act) {
  let grammar = grammars.get(act);
  if (!grammar) {
    grammar = new Map();
    for (const sentence of UTTERANCES[act]) {
      const clauses = sentencesOf(sentence);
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
  const clauses = sentencesOf(sentence);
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
  // The same sentence twice is a loop through shared wording.
  if (new Set(clauses).size !== clauses.length) return false;
  // Two sentences a person wrote for different replies can say the same thing twice
  // ("한 문장씩 적어 주세요. 한 문장씩이어도 괜찮아요."). A new combination may not.
  if (authored.includes(sentence)) return true;
  const bare = clauses.map((clause) => clause.replace(/[^가-힣]/g, ""));
  for (let i = 0; i < bare.length; i++)
    for (let j = i + 1; j < bare.length; j++) if (sharedRun(bare[i], bare[j]) >= 4) return false;
  return true;
}

/** Length of the longest run of characters two strings have in common. */
function sharedRun(a: string, b: string) {
  let best = 0;
  let previous = new Uint16Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    const current = new Uint16Array(b.length + 1);
    for (let j = 1; j <= b.length; j++)
      if (a[i - 1] === b[j - 1]) {
        current[j] = previous[j - 1] + 1;
        if (current[j] > best) best = current[j];
      }
    previous = current;
  }
  return best;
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

/** The sentence grammar of an act as token sequences: for replies of n sentences, the sentences allowed at each position. */
type TokenGrammar = Map<number, number[][][]>;

export function createGenerator(model: SerializedGenerator, temperature = 0.9, margin = 3.5): Generator | null {
  // Weights trained on a different corpus would be asked for sentences they never saw.
  if (model.corpusHash !== corpusHash() || model.acts.join() !== ACTS.join()) return null;
  const vocabulary = createVocabulary(model.characters, model.acts);
  const parameters = loadParameters(model);
  const space = vocabulary.encode(ACTS[0], " ")[1];
  const grammars = new Map<Act, TokenGrammar>();
  const tokenGrammar = (act: Act) => {
    let grammar = grammars.get(act);
    if (!grammar) {
      grammar = new Map();
      for (const [count, positions] of grammarFor(act))
        grammar.set(count, positions.map((clauses) => [...clauses].map((clause) => vocabulary.encode(act, clause).slice(1, -1))));
      grammars.set(act, grammar);
    }
    return grammar;
  };
  return {
    sample(act, random, attempts = 3) {
      const grammar = tokenGrammar(act);
      for (let attempt = 0; attempt < attempts; attempt++) {
        const decoder = createDecoder(model.config, parameters);
        const tokens = [vocabulary.act(act)];
        // Sentences that can still be the one being written, each with the reply length it belongs to.
        let index = 0;
        let written = 0;
        let open = [...grammar].flatMap(([count, positions]) => positions[0].map((clause) => ({ count, clause })));
        let finished = false;
        while (tokens.length < model.config.context) {
          const logProbabilities = decoder.step(tokens[tokens.length - 1]);
          // Only what continues a sentence a person wrote for this position, or ends it where one ends.
          const allowed = new Map<number, number>();
          for (const { count, clause } of open) {
            const next = written < clause.length ? clause[written] : count === index + 1 ? vocabulary.eos : space;
            allowed.set(next, logProbabilities[next]);
          }
          if (!allowed.size) break;
          let best = -Infinity;
          for (const logP of allowed.values()) if (logP > best) best = logP;
          // Drop continuations the model finds far-fetched, then sample by temperature.
          let total = 0;
          const kept: Array<[number, number]> = [];
          for (const [token, logP] of allowed) {
            if (logP <= best - margin) continue;
            const weight = Math.exp((logP - best) / temperature);
            total += weight;
            kept.push([token, weight]);
          }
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
          if (chosen === vocabulary.eos) {
            finished = true;
            break;
          }
          // Complete sentences that are not the last of their reply are followed by a space.
          const ended = open.filter(({ count, clause }) => written === clause.length && count > index + 1);
          if (ended.length && chosen === space) {
            // The next sentence comes from the reply lengths the finished one belongs to.
            index++;
            written = 0;
            const counts = new Set(ended.map(({ count }) => count));
            open = [...counts].flatMap((count) => grammar.get(count)![index].map((clause) => ({ count, clause })));
          } else {
            open = open.filter(({ clause }) => clause[written] === chosen);
            written++;
          }
        }
        if (!finished) continue;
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
