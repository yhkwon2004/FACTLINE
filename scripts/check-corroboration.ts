/**
 * Scores the statement-to-material comparison on authored cases.
 *
 *   node --import tsx scripts/check-corroboration.ts          # both sets, summary
 *   node --import tsx scripts/check-corroboration.ts dev      # development set with every miss
 *
 * A case is right when the comparison makes the expected call: offer the
 * material as backing (match), offer it and flag a difference (conflict), or
 * offer nothing (none). Results are written to ai/training/corroboration-run.json.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { corroborate } from "../src/domain/ai/corroborate";
import { inspectText } from "../src/domain/ai/inspect";
import { recordable } from "../src/domain/ai/interview";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(readFileSync(path.join(root, "ai/data/corroboration-eval.json"), "utf8"));
type Case = { statement: string; material: string; expected: "match" | "conflict" | "none" };
const inspect = (text: string) => inspectText(text, { referenceDate: data.referenceDate });

function call(item: Case) {
  const analysis = inspect(item.statement);
  const results = recordable(analysis).flatMap((candidate) =>
    corroborate({ candidate, relations: analysis.relations?.filter((r) => r.candidateId === candidate.id) }, [{ id: "m", name: "자료", text: item.material, analysis: inspect(item.material) }], inspect),
  );
  const best = results[0];
  return { got: !best ? "none" : best.status === "conflict" ? "conflict" : "match", best };
}

function run(name: "dev" | "test", verbose: boolean) {
  const cases: Case[] = data[name];
  let right = 0, offered = 0, offeredRight = 0, shouldOffer = 0, flagged = 0, flaggedRight = 0, shouldFlag = 0;
  for (const item of cases) {
    const { got, best } = call(item);
    if (got === item.expected) right++;
    if (item.expected !== "none") shouldOffer++;
    if (item.expected === "conflict") shouldFlag++;
    if (got !== "none") {
      offered++;
      if (item.expected !== "none") offeredRight++;
    }
    if (got === "conflict") {
      flagged++;
      if (item.expected === "conflict") flaggedRight++;
    }
    if (verbose && got !== item.expected)
      console.log(`  ✗ expected ${item.expected}, got ${got}${best ? ` [${best.agrees.join(",")}|${best.differs.join(",")}] ‘${best.quote}’` : ""}\n      ${item.statement}  ⇐  ${item.material.replace(/\n/g, " ⏎ ")}`);
  }
  const ratio = (a: number, b: number) => (b ? +(a / b).toFixed(4) : null);
  const summary = {
    cases: cases.length, accuracy: ratio(right, cases.length),
    offer: { precision: ratio(offeredRight, offered), recall: ratio(offeredRight, shouldOffer), offered, shouldOffer },
    difference: { precision: ratio(flaggedRight, flagged), recall: ratio(flaggedRight, shouldFlag), flagged, shouldFlag },
  };
  console.log(`${name}: ${right}/${cases.length} right · offers ${offeredRight}/${offered} correct, ${offeredRight}/${shouldOffer} found · differences ${flaggedRight}/${flagged} correct, ${flaggedRight}/${shouldFlag} found`);
  return summary;
}

const only = process.argv[2];
const report = {
  note: data.purpose,
  dev: only === "test" ? undefined : run("dev", only === "dev"),
  test: only === "dev" ? undefined : run("test", false),
};
if (!only) writeFileSync(path.join(root, "ai/training/corroboration-run.json"), JSON.stringify(report, null, 1) + "\n");
