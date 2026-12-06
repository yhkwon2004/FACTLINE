/**
 * Scores the dialogue manager's own readings (reply act, intent) on the dev sentences, with and without the
 * precise model's vectors, and shows how the reply reading behaves at each confidence threshold.
 *
 *   node --import tsx scripts/check-understanding.ts            dev split
 *   node --import tsx scripts/check-understanding.ts --test     test split, totals only
 *
 * Vectors come from the cache that scripts/train-understanding.ts writes, so run that first.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyReply } from "../src/domain/ai/classifiers";
import { detectIntent, replyAct } from "../src/domain/ai/interview";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cache = path.join(root, "ai/models/cache/understanding");
const file = readdirSync(cache).find((name) => name.startsWith("vectors-"));
if (!file) throw new Error("No vector cache. Run scripts/train-understanding.ts first.");
const vectors: Record<string, number[]> = JSON.parse(readFileSync(path.join(cache, file), "utf8"));
const name = process.argv.includes("--test") ? "test" : "dev";
const data = JSON.parse(readFileSync(path.join(root, "ai/data/understanding-eval.json"), "utf8"))[name];
const rows = (task: string) => Object.entries(data[task] as Record<string, string[]>).flatMap(([label, texts]) => texts.map((text) => ({ text, label })));
const score = (task: string, read: (text: string) => string) => {
  const all = rows(task), right = all.filter((row) => read(row.text) === row.label).length;
  return `${right}/${all.length} (${((100 * right) / all.length).toFixed(1)}%)`;
};
console.log(`${name} · intent as the manager reads it: built-in ${score("intent", (t) => detectIntent(t))} · with vectors ${score("intent", (t) => detectIntent(t, vectors[t]))}`);
console.log(`${name} · reply as the manager reads it: built-in ${score("reply", (t) => replyAct(t))} · with vectors ${score("reply", (t) => replyAct(t, vectors[t]))}`);
// A wrong "yes" files a record nobody asked for, so it is counted on its own.
const wrongYes = (read: (text: string) => string) => rows("reply").filter((row) => row.label !== "affirm" && read(row.text) === "affirm").length;
console.log(`${name} · wrong "yes": built-in ${wrongYes((t) => replyAct(t))} · with vectors ${wrongYes((t) => replyAct(t, vectors[t]))}`);
if (name === "dev") {
  console.log("combined reply reading by confidence (dev): threshold → answers given, of them right, wrong yes");
  for (const threshold of [0.5, 0.6, 0.7, 0.8, 0.9, 0.95]) {
    let said = 0, right = 0, yes = 0;
    for (const row of rows("reply")) {
      const read = classifyReply(row.text, vectors[row.text]);
      if (read.score < threshold) continue;
      said++;
      if (read.act === row.label) right++;
      else if (read.act === "affirm") yes++;
    }
    console.log(`   ${threshold}: ${said} given, ${right} right, ${yes} wrong yes`);
  }
}
