/**
 * Free conversation with the in-house language model.
 *
 * A reply is written in one of two ways, and the model chooses which:
 *
 *   grounded  The message is about something a knowledge passage covers, or it
 *             is a date or amount question that was computed. The passage is
 *             put in front of the model; the model marks its reply as quoting
 *             it and then writes under a grammar that only lets it say the
 *             passage's sentences as written, with an authored opening or
 *             closing line. A fact, a deadline or a phone number therefore
 *             cannot be reworded or invented.
 *   free      Everything else: greetings, feelings, questions about the
 *             assistant, things it cannot help with. The model writes token by
 *             token. What it wrote is then checked: it may use the words people
 *             wrote into its training replies and words it copied from the
 *             conversation, and no number it was not given. Three replies
 *             are written; the most likely one that passes is used, and if
 *             none passes an authored line is used instead.
 *
 * Nothing here contacts a server. The same code runs in the browser and in a
 * server function.
 */
import { mulberry32 } from "../softmax";
import { CONCEPTS, GUIDES, SITUATIONS, ASPECTS, knowledge, type Knowledge } from "./knowledge";
import { createSession, loadModel, type Model, type SerializedModel, type Session } from "./model";
import { CLOSERS, EXHAUSTED, FALLBACK, KNOWN_NUMBERS, MORE_OFFER, OPENERS, type PassageKind } from "./phrases";
import { encodePrompt, type Exchange } from "./prompt";
import { proposePassages, router } from "./router";
import { createTokenizer, type Tokenizer, type TokenizerData } from "./tokenizer";
import { runTool, type ToolKind } from "./tools";

export const CHAT_MODEL_NAME = "이음 대화 모델";

export type ChatInput = {
  message: string;
  /** Earlier turns of this conversation, oldest first. */
  history?: Exchange[];
  /** Today as YYYY-MM-DD, for date questions. */
  referenceDate?: string;
  /** Changes the wording of free replies; the same seed gives the same reply. */
  seed?: number;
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
  /** The model's own probability that a passage it was shown answers the message. */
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
/** Passages the router proposes for the message, best first. Whether one really answers it is the model's call. */
export function findPassages(message: string, limit = 2): Passage[] {
  return proposePassages(message, limit).flatMap(({ id }) => {
    const entry = entryOf(id);
    return entry ? [asPassage(entry)] : [];
  });
}

const sentencesOf = (text: string) => text.replace(/\s+/g, " ").trim().split(/(?<=[.?!])\s+/).filter(Boolean);

/** The knowledge passages an earlier reply quoted, found by its sentences. */
function quotedIn(reply: string): string[] {
  const said = new Set(sentencesOf(reply));
  return knowledge().filter((entry) => entry.body.filter((sentence) => said.has(sentence)).length >= Math.min(2, entry.body.length)).map((entry) => entry.id);
}

const MORE_CUE =
  /^(?:(?:더|좀\s*더|조금\s*더)\s*(?:자세히|구체적으로)?\s*(?:알려|말해|설명|얘기|이야기)|(?:그리고|또)요?[.?!\s]*$|또\s*(?:있어|뭐가)|더\s*(?:없어|있어)|다른\s*건요|계속(?:해\s*줘)?[.?!\s]*$|그\s*다음은)/;

/** "Tell me more" after a knowledge answer: the next side of the same situation, or nothing left. */
function followUp(message: string, history: Exchange[]): { passage: Passage | null } | null {
  if (message.length > 30 || !MORE_CUE.test(message.trim())) return null;
  const recent = history.slice(-3);
  const covered = new Set(recent.flatMap((turn) => quotedIn(turn.reply)));
  const last = [...recent].reverse().map((turn) => quotedIn(turn.reply)).find((ids) => ids.length);
  if (!last) return null;
  const next = meta(last[0]).next.find((id) => !covered.has(id));
  const entry = next ? entryOf(next) : undefined;
  return { passage: entry ? asPassage(entry) : null };
}

/**
 * A short question right after a situation was discussed ("그럼 증거는요?") names no
 * topic of its own. The situation is taken from the conversation and the side
 * asked about from the message; the model still decides whether to use it.
 */
function sameSituation(message: string, history: Exchange[]): Passage | null {
  if (message.length > 25) return null;
  const last = history.slice(-2).reverse().flatMap((turn) => quotedIn(turn.reply)).find((id) => meta(id).next.length);
  if (!last) return null;
  const { aspect } = router().aspect(message);
  const entry = entryOf(`${last.replace(/\.[a-z]+$/, "")}.${aspect}`);
  return entry ? asPassage(entry) : null;
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

export function tokenizerHash(data: TokenizerData) {
  let hash = 0x811c9dc5;
  const text = data.characters + "|" + data.merges.map((pair) => pair.join(",")).join(";");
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

function sampleToken(logits: Float32Array, banned: Set<number>, random: () => number, temperature: number, nucleus: number) {
  const ranked: Array<[number, number]> = [];
  let best = -Infinity;
  for (let token = 0; token < logits.length; token++) if (!banned.has(token) && logits[token] > best) best = logits[token];
  for (let token = 0; token < logits.length; token++) {
    if (banned.has(token) || logits[token] < best - 9) continue;
    ranked.push([token, Math.exp((logits[token] - best) / temperature)]);
  }
  ranked.sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((sum, [, weight]) => sum + weight, 0);
  // Nucleus sampling: only the most likely tokens that together carry `nucleus` of the probability.
  let kept = 0;
  let mass = 0;
  while (kept < ranked.length && mass < nucleus * total) mass += ranked[kept++][1];
  let roll = random() * mass;
  for (let i = 0; i < kept; i++) if ((roll -= ranked[i][1]) <= 0) return ranked[i][0];
  return ranked[0][0];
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
  for (const raw of text.split(/\s+/)) {
    const word = bare(raw);
    if (!word || lexicon.has(word)) continue;
    const least = word.length <= 2 ? word.length : Math.max(2, word.length - 3);
    let copied = false;
    for (let length = word.length; length >= least && !copied; length--) copied = conversation.includes(word.slice(0, length));
    if (!copied) return "word not from the lexicon or the conversation: " + word;
  }
  return null;
}

function writeFree(session: Session, logits: Float32Array, tokenizer: Tokenizer, random: () => number, limit: number, temperature: number) {
  const s = tokenizer.special;
  const banned = new Set<number>([s["<bos>"], s["<usr>"], s["<bot>"], s["<ctx>"], s["<sep>"], s["<unk>"]]);
  const out: number[] = [];
  let current = logits;
  /** Sum of the model's own log-probabilities of the tokens it wrote, the end mark included. */
  let logProbability = 0;
  while (out.length < limit) {
    const token = sampleToken(current, banned, random, temperature, 0.9);
    logProbability += current[token];
    if (token === s["<eot>"]) return { text: tokenizer.decode(out), tokens: out.length, finished: true, likelihood: logProbability / (out.length + 1) };
    out.push(token);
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

  // What the reply may quote: a computed answer, the next side of what was just explained, or what the search found.
  const tool = input.referenceDate ? runTool(message, input.referenceDate) : null;
  const more = tool ? null : followUp(message, history);
  if (more && !more.passage) return fixed(EXHAUSTED[Math.floor(random() * EXHAUSTED.length)], "exhausted");
  const passages: Passage[] = tool
    ? [{ id: "tool:" + tool.kind, title: "계산", kind: "tool", sentences: [tool.sentence], hasMore: false }]
    : more?.passage
      ? [more.passage]
      : findPassages(message);
  if (!tool && !more && !passages.length) {
    const again = sameSituation(message, history);
    if (again) passages.push(again);
  }
  if (!loaded) {
    // Without weights the app still answers what it can be sure of.
    if (tool) return fixed(tool.sentence, "tool", { tool: tool.kind });
    return fixed(FALLBACK[0], "unavailable");
  }
  const { model, tokenizer, lexicon } = loaded;
  const context = model.config.context;
  const label = `${CHAT_MODEL_NAME} · ${loaded.name}`;

  const prompt = encodePrompt(tokenizer, { history, passages: passages.map((passage) => passage.sentences), user: message }, context, 160);
  const session = createSession(model);
  let logits: Float32Array | null = null;
  for (let i = 0; i < prompt.tokens.length; i++) logits = session.step(prompt.tokens[i], i === prompt.tokens.length - 1);
  const afterPrompt = session.length;
  const mark = tokenizer.special["<ctx>"];
  const groundedProbability = passages.length ? Math.exp(logits![mark]) : undefined;

  if (passages.length && (tool || more || groundedProbability! >= 0.5)) {
    const marked = session.step(mark)!;
    const written = writeGrounded(session, marked, passages, tokenizer, random, context);
    if (written) {
      return {
        text: written.text, mode: "grounded", model: label + " · 지식 문단 인용",
        sources: written.used.filter((at) => passages[at].kind !== "tool").map((at) => ({ id: passages[at].id, title: passages[at].title })),
        tool: tool?.kind, groundedProbability, tokens: { prompt: prompt.tokens.length, reply: written.tokens }, milliseconds: Math.round(now() - started),
      };
    }
    if (tool) return fixed(tool.sentence, "tool", { tool: tool.kind });
  }

  // Three replies are written, the first of them cautiously; of those that pass the checks, the one the model itself finds most likely is used.
  const conversation = [message, ...history.flatMap((turn) => [turn.user, turn.reply])].join(" ");
  let best: ReturnType<typeof writeFree> | null = null;
  for (const temperature of [0.5, 0.8, 0.9]) {
    // Decode from the end of the prompt: re-feeding its last token restores the distribution after it.
    session.rewind(afterPrompt - 1);
    const first = session.step(prompt.tokens[prompt.tokens.length - 1])!;
    const written = writeFree(session, first, tokenizer, random, Math.min(96, context - afterPrompt - 1), temperature);
    if (written.finished && !freeReplyProblem(written.text, conversation, lexicon) && (!best || written.likelihood > best.likelihood)) best = written;
  }
  if (best)
    return {
      text: best.text, mode: "free", sources: [], model: label + " · 자유 생성", groundedProbability,
      tokens: { prompt: prompt.tokens.length, reply: best.tokens }, milliseconds: Math.round(now() - started),
    };
  return fixed(FALLBACK[Math.floor(random() * FALLBACK.length)], "fallback", { groundedProbability });
}
