/**
 * Builds the bundled resources of the in-house engine and trains its
 * classifiers on the repository's supervision data.
 *
 *   node --import tsx scripts/train-engine.ts
 *
 * Outputs src/domain/ai/models/*.json and ai/training/engine-run.json. The
 * run is deterministic: the same data and seed give byte-identical weights.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitJosa } from "../src/domain/ai/text";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const models = path.join(root, "src/domain/ai/models");
mkdirSync(models, { recursive: true });
const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

// 1. Everyday vocabulary of the legal corpus. Real names never occur there, so a
//    word that is frequent in it is not a personal name.
const corpus: Array<{ content: string }> = read("ai/data/corpus.json");
const frequency = new Map<string, number>();
for (const entry of corpus) {
  for (const word of entry.content.match(/[가-힣]+/g) ?? []) {
    const { stem, josa, agrees } = splitJosa(word);
    const base = josa && agrees && stem.length >= 2 ? stem : word;
    if (base.length >= 2 && base.length <= 4) frequency.set(base, (frequency.get(base) ?? 0) + 1);
  }
}
const stems = [...frequency].filter(([, count]) => count >= 3).map(([word]) => word).sort();
writeFileSync(
  path.join(models, "common-stems.json"),
  JSON.stringify({ source: "ai/data/corpus.json", minimumCount: 3, count: stems.length, stems: stems.join(" ") }),
);

// 2. Classifiers. Imported after the vocabulary exists because feature
//    extraction masks participants and that depends on it.
const { featurize, FEATURE_DIMENSION } = await import("../src/domain/ai/features");
const { trainSoftmax, predict, serialize } = await import("../src/domain/ai/softmax");

type Row = { text: string; label: string; split: "train" | "test" };

function fit(name: string, rows: Row[], options: { epochs: number; learningRate: number; l2: number }) {
  const started = performance.now();
  const train = rows.filter((r) => r.split === "train");
  const test = rows.filter((r) => r.split === "test");
  const { model, trace } = trainSoftmax(
    train.map((r) => ({ vector: featurize(r.text), label: r.label })),
    { dimension: FEATURE_DIMENSION, seed: 42, ...options },
  );
  const labels = model.labels;
  const confusion = labels.map(() => labels.map(() => 0));
  const mistakes: Array<{ text: string; expected: string; predicted: string }> = [];
  for (const row of test) {
    const probabilities = predict(model, featurize(row.text));
    let best = 0;
    for (let i = 1; i < probabilities.length; i++) if (probabilities[i] > probabilities[best]) best = i;
    const gold = labels.indexOf(row.label);
    if (gold < 0) continue;
    confusion[gold][best]++;
    if (best !== gold && mistakes.length < 12)
      mistakes.push({ text: row.text, expected: row.label, predicted: labels[best] });
  }
  const correct = confusion.reduce((sum, line, i) => sum + line[i], 0);
  const serialized = serialize(model);
  const body = JSON.stringify(serialized);
  writeFileSync(path.join(models, name + ".json"), body);
  return {
    name,
    trainingExamples: train.length,
    heldOutExamples: test.length,
    accuracy: test.length ? correct / test.length : null,
    labels,
    confusionMatrix: confusion,
    perClass: Object.fromEntries(
      labels.map((label, i) => [label, { examples: confusion[i].reduce((a, b) => a + b, 0), correct: confusion[i][i] }]),
    ),
    mistakes,
    activeFeatures: model.rows.length,
    bytes: Buffer.byteLength(body),
    sha256: sha(body),
    optimizer: { algorithm: "per-example AdaGrad, softmax cross-entropy, L2", ...options, seed: 42, dimension: FEATURE_DIMENSION },
    loss: trace.filter((_, i) => i === 0 || (i + 1) % 10 === 0).map((t) => ({ epoch: t.epoch, loss: +t.loss.toFixed(5), trainAccuracy: +t.accuracy.toFixed(4) })),
    seconds: +((performance.now() - started) / 1000).toFixed(2),
  };
}

const eventRows: Row[] = read("ai/data/supervision.json").map((r: Row) => ({ text: r.text, label: r.label, split: r.split }));
const relationRows: Row[] = read("ai/data/relation-supervision.json");
const intents = read("ai/data/interview-intents.json");
const intentRows: Row[] = (["train", "test"] as const).flatMap((split) =>
  Object.entries(intents[split] as Record<string, string[]>).flatMap(([label, texts]) =>
    texts.map((text) => ({ text, label, split })),
  ),
);

const runs = [
  fit("event", eventRows, { epochs: 80, learningRate: 0.5, l2: 2e-4 }),
  fit("relation", relationRows, { epochs: 60, learningRate: 0.5, l2: 2e-4 }),
  fit("intent", intentRows, { epochs: 120, learningRate: 0.5, l2: 5e-4 }),
];

const report = {
  engine: "eum-engine",
  version: 1,
  description:
    "Hashed n-gram, lexicon-concept and grammatical-role features with a softmax classifier implemented in TypeScript. No pretrained weights.",
  data: {
    "ai/data/supervision.json": sha(readFileSync(path.join(root, "ai/data/supervision.json"))),
    "ai/data/relation-supervision.json": sha(readFileSync(path.join(root, "ai/data/relation-supervision.json"))),
    "ai/data/interview-intents.json": sha(readFileSync(path.join(root, "ai/data/interview-intents.json"))),
    "ai/data/corpus.json": sha(readFileSync(path.join(root, "ai/data/corpus.json"))),
  },
  commonStems: stems.length,
  runs,
  limitation:
    "저장소의 합성 문장에서 학습하고, 학습에 쓰지 않은 표현군으로 평가했습니다. 개념 사전은 사람이 작성했습니다. 실제 상담·사건 문장에서의 정확도나 법적 판단 성능을 뜻하지 않습니다.",
};
writeFileSync(path.join(root, "ai/training/engine-run.json"), JSON.stringify(report, null, 2) + "\n");
writeFileSync(
  path.join(models, "metrics.json"),
  JSON.stringify({
    engine: report.engine,
    version: report.version,
    commonStems: report.commonStems,
    limitation: report.limitation,
    runs: runs.map(({ name, trainingExamples, heldOutExamples, accuracy, labels, perClass, activeFeatures, bytes, sha256 }) => ({
      name, trainingExamples, heldOutExamples, accuracy, labels, perClass, activeFeatures, bytes, sha256,
    })),
  }),
);

for (const run of runs)
  console.log(
    `${run.name}: ${run.trainingExamples} train / ${run.heldOutExamples} held-out · accuracy ${run.accuracy === null ? "n/a" : (run.accuracy * 100).toFixed(2) + "%"} · ${run.activeFeatures} features · ${(run.bytes / 1024).toFixed(1)} KB · ${run.seconds}s`,
  );
for (const run of runs) for (const miss of run.mistakes) console.log(`  [${run.name}] ${miss.expected} → ${miss.predicted} | ${miss.text}`);
