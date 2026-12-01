/**
 * Reads what a message is, before the language model writes the reply.
 *
 * A model this small is good at wording and poor at deciding, from a handful
 * of examples, what kind of message it was given. That decision is made here
 * by two classifiers trained in scripts/llm/train-router.ts (the engine's own
 * softmax regression):
 *   topic   the situation, concept or guide a question is about, or the kind
 *           of conversation it is (a greeting, a feeling, a request outside
 *           the app's scope, …)
 *   aspect  for a situation, whether it asks what to do, what to collect, or
 *           where to get help
 * The result routes the turn: a knowledge question is answered by quoting the
 * proposed passages, and anything else is written freely by the model, which
 * is told the kind of conversation as a hint.
 */
import { deserialize, fromBase64, rank, toBase64, vectorize, type SerializedSoftmax, type SoftmaxModel, type SparseVector } from "../softmax";
import { retrievalTokens } from "../text";
import { SITUATIONS, type Aspect } from "./knowledge";
import weights from "./router.json";

/** Classifier weights with the zeros squeezed out: most features say nothing about most labels. */
export type PackedSoftmax = Omit<SerializedSoftmax, "weights"> & { packed: string };
export type RouterData = { dimension: number; topic: PackedSoftmax; aspect: SerializedSoftmax };

/**
 * Weights smaller than `floor` (of 127) are dropped: they are most of the
 * weights and change almost no decision (measured in scripts/llm/train-router.ts).
 * What is left is stored as pairs of (zeros skipped, value); a run longer than
 * 255 is continued by a pair whose value is zero.
 */
export function pack(model: SerializedSoftmax, floor = 0): PackedSoftmax {
  const dense = fromBase64(model.weights);
  const out: number[] = [];
  let zeros = 0;
  for (const raw of dense) {
    const signed = (raw << 24) >> 24;
    const byte = Math.abs(signed) < floor ? 0 : raw;
    if (byte === 0 && zeros < 255) zeros++;
    else {
      out.push(zeros, byte);
      zeros = 0;
    }
  }
  const { weights: _dense, ...rest } = model;
  void _dense;
  return { ...rest, packed: toBase64(Uint8Array.from(out)) + ":" + dense.length };
}

export function unpack(model: PackedSoftmax): SerializedSoftmax {
  const [encoded, length] = model.packed.split(":");
  const pairs = fromBase64(encoded);
  const dense = new Uint8Array(Number(length));
  let at = 0;
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    at += pairs[i];
    dense[at++] = pairs[i + 1];
  }
  const { packed: _packed, ...rest } = model;
  void _packed;
  return { ...rest, weights: toBase64(dense) };
}

/** What the router is told about the conversation so far. */
export type Context = {
  /** The reply before this message quoted a knowledge passage, so "그럼 증거는요?" or "더 알려 줘" can refer to it. */
  afterPassage?: boolean;
};

/**
 * What the router reads in a message: its words with particles removed and the
 * syllable pairs inside them, so "해고당했는데" still shares 해고 with "해고"; and
 * the two- and three-character pieces of the whole message, which carry the
 * endings and the short forms ("ㅋㅋ", "네", "뭐야?") that words alone miss.
 */
export function routerVector(message: string, dimension: number, context: Context = {}): SparseVector {
  const features: Array<[string, number]> = [["bias", 0.3]];
  if (context.afterPassage) features.push(["ctx:passage", 2]);
  for (const token of retrievalTokens(message)) features.push(["t:" + token, token.startsWith("#") ? 0.7 : 1.5]);
  const squeezed = "^" + message.toLowerCase().replace(/[^가-힣ㄱ-ㅎㅏ-ㅣa-z0-9\s?]/g, " ").trim().replace(/\s+/g, "_") + "$";
  for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= squeezed.length; i++) features.push([`g${n}:` + squeezed.slice(i, i + n), 0.6]);
  return vectorize(features, dimension);
}

/** Labels with a colon are kinds of conversation; the rest are knowledge topics. */
export const isKnowledge = (label: string) => !label.includes(":");
/** A message is a knowledge question when the topics together are at least this likely. */
export const KNOWLEDGE_CUTOFF = 0.4;
/**
 * Below this the aspect classifier is guessing. On held-out questions about one side its top score was almost
 * never this low (5 of 2,222), so the cutoff costs them nothing.
 */
export const ASPECT_GUESS = 0.5;
/** The hint for a knowledge question. */
export const KNOW = "know";
/** Short follow-ups that only make sense after a knowledge answer. */
export const MORE = "ask:more";
export const FOLLOW = "ask:follow";
/** The hint for a message nothing can be made of. */
export const UNCLEAR = "chat:unclear";

export type Proposal = { id: string; score: number };
export type Reading = {
  /** "know": answer by quoting `proposals`. "free": write freely, with `hint` as the kind of conversation. */
  route: "know" | "free";
  /** What the model is told: "know", or the most likely kind of conversation. */
  hint: string;
  /** Up to two passage ids, most likely first. Empty unless the route is "know". */
  proposals: Proposal[];
  /** Total probability that the message is a knowledge question. */
  knowledge: number;
  /** Which side of a situation the message asks about. */
  aspect: Aspect;
  /** The most likely kinds of conversation, best first, whatever the route. */
  conversations: string[];
};

export type Router = {
  read: (message: string, context?: Context) => Reading;
  /** Every hint the router can give, in a fixed order; the tokenizer has one token for each. */
  hints: string[];
};

export function createRouter(data: RouterData): Router {
  const topic: SoftmaxModel = deserialize(unpack(data.topic));
  const aspect: SoftmaxModel = deserialize(data.aspect);
  const situations = new Set(SITUATIONS.map((situation) => situation.id));
  return {
    hints: [KNOW, ...topic.labels.filter((label) => !isKnowledge(label)).sort()],
    read(message, context) {
      const vector = routerVector(message, data.dimension, context);
      const ranked = rank(topic, vector);
      const aspects = rank(aspect, vector);
      const topics = ranked.filter((entry) => isKnowledge(entry.label));
      const knowledge = topics.reduce((sum, entry) => sum + entry.score, 0);
      const conversations = ranked.filter((entry) => !isKnowledge(entry.label)).slice(0, 4).map((entry) => entry.label);
      // A message that only describes a situation names no side of it; when the aspect classifier has nothing to
      // go on, the answer starts with what to do first.
      const named = aspects[0].score >= ASPECT_GUESS;
      const side = (named ? aspects[0].label : "do") as Aspect;
      const other = aspects.find((entry) => entry.label !== side)!;
      if (knowledge < KNOWLEDGE_CUTOFF || !topics.length) return { route: "free", hint: conversations[0] ?? UNCLEAR, proposals: [], knowledge, aspect: side, conversations };
      const proposals: Proposal[] = [];
      const add = (id: string, score: number) => {
        if (proposals.length < 2 && !proposals.some((proposal) => proposal.id === id)) proposals.push({ id, score });
      };
      const [first, second] = topics;
      if (situations.has(first.label)) {
        add(`${first.label}.${side}`, first.score * aspects[0].score);
        // An unsure aspect can be settled by the language model: the next likely side is proposed as well.
        if (aspects[0].score < 0.9) add(`${first.label}.${other.label}`, first.score * other.score);
      } else add(first.label, first.score);
      if (second && second.score >= 0.25 * first.score) add(situations.has(second.label) ? `${second.label}.${side}` : second.label, second.score);
      return { route: "know", hint: KNOW, proposals, knowledge, aspect: side, conversations };
    },
  };
}

let shared: Router | null = null;
/** The router with the weights that ship with the app. */
export const router = () => (shared ??= createRouter(weights as unknown as RouterData));
/** For scripts: use other router weights (null restores the shipped ones). */
export function useRouter(data: RouterData | null) {
  shared = data ? createRouter(data) : null;
}
