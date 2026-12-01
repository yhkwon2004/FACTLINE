/**
 * Free conversation with the in-house language model.
 *
 * Before the model writes, the router (./router.ts) reads what the message is.
 * The reply is then written in one of two ways:
 *
 *   grounded  A knowledge question, or a date or amount question that was
 *             computed. The passages the router proposed are put in front of
 *             the model, which writes under a grammar that only lets it say
 *             one passage's sentences as written, with an authored opening or
 *             closing line: it chooses the passage and the lines around it.
 *             A fact, a deadline or a phone number therefore cannot be
 *             reworded or invented.
 *   free      Everything else: greetings, feelings, questions about the
 *             assistant, things it cannot help with. The model is told the
 *             kind of conversation as a hint and writes token by token. While
 *             it writes, a token is only taken if its word can still become
 *             one that people wrote into the training replies or one copied
 *             from the conversation; the finished reply is checked again, for
 *             numbers it was not given and for repetition. Three replies are
 *             written; the most likely one that passes is used, and if none
 *             passes an authored line is used instead.
 *
 * Nothing here contacts a server. The same code runs in the browser and in a
 * server function.
 */
import { mulberry32 } from "../softmax";
import { CONCEPTS, GUIDES, SITUATIONS, ASPECTS, knowledge, type Knowledge } from "./knowledge";
import { createSession, loadModel, type Model, type SerializedModel, type Session } from "./model";
import { CLOSERS, EXHAUSTED, FALLBACK, KNOWN_NUMBERS, MORE_OFFER, OPENERS, type PassageKind } from "./phrases";
import { encodePrompt, type Exchange } from "./prompt";
import { FOLLOW, KNOW, MORE, UNCLEAR, router } from "./router";
import { createTokenizer, type Tokenizer, type TokenizerData } from "./tokenizer";
import { runTool, type ToolKind } from "./tools";

export const CHAT_MODEL_NAME = "이음 대화 모델";
/**
 * How many of the router's proposed passages the model is shown. With two it had to choose, and on held-out
 * conversations it chose worse than the router's first proposal (ai/training/llm-eval.json, valid.withTwoPassages).
 */
export const PASSAGES = 1;

export type ChatInput = {
  message: string;
  /** Earlier turns of this conversation, oldest first. */
  history?: Exchange[];
  /** Today as YYYY-MM-DD, for date questions. */
  referenceDate?: string;
  /** Changes the wording of free replies; the same seed gives the same reply. */
  seed?: number;
  /** How many of the router's proposed passages the model may choose between (1 or 2). For measurement. */
  passages?: number;
  /** Called with each free reply the model wrote and what, if anything, was wrong with it. For measurement. */
  onCandidate?: (text: string, problem: string | null) => void;
};

export type ChatReply = {
  text: string;
  /** How the reply was written. "fixed" is an authored line used as is. */
  mode: "grounded" | "free" | "fixed";
  /** Why a fixed line was used: a computed answer, nothing more to tell, no usable reply from the model, or no weights. */
  fixed?: "tool" | "exhausted" | "fallback" | "unavailable";
  /** Knowledge passages the reply quotes. */
  sources: Array<{ id: string; title: string }>;
  tool?: ToolKind;
  model: string;
  /** What the router made of the message: "know", or a kind of conversation. */
  hint?: string;
  /** The model's own probability, before it was told to, of answering by quoting. Kept as a check on the router. */
  groundedProbability?: number;
  tokens: { prompt: number; reply: number };
  milliseconds: number;
};

type Passage = { id: string; title: string; kind: PassageKind; sentences: string[]; hasMore: boolean };

// ---------------------------------------------------------------------------
// Knowledge lookup
// ---------------------------------------------------------------------------

type Meta = { kind: PassageKind; next: string[] };
let metaById: Map<string, Meta> | null = null;
function meta(id: string): Meta {
  if (!metaById) {
    metaById = new Map();
    for (const s of SITUATIONS)
      ASPECTS.forEach((aspect, at) => metaById!.set(`${s.id}.${aspect}`, { kind: aspect, next: [1, 2].map((step) => `${s.id}.${ASPECTS[(at + step) % ASPECTS.length]}`) }));
    for (const c of CONCEPTS) metaById.set(c.id, { kind: "concept", next: [] });
    for (const g of GUIDES) metaById.set(g.id, { kind: "guide", next: [] });
  }
  return metaById.get(id) ?? { kind: "guide", next: [] };
}

const asPassage = (entry: Knowledge): Passage => {
  const { kind, next } = meta(entry.id);
  return { id: entry.id, title: entry.title, kind, sentences: entry.body, hasMore: next.length > 0 };
};

let byId: Map<string, Knowledge> | null = null;
const entryOf = (id: string) => (byId ??= new Map(knowledge().map((entry) => [entry.id, entry]))).get(id);
const sentencesOf = (text: string) => text.replace(/\s+/g, " ").trim().split(/(?<=[.?!])\s+/).filter(Boolean);

const NAME_ASK = "name:ask";
const NAME_TELL = "name:tell";

/** The turns that matter when the user asks for their name: the one where they told it, and the two latest after it. */
function sinceName(history: Exchange[]): Exchange[] {
  for (let at = history.length - 1; at >= 0; at--)
    if (router().read(history[at].user).hint === NAME_TELL) return [history[at], ...history.slice(at + 1).slice(-2)];
  return history.slice(-2);
}

/** The knowledge passages an earlier reply quoted, found by its sentences. */
function quotedIn(reply: string): string[] {
  const said = new Set(sentencesOf(reply));
  return knowledge().filter((entry) => entry.body.filter((sentence) => said.has(sentence)).length >= Math.min(2, entry.body.length)).map((entry) => entry.id);
}

const MORE_CUE =
  /^(?:(?:더|좀\s*더|조금\s*더)\s*(?:자세히|구체적으로)?\s*(?:알려|말해|설명|얘기|이야기)|(?:그리고|또)요?[.?!\s]*$|또\s*(?:있어|뭐가)|더\s*(?:없어|있어)|다른\s*건요|계속(?:해\s*줘)?[.?!\s]*$|그\s*다음은)/;

/** The passage that continues what was just explained: the next side of the same situation. Null when nothing is left. */
function nextPassage(history: Exchange[]): Passage | null | undefined {
  const recent = history.slice(-3);
  const covered = new Set(recent.flatMap((turn) => quotedIn(turn.reply)));
  const last = [...recent].reverse().map((turn) => quotedIn(turn.reply)).find((ids) => ids.length);
  // Nothing was explained, so there is nothing to continue.
  if (!last) return undefined;
  const next = meta(last[0]).next.find((id) => !covered.has(id));
  const entry = next ? entryOf(next) : undefined;
  return entry ? asPassage(entry) : null;
}

/**
 * A short question right after a situation was discussed ("그럼 증거는요?") names no
 * topic of its own. The situation is taken from the conversation and the side
 * asked about from the message.
 */
function sameSituation(side: string, history: Exchange[]): Passage | null {
  const last = history.slice(-2).reverse().flatMap((turn) => quotedIn(turn.reply)).find((id) => meta(id).next.length);
  const entry = last ? entryOf(`${last.replace(/\.[a-z]+$/, "")}.${side}`) : undefined;
  return entry ? asPassage(entry) : null;
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

export function tokenizerHash(data: TokenizerData) {
  let hash = 0x811c9dc5;
  const text = data.characters + "|" + data.merges.map((pair) => pair.join(",")).join(";") + "|" + (data.hints ?? []).join(",");
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export type Runtime = { model: Model; tokenizer: Tokenizer; lexicon: Set<string>; name: string; parameters: number };
let runtime: Promise<Runtime | null> | null = null;

/** Load the weights on first use. Resolves to null when they are missing or belong to another tokenizer. */
export function loadRuntime(): Promise<Runtime | null> {
  runtime ??= (async () => {
    try {
      const [weights, tokens, words] = await Promise.all([import("./weights.json"), import("./tokenizer.json"), import("./lexicon.json")]);
      const unwrap = <T,>(module: unknown) => ((module as { default?: T }).default ?? module) as T;
      const serialized = unwrap<SerializedModel>(weights);
      const data = unwrap<TokenizerData>(tokens);
      if (serialized.tokenizerHash !== tokenizerHash(data)) return null;
      const tokenizer = createTokenizer(data);
      if (tokenizer.size !== serialized.config.vocab) return null;
      return { model: loadModel(serialized), tokenizer, lexicon: new Set(unwrap<string[]>(words)), name: serialized.name, parameters: serialized.parameters };
    } catch {
      return null;
    }
  })();
  return runtime;
}

/** For tests and scripts: use these weights instead of the bundled ones. */
export function useRuntime(value: Runtime | null) {
  runtime = Promise.resolve(value);
}

// ---------------------------------------------------------------------------
// Grounded replies: only sentences that were written, in the order they were written
// ---------------------------------------------------------------------------

type State =
  | { phase: "start" }
  | { phase: "opened"; kind: PassageKind }
  | { phase: "body"; passage: number; next: number }
  | { phase: "closed" };
type Unit = { text: string; tokens: number[]; then: State; passage?: number };

function unitsAfter(state: State, passages: Passage[], encode: (text: string) => number[]): { units: Unit[]; mayEnd: boolean } {
  const unit = (text: string, then: State, passage?: number): Unit => ({ text, tokens: encode(text), then, passage });
  const first = (kind?: PassageKind) =>
    passages.flatMap((passage, at) => (!kind || passage.kind === kind ? [unit(passage.sentences[0], { phase: "body", passage: at, next: 1 }, at)] : []));
  if (state.phase === "start") {
    const kinds = [...new Set(passages.map((passage) => passage.kind))];
    return { units: [...kinds.flatMap((kind) => OPENERS[kind].map((text) => unit(text, { phase: "opened", kind }))), ...first()], mayEnd: false };
  }
  if (state.phase === "opened") return { units: first(state.kind), mayEnd: false };
  if (state.phase === "body") {
    const passage = passages[state.passage];
    // A passage is said whole: the sentence that carries the deadline or the warning is never the one left out.
    if (state.next < passage.sentences.length)
      return { units: [unit(passage.sentences[state.next], { phase: "body", passage: state.passage, next: state.next + 1 }, state.passage)], mayEnd: false };
    // A computed answer stands alone; a knowledge answer may be closed with an authored line.
    const units = passage.kind === "tool" ? [] : [...CLOSERS, ...(passage.hasMore ? [MORE_OFFER] : [])].map((text) => unit(text, { phase: "closed" }));
    return { units, mayEnd: true };
  }
  return { units: [], mayEnd: true };
}

function pickAllowed(logits: Float32Array, allowed: Set<number>, random: () => number, margin = 2.3) {
  let best = -Infinity;
  for (const token of allowed) if (logits[token] > best) best = logits[token];
  // Continuations the model finds ten times less likely than its first choice are not taken.
  let total = 0;
  const kept: Array<[number, number]> = [];
  for (const token of allowed) {
    if (logits[token] < best - margin) continue;
    const weight = Math.exp(logits[token] - best);
    kept.push([token, weight]);
    total += weight;
  }
  let roll = random() * total;
  for (const [token, weight] of kept) if ((roll -= weight) <= 0) return token;
  return kept[kept.length - 1][0];
}

function writeGrounded(session: Session, logits: Float32Array, passages: Passage[], tokenizer: Tokenizer, random: () => number, context: number) {
  const eot = tokenizer.special["<eot>"];
  const said: string[] = [];
  const used = new Set<number>();
  let states: State[] = [{ phase: "start" }];
  let current = logits;
  let count = 0;
  for (let guard = 0; guard < 12; guard++) {
    const options = states.map((state) => unitsAfter(state, passages, tokenizer.encode));
    let candidates = options.flatMap((option) => option.units);
    const mayEnd = options.some((option) => option.mayEnd);
    if (!candidates.length && !mayEnd) break;
    let offset = 0;
    let ended = false;
    let done: Unit[] = [];
    while (!done.length) {
      const allowed = new Set<number>(candidates.map((unit) => unit.tokens[offset]));
      if (offset === 0 && mayEnd) allowed.add(eot);
      if (!allowed.size) return null;
      const token = pickAllowed(current, allowed, random);
      if (token === eot) {
        ended = true;
        break;
      }
      candidates = candidates.filter((unit) => unit.tokens[offset] === token);
      offset++;
      count++;
      // Stop short of the context limit rather than overrun it.
      if (session.length >= context) return null;
      current = session.step(token)!;
      done = candidates.filter((unit) => unit.tokens.length === offset);
    }
    if (ended) break;
    said.push(done[0].text);
    for (const unit of done) if (unit.passage !== undefined) used.add(unit.passage);
    states = done.map((unit) => unit.then);
  }
  return said.length ? { text: said.join(" "), used: [...used], tokens: count } : null;
}

// ---------------------------------------------------------------------------
// Free replies: sampled, then checked
// ---------------------------------------------------------------------------

/**
 * Nucleus sampling among the tokens `allow` lets through: the most likely of
 * them that together carry `nucleus` of the probability. Returns -1 when
 * nothing is allowed.
 */
function sampleToken(logits: Float32Array, allow: (token: number) => boolean, random: () => number, temperature: number, nucleus: number) {
  let best = -Infinity;
  for (let token = 0; token < logits.length; token++) if (logits[token] > best) best = logits[token];
  const ranked: Array<[number, number]> = [];
  for (let token = 0; token < logits.length; token++) if (logits[token] >= best - 12) ranked.push([token, logits[token]]);
  ranked.sort((a, b) => b[1] - a[1]);
  const kept: Array<[number, number]> = [];
  let top = -Infinity;
  let mass = 0;
  let total = 0;
  for (const [token, logit] of ranked) {
    if (!allow(token)) continue;
    if (top === -Infinity) top = logit;
    const weight = Math.exp((logit - top) / temperature);
    // The first allowed token is always kept; later ones while the nucleus is not yet full.
    if (kept.length && mass >= nucleus * (total + weight)) break;
    kept.push([token, weight]);
    mass += weight;
    total += weight;
    if (kept.length >= 40) break;
  }
  if (!kept.length) return -1;
  let roll = random() * mass;
  for (const [token, weight] of kept) if ((roll -= weight) <= 0) return token;
  return kept[0][0];
}

/** The most likely token the gate lets through, whatever its probability; -1 when there is none. */
function likeliest(logits: Float32Array, allow: (token: number) => boolean) {
  let best = -1;
  for (let token = 0; token < logits.length; token++) if ((best < 0 || logits[token] > logits[best]) && allow(token)) best = token;
  return best;
}

const bare = (word: string) => word.replace(/^[^가-힣A-Za-z0-9]+|[^가-힣A-Za-z0-9]+$/g, "");

/** Why a free reply cannot be shown, or null when it can. */
export function freeReplyProblem(reply: string, conversation: string, lexicon: Set<string>): string | null {
  const text = reply.trim();
  if (text.length < 2) return "empty";
  if (text.length > 240) return "too long";
  if (/□/.test(text)) return "unknown character";
  if (!/[.?!…요다죠]["'’”)]?$/.test(text)) return "unfinished";
  const sentences = sentencesOf(text);
  if (new Set(sentences).size !== sentences.length) return "repeats a sentence";
  if (/(.{6,})\1/.test(text.replace(/\s+/g, "")) || /(?:^|\s)(\S+)\s+\1(?=[\s.,?!]|$)/.test(text)) return "repeats itself";
  // A number is only said when it was given: in the conversation, or one of the public helplines.
  for (const number of text.match(/\d[\d,-]*\d|\d/g) ?? []) if (!KNOWN_NUMBERS.has(number) && !conversation.includes(number)) return "number not given: " + number;
  // A word is one a person wrote into a reply, or one copied from the conversation.
  const copied = copyGate(conversation);
  let named = false;
  for (const raw of text.split(/\s+/)) {
    const word = bare(raw);
    if (/[\u1100-\u11ff]/.test(word)) return "unfinished syllable";
    // "… 님" and "… 때문에" need the name or the cause before them.
    if (AFTER_A_COPY.test(word) && !named) return "nothing named before: " + word;
    named = !!word && !lexicon.has(word) && copied.whole(word);
    if (!word || lexicon.has(word)) continue;
    if (!copied.whole(word)) return "word not from the lexicon or the conversation: " + word;
  }
  return null;
}

/** Particles and endings that may follow a copied word, or be dropped from the word it was copied from. */
const PARTICLES = [
  "이에요", "예요", "이야", "야", "입니다", "이라고", "라고", "이라서", "라서", "이랑", "랑", "은", "는", "이", "가", "을", "를", "의", "도", "만",
  "에", "에서", "에게", "한테", "께", "께서", "와", "과", "으로", "로", "부터", "까지", "처럼", "보다", "님", "씨", "이요", "요", "이죠", "죠",
];

/**
 * What a reply may copy from the conversation: its words, with or without the
 * particle they carried, and with a particle of the reply's own. A piece of a
 * word ("김" from "김하나") is not a copy.
 */
function copyGate(conversation: string) {
  const stems = new Set<string>();
  for (const token of conversation.normalize("NFC").split(/[^가-힣A-Za-z0-9]+/)) {
    if (!token) continue;
    stems.add(token);
    for (const particle of PARTICLES) if (token.length > particle.length && token.endsWith(particle)) stems.add(token.slice(0, -particle.length));
  }
  const list = [...stems];
  return {
    /** Is this a word of the conversation, give or take a particle? */
    whole: (word: string) => list.some((stem) => word === stem || (word.startsWith(stem) && PARTICLES.includes(word.slice(stem.length)))),
    /** Could this still become one? */
    begins: (word: string) =>
      list.some((stem) => stem.startsWith(word) || (word.startsWith(stem) && PARTICLES.some((particle) => particle.startsWith(word.slice(stem.length))))),
  };
}

const prefixSets = new WeakMap<Set<string>, Set<string>>();
/** Every beginning of every lexicon word, so a word can be checked while it is still being written. */
function prefixesOf(lexicon: Set<string>) {
  let prefixes = prefixSets.get(lexicon);
  if (!prefixes) {
    prefixes = new Set();
    for (const word of lexicon) for (let length = 1; length <= word.length; length++) prefixes.add(word.slice(0, length));
    prefixSets.set(lexicon, prefixes);
  }
  return prefixes;
}

/** The last two words of what has been written, from its token pieces: [the one before, the one being written]. */
function lastWords(pieces: string[]): [string, string] {
  const words: string[] = [];
  for (const piece of pieces) {
    if (piece.startsWith("▁") || !words.length) words.push(piece.replace(/^▁/, ""));
    else words[words.length - 1] += piece;
  }
  return [words[words.length - 2] ?? "", words[words.length - 1] ?? ""];
}

const MARKERS = ["님", "때문"];
const AFTER_A_COPY = /^(?:님|때문)/;
const LETTER = "가-힣A-Za-z0-9";
const leading = new RegExp(`^[^${LETTER}\u1100-\u11ff]+`);
const closes = new RegExp(`[^${LETTER}\u1100-\u11ff]$`);

/**
 * Write a reply token by token. A token is only taken if the word it belongs
 * to can still become one a free reply may say: a word a person wrote into a
 * training reply, or a word copied from the conversation. The model therefore
 * cannot name a cause or a person the user did not mention.
 */
function writeFree(
  session: Session, promptEnd: number, tokenizer: Tokenizer, random: () => number, limit: number, temperature: number, conversation: string, lexicon: Set<string>,
) {
  const eot = tokenizer.special["<eot>"];
  const prefixes = prefixesOf(lexicon);
  const copied = copyGate(conversation);
  const whole = (raw: string) => {
    const word = bare(raw.normalize("NFC"));
    return !word || lexicon.has(word) || copied.whole(word);
  };
  const begins = (raw: string) => {
    // A syllable being spelled out with jamo may be waiting for its vowel; any other loose jamo is noise.
    const word = raw.normalize("NFC").replace(leading, "").replace(/[\u1100-\u1112]$/, "");
    if (/[\u1100-\u11ff]/.test(word)) return false;
    return !word || prefixes.has(word) || copied.begins(word);
  };
  /** "… 님" and "… 때문에" speak of someone or something the user named: the word before must be a copied one. */
  const namesSomething = (raw: string) => {
    const word = bare(raw.normalize("NFC"));
    return !!word && !lexicon.has(word) && copied.whole(word);
  };
  const copying = (raw: string) => {
    const word = raw.normalize("NFC").replace(leading, "");
    return !!word && !prefixes.has(word) && copied.begins(word);
  };
  // The session holds the prompt; `promptEnd` is its last token, re-fed to get the distribution after it.
  const base = session.length - 1;
  const out: number[] = [];
  const scores: number[] = [];
  /** Tokens that led nowhere, by the position they were tried at. */
  const refused = new Map<number, Set<number>>();
  let word = "";
  /** The word before the one being written. */
  let previous = "";
  /**
   * In the authored replies a word taken from the user is always followed by "님" or "때문에" ("○○ 님, 반가워요",
   * "○○ 때문에 힘드셨겠어요"), and those two always follow such a word. The same holds here, in both directions.
   */
  const follows = (before: string, raw: string) => {
    const text = raw.normalize("NFC").replace(leading, "");
    if (!namesSomething(before)) return !AFTER_A_COPY.test(text);
    return AFTER_A_COPY.test(text) || MARKERS.some((marker) => marker.startsWith(text));
  };
  const allow = (token: number) => {
    if (refused.get(out.length)?.has(token)) return false;
    if (token === eot) return out.length > 0 && whole(word) && !namesSomething(word);
    if (token < tokenizer.reserved) return false;
    const piece = tokenizer.piece(token);
    if (piece.startsWith("▁")) return whole(word) && begins(piece.slice(1)) && follows(word, piece.slice(1));
    const next = word + piece;
    if (!follows(previous, next)) return false;
    // Punctuation closes a word: what stands before it must be a whole word, and not a bare copy.
    return closes.test(next) ? whole(next) && !namesSomething(next) : begins(next);
  };
  /** The distribution over the token at position `at` of the reply. */
  const distributionAt = (at: number) => {
    session.rewind(base + at);
    return session.step(at ? out[at - 1] : promptEnd)!;
  };
  const likelihood = () => scores.reduce((sum, score) => sum + score, 0) / (scores.length || 1);
  let current = distributionAt(0);
  let retreats = 0;
  while (out.length < limit) {
    let token = sampleToken(current, allow, random, temperature, 0.9);
    // A word that can only be a copy of the user's own (a name the model never saw) is finished as the user wrote it,
    // however unlikely the model finds the next piece.
    if (token < 0 && copying(word)) token = likeliest(current, allow);
    if (token < 0) {
      // No token can continue this word. Go back to where the word began and begin it differently.
      let start = out.length - 1;
      while (start > 0 && !tokenizer.piece(out[start]).startsWith("▁")) start--;
      if (start < 0 || ++retreats > 8) break;
      (refused.get(start) ?? refused.set(start, new Set()).get(start)!).add(out[start]);
      out.length = start;
      scores.length = start;
      [previous, word] = lastWords(out.map((id) => tokenizer.piece(id)));
      current = distributionAt(start);
      continue;
    }
    scores.push(current[token]);
    if (token === eot) return { text: tokenizer.decode(out), tokens: out.length, finished: true, likelihood: likelihood() };
    out.push(token);
    const piece = tokenizer.piece(token);
    if (piece.startsWith("▁")) [previous, word] = [word, piece.slice(1)];
    else word += piece;
    if (out.length >= limit) break;
    current = session.step(token)!;
  }
  return { text: tokenizer.decode(out), tokens: out.length, finished: false, likelihood: -Infinity };
}

// ---------------------------------------------------------------------------

function seedOf(text: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** One reply to one message. Never throws for ordinary input; without weights it answers with an authored line. */
export async function chat(input: ChatInput): Promise<ChatReply> {
  const started = now();
  const message = input.message.replace(/\s+/g, " ").trim();
  const history = (input.history ?? []).filter((turn) => turn.user && turn.reply);
  const random = mulberry32((input.seed ?? 0) + seedOf(message + "|" + history.length));
  const loaded = await loadRuntime();
  const fixed = (text: string, why: ChatReply["fixed"], extra: Partial<ChatReply> = {}): ChatReply => ({
    text, mode: "fixed", fixed: why, sources: [], model: CHAT_MODEL_NAME + " · 정해 둔 문장", tokens: { prompt: 0, reply: 0 }, milliseconds: Math.round(now() - started), ...extra,
  });
  if (!message) return fixed(FALLBACK[0], "fallback");

  // What the message is, and with it what the reply may quote: a computed answer, the next side of what was
  // just explained, or the passages the router proposes for a knowledge question.
  const tool = input.referenceDate ? runTool(message, input.referenceDate) : null;
  const before = history[history.length - 1];
  const reading = tool ? null : router().read(message, { afterPassage: !!before && quotedIn(before.reply).length > 0 });
  let passages: Passage[] = [];
  let hint = KNOW;
  if (tool) passages = [{ id: "tool:" + tool.kind, title: "계산", kind: "tool", sentences: [tool.sentence], hasMore: false }];
  else if (reading) {
    hint = reading.hint;
    const short = message.length <= 30;
    const next = short && (hint === MORE || MORE_CUE.test(message.trim())) ? nextPassage(history) : undefined;
    if (next === null) return fixed(EXHAUSTED[Math.floor(random() * EXHAUSTED.length)], "exhausted", { hint: MORE });
    if (next) {
      passages = [next];
      hint = MORE;
    } else if (hint === FOLLOW) {
      const again = short ? sameSituation(reading.aspect, history) : null;
      if (again) passages = [again];
    } else if (reading.route === "know")
      passages = reading.proposals.slice(0, input.passages ?? PASSAGES).flatMap(({ id }) => {
        const entry = entryOf(id);
        return entry ? [asPassage(entry)] : [];
      });
    // A follow-up with nothing to follow: the reply says it did not understand rather than guess another meaning.
    if (!passages.length && (hint === KNOW || hint === MORE || hint === FOLLOW)) hint = UNCLEAR;
  }
  if (!loaded) {
    // Without weights the app still answers what it can be sure of.
    if (tool) return fixed(tool.sentence, "tool", { tool: tool.kind, hint });
    return fixed(FALLBACK[0], "unavailable", { hint });
  }
  const { model, tokenizer, lexicon } = loaded;
  const context = model.config.context;
  const label = `${CHAT_MODEL_NAME} · ${loaded.name}`;

  // The model reads earlier turns only where its reply depends on them: a name told before, or the answer a follow-up continues.
  const read = hint === NAME_ASK ? sinceName(history) : passages.length && (hint === MORE || hint === FOLLOW) ? history.slice(-1) : [];
  const prompt = encodePrompt(tokenizer, { history: read, passages: passages.map((passage) => passage.sentences), user: message, hint }, context, 160);
  const session = createSession(model);
  let logits: Float32Array | null = null;
  for (let i = 0; i < prompt.tokens.length; i++) logits = session.step(prompt.tokens[i], i === prompt.tokens.length - 1);
  const afterPrompt = session.length;
  const mark = tokenizer.special["<ctx>"];
  const groundedProbability = Math.exp(logits![mark]);

  if (passages.length) {
    const marked = session.step(mark)!;
    const written = writeGrounded(session, marked, passages, tokenizer, random, context);
    if (written)
      return {
        text: written.text, mode: "grounded", model: label + " · 지식 문단 인용", hint,
        sources: written.used.filter((at) => passages[at].kind !== "tool").map((at) => ({ id: passages[at].id, title: passages[at].title })),
        tool: tool?.kind, groundedProbability, tokens: { prompt: prompt.tokens.length, reply: written.tokens }, milliseconds: Math.round(now() - started),
      };
    // The passage did not fit in what is left of the context.
    return tool ? fixed(tool.sentence, "tool", { tool: tool.kind, hint }) : fixed(FALLBACK[0], "fallback", { hint, groundedProbability });
  }

  // Three replies are written, the first of them cautiously; of those that pass the checks, the one the model itself finds most likely is used.
  const conversation = [message, ...read.flatMap((turn) => [turn.user, turn.reply])].join(" ");
  let best: ReturnType<typeof writeFree> | null = null;
  for (const temperature of [0.5, 0.8, 0.9]) {
    session.rewind(afterPrompt);
    const written = writeFree(session, prompt.tokens[prompt.tokens.length - 1], tokenizer, random, Math.min(96, context - afterPrompt - 1), temperature, conversation, lexicon);
    const problem = written.finished ? freeReplyProblem(written.text, conversation, lexicon) : "did not end";
    input.onCandidate?.(written.text, problem);
    if (!problem && (!best || written.likelihood > best.likelihood)) best = written;
  }
  if (best)
    return {
      text: best.text, mode: "free", sources: [], model: label + " · 자유 생성", hint, groundedProbability,
      tokens: { prompt: prompt.tokens.length, reply: best.tokens }, milliseconds: Math.round(now() - started),
    };
  return fixed(FALLBACK[Math.floor(random() * FALLBACK.length)], "fallback", { hint, groundedProbability });
}
