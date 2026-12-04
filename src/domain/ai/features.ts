/**
 * Feature extraction shared by the event, relation and intent classifiers.
 *
 * Participants, numbers and dates are masked first so a model learns what
 * happened, not who it happened to. On top of surface n-grams the extractor
 * adds concept features from the lexicon and the order of grammatical roles,
 * which is what carries over to wording the model has never seen.
 *
 * The relation classifier reads one distinction more (featurizeRelation): a
 * workplace named in a place phrase (회사 주차장에서, 가게 앞에서) says where
 * something happened, not that the people work together. The lexicon's work
 * concept of such a word becomes one place feature instead, so what was done
 * there (밀쳤어요, 계약했어요) decides the kind. A work word outside a place
 * phrase (직장 상사인 김민수가) is read as before. 학교 and 사무실 are not in
 * the lexicon, so they were never read as work to begin with.
 */
import { CONCEPT_GROUP, conceptCounts } from "./lexicon";
import { findMentions, type Mention } from "./mentions";
import { vectorize, type SparseVector } from "./softmax";
import { looksVerbal, tokenize, type Eojeol } from "./text";

export const FEATURE_DIMENSION = 1 << 16;

const ROLE_MARK: Record<string, string> = {
  subject: "S", dative: "D", source: "F", object: "O", comitative: "C", genitive: "G", locative: "L",
};
const DATE_WORDS =
  /(?:20\d{2}\s*[년./-]\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일|20\d{2}\s*년|(?:오전|오후)\s*\d{1,2}\s*시(?:\s*\d{1,2}\s*분)?|\d{1,2}\s*시\s*\d{1,2}\s*분|\d{1,2}:\d{2}/g;

/**
 * The sentence with participants, dates and numbers masked, and for every
 * character of it the position in the sentence it came from (-1 for a blank
 * put in place of a participant or a date).
 */
function maskSentence(sentence: string, mentions: Mention[]) {
  let chars: string[] = [];
  let origin: number[] = [];
  const copy = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      chars.push(sentence[i]);
      origin.push(i);
    }
  };
  // Replace each participant by a blank so the wording around it is what remains.
  let cursor = 0;
  for (const mention of mentions) {
    copy(cursor, mention.start);
    chars.push(" ");
    origin.push(-1);
    cursor = mention.end + mention.particle.length;
    // Skip the particle only when it directly follows the name in the source.
    if (sentence.slice(mention.end, cursor) !== mention.particle) cursor = mention.end;
  }
  copy(cursor, sentence.length);
  // Each match becomes `by`; a number keeps the position of its first digit.
  const replace = (pattern: RegExp, by: string, keepOrigin: boolean) => {
    const text = chars.join("");
    const nextChars: string[] = [];
    const nextOrigin: number[] = [];
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      for (let i = last; i < match.index; i++) {
        nextChars.push(chars[i]);
        nextOrigin.push(origin[i]);
      }
      for (const c of by) {
        nextChars.push(c);
        nextOrigin.push(keepOrigin ? origin[match.index] : -1);
      }
      last = match.index + match[0].length;
    }
    for (let i = last; i < chars.length; i++) {
      nextChars.push(chars[i]);
      nextOrigin.push(origin[i]);
    }
    chars = nextChars;
    origin = nextOrigin;
  };
  replace(DATE_WORDS, " ", false);
  replace(/\d[\d,.]*/g, "0", true);
  return { masked: chars.join(""), origin };
}

/** Particles that say where something happened: 에 (the locative role) and 에서, 에서는, 에서도. */
const PLACE_JOSA = new Set(["에서", "에서는", "에서도"]);

/**
 * For every eojeol of the sentence, whether it belongs to a place phrase: an
 * eojeol with a place particle and the particle-less nouns directly before it
 * (회사 주차장에서, 학교 앞에서). 으로/로 are left out because they also mark
 * instruments (주먹으로, 발로), and a word that looks like a verb form ends the
 * phrase (일하던 가게에서: only 가게에서 is the place).
 */
function placePhrases(tokens: Eojeol[]) {
  const flags = tokens.map(() => false);
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].role !== "locative" && !PLACE_JOSA.has(tokens[i].josa)) continue;
    flags[i] = true;
    for (let j = i - 1; j >= 0 && tokens[j].josa === "" && !looksVerbal(tokens[j].text); j--) flags[j] = true;
  }
  return flags;
}

export type FeatureOptions = {
  /** Read a work word inside a place phrase as the place (`cP:work`), not as a work relation. Relation classifier only. */
  placeWork?: boolean;
};

export function featureList(sentence: string, options: FeatureOptions = {}): Array<[string, number]> {
  const tokens = tokenize(sentence);
  const mentions = findMentions(sentence, tokens);
  const { masked, origin } = maskSentence(sentence, mentions);

  const words = tokenize(masked);
  const eojeols = words.map((w) => w.text);
  const stems = words.map((w) => (w.josa && w.stem.length >= 1 ? w.stem : w.text));
  const features: Array<[string, number]> = [["bias", 0.3]];

  // Whether each masked word starts inside a place phrase of the sentence.
  let inPlace: boolean[] | null = null;
  if (options.placeWork) {
    const flags = placePhrases(tokens);
    inPlace = words.map((word) => {
      const from = origin[word.start];
      const source = from < 0 ? -1 : tokens.findIndex((t) => t.start <= from && from < t.end);
      return source >= 0 && flags[source];
    });
  }
  // Concepts are counted eojeol by eojeol, so a place phrase can set its work word aside.
  const concepts: ReturnType<typeof conceptCounts> = new Map();
  let workPlace = false;
  for (let i = 0; i < words.length; i++)
    for (const [concept, count] of conceptCounts([eojeols[i]], [stems[i]])) {
      if (concept === "work" && inPlace?.[i]) workPlace = true;
      else concepts.set(concept, (concepts.get(concept) ?? 0) + count);
    }
  const groups = new Map<string, number>();
  for (const [concept, count] of concepts) {
    features.push(["c:" + concept, 1.5 + Math.log(count)]);
    const group = CONCEPT_GROUP[concept];
    if (group) groups.set(group, (groups.get(group) ?? 0) + count);
  }
  for (const [group, count] of groups) features.push(["C:" + group, 2.5 + Math.log(count)]);
  if (workPlace) features.push(["cP:work", 1]);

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

/** Features of the event and intent classifiers. */
export function featurize(sentence: string, dimension = FEATURE_DIMENSION): SparseVector {
  return vectorize(featureList(sentence), dimension);
}

/** Features of the relation classifier: a workplace word in a place phrase is read as the place. */
export function featurizeRelation(sentence: string, dimension = FEATURE_DIMENSION): SparseVector {
  return vectorize(featureList(sentence, { placeWork: true }), dimension);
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
