/**
 * Turns the authored conversations into what the trainer reads.
 *
 *   node --import tsx scripts/llm/build.ts            # full corpus
 *   SAMPLES=8000 node --import tsx scripts/llm/build.ts   # a small one, to try the pipeline
 *
 * Writes the tokenizer and the reply lexicon into src/domain/ai/llm (they ship
 * with the app), token files into ai/llm/build (not committed; rebuilt from
 * this script), and counts into ai/training/llm-corpus.json.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { FEELINGS, GOOD_NEWS, INTENTS, NAME_GREET, NAME_RECALL, NAME_UNKNOWN, OUTSIDE, STATEMENT_REPLIES } from "../../ai/llm/dialogue";
import { knowledge } from "../../src/domain/ai/llm/knowledge";
import { expandAll } from "../../src/domain/ai/llm/pattern";
import { CLOSERS, EXHAUSTED, FALLBACK, MORE_OFFER, OPENERS } from "../../src/domain/ai/llm/phrases";
import { encodePrompt } from "../../src/domain/ai/llm/prompt";
import { createRouter, type RouterData } from "../../src/domain/ai/llm/router";
import { createTokenizer, trainTokenizer, type Tokenizer } from "../../src/domain/ai/llm/tokenizer";
import { createCorpus, type Sample } from "./corpus";

export const SEED = 20261201;
export const CONTEXT = 384;
const VOCABULARY = Number(process.env.VOCABULARY ?? 3200);
const SAMPLES = Number(process.env.SAMPLES ?? 80000);
const VALID = Number(process.env.VALID ?? Math.max(400, Math.round(SAMPLES / 25)));

/** How much each kind of token counts in the loss. The reply is what the model is for. */
const WEIGHT = { control: 0.2, history: 0.2, context: 0.1, user: 0.3, reply: 1 } as const;

export type EncodedSample = { tokens: number[]; weights: number[] };

/** One conversation as tokens: the prompt, the reply, and the end-of-turn mark. */
export function encodeSample(tokenizer: Tokenizer, sample: Sample, context = CONTEXT): EncodedSample | null {
  // A reply that quotes a passage starts with the passage mark; reading that mark back is how the app asks the model whether a passage applies.
  const reply = [...(sample.grounded ? [tokenizer.special["<ctx>"]] : []), ...tokenizer.encode(sample.reply)];
  const prompt = encodePrompt(tokenizer, { ...sample.prompt, hint: sample.hint }, context, reply.length + 1);
  const tokens = [...prompt.tokens, ...reply, tokenizer.special["<eot>"]];
  if (tokens.length > context + 1 || tokens.includes(tokenizer.special["<unk>"]) && sample.family !== "name") return null;
  const weights = [...prompt.roles.map((role) => WEIGHT[role]), ...reply.map(() => 1), 1];
  return { tokens, weights };
}

/** File layout: "EUML", version, vocabulary, context, count; then per sequence a length, its tokens (u16) and weights (u8, in hundredths). */
function writeTokens(path: string, vocabulary: number, sequences: EncodedSample[]) {
  const total = sequences.reduce((sum, s) => sum + s.tokens.length, 0);
  const buffer = Buffer.alloc(20 + sequences.length * 2 + total * 3);
  buffer.write("EUML", 0, "latin1");
  buffer.writeUInt32LE(1, 4);
  buffer.writeUInt32LE(vocabulary, 8);
  buffer.writeUInt32LE(CONTEXT, 12);
  buffer.writeUInt32LE(sequences.length, 16);
  let at = 20;
  for (const { tokens, weights } of sequences) {
    buffer.writeUInt16LE(tokens.length, at);
    at += 2;
    for (const token of tokens) {
      buffer.writeUInt16LE(token, at);
      at += 2;
    }
    for (const weight of weights) buffer.writeUInt8(Math.round(weight * 100), at++);
  }
  writeFileSync(path, buffer);
  return total;
}

const wordsOf = (text: string) => text.replace(/\$[a-z]+/g, " ").split(/\s+/).map((word) => word.replace(/^[^가-힣A-Za-z0-9]+|[^가-힣A-Za-z0-9]+$/g, "")).filter(Boolean);

/** Every word a person wrote into a free reply. A free reply may use these words and words it copies from the conversation, nothing else. */
function replyLexicon() {
  const patterns = [
    ...INTENTS.flatMap((intent) => intent.say), ...GOOD_NEWS.flatMap((intent) => intent.say),
    ...FEELINGS.flatMap((feeling) => [feeling.reflect, ...feeling.reply]), ...OUTSIDE.flatMap((family) => family.say),
    ...STATEMENT_REPLIES, ...NAME_GREET, ...NAME_RECALL, ...NAME_UNKNOWN, ...EXHAUSTED, ...FALLBACK, ...CLOSERS, MORE_OFFER, ...Object.values(OPENERS).flat(),
    "때문에",
  ];
  const words = new Set<string>();
  for (const pattern of patterns) for (const sentence of expandAll(pattern.replace(/\$[a-z]+/g, " "), 5000)) for (const word of wordsOf(sentence)) words.add(word);
  return [...words].sort();
}

if (process.argv[1]?.endsWith("build.ts")) {
  const started = Date.now();
  // The router trained without the held-out patterns reads each message, as the app's router will (see corpus.ts).
  const routerPath = "ai/llm/build/router-train.json";
  if (!existsSync(routerPath)) throw new Error("train the router first: node --import tsx scripts/llm/train-router.ts");
  const router = createRouter(JSON.parse(readFileSync(routerPath, "utf8")) as RouterData);
  const corpus = createCorpus(SEED, router);
  const train = corpus.generate(SAMPLES, "train");
  const valid = corpus.generate(VALID, "valid");

  const texts = function* () {
    for (const sample of train) {
      yield sample.prompt.user;
      yield sample.reply;
      for (const exchange of sample.prompt.history) yield exchange.user;
    }
    // Knowledge and fixed phrases are added once more so none of their characters is ever rare.
    for (const entry of knowledge()) yield entry.body.join(" ");
    yield [...CLOSERS, ...EXHAUSTED, ...FALLBACK, MORE_OFFER, ...Object.values(OPENERS).flat()].join(" ");
  };
  const data = trainTokenizer(texts(), VOCABULARY, 3, router.hints);
  const tokenizer = createTokenizer(data);

  const encode = (samples: Sample[]) => {
    const kept: Sample[] = [];
    const encoded: EncodedSample[] = [];
    for (const sample of samples) {
      const one = encodeSample(tokenizer, sample);
      if (!one) continue;
      kept.push(sample);
      encoded.push(one);
    }
    return { kept, encoded };
  };
  const trainSet = encode(train);
  const validSet = encode(valid);
  // For the short final pass: conversations drawn from every pattern, held-out ones included.
  const allSet = encode(corpus.generate(Math.round(SAMPLES / 8), "all"));

  mkdirSync("ai/llm/build", { recursive: true });
  const trainTokens = writeTokens("ai/llm/build/train.bin", tokenizer.size, trainSet.encoded);
  const validTokens = writeTokens("ai/llm/build/valid.bin", tokenizer.size, validSet.encoded);
  const allTokens = writeTokens("ai/llm/build/all.bin", tokenizer.size, allSet.encoded);
  writeFileSync("ai/llm/build/valid.json", JSON.stringify(validSet.kept));
  writeFileSync("ai/llm/build/samples.json", JSON.stringify(trainSet.kept.slice(0, 400), null, 1));
  writeFileSync("src/domain/ai/llm/tokenizer.json", JSON.stringify(data));
  const lexicon = replyLexicon();
  writeFileSync("src/domain/ai/llm/lexicon.json", JSON.stringify(lexicon));

  const families = (samples: Sample[]) => {
    const counts: Record<string, number> = {};
    for (const sample of samples) counts[sample.family] = (counts[sample.family] ?? 0) + 1;
    return counts;
  };
  const lengths = trainSet.encoded.map((s) => s.tokens.length).sort((a, b) => a - b);
  const replyTokens = trainSet.encoded.reduce((sum, s) => sum + s.weights.filter((w) => w === 1).length, 0);
  const report = {
    version: 1,
    builtAt: new Date().toISOString(),
    seed: SEED,
    source: "이 저장소에서 작성한 지식 문장과 대화 문형만 사용. 외부 말뭉치·사전학습 가중치 없음.",
    knowledge: { passages: knowledge().length, sentences: knowledge().reduce((sum, entry) => sum + entry.body.length, 0) },
    tokenizer: { vocabulary: tokenizer.size, characters: data.characters.length, merges: data.merges.length, hints: router.hints.length },
    context: CONTEXT,
    train: { conversations: trainSet.kept.length, dropped: train.length - trainSet.kept.length, tokens: trainTokens, replyTokens, families: families(trainSet.kept) },
    valid: { conversations: validSet.kept.length, dropped: valid.length - validSet.kept.length, tokens: validTokens, families: families(validSet.kept), note: "학습에 쓰지 않은 질문 문형과 주제로만 만든 대화" },
    all: { conversations: allSet.kept.length, tokens: allTokens, note: "측정이 끝난 뒤 마무리 학습에만 쓰는, 빼 둔 문형까지 포함한 대화" },
    length: { median: lengths[lengths.length >> 1], p95: lengths[Math.floor(lengths.length * 0.95)], max: lengths[lengths.length - 1] },
    lexicon: lexicon.length,
    seconds: Math.round((Date.now() - started) / 1000),
  };
  writeFileSync("ai/training/llm-corpus.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}
