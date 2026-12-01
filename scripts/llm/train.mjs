/**
 * Trains the conversation model from the token files in ai/llm/build.
 *
 *   node scripts/llm/train.mjs
 *
 * Two runs of the C trainer (ai/llm/train.c):
 *   1. one pass over the training conversations, measured every 250 steps on
 *      conversations whose wording and topics were kept out of training;
 *   2. from the best weights of that pass, a short pass at a low learning rate
 *      over conversations drawn from every pattern, the held-out ones included,
 *      so the shipped model has seen all the wording that was written for it.
 * The held-out numbers reported for the model are those of step 1.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

const build = "ai/llm/build";
const run = (args) => {
  const result = spawnSync(`${build}/train`, args, { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
mkdirSync(`${build}/main`, { recursive: true });
mkdirSync(`${build}/final`, { recursive: true });
execFileSync("gcc", ["-O3", "-march=native", "-ffast-math", "-fopenmp", "ai/llm/train.c", "-lm", "-o", `${build}/train`], { stdio: "inherit" });
run(["width=192", "heads=6", "layers=6", "hidden=768", "passes=1", "warmup=400", "lr=0.0015", "eval_every=250", "eval_limit=600", `out=${build}/main`]);
run([`resume=${build}/main/best.bin`, `data=${build}/all.bin`, "passes=1", "warmup=50", "lr=0.0003", "lr_floor=0.00005", "eval_every=200", "eval_limit=600", `out=${build}/final`]);
console.log(`\nweights: ${build}/main/best.bin (measured) and ${build}/final/last.bin (shipped)`);
