/**
 * Scores how the relation and event classifiers read single messenger messages (ai/data/message-eval.json):
 * built-in engine alone, and combined with the precise model's head, now and at the commit that fixed the set.
 *
 *   node --import tsx scripts/check-messages.ts            dev split, with every mistake
 *   node --import tsx scripts/check-messages.ts --test     test split, totals only (score it once, at the end)
 *
 * Vectors come from the same encoder and cache as scripts/train-understanding.ts; a message not yet in the
 * cache is encoded here (the first run loads the encoder from that cache).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { env, pipeline } from "@huggingface/transformers";
import { featurize } from "../src/domain/ai/features";
import { deserialize, predict, rank, type SerializedSoftmax } from "../src/domain/ai/softmax";
import { ENCODER, fuseScores, headScores, type Head } from "../src/domain/ai/understanding";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
const name = process.argv.includes("--test") ? "test" : "dev";
/** The commit that fixed the evaluation set: its weights are the classifiers before any messenger training sentence. */
const BEFORE = "675e24d";
const data = read("ai/data/message-eval.json")[name] as Record<"relation" | "event", Record<string, string[]>>;
type Task = "relation" | "event";
const rows = (task: Task) => Object.entries(data[task]).flatMap(([label, texts]) => texts.map((text) => ({ text, label })));

// ---- vectors ----------------------------------------------------------------------------------------------------
const cache = path.join(root, "ai/models/cache/understanding");
env.cacheDir = path.join(cache, "transformers");
const vectorFile = path.join(cache, `vectors-${ENCODER.revision.slice(0, 8)}-${ENCODER.dtype}.json`);
const vectors: Record<string, number[]> = existsSync(vectorFile) ? JSON.parse(readFileSync(vectorFile, "utf8")) : {};
type Encode = (input: string[], options: object) => Promise<{ tolist(): number[][] }>;
const load = pipeline as unknown as (task: "feature-extraction", id: string, options: object) => Promise<Encode>;
const all = [...rows("relation"), ...rows("event")].map((row) => row.text);
const missing = [...new Set(all.filter((text) => !vectors[text]))];
if (missing.length) {
  const encode = await load("feature-extraction", ENCODER.id, { dtype: ENCODER.dtype, revision: ENCODER.revision });
  for (let i = 0; i < missing.length; i += 32) {
    const batch = missing.slice(i, i + 32);
    const output = await encode(batch.map((text) => ENCODER.prefix + text), { pooling: "mean", normalize: true });
    output.tolist().forEach((vector, k) => { vectors[batch[k]] = vector.map((x) => +x.toFixed(6)); });
  }
  writeFileSync(vectorFile, JSON.stringify(vectors));
}

// ---- classifiers now and before ----------------------------------------------------------------------------------
const atCommit = (file: string) => JSON.parse(execFileSync("git", ["show", `${BEFORE}:${file}`], { cwd: root, maxBuffer: 1 << 26 }).toString());
const versions = {
  now: {
    relation: deserialize(read("src/domain/ai/models/relation.json") as SerializedSoftmax),
    event: deserialize(read("src/domain/ai/models/event.json") as SerializedSoftmax),
    heads: read("src/domain/ai/models/understanding.json").heads as Record<Task, Head>,
  },
  before: {
    relation: deserialize(atCommit("src/domain/ai/models/relation.json") as SerializedSoftmax),
    event: deserialize(atCommit("src/domain/ai/models/event.json") as SerializedSoftmax),
    heads: atCommit("src/domain/ai/models/understanding.json").heads as Record<Task, Head>,
  },
};
type Version = (typeof versions)["now"];
/** The top label as the app reads one message: the built-in scores, combined with the head when a vector is given. */
function top(version: Version, task: Task, text: string, withVector: boolean) {
  const builtIn = task === "relation"
    ? rank(version.relation, featurize(text))
    : (() => {
        const p = predict(version.event, featurize(text));
        return version.event.labels.map((label, i) => ({ label, score: p[i] })).sort((a, b) => b.score - a.score);
      })();
  const head = version.heads[task];
  const scores = withVector && head ? fuseScores(headScores(head, vectors[text]), builtIn, head.alpha) : builtIn;
  return scores[0];
}

// A saved line as the app sees it before the message is cut out of it.
const SAVED = (text: string) => `[하린] [오후 9:14] ${text}`;
const percent = (right: number, total: number) => `${right}/${total} (${((100 * right) / total).toFixed(1)}%)`;
for (const task of ["relation", "event"] as Task[]) {
  const list = rows(task);
  for (const [label, version] of Object.entries(versions)) {
    const builtIn = list.filter((row) => top(version, task, row.text, false).label === row.label).length;
    const combined = list.filter((row) => top(version, task, row.text, true).label === row.label).length;
    const saved = task === "relation" ? list.filter((row) => top(version, task, SAVED(row.text), false).label === row.label).length : null;
    console.log(
      `${name} · ${task} · ${label === "now" ? "now   " : `before (${BEFORE})`}: built-in ${percent(builtIn, list.length)} · with vectors ${percent(combined, list.length)}` +
        (saved === null ? "" : ` · built-in on the saved line ${percent(saved, list.length)}`),
    );
  }
  if (name !== "dev") continue;
  const labels = Object.keys(data[task]);
  console.log(`  per label now (built-in / with vectors): ${labels.map((label) => {
    const mine = list.filter((row) => row.label === label);
    return `${label} ${mine.filter((row) => top(versions.now, task, row.text, false).label === label).length}/${mine.filter((row) => top(versions.now, task, row.text, true).label === label).length} of ${mine.length}`;
  }).join(", ")}`);
  for (const row of list) {
    const plain = top(versions.now, task, row.text, false), fused = top(versions.now, task, row.text, true);
    if (plain.label !== row.label || fused.label !== row.label)
      console.log(`  ✗ ${row.label} · built-in ${plain.label} ${plain.score.toFixed(2)} · with vectors ${fused.label} ${fused.score.toFixed(2)} · ${row.text}`);
  }
}
