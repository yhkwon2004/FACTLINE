/**
 * Measures the conversation model end to end: router, model and decoding
 * together, on messages with a known right answer.
 *
 *   node --import tsx scripts/llm/evaluate.ts --set dev
 *   node --import tsx scripts/llm/evaluate.ts --set test --write
 *   node --import tsx scripts/llm/evaluate.ts --set valid --weights ai/llm/build/main/best.bin --router ai/llm/build/router-train.json
 *
 * Sets:
 *   dev, test  ai/data/llm-eval.json, written by hand before any output was seen. `test` prints and
 *              stores totals only; its individual answers are never listed.
 *   valid      generated conversations whose wording and topics were kept out of training. Scored
 *              with the weights and the router that never saw them (pass --weights and --router).
 *              Typing noise (a dropped mark, a joined space) can turn a held-out message into one
 *              that training also contains, so the messages are looked up in the training tokens
 *              and those never seen are also counted on their own.
 *
 * A reply counts as right when
 *   know      it quotes one of the expected knowledge passages
 *   chat      of all groups of authored replies, the one it resembles most is an expected one
 *   contains  it contains the expected text (a computed date or amount, a name)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { chat, tokenizerHash, useRuntime, type ChatReply } from "../../src/domain/ai/llm/chat";
import { parameterShapes } from "../../src/domain/ai/nn/transformer";
import { EXHAUSTED } from "../../src/domain/ai/llm/phrases";
import { encodePrompt } from "../../src/domain/ai/llm/prompt";
import { useRouter } from "../../src/domain/ai/llm/router";
import { createTokenizer } from "../../src/domain/ai/llm/tokenizer";
import { SEED } from "./build";
import { createCorpus, type Sample } from "./corpus";
import { readModel, readTokens } from "./files";

const argument = (name: string) => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? undefined : (process.argv[at + 1] ?? "");
};
const set = argument("set") ?? "dev";
const limit = Number(argument("limit") ?? (set === "valid" ? 1200 : Infinity));
const passages = argument("passages") ? Number(argument("passages")) : undefined;
const weightsPath = argument("weights");
const routerPath = argument("router");

if (weightsPath) {
  const file = readModel(weightsPath);
  const weights: Record<string, Float32Array> = {};
  let at = 0;
  for (const [name, size] of parameterShapes(file.config)) {
    weights[name] = file.values.subarray(at, at + size);
    at += size;
  }
  const data = JSON.parse(readFileSync("src/domain/ai/llm/tokenizer.json", "utf8"));
  const lexicon = new Set<string>(JSON.parse(readFileSync("src/domain/ai/llm/lexicon.json", "utf8")));
  useRuntime({ model: { config: file.config, weights }, tokenizer: createTokenizer(data), lexicon, name: weightsPath, parameters: file.values.length });
  void tokenizerHash;
}
if (routerPath) useRouter(JSON.parse(readFileSync(routerPath, "utf8")));

// --- Which group of authored replies a free reply resembles --------------------

const bigrams = (text: string) => {
  const clean = text.replace(/[^가-힣A-Za-z0-9]/g, "");
  const out = new Map<string, number>();
  for (let i = 0; i + 2 <= clean.length; i++) out.set(clean.slice(i, i + 2), (out.get(clean.slice(i, i + 2)) ?? 0) + 1);
  return out;
};
function dice(a: Map<string, number>, b: Map<string, number>) {
  let shared = 0, total = 0;
  for (const [gram, count] of a) {
    shared += Math.min(count, b.get(gram) ?? 0);
    total += count;
  }
  for (const count of b.values()) total += count;
  return total ? (2 * shared) / total : 0;
}
const references = [...createCorpus(SEED).references()].map(([key, replies]) => ({ key, grams: replies.map(bigrams) }));
function resembles(reply: string) {
  const grams = bigrams(reply);
  let best = { key: "", score: 0 };
  for (const { key, grams: candidates } of references) for (const candidate of candidates) {
    const score = dice(grams, candidate);
    if (score > best.score) best = { key, score };
  }
  return best;
}

// --- Items ----------------------------------------------------------------------

type Item = { user: string; history?: Array<[string, string]>; know?: string[]; chat?: string[]; contains?: string; kind: string; seen?: boolean };

/** Tells whether a message, as the model reads it, also ends a conversation of the training data. */
function seenInTraining() {
  const tokenizer = createTokenizer(JSON.parse(readFileSync("src/domain/ai/llm/tokenizer.json", "utf8")));
  const usr = tokenizer.special["<usr>"];
  const messages = new Set<string>();
  for (const { tokens } of readTokens("ai/llm/build/train.bin").sequences) {
    const from = tokens.lastIndexOf(usr) + 1;
    let to = from;
    while (to < tokens.length && tokens[to] >= tokenizer.reserved) to++;
    messages.add(tokens.slice(from, to).join(" "));
  }
  return (user: string) => {
    const { tokens } = encodePrompt(tokenizer, { history: [], passages: [], user }, 4096, 0);
    return messages.has(tokens.slice(2, -1).join(" "));
  };
}
const TODAY = "2026-12-01";

function items(): Item[] {
  if (set !== "valid") {
    const file = JSON.parse(readFileSync("ai/data/llm-eval.json", "utf8")) as Record<string, Array<Omit<Item, "kind">>>;
    return file[set].map((item) => ({ ...item, kind: item.know ? "know" : item.contains ? "contains" : (item.chat![0].split(":")[0]) }));
  }
  const samples = JSON.parse(readFileSync("ai/llm/build/valid.json", "utf8")) as Sample[];
  const seen = seenInTraining();
  return samples.slice(0, limit).flatMap((sample): Item[] => {
    const base = { user: sample.prompt.user, history: sample.prompt.history.map((turn) => [turn.user, turn.reply] as [string, string]), kind: sample.family, seen: seen(sample.prompt.user) };
    // The generated date questions were computed for other days than the one this script uses.
    if (sample.family === "tool") return [];
    if (sample.family === "know" || sample.family === "follow" || (sample.family === "more" && sample.key !== "exhausted")) return [{ ...base, know: [sample.key] }];
    if (sample.family === "name" && sample.key !== "unknown") return [{ ...base, contains: sample.reply.match(/(\S+) 님/)?.[1] ?? "" }];
    return [{ ...base, chat: [`${sample.family}:${sample.key}`] }];
  });
}

function right(item: Item, reply: ChatReply) {
  if (item.know) return reply.mode === "grounded" && reply.sources.some((source) => item.know!.includes(source.id));
  if (item.contains !== undefined) return item.contains.length > 0 && reply.text.includes(item.contains);
  if (item.chat!.includes("more:exhausted")) return EXHAUSTED.includes(reply.text);
  return reply.mode !== "grounded" && item.chat!.includes(resembles(reply.text).key);
}

const all = items();
const totals: Record<string, { items: number; right: number }> = {};
const unseen = { items: 0, right: 0 };
const modes: Record<string, number> = {};
const times: number[] = [];
const details: Array<Record<string, unknown>> = [];
let wronglyQuoted = 0, shouldNotQuote = 0, stock = 0, candidates = 0, rejected = 0;
for (const item of all) {
  const reply = await chat({
    message: item.user, history: (item.history ?? []).map(([user, text]) => ({ user, reply: text })), referenceDate: TODAY, passages,
    onCandidate: (_text, problem) => {
      candidates++;
      if (problem) rejected++;
    },
  });
  const ok = right(item, reply);
  const total = (totals[item.kind] ??= { items: 0, right: 0 });
  total.items++;
  if (ok) total.right++;
  if (item.seen === false) {
    unseen.items++;
    if (ok) unseen.right++;
  }
  modes[reply.mode] = (modes[reply.mode] ?? 0) + 1;
  if (reply.fixed === "fallback" || reply.fixed === "unavailable") stock++;
  if (!item.know && item.contains === undefined) {
    shouldNotQuote++;
    if (reply.mode === "grounded") wronglyQuoted++;
  }
  times.push(reply.milliseconds);
  if (set !== "test") details.push({ ok, kind: item.kind, user: item.user, expected: item.know ?? item.chat ?? item.contains, mode: reply.mode, sources: reply.sources.map((source) => source.id), resembles: reply.mode === "grounded" ? undefined : resembles(reply.text).key, p: reply.groundedProbability === undefined ? undefined : +reply.groundedProbability.toFixed(3), reply: reply.text });
}
times.sort((a, b) => a - b);
const sum = Object.values(totals).reduce((acc, total) => ({ items: acc.items + total.items, right: acc.right + total.right }), { items: 0, right: 0 });
const share = (count: number, total: number) => +(count / Math.max(1, total)).toFixed(4);
/** 95% Wilson interval for a proportion. */
function wilson(count: number, total: number) {
  if (!total) return [0, 0];
  const z = 1.96, p = count / total;
  const centre = (p + (z * z) / (2 * total)) / (1 + (z * z) / total);
  const half = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / (1 + (z * z) / total);
  return [+(centre - half).toFixed(4), +(centre + half).toFixed(4)];
}
const report = {
  set,
  measuredAt: new Date().toISOString(),
  weights: weightsPath ?? "src/domain/ai/llm/weights.json",
  router: routerPath ?? "src/domain/ai/llm/router.json",
  items: sum.items,
  right: sum.right,
  accuracy: share(sum.right, sum.items),
  interval95: wilson(sum.right, sum.items),
  ...(set === "valid"
    ? {
        messagesNeverInTraining: {
          note: "빼 둔 문형에서 나왔지만 입력 흉내(문장부호 생략, 띄어쓰기 붙임)를 거쳐 학습 메시지와 같아진 것을 뺀 문항",
          ...unseen, accuracy: share(unseen.right, unseen.items), interval95: wilson(unseen.right, unseen.items),
        },
      }
    : {}),
  byKind: Object.fromEntries(Object.entries(totals).map(([kind, total]) => [kind, { ...total, accuracy: share(total.right, total.items) }])),
  quotedWhenItShouldNot: { items: shouldNotQuote, quoted: wronglyQuoted, rate: share(wronglyQuoted, shouldNotQuote) },
  stockLineUsed: { count: stock, rate: share(stock, sum.items) },
  freeCandidates: { written: candidates, rejected, rate: share(rejected, candidates) },
  passagesShown: passages ?? "default",
  modes,
  milliseconds: { median: times[times.length >> 1], p90: times[Math.floor(times.length * 0.9)] },
};
if (set !== "test") {
  const shown = details.filter((detail) => !detail.ok).slice(0, Number(argument("show") ?? 40));
  for (const detail of shown) console.log(`✗ [${detail.kind}] ${detail.user}\n    expected ${JSON.stringify(detail.expected)} · ${detail.mode} ${JSON.stringify(detail.sources)} ${detail.resembles ?? ""} p=${detail.p ?? "-"}\n    ${detail.reply}`);
  if (argument("all") !== undefined) for (const detail of details.filter((detail) => detail.ok)) console.log(`✓ [${detail.kind}] ${detail.user}\n    ${detail.reply}`);
}
console.log(JSON.stringify(report, null, 2));
if (argument("write") !== undefined) {
  const path = "ai/training/llm-eval.json";
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    /* first report */
  }
  writeFileSync(path, JSON.stringify({ ...existing, [set]: report }, null, 2) + "\n");
}
