/**
 * Trains the assistant's language model from scratch.
 *
 *   node --import tsx scripts/train-generator.ts
 *
 * The model is the Transformer in src/domain/ai/nn/transformer.ts; the corpus
 * is the dialogue-act sentences in utterances.ts. Training, evaluation and
 * quantisation all happen here in TypeScript. The run is deterministic.
 *
 * Outputs src/domain/ai/models/generator.json (int8 weights) and
 * ai/training/generator-run.json (loss curve, per-act evaluation, samples).
 *
 * EVAL_ONLY=1 skips training and re-evaluates the shipped weights, for when
 * only the decoding constraints changed.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  corpusCharacters, corpusHash, createGenerator, createVocabulary, type SerializedGenerator,
} from "../src/domain/ai/nn/generator";
import { adamStep, backward, createAdam, forward, initParameters, parameterShapes, zeroLike, type TransformerConfig } from "../src/domain/ai/nn/transformer";
import { ACTS, UTTERANCES } from "../src/domain/ai/nn/utterances";
import { mulberry32, toBase64 } from "../src/domain/ai/softmax";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEIGHTS = path.join(root, "src/domain/ai/models/generator.json");
const REPORT = path.join(root, "ai/training/generator-run.json");

/** What the quantised model writes under the decoding constraints, one sample per seed. */
function evaluate(model: SerializedGenerator) {
  const generator = createGenerator(model);
  if (!generator) throw new Error("The weights were trained on a different corpus. Train again.");
  const perAct = ACTS.map((act) => {
    const authored = new Set<string>(UTTERANCES[act]);
    const outputs: string[] = [];
    let valid = 0;
    const trials = 40;
    for (let seed = 1; seed <= trials; seed++) {
      const sentence = generator.sample(act, mulberry32(seed * 7919 + ACTS.indexOf(act)), 1);
      if (sentence) {
        valid++;
        outputs.push(sentence);
      }
    }
    const distinct = [...new Set(outputs)];
    const novel = distinct.filter((s) => !authored.has(s));
    return { act, authored: authored.size, trials, valid, distinct: distinct.length, novel: novel.length, samples: [...novel.slice(0, 4), ...distinct.filter((s) => authored.has(s)).slice(0, 1)] };
  });
  const totals = perAct.reduce((t, e) => ({ trials: t.trials + e.trials, valid: t.valid + e.valid, distinct: t.distinct + e.distinct, novel: t.novel + e.novel }), { trials: 0, valid: 0, distinct: 0, novel: 0 });
  console.log(`samples: ${totals.valid}/${totals.trials} valid · ${totals.distinct} distinct sentences · ${totals.novel} not in the corpus`);
  for (const e of perAct) console.log(`  ${e.act.padEnd(18)} valid ${String(e.valid).padStart(2)}/${e.trials} distinct ${String(e.distinct).padStart(2)} novel ${String(e.novel).padStart(2)}  ${e.samples[0] ?? ""}`);
  return {
    note: "One sample per seed from the quantised weights under the decoding constraints. A sample is valid when it ends, has the slots its act requires, and every clause is one a person wrote for that position of that act; a new sentence is therefore a recombination of authored clauses. Invalid samples are retried and then replaced by an authored sentence at run time.",
    ...totals,
    perAct,
  };
}

const SENTENCES = ACTS.reduce((sum, act) => sum + UTTERANCES[act].length, 0);
const LIMITATION =
  `이 모델은 이 앱의 안내 문장 ${SENTENCES}개로만 학습한 작은 언어 모델입니다. 일반 대화나 지식 질문에 답하는 모델이 아니며, 사건의 사실(이름·금액·날짜)은 모델이 쓰지 않고 기록에서 그대로 옮겨 넣습니다. 손실이 낮은 것은 적은 문장을 외웠다는 뜻이며 한국어 일반 능력을 뜻하지 않습니다. 모델이 쓴 문장은 절마다 사람이 쓴 표현과 대조해 통과한 것만 쓰므로, 새 문장은 사람이 쓴 절을 다시 조합한 것입니다.`;

if (process.env.EVAL_ONLY) {
  const report = JSON.parse(readFileSync(REPORT, "utf8"));
  report.limitation = LIMITATION;
  report.evaluation = evaluate(JSON.parse(readFileSync(WEIGHTS, "utf8")) as SerializedGenerator);
  writeFileSync(REPORT, JSON.stringify(report, null, 1) + "\n");
  process.exit(0);
}
const EPOCHS = Number(process.env.EPOCHS) || 60;
const BATCH = 8;
const PEAK_RATE = 3e-3;
const SEED = 42;

const characters = corpusCharacters();
const vocabulary = createVocabulary(characters);
const sequences = ACTS.flatMap((act) => UTTERANCES[act].map((sentence) => vocabulary.encode(act, sentence)));
const longest = Math.max(...sequences.map((s) => s.length));
const config: TransformerConfig = { vocab: vocabulary.size, context: longest + 8, width: 48, heads: 4, layers: 2, hidden: 96 };
const tokens = sequences.reduce((sum, s) => sum + s.length - 1, 0);
const count = parameterShapes(config).reduce((sum, [, size]) => sum + size, 0);
console.log(`${sequences.length} sentences · ${ACTS.length} acts · ${tokens} tokens · vocabulary ${vocabulary.size} · ${count.toLocaleString()} parameters`);

const random = mulberry32(SEED);
const parameters = initParameters(config, random);
const adam = createAdam(parameters);
const steps = Math.ceil(sequences.length / BATCH) * EPOCHS;
const curve: Array<{ epoch: number; loss: number }> = [];
const started = performance.now();
let step = 0;

for (let epoch = 1; epoch <= EPOCHS; epoch++) {
  const order = sequences.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  let total = 0;
  for (let at = 0; at < order.length; at += BATCH) {
    const batch = order.slice(at, at + BATCH);
    const gradients = zeroLike(parameters);
    for (const index of batch) {
      const run = forward(config, parameters, sequences[index]);
      total += run.loss * (sequences[index].length - 1);
      backward(config, parameters, run.cache, gradients);
    }
    for (const name in gradients) for (let i = 0; i < gradients[name].length; i++) gradients[name][i] /= batch.length;
    // Linear warm-up, then cosine decay to a tenth of the peak rate.
    step++;
    const warm = Math.min(1, step / 60);
    const rate = PEAK_RATE * warm * (0.1 + 0.9 * 0.5 * (1 + Math.cos((Math.PI * step) / steps)));
    adamStep(parameters, gradients, adam, rate);
  }
  const loss = total / tokens;
  curve.push({ epoch, loss: +loss.toFixed(4) });
  if (epoch === 1 || epoch % 5 === 0 || epoch === EPOCHS)
    console.log(`epoch ${String(epoch).padStart(3)} · loss ${loss.toFixed(4)} nats/token · ${((performance.now() - started) / 1000).toFixed(0)}s`);
}
const seconds = (performance.now() - started) / 1000;

// Quantise each tensor to int8 with its own scale; the browser loads these.
const tensors: SerializedGenerator["tensors"] = {};
for (const [name] of parameterShapes(config)) {
  const values = parameters[name];
  let peak = 0;
  for (const value of values) if (Math.abs(value) > peak) peak = Math.abs(value);
  const scale = peak / 127 || 1;
  const bytes = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) bytes[i] = Math.round(values[i] / scale) & 255;
  tensors[name] = { scale, data: toBase64(bytes) };
}
const model: SerializedGenerator = { config, acts: [...ACTS], characters, corpusHash: corpusHash(), tensors };
const body = JSON.stringify(model);
writeFileSync(WEIGHTS, body);

// Evaluate the weights as shipped.
const evaluation = evaluate(model);

writeFileSync(
  REPORT,
  JSON.stringify(
    {
      model: "eum-generator",
      description:
        "Decoder-only Transformer implemented and trained from scratch in TypeScript (forward pass, hand-derived backward pass, Adam). Character-level, conditioned on a dialogue act. No pretrained weights.",
      config,
      parameters: count,
      corpus: { sentences: sequences.length, acts: ACTS.length, tokens, characters: characters.length, hash: corpusHash() },
      optimizer: { algorithm: "Adam (β1 0.9, β2 0.98), gradient clipping 1.0, warm-up then cosine decay", peakRate: PEAK_RATE, batch: BATCH, epochs: EPOCHS, seed: SEED },
      seconds: +seconds.toFixed(1),
      finalLoss: curve.at(-1)!.loss,
      loss: curve,
      weights: { bytes: Buffer.byteLength(body), sha256: createHash("sha256").update(body).digest("hex"), quantisation: "int8 per tensor" },
      evaluation,
      limitation: LIMITATION,
    },
    null,
    1,
  ) + "\n",
);

console.log(`trained in ${seconds.toFixed(0)}s · weights ${(Buffer.byteLength(body) / 1024).toFixed(0)} KB`);
