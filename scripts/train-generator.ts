/**
 * Trains the assistant's language model from scratch.
 *
 *   node --import tsx scripts/train-generator.ts --search   # compare settings on held-out sentences
 *   node --import tsx scripts/train-generator.ts            # train the shipped weights
 *   EVAL_ONLY=1 node --import tsx scripts/train-generator.ts # re-evaluate the shipped weights
 *
 * The model is the Transformer in src/domain/ai/nn/transformer.ts; the corpus
 * is the dialogue-act sentences in utterances.ts. Everything happens here in
 * TypeScript and every run is deterministic.
 *
 * Model selection. One sentence of every act is held out, the model is trained
 * on the rest, and the cross-entropy on the held-out sentences is recorded
 * after each epoch. This is done for each candidate setting on two different
 * held-out draws. The setting and the number of epochs with the lowest mean
 * held-out loss are written to ai/training/generator-search.json. The shipped
 * weights are then trained on all sentences with exactly that setting, the
 * same learning-rate schedule, stopped at the selected epoch.
 *
 * Outputs src/domain/ai/models/generator.json (int8 weights) and
 * ai/training/generator-run.json (loss curve, selection, per-act samples).
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  corpusCharacters, corpusHash, createGenerator, createVocabulary, type SerializedGenerator,
} from "../src/domain/ai/nn/generator";
import {
  adamStep, backward, createAdam, forward, initParameters, parameterShapes, zeroLike, type Parameters, type TransformerConfig,
} from "../src/domain/ai/nn/transformer";
import { ACTS, UTTERANCES } from "../src/domain/ai/nn/utterances";
import { mulberry32, toBase64 } from "../src/domain/ai/softmax";

const script = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(script), "..");
const WEIGHTS = path.join(root, "src/domain/ai/models/generator.json");
const REPORT = path.join(root, "ai/training/generator-run.json");
const SEARCH = path.join(root, "ai/training/generator-search.json");
const SEED = 42;
const BATCH = 8;
const PEAK_RATE = 3e-3;
/** Length of the learning-rate schedule when none is given. Training may stop earlier, at the selected epoch. */
const DEFAULT_SCHEDULE = 45;

type Hyper = {
  width: number; heads: number; layers: number; hidden: number;
  /** AdamW weight decay. */
  decay: number;
  /** Label smoothing ε. */
  smoothing: number;
  /** Dropout rate on the embedding and the residual branches. */
  dropout: number;
};
const BASE: Hyper = { width: 48, heads: 4, layers: 2, hidden: 96, decay: 0, smoothing: 0, dropout: 0 };
/** Settings compared on held-out sentences: each regulariser alone, then together, then more capacity. */
const CANDIDATES: Array<{ name: string; hyper: Hyper }> = [
  { name: "base", hyper: BASE },
  { name: "decay", hyper: { ...BASE, decay: 0.05 } },
  { name: "smoothing", hyper: { ...BASE, smoothing: 0.1 } },
  { name: "dropout", hyper: { ...BASE, dropout: 0.1 } },
  { name: "all-three", hyper: { ...BASE, decay: 0.05, smoothing: 0.1, dropout: 0.1 } },
  { name: "all-three, dropout 0.2", hyper: { ...BASE, decay: 0.05, smoothing: 0.1, dropout: 0.2 } },
  { name: "wider", hyper: { width: 64, heads: 4, layers: 2, hidden: 128, decay: 0.05, smoothing: 0.1, dropout: 0.1 } },
  { name: "wider and deeper", hyper: { width: 64, heads: 4, layers: 3, hidden: 128, decay: 0.05, smoothing: 0.1, dropout: 0.15 } },
];

const characters = corpusCharacters();
const vocabulary = createVocabulary(characters);
const corpus = ACTS.flatMap((act) => UTTERANCES[act].map((sentence) => ({ act, sentence, tokens: vocabulary.encode(act, sentence) })));
const longest = Math.max(...corpus.map((s) => s.tokens.length));
const configFor = (hyper: Hyper): TransformerConfig => ({
  vocab: vocabulary.size, context: longest + 8, width: hyper.width, heads: hyper.heads, layers: hyper.layers, hidden: hyper.hidden,
});
const countParameters = (config: TransformerConfig) => parameterShapes(config).reduce((sum, [, size]) => sum + size, 0);
const tokenCount = (sequences: number[][]) => sequences.reduce((sum, s) => sum + s.length - 1, 0);

/** One sentence of every act, drawn with the split's own seed. */
function heldOut(split: number) {
  const random = mulberry32(1000 + split);
  const chosen = new Set<string>();
  for (const act of ACTS) chosen.add(act + "\n" + UTTERANCES[act][Math.floor(random() * UTTERANCES[act].length)]);
  return {
    training: corpus.filter((s) => !chosen.has(s.act + "\n" + s.sentence)).map((s) => s.tokens),
    validation: corpus.filter((s) => chosen.has(s.act + "\n" + s.sentence)).map((s) => s.tokens),
  };
}

/** Mean cross-entropy per token, without smoothing or dropout. */
function crossEntropy(config: TransformerConfig, parameters: Parameters, sequences: number[][]) {
  let total = 0;
  for (const tokens of sequences) total += forward(config, parameters, tokens).loss * (tokens.length - 1);
  return total / tokenCount(sequences);
}

type Point = { epoch: number; loss: number; validation?: number };

function train(sequences: number[][], hyper: Hyper, schedule: number, stopAt: number, validation?: number[][], log = false) {
  const config = configFor(hyper);
  const random = mulberry32(SEED);
  const parameters = initParameters(config, random);
  const adam = createAdam(parameters);
  const noiseRandom = mulberry32(SEED + 1);
  const noise = {
    smoothing: hyper.smoothing,
    dropout: hyper.dropout ? { rate: hyper.dropout, random: noiseRandom } : undefined,
  };
  const steps = Math.ceil(sequences.length / BATCH) * schedule;
  const tokens = tokenCount(sequences);
  const curve: Point[] = [];
  const started = performance.now();
  let step = 0;
  for (let epoch = 1; epoch <= stopAt; epoch++) {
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
        const run = forward(config, parameters, sequences[index], noise);
        total += run.loss * (sequences[index].length - 1);
        backward(config, parameters, run.cache, gradients);
      }
      for (const name in gradients) for (let i = 0; i < gradients[name].length; i++) gradients[name][i] /= batch.length;
      // Linear warm-up, then cosine decay to a tenth of the peak rate.
      step++;
      const warm = Math.min(1, step / 60);
      const rate = PEAK_RATE * warm * (0.1 + 0.9 * 0.5 * (1 + Math.cos((Math.PI * Math.min(step, steps)) / steps)));
      adamStep(parameters, gradients, adam, rate, 1, hyper.decay);
    }
    // The training loss includes the regularisers; the held-out loss is plain cross-entropy.
    const point: Point = { epoch, loss: +(total / tokens).toFixed(4) };
    if (validation) point.validation = +crossEntropy(config, parameters, validation).toFixed(4);
    curve.push(point);
    if (log && (epoch === 1 || epoch % 5 === 0 || epoch === stopAt))
      console.log(`epoch ${String(epoch).padStart(3)} · loss ${point.loss.toFixed(4)} nats/token · ${((performance.now() - started) / 1000).toFixed(0)}s`);
  }
  return { config, parameters, curve, seconds: (performance.now() - started) / 1000 };
}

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
    note: "One sample per seed from the quantised weights. Decoding is constrained to the act's sentence grammar, so every sentence is one a person wrote for that position of that act and a new reply is a recombination of authored sentences. A sample is valid when it also has the slots its act requires and, if it is a new combination, does not say the same thing twice. Invalid samples are retried and then replaced by an authored reply at run time.",
    ...totals,
    perAct,
  };
}

const LIMITATION =
  `이 모델은 이 앱의 안내 문장 ${corpus.length}개로만 학습한 작은 언어 모델입니다. 일반 대화나 지식 질문에 답하는 모델이 아니며, 사건의 사실(이름·금액·날짜)은 모델이 쓰지 않고 기록에서 그대로 옮겨 넣습니다. 학습에서 빼 둔 문장의 손실은 같은 말뭉치 안에서의 일반화를 뜻할 뿐 한국어 일반 능력을 뜻하지 않습니다. 모델은 글자 단위로 쓰지만 사람이 그 자리에 쓴 문장만 이어 갈 수 있게 제한하므로, 새 답은 사람이 쓴 문장을 모델이 골라 다시 조합한 것입니다.`;

// --- One trial of the search, run as a child process -----------------------------------------
if (process.env.TRIAL) {
  const { name, hyper, split, schedule } = JSON.parse(process.env.TRIAL) as { name: string; hyper: Hyper; split: number; schedule: number };
  const { training, validation } = heldOut(split);
  const run = train(training, hyper, schedule, schedule, validation);
  process.stdout.write("RESULT " + JSON.stringify({ name, split, curve: run.curve, seconds: +run.seconds.toFixed(1) }) + "\n");
  process.exit(0);
}

// --- Search: every candidate on every split, a few at a time -----------------------------------
type Trial = {
  name: string; hyper: Hyper; parameters: number; bestEpoch: number; bestValidation: number; trainingLossThere: number; finalValidation: number;
  perSplit: Array<{ split: number; bestEpoch: number; bestValidation: number; seconds: number }>; meanCurve: Array<{ epoch: number; loss: number; validation: number }>;
};
type Stage = { scheduleEpochs: number; splits: number[]; trials: Trial[] };
/** Stages of an earlier search on the same corpus, including files written before stages existed. */
function savedStages(): Stage[] {
  if (!existsSync(SEARCH)) return [];
  const saved = JSON.parse(readFileSync(SEARCH, "utf8"));
  if (saved.corpus?.hash !== corpusHash()) return [];
  return saved.stages ?? [{ scheduleEpochs: saved.scheduleEpochs, splits: saved.splits, trials: saved.trials }];
}
/** Lowest mean held-out loss wins; within 0.01 nats the smaller model, then the shorter training, is preferred. */
function select(stages: Stage[]) {
  const all = stages.flatMap((stage) => stage.trials.map((trial) => ({ ...trial, scheduleEpochs: stage.scheduleEpochs })));
  const lowest = Math.min(...all.map((t) => t.bestValidation));
  const best = all.filter((t) => t.bestValidation <= lowest + 0.01).sort((a, b) => a.parameters - b.parameters || a.bestEpoch - b.bestEpoch || a.bestValidation - b.bestValidation)[0];
  return { name: best.name, hyper: best.hyper, scheduleEpochs: best.scheduleEpochs, epochs: best.bestEpoch, validation: best.bestValidation };
}

if (process.env.SEARCH || process.argv.includes("--search")) {
  const schedule = Number(process.env.SCHEDULE_EPOCHS) || DEFAULT_SCHEDULE;
  const splits = (process.env.SPLITS ?? "1,2").split(",").map(Number);
  // ONLY="wider,wider and deeper" re-runs a few settings, for example with a longer schedule.
  const only = process.env.ONLY?.split(",").map((name) => name.trim());
  const candidates = CANDIDATES.filter((c) => !only || only.includes(c.name));
  const jobs = candidates.flatMap((candidate) => splits.map((split) => ({ ...candidate, split, schedule })));
  const results: Array<{ name: string; split: number; curve: Point[]; seconds: number }> = [];
  const workers = Math.max(1, Math.min(Number(process.env.WORKERS) || cpus().length, jobs.length));
  console.log(`${corpus.length} sentences · ${ACTS.length} acts · ${jobs.length} trials on ${workers} processes · schedule ${schedule} epochs`);
  let next = 0;
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        const output = await new Promise<string>((resolve, reject) => {
          const child = spawn(process.execPath, ["--import", "tsx", script], {
            env: { ...process.env, SEARCH: "", TRIAL: JSON.stringify(job) }, stdio: ["ignore", "pipe", "inherit"],
          });
          let text = "";
          child.stdout.on("data", (chunk) => (text += chunk));
          child.on("error", reject);
          child.on("exit", (code) => (code === 0 ? resolve(text) : reject(new Error(`trial ${job.name} failed`))));
        });
        const line = output.split("\n").find((l) => l.startsWith("RESULT "));
        if (!line) throw new Error("trial without a result: " + job.name);
        const result = JSON.parse(line.slice(7));
        results.push(result);
        const best = result.curve.reduce((a: Point, b: Point) => (b.validation! < a.validation! ? b : a));
        console.log(`  ${job.name.padEnd(24)} split ${job.split} · best held-out ${best.validation!.toFixed(4)} at epoch ${best.epoch} · ${result.seconds}s`);
      }
    }),
  );
  const trials: Trial[] = candidates.map(({ name, hyper }) => {
    const mine = results.filter((r) => r.name === name).sort((a, b) => a.split - b.split);
    const mean = Array.from({ length: schedule }, (_, i) => ({
      epoch: i + 1,
      loss: +(mine.reduce((sum, r) => sum + r.curve[i].loss, 0) / mine.length).toFixed(4),
      validation: +(mine.reduce((sum, r) => sum + r.curve[i].validation!, 0) / mine.length).toFixed(4),
    }));
    const best = mean.reduce((a, b) => (b.validation < a.validation ? b : a));
    return {
      name, hyper, parameters: countParameters(configFor(hyper)),
      bestEpoch: best.epoch, bestValidation: best.validation, trainingLossThere: best.loss, finalValidation: mean[mean.length - 1].validation,
      perSplit: mine.map((r) => {
        const b = r.curve.reduce((x, y) => (y.validation! < x.validation! ? y : x));
        return { split: r.split, bestEpoch: b.epoch, bestValidation: b.validation!, seconds: r.seconds };
      }),
      meanCurve: mean,
    };
  });
  // A stage is one schedule length; running it again replaces it and keeps the others.
  const stages = [...savedStages().filter((stage) => stage.scheduleEpochs !== schedule), { scheduleEpochs: schedule, splits, trials }].sort((a, b) => a.scheduleEpochs - b.scheduleEpochs);
  const selected = select(stages);
  writeFileSync(
    SEARCH,
    JSON.stringify(
      {
        protocol:
          "One sentence of every act is held out and the model is trained on the rest; the held-out loss is plain cross-entropy per token. Each setting is run on every split with the same seed and schedule, and the curves are averaged. The setting, schedule and epoch with the lowest mean held-out loss are selected; within 0.01 nats the smaller model, then the shorter training, wins.",
        corpus: { sentences: corpus.length, acts: ACTS.length, hash: corpusHash(), heldOutPerSplit: ACTS.length },
        peakRate: PEAK_RATE, batch: BATCH, seed: SEED,
        selected,
        stages,
      },
      null,
      1,
    ) + "\n",
  );
  console.log("\nsetting                   params  best held-out  epoch  train loss there  held-out at the end");
  for (const t of trials)
    console.log(`${t.name === selected.name && schedule === selected.scheduleEpochs ? "→" : " "} ${t.name.padEnd(24)} ${String(t.parameters).padStart(6)}  ${t.bestValidation.toFixed(4).padStart(12)}  ${String(t.bestEpoch).padStart(5)}  ${t.trainingLossThere.toFixed(4).padStart(15)}  ${t.finalValidation.toFixed(4).padStart(12)}`);
  console.log(`selected: ‘${selected.name}’, schedule ${selected.scheduleEpochs}, stop at epoch ${selected.epochs} (held-out ${selected.validation})`);
  process.exit(0);
}

if (process.env.EVAL_ONLY) {
  const report = JSON.parse(readFileSync(REPORT, "utf8"));
  report.limitation = LIMITATION;
  report.evaluation = evaluate(JSON.parse(readFileSync(WEIGHTS, "utf8")) as SerializedGenerator);
  writeFileSync(REPORT, JSON.stringify(report, null, 1) + "\n");
  process.exit(0);
}

// --- The shipped weights: all sentences, the selected setting ---------------------------------
const stages = savedStages();
const usable = stages.length > 0;
if (!usable && existsSync(SEARCH)) console.log("The saved search was run on a different corpus; using the base setting. Run it with --search first.");
const chosen = usable ? select(stages) : null;
const search = usable ? JSON.parse(readFileSync(SEARCH, "utf8")) : null;
const hyper: Hyper = chosen ? chosen.hyper : BASE;
const schedule = Number(process.env.SCHEDULE_EPOCHS) || chosen?.scheduleEpochs || DEFAULT_SCHEDULE;
const epochs = Number(process.env.EPOCHS) || chosen?.epochs || schedule;
const sequences = corpus.map((s) => s.tokens);
const config = configFor(hyper);
const count = countParameters(config);
console.log(`${sequences.length} sentences · ${ACTS.length} acts · ${tokenCount(sequences)} tokens · vocabulary ${vocabulary.size} · ${count.toLocaleString()} parameters · ${chosen ? "selected setting ‘" + chosen.name + "’" : "base setting"} · schedule ${schedule}, stop at epoch ${epochs}`);
const { parameters, curve, seconds } = train(sequences, hyper, schedule, epochs, undefined, true);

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
const plainLoss = +crossEntropy(config, parameters, sequences).toFixed(4);

writeFileSync(
  REPORT,
  JSON.stringify(
    {
      model: "eum-generator",
      description:
        "Decoder-only Transformer implemented and trained from scratch in TypeScript (forward pass, hand-derived backward pass, AdamW, label smoothing, dropout). Character-level, conditioned on a dialogue act. No pretrained weights.",
      config,
      parameters: count,
      corpus: { sentences: sequences.length, acts: ACTS.length, tokens: tokenCount(sequences), characters: characters.length, hash: corpusHash() },
      optimizer: {
        algorithm: "AdamW (β1 0.9, β2 0.98), gradient clipping 1.0, warm-up then cosine decay",
        peakRate: PEAK_RATE, batch: BATCH, epochs, scheduleEpochs: schedule, seed: SEED,
        weightDecay: hyper.decay, labelSmoothing: hyper.smoothing, dropout: hyper.dropout,
      },
      selection: chosen
        ? {
            protocol: search.protocol,
            selected: chosen,
            compared: stages.flatMap((stage) =>
              stage.trials.map((t) => ({
                name: t.name, scheduleEpochs: stage.scheduleEpochs, splits: stage.splits.length, parameters: t.parameters,
                bestValidation: t.bestValidation, bestEpoch: t.bestEpoch, finalValidation: t.finalValidation,
              })),
            ),
            source: "ai/training/generator-search.json",
          }
        : null,
      seconds: +seconds.toFixed(1),
      finalLoss: curve.at(-1)!.loss,
      /** Cross-entropy of the training sentences without smoothing or dropout, for comparison across settings. */
      trainingCrossEntropy: plainLoss,
      loss: curve,
      weights: { bytes: Buffer.byteLength(body), sha256: createHash("sha256").update(body).digest("hex"), quantisation: "int8 per tensor" },
      evaluation,
      limitation: LIMITATION,
    },
    null,
    1,
  ) + "\n",
);

console.log(`trained in ${seconds.toFixed(0)}s · weights ${(Buffer.byteLength(body) / 1024).toFixed(0)} KB · training cross-entropy ${plainLoss}`);
