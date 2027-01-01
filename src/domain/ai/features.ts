/**
 * Feature extraction shared by the event, relation and intent classifiers.
 *
 * Participants, numbers and dates are masked first so a model learns what
 * happened, not who it happened to. On top of surface n-grams the extractor
 * adds concept features from the lexicon and the order of grammatical roles,
 * which is what carries over to wording the model has never seen.
 */
import { CONCEPT_GROUP, conceptCounts } from "./lexicon";
import { findMentions } from "./mentions";
import { vectorize, type SparseVector } from "./softmax";
import { quotedVerb, tokenize } from "./text";

export const FEATURE_DIMENSION = 1 << 16;

const ROLE_MARK: Record<string, string> = {
  subject: "S", dative: "D", source: "F", object: "O", comitative: "C", genitive: "G", locative: "L",
};
const DATE_WORDS =
  /(?:20\d{2}\s*[년./-]\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일|20\d{2}\s*년|(?:오전|오후)\s*\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?|\d{1,2}\s*시\s*\d{1,2}\s*분|\d{1,2}:\d{2}/g;

export function featureList(sentence: string): Array<[string, number]> {
  const tokens = tokenize(sentence);
  const mentions = findMentions(sentence, tokens);
  // Replace each participant by its role so the wording around it is what remains.
  let masked = "";
  let cursor = 0;
  for (const mention of mentions) {
    masked += sentence.slice(cursor, mention.start) + " ";
    cursor = mention.end + mention.particle.length;
    // Skip the particle only when it directly follows the name in the source.
    if (sentence.slice(mention.end, cursor) !== mention.particle) cursor = mention.end;
  }
  masked += sentence.slice(cursor);
  masked = masked.replace(DATE_WORDS, " ").replace(/\d[\d,.]*/g, "0");

  const words = tokenize(masked);
  const eojeols = words.map((w) => w.text);
  // 때렸다는 말, 온다는 얘기: a verb quoted before a noun counts as the verb it quotes (때렸다, 온다).
  const stems = words.map((w) => (w.josa && w.stem.length >= 1 ? w.stem : quotedVerb(w.text) ?? w.text));
  const features: Array<[string, number]> = [["bias", 0.3]];

  const groups = new Map<string, number>();
  for (const [concept, count] of conceptCounts(eojeols, stems)) {
    features.push(["c:" + concept, 1.5 + Math.log(count)]);
    const group = CONCEPT_GROUP[concept];
    if (group) groups.set(group, (groups.get(group) ?? 0) + count);
  }
  for (const [group, count] of groups) features.push(["C:" + group, 2.5 + Math.log(count)]);

  const roles = mentions.map((m) => ROLE_MARK[m.role] ?? "X");
  if (roles.length) {
    features.push(["r:" + roles.slice(0, 3).join(""), 1.5]);
    for (const role of new Set(roles)) features.push(["r1:" + role, 0.7]);
    if (roles.filter((r) => r === "S").length > 1) features.push(["r:multi-subject", 1.5]);
  } else features.push(["r:none", 1]);
  if (mentions.some((m) => m.firstPerson)) features.push(["r:first-person", 0.8]);

  for (let i = 0; i < words.length; i++) {
    const stem = stems[i];
    if (stem.length >= 2) features.push(["w:" + stem, 1]);
    const padded = "^" + eojeols[i] + "$";
    for (let k = 0; k + 3 <= padded.length; k++) features.push(["g:" + padded.slice(k, k + 3), 0.45]);
  }
  for (let i = 0; i + 1 < stems.length; i++) features.push(["b:" + stems[i] + "_" + stems[i + 1], 0.6]);

  const last = eojeols.at(-1) ?? "";
  if (last) {
    features.push(["e2:" + last.slice(-2), 1.2]);
    features.push(["e1:" + last.slice(-1), 0.8]);
  }
  if (/[?？]/.test(sentence)) features.push(["q:mark", 2]);
  features.push(["len:" + Math.min(6, Math.floor(words.length / 3)), 0.4]);
  return features;
}

export function featurize(sentence: string, dimension = FEATURE_DIMENSION): SparseVector {
  return vectorize(featureList(sentence), dimension);
}

/**
 * Features of a short answer to a yes/no kind of question ("네, 그렇게 해 주세요").
 * Such answers are a few syllables long and carry their meaning in particles and
 * endings, so character n-grams of the whole reply are used instead of the
 * event-oriented features above.
 */
export function replyFeatureList(reply: string): Array<[string, number]> {
  const text = reply.normalize("NFKC").toLowerCase().replace(/[^가-힣ㄱ-ㅎㅏ-ㅣa-z0-9\s?]/g, " ").replace(/\s+/g, " ").trim();
  const features: Array<[string, number]> = [["bias", 0.3]];
  const words = text.split(" ").filter(Boolean);
  for (const word of words) features.push(["w:" + word, 1]);
  if (words.length) {
    features.push(["first:" + words[0], 1.2], ["last:" + words[words.length - 1], 1.2]);
    features.push(["end2:" + text.slice(-2), 0.8]);
  }
  const squeezed = "^" + text.replace(/ /g, "_") + "$";
  for (let n = 2; n <= 4; n++)
    for (let i = 0; i + n <= squeezed.length; i++) features.push([`g${n}:` + squeezed.slice(i, i + n), n === 2 ? 0.5 : 0.7]);
  if (text.includes("?")) features.push(["q:mark", 2]);
  features.push(["len:" + Math.min(5, words.length), 0.5]);
  return features;
}

export function featurizeReply(reply: string, dimension = FEATURE_DIMENSION): SparseVector {
  return vectorize(replyFeatureList(reply), dimension);
}

/** How many buckets the features of a message fall into: a message is a few words, and its classifier is kept small. */
export const MESSAGE_DIMENSION = 1 << 15;
/**
 * Features of one message of a conversation: the same pieces of it as of a short answer, and what a message shows besides its words (laughter, tears,
 * whether it is polite, whether it says 너).
 */
export function messageFeatureList(message: string): Array<[string, number]> {
  const features = replyFeatureList(message), end = "[.!?~ㅋㅎㅠㅜ\\s]*$";
  if (/[ㅋㅎ]/.test(message)) features.push(["m:laugh", 2]);
  if (/[ㅠㅜ]/.test(message)) features.push(["m:cry", 1]);
  if (/!/.test(message)) features.push(["m:!", 0.6]);
  if (new RegExp(`(?:요|니다|니까|시오|죠)${end}`).test(message)) features.push(["m:polite", 1]);
  if (/(?:^|\s)(?:너|네|니|넌|네가|니가|너네|너한테|널|당신|당신이)(?:\s|$)/.test(message)) features.push(["m:you", 1]);
  return features;
}
export const featurizeMessage = (message: string): SparseVector => vectorize(messageFeatureList(message), MESSAGE_DIMENSION);

/** What a message may do, in the order the features below take them. */
export const MESSAGE_KINDS = ["insult", "jokes", "menace", "plain", "press", "sorry", "tells"] as const;
export const TALK_DIMENSION = 32;
/**
 * What a message of a conversation looks like among the others: what it seems to do by itself, whether whoever sent it or went before or after it seems to
 * menace, insult, press, joke or apologise. `seems` is what each message seems to do by itself, by MESSAGE_KINDS.
 */
export function featurizeInTalk(seems: ArrayLike<number>[], from: readonly string[], texts: readonly string[], k: number): SparseVector {
  const odds = (p: number) => Math.max(-6, Math.min(6, Math.log((p + 1e-3) / (1 - p + 1e-3)))), harsh = (i: number) => seems[i][0] + seems[i][2], as = (kind: number) => (i: number) => seems[i][kind];
  const others = seems.map((_, i) => i).filter((i) => i !== k), before = others.filter((i) => i < k && from[i] !== from[k]).at(-1), after = others.find((i) => i > k && from[i] !== from[k]);
  const mine = others.filter((i) => from[i] === from[k]), theirs = others.filter((i) => from[i] !== from[k]);
  const mean = (of: number[], what: (i: number) => number) => (of.length ? of.reduce((sum, i) => sum + what(i), 0) / of.length : 0), most = (of: number[], what: (i: number) => number) => of.reduce((top, i) => Math.max(top, what(i)), 0);
  const near = (i: number | undefined, what: (i: number) => number) => (i === undefined ? 0 : 2 * what(i)), PRESS = as(4), JOKES = as(1), PLAIN = as(3), SORRY = as(5);
  const values = [
    ...MESSAGE_KINDS.map((_, kind) => odds(seems[k][kind])), odds(harsh(k)), 2 * most(mine, harsh), 3 * mean(mine, harsh), 2 * mean(mine, PRESS), 2 * mean(theirs, PRESS), 3 * mean(others, JOKES), 2 * mean(others, PLAIN),
    near(before, harsh), near(before, PRESS), near(after, harsh), near(after, PRESS), near(after, JOKES), near(after, SORRY), 2 * most(theirs, harsh), texts[k].length < 6 ? 1 : 0, 1,
  ];
  return { index: Uint32Array.from(values.map((_, i) => i)), value: Float32Array.from(values.map((value) => value / 6)) };
}
