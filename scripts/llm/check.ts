/**
 * Checks the C trainer against the TypeScript reference model.
 *
 * The reference (src/domain/ai/nn/transformer.ts) has its backward pass checked
 * against finite differences in the unit tests. Here the two implementations
 * are given the same weights and the same sequence and must agree on the loss
 * and on every component of the gradient, so the trainer is known to optimise
 * the model the app runs.
 *
 *   node --import tsx scripts/llm/check.ts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { backward, forward, parameterShapes, zeroLike } from "../../src/domain/ai/nn/transformer";
import { asParameters, readModel, readTokens } from "./files";

const DIR = "ai/llm/build/check";
const DATA = process.env.DATA ?? "ai/llm/build/train.bin";
mkdirSync(DIR, { recursive: true });
const run = (binary: string, ...args: string[]) => execFileSync(binary, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

execFileSync("gcc", ["-O3", "-march=native", "-ffast-math", "-fopenmp", "ai/llm/train.c", "-lm", "-o", `${DIR}/train`]);
execFileSync("gcc", ["-O2", "-DDOUBLE", "-Wno-unknown-pragmas", "ai/llm/train.c", "-lm", "-o", `${DIR}/double`]);

// A few steps away from the initial weights, so attention and the MLP are doing something.
const shape = ["width=48", "heads=4", "layers=2", "hidden=96"];
run(`${DIR}/train`, `data=${DATA}`, "valid=" + DATA, ...shape, "steps=60", "eval_every=60", "eval_limit=20", `out=${DIR}`);
const model = readModel(`${DIR}/last.bin`);
const parameters = asParameters(model);
const data = readTokens(DATA, 12);

const report: Record<string, unknown> = { checkedAt: new Date().toISOString(), shape: model.config, parameters: model.values.length };
let failed = false;

// 1. Same loss from the same weights, in the float32 build the trainer uses.
const cLosses = JSON.parse(run(`${DIR}/train`, "mode=losses", `data=${DATA}`, `resume=${DIR}/last.bin`, "count=12")) as number[];
const lossDifferences = data.sequences.map(({ tokens }, i) => Math.abs(forward(model.config, parameters, tokens).loss - cLosses[i]));
report.loss = { sequences: lossDifferences.length, largestDifference: Math.max(...lossDifferences), tolerance: 1e-4 };
if (Math.max(...lossDifferences) > 1e-4) failed = true;

// 2. Same gradient, component by component, in double precision.
const gradients: Array<{ index: number; largestDifference: number; largestRelative: number; norm: number }> = [];
for (const index of [0, 3, 7]) {
  run(`${DIR}/double`, "mode=gradient", `data=${DATA}`, `resume=${DIR}/last.bin`, `out=${DIR}`, `index=${index}`);
  const bytes = readFileSync(`${DIR}/gradient.bin`);
  const { tokens } = data.sequences[index];
  const { cache } = forward(model.config, parameters, tokens);
  const g = zeroLike(parameters);
  backward(model.config, parameters, cache, g);
  let at = 0, largest = 0, relative = 0, squared = 0;
  for (const [name, size] of parameterShapes(model.config))
    for (let i = 0; i < size; i++, at++) {
      const c = bytes.readDoubleLE(at * 8);
      const reference = g[name][i];
      const difference = Math.abs(c - reference);
      squared += reference * reference;
      if (difference > largest) largest = difference;
      if (Math.abs(reference) > 1e-6) relative = Math.max(relative, difference / Math.abs(reference));
    }
  gradients.push({ index, largestDifference: largest, largestRelative: relative, norm: Math.sqrt(squared) });
  if (largest > 1e-9 || relative > 1e-6) failed = true;
}
report.gradient = { sequences: gradients, tolerance: { absolute: 1e-9, relative: 1e-6 } };

// 3. Finite differences on the C side, as a rough independent look (limited by rounding; see train.c).
report.finiteDifference = JSON.parse(run(`${DIR}/double`, "mode=gradcheck", `data=${DATA}`, `resume=${DIR}/last.bin`));
report.passed = !failed;
writeFileSync("ai/training/llm-trainer-check.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (failed) process.exit(1);
