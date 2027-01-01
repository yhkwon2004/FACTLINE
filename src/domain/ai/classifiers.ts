/** Trained classifiers of the engine, loaded once from the bundled weights. */
import { featurize, featurizeInTalk, featurizeMessage, featurizeReply, MESSAGE_KINDS } from "./features";
import { deserialize, predict, rank, type SerializedSoftmax, type SoftmaxModel } from "./softmax";
import { atOnce, type Steps } from "./steps";
import eventWeights from "./models/event.json";
import intentWeights from "./models/intent.json";
import messageWeights from "./models/message-acts.json";
import talkWeights from "./models/talk-acts.json";
import relationWeights from "./models/relation.json";
import replyWeights from "./models/reply.json";
import understandingWeights from "./models/understanding.json";
import { fuseScores, headScores, type Head, type SentenceVectors, type Task } from "./understanding";

const cache = new Map<string, SoftmaxModel>();
function model(name: string, data: unknown) {
  let loaded = cache.get(name);
  if (!loaded) cache.set(name, (loaded = deserialize(data as SerializedSoftmax)));
  return loaded;
}

export type Score = { label: string; score: number };

const heads = (understandingWeights as { heads: Record<Task, Head> }).heads;
/**
 * The built-in scores, combined with the precise model's head when the caller has the sentence's vector.
 * Without a vector (the encoder is not loaded, or the text was never encoded) the built-in scores stand as they are.
 */
function refined(task: Task, builtIn: Score[], vector?: ArrayLike<number> | null): Score[] {
  const head = heads[task];
  return vector && head ? fuseScores(headScores(head, vector), builtIn, head.alpha) : builtIn;
}

/** Relation kind of one sentence: payment, violence, threat, communication, family, work or other. */
export function classifyRelation(sentence: string, vector?: ArrayLike<number> | null): Score[] {
  return refined("relation", rank(model("relation", relationWeights), featurize(sentence)), vector);
}

/** What one message of a conversation does: menace, insult, press, sorry, tells, jokes or plain (scripts/train-talk.ts). */
export const classifyMessage = (message: string): Score[] => rank(model("message", messageWeights), featurizeMessage(message));

/** What each message of a conversation seems to do by itself, and how likely it is a menace or an insult among the others (scripts/train-talk.ts). */
export type Judged = { seems: Record<(typeof MESSAGE_KINDS)[number], number>; harsh: number };
/** How many messages before one and after it have a say in what it is: about a whole conversation of those it was learnt from. */
const AROUND = 20;
export function* classifyingTalk(messages: ReadonlyArray<{ from: string; text: string }>): Steps<Judged[]> {
  const one = model("message", messageWeights), among = model("talk", talkWeights), at = MESSAGE_KINDS.map((kind) => one.labels.indexOf(kind)), harsh = among.labels.indexOf("harsh");
  const seems: number[][] = [], from = messages.map((m) => m.from), texts = messages.map((m) => m.text), out: Judged[] = [];
  for (const text of texts) { const p = predict(one, featurizeMessage(text)); seems.push(at.map((k) => p[k])); if (seems.length % 50 === 0) yield; }
  for (let k = 0; k < seems.length; k++) {
    const first = Math.max(0, k - AROUND), last = k + AROUND + 1;
    out.push({ seems: Object.fromEntries(MESSAGE_KINDS.map((kind, i) => [kind, seems[k][i]])) as Judged["seems"], harsh: predict(among, featurizeInTalk(seems.slice(first, last), from.slice(first, last), texts.slice(first, last), k - first))[harsh] });
    if (k % 50 === 49) yield;
  }
  return out;
}
export const classifyTalk = (messages: ReadonlyArray<{ from: string; text: string }>) => atOnce(classifyingTalk(messages));

/** Conversation move of one message: 진술, 정정, 질문 or 자료 설명. */
export function classifyIntent(message: string, vector?: ArrayLike<number> | null): Score[] {
  return refined("intent", rank(model("intent", intentWeights), featurize(message)), vector);
}

/**
 * Event category of a text. Sentences are scored separately and averaged so a
 * long document is not dominated by its first lines. A sentence the caller has
 * a vector for is scored by the combined model, the others by the built-in one.
 */
export function classifyEvent(sentences: string[], vectors?: SentenceVectors | null): Score[] {
  const weights = model("event", eventWeights);
  const total = new Float64Array(weights.labels.length);
  const used = sentences.filter((s) => s.trim()).slice(0, 60);
  if (!used.length) return weights.labels.map((label) => ({ label, score: 0 }));
  for (const sentence of used) {
    const vector = vectors?.get(sentence);
    if (vector) {
      const scores = new Map(refined("event", rank(weights, featurize(sentence)), vector).map((s) => [s.label, s.score]));
      weights.labels.forEach((label, i) => { total[i] += scores.get(label) ?? 0; });
      continue;
    }
    const probabilities = predict(weights, featurize(sentence));
    for (let i = 0; i < total.length; i++) total[i] += probabilities[i];
  }
  return weights.labels
    .map((label, i) => ({ label, score: Math.round((total[i] / used.length) * 1000) / 1000 }))
    .sort((a, b) => b.score - a.score);
}

export const REPLY_ACTS = ["affirm", "deny", "defer", "have", "lack", "unsure", "other"] as const;
export type ReplyAct = (typeof REPLY_ACTS)[number];

/**
 * What a short answer to the assistant's question means: go ahead, don't,
 * later, I have material, I have none, I don't know — or none of these.
 * `sure` is true only above a confidence threshold set on out-of-fold
 * predictions (see scripts/train-engine.ts), because the caller acts on the answer.
 */
export function classifyReply(message: string, vector?: ArrayLike<number> | null): { act: ReplyAct; score: number; sure: boolean } {
  const [top] = refined("reply", rank(model("reply", replyWeights), featurizeReply(message)), vector);
  return { act: top.label as ReplyAct, score: top.score, sure: top.score >= (replyWeights as { threshold: number }).threshold };
}
