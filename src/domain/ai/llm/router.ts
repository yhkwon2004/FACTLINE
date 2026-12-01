/**
 * Proposes the knowledge passages a message may be asking about.
 *
 * Two small classifiers trained by scripts/llm/train-router.ts: one for the
 * topic (a situation, a concept, a guide, or "none" when the message is not a
 * knowledge question) and one for which side of a situation is asked about.
 * A proposal is not an answer: the language model reads the proposed passages
 * and decides whether to quote one.
 */
import { deserialize, rank, vectorize, type SerializedSoftmax, type SoftmaxModel, type SparseVector } from "../softmax";
import { retrievalTokens } from "../text";
import { SITUATIONS, type Aspect } from "./knowledge";
import weights from "./router.json";

export type RouterData = { dimension: number; topic: SerializedSoftmax; aspect: SerializedSoftmax };

/**
 * What the router reads in a message: its words with particles removed, and
 * the syllable pairs inside them, so "해고당했는데" still shares 해고 with "해고".
 */
export function routerVector(message: string, dimension: number): SparseVector {
  const features: Array<[string, number]> = [["bias", 0.3]];
  for (const token of retrievalTokens(message)) features.push(["t:" + token, token.startsWith("#") ? 0.7 : 1.5]);
  return vectorize(features, dimension);
}

/** When "none" is this sure, no passage is proposed at all. */
export const NONE_CUTOFF = 0.92;

export type Proposal = { id: string; score: number };
export type Router = {
  /**
   * Up to `limit` passage ids, most likely first; empty when the message does
   * not look like a knowledge question. With `force`, the nearest passages are
   * returned even then (used to make hard examples for training).
   */
  propose: (message: string, limit?: number, force?: boolean) => Proposal[];
  /** Which side of a situation the message asks about, with the router's confidence. */
  aspect: (message: string) => { aspect: Aspect; score: number; none: number };
  /** The `count` passages nearest to the message, whether or not it is a question about any of them. */
  nearest: (message: string, count: number) => string[];
};

export function createRouter(data: RouterData): Router {
  const topic: SoftmaxModel = deserialize(data.topic);
  const aspect: SoftmaxModel = deserialize(data.aspect);
  const situations = new Set(SITUATIONS.map((situation) => situation.id));
  return {
    aspect(message) {
      const vector = routerVector(message, data.dimension);
      const [top] = rank(aspect, vector);
      return { aspect: top.label as Aspect, score: top.score, none: rank(topic, vector).find((entry) => entry.label === "none")?.score ?? 0 };
    },
    nearest(message, count) {
      const vector = routerVector(message, data.dimension);
      const [side] = rank(aspect, vector);
      return rank(topic, vector)
        .filter((entry) => entry.label !== "none")
        .slice(0, count)
        .map((entry) => (situations.has(entry.label) ? `${entry.label}.${side.label}` : entry.label));
    },
    propose(message, limit = 2, force = false) {
      const vector = routerVector(message, data.dimension);
      const topics = rank(topic, vector);
      const none = topics.find((entry) => entry.label === "none")?.score ?? 0;
      if (none >= NONE_CUTOFF && !force) return [];
      const candidates = topics.filter((entry) => entry.label !== "none");
      const aspects = rank(aspect, vector);
      const out: Proposal[] = [];
      const add = (id: string, score: number) => {
        if (out.length < limit && !out.some((proposal) => proposal.id === id)) out.push({ id, score });
      };
      const [first, second] = candidates;
      if (!first) return [];
      if (situations.has(first.label)) {
        add(`${first.label}.${aspects[0].label}`, first.score * aspects[0].score);
        // An unsure aspect is settled by the language model: it is shown both sides.
        if (aspects[0].score < 0.9) add(`${first.label}.${aspects[1].label}`, first.score * aspects[1].score);
      } else add(first.label, first.score);
      if (second && second.score >= 0.25 * first.score)
        add(situations.has(second.label) ? `${second.label}.${aspects[0].label}` : second.label, second.score);
      return out;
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
export const proposePassages = (message: string, limit = 2) => router().propose(message, limit);
