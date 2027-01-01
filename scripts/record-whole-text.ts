/**
 * Measures what the encoder of whole texts adds to the act reader and writes it to ai/training/whole-text-run.json, which the app shows.
 *
 *   node --import tsx scripts/record-whole-text.ts [--klue=ner-train.jsonl]     after ai/whole_text/export.py
 *
 * Who did harm is counted over the texts kept apart (ai/data/harm-eval.json, test), totals only, with the encoder and without; names over
 * the dev sentences of ai/data/name-eval.json, and over every fourth sentence of a public corpus where its file is given (audit-names.ts).
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { WHOLE_TEXT } from "../src/domain/ai/whole-text";

const run = (script: string, ...args: string[]) => execFileSync(process.execPath, ["--import", "tsx", `scripts/${script}`, ...args], { encoding: "utf8", maxBuffer: 1 << 26 });
const counts = (text: string, pattern: RegExp) => { const found = pattern.exec(text); if (!found) throw new Error(`not found: ${pattern} in ${text.slice(-400)}`); return found.slice(1).map(Number); };
const klue = process.argv.find((a) => a.startsWith("--klue="))?.slice(7);

const harms = (...args: string[]) => {
  const [texts, wrongTexts, right, shown, found, wanted] = counts(run("check-harms.ts", "--test", ...args), /글 (\d+) · 틀린 글 (\d+) .*?맞음 (\d+)\/(\d+) .*?찾음 (\d+)\/(\d+)/);
  return { texts, wrongTexts, right, shown, found, wanted };
};
const names = (...args: string[]) => { const text = run("check-names.ts", ...args), [read, of] = counts(text, /names read: (\d+)\/(\d+)/), [wrong] = counts(text, /wrong readings: (\d+)/); return { read, of, wrong }; };
const corpus = (...args: string[]) => { const text = run("audit-names.ts", klue!, "--totals", "--every=4", ...args), [of, read] = counts(text, /(\d+) marked people · read (\d+)/), [all, right] = counts(text, /names read (\d+) · on a marked person (\d+)/); return { of, read, precision: Math.round((1000 * right) / all) / 10 }; };

const before = JSON.parse(readFileSync("ai/training/whole-text-run.json", "utf8").replace(/^\s*$/, "{}")) as { names?: { klue?: object }; data?: object };
const { texts, ...without } = harms(), { texts: _texts, ...together } = harms("--whole"), alone = names(), seen = names("--encoder"), known = names("--whole"), knownSeen = names("--whole", "--encoder");
const files = ["encoder.onnx", "head.json", "vocab.txt"].map((name) => `public/whole-text/${name}`);
const report = {
  model: "eum-whole-text",
  encoder: { version: WHOLE_TEXT.version, source: WHOLE_TEXT.source, licence: WHOLE_TEXT.licence, bytes: files.reduce((sum, file) => sum + statSync(file).size, 0), sha256: Object.fromEntries(files.map((file) => [file, createHash("sha256").update(readFileSync(file)).digest("hex")])) },
  data: { ...before.data, texts: [JSON.parse(readFileSync("ai/data/statement-supervision.json", "utf8")), JSON.parse(readFileSync("ai/data/harm-stories.json", "utf8"))].reduce((sum, rows: unknown[]) => sum + rows.length, 0) },
  harms: { texts, without, with: together },
  names: {
    dev: { of: alone.of, without: alone.read, with: seen.read, wrongWithout: alone.wrong, wrongWith: seen.wrong },
    whole: { of: known.of, without: known.read, with: knownSeen.read, wrongWithout: known.wrong, wrongWith: knownSeen.wrong },
    klue: klue ? (() => { const a = corpus(), b = corpus("--encoder"); return { of: a.of, without: a.read, with: b.read, precisionWithout: a.precision, precisionWith: b.precision }; })() : before.names?.klue,
  },
  limitation: "모두 합성 글과 공개 말뭉치로 잰 값이며, 실제 상담 기록에서의 정확도는 재지 않았습니다.",
};
writeFileSync("ai/training/whole-text-run.json", JSON.stringify(report, null, 1) + "\n");
console.log(JSON.stringify(report, null, 1));
