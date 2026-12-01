/**
 * Packs trained weights for the app.
 *
 *   node --import tsx scripts/llm/export.ts [shipped weights] [measured weights]
 *
 * By default the shipped weights are ai/llm/build/final/last.bin (after the
 * short pass over every pattern) and the measured ones ai/llm/build/main/best.bin
 * (before it, so the held-out conversations are still unseen); see train.mjs.
 *
 * Weights are stored as 8-bit integers with one scale per matrix row. The
 * script measures what that costs: the loss of the shipped weights is computed
 * by the C trainer as trained and again as the app will read them back.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parameterShapes } from "../../src/domain/ai/nn/transformer";
import { tokenizerHash } from "../../src/domain/ai/llm/chat";
import type { QuantizedTensor, SerializedModel } from "../../src/domain/ai/llm/model";
import { readModel } from "./files";

const source = process.argv[2] ?? "ai/llm/build/final/last.bin";
const measuredSource = process.argv[3] ?? (process.argv[2] ? source : "ai/llm/build/main/best.bin");
const directory = source.replace(/\/[^/]+$/, "");
const measuredDirectory = measuredSource.replace(/\/[^/]+$/, "");
const model = readModel(source);
const tokenizer = JSON.parse(readFileSync("src/domain/ai/llm/tokenizer.json", "utf8"));

/** Rows of a tensor: one per embedding or per input of a linear layer; vectors are a single row. */
function rowsOf(name: string, size: number) {
  const { vocab, context, width, hidden } = model.config;
  if (name === "token") return vocab;
  if (name === "position") return context;
  if (name.endsWith(".f2.w")) return hidden;
  if (name.endsWith(".w")) return width;
  return size >= 0 ? 1 : 1;
}

const tensors: Record<string, QuantizedTensor> = {};
const restored = new Float32Array(model.values.length);
let at = 0;
let squaredError = 0;
let squared = 0;
for (const [name, size] of parameterShapes(model.config)) {
  const rows = rowsOf(name, size);
  const width = size / rows;
  const scales = new Float32Array(rows);
  const data = new Int8Array(size);
  for (let row = 0; row < rows; row++) {
    let peak = 0;
    for (let i = 0; i < width; i++) peak = Math.max(peak, Math.abs(model.values[at + row * width + i]));
    const scale = Math.fround(peak / 127 || 1);
    scales[row] = scale;
    for (let i = 0; i < width; i++) {
      const value = model.values[at + row * width + i];
      const quantised = Math.max(-127, Math.min(127, Math.round(value / scale)));
      data[row * width + i] = quantised;
      const back = Math.fround(quantised * scale);
      restored[at + row * width + i] = back;
      squaredError += (back - value) ** 2;
      squared += value * value;
    }
  }
  tensors[name] = { rows, scales: Buffer.from(scales.buffer).toString("base64"), data: Buffer.from(data.buffer).toString("base64") };
  at += size;
}

const { vocab, context, width, heads, layers, hidden } = model.config;
const millions = (model.values.length / 1e6).toFixed(2);
const serialized: SerializedModel = {
  name: `트랜스포머 ${layers}층 · 폭 ${width} · ${millions}M`,
  config: model.config,
  parameters: model.values.length,
  tokenizerHash: tokenizerHash(tokenizer),
  tensors,
};
writeFileSync("src/domain/ai/llm/weights.json", JSON.stringify(serialized));

// The same weights as the app reads them, back in the trainer's format, to measure the cost of 8 bits.
const header = Buffer.alloc(32);
header.write("EUMW", 0, "latin1");
[1, vocab, context, width, heads, layers, hidden].forEach((value, i) => header.writeUInt32LE(value, 4 + i * 4));
const quantisedPath = `${directory}/quantised.bin`;
writeFileSync(quantisedPath, Buffer.concat([header, Buffer.from(restored.buffer)]));

const evaluate = (path: string) =>
  JSON.parse(execFileSync("ai/llm/build/train", ["mode=eval", "data=ai/llm/build/valid.bin", "valid=ai/llm/build/valid.bin", `resume=${path}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })) as {
    sequences: number; replyLoss: number; replyAccuracy: number;
  };
const measured = evaluate(measuredSource);
const original = evaluate(source);
const quantised = evaluate(quantisedPath);

const readLog = (path: string) => (existsSync(path) ? readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
const log = readLog(`${measuredDirectory}/log.jsonl`);
const finishing = measuredSource === source ? [] : readLog(`${directory}/log.jsonl`);
const bytes = Buffer.byteLength(JSON.stringify(serialized));
const report = {
  version: 1,
  exportedAt: new Date().toISOString(),
  measuredWeights: measuredSource,
  shippedWeights: source,
  name: serialized.name,
  config: model.config,
  parameters: model.values.length,
  tokenizerHash: serialized.tokenizerHash,
  trainer: "ai/llm/train.c (의존성 없는 C, OpenMP) · 기준 구현과의 일치 검사는 ai/training/llm-trainer-check.json",
  heldOut: {
    note: "학습에 쓰지 않은 질문 문형·주제·문장으로 만든 대화의 답 토큰만 채점",
    weights: "마무리 학습 전 가중치(빼 둔 대화를 아직 보지 않은 상태)",
    conversations: measured.sequences,
    replyLoss: measured.replyLoss,
    replyPerplexity: +Math.exp(measured.replyLoss).toFixed(4),
    replyTokenAccuracy: measured.replyAccuracy,
  },
  finishing: finishing.length
    ? {
        note: "측정 뒤, 빼 둔 문형까지 포함한 대화로 낮은 학습률의 짧은 학습을 한 번 더 하고 그 가중치를 배포. 이 가중치는 빼 둔 대화를 보았으므로 아래 수치는 일반화 측정이 아님.",
        run: finishing.find((entry) => entry.event === "start") ?? null,
        finished: finishing.find((entry) => entry.event === "done") ?? null,
        replyLossOnSeenConversations: original.replyLoss,
      }
    : null,
  quantisation: {
    scheme: "행별 스케일 8비트 정수",
    relativeError: +Math.sqrt(squaredError / squared).toExponential(3),
    replyLossBefore: original.replyLoss,
    replyLoss: quantised.replyLoss,
    replyTokenAccuracy: quantised.replyAccuracy,
    lossIncrease: +(quantised.replyLoss - original.replyLoss).toFixed(5),
  },
  shipped: { file: "src/domain/ai/llm/weights.json", bytes },
  run: log.find((entry) => entry.event === "start") ?? null,
  finished: log.find((entry) => entry.event === "done") ?? null,
  curve: log.filter((entry) => entry.step).map(({ step, train, validReply, validAccuracy, rate, seconds }) => ({ step, train, validReply, validAccuracy, rate, seconds })),
};
writeFileSync(process.env.REPORT ?? "ai/training/llm-run.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ ...report, curve: `${report.curve.length} points` }, null, 2));
