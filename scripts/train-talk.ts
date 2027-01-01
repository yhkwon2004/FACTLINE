/**
 * Teaches what a message of a conversation does, in two steps (src/domain/ai/classifiers.ts, classifyTalk): by itself, whether it is a menace or an insult,
 * presses someone rightly, apologises, tells of something, jokes or says something ordinary (models/message-acts.json); and then, by what the messages
 * around it seem to do, whether it is a menace or an insult after all (models/talk-acts.json). talk.ts reads conversations with both.
 *
 *   npm run ai:talk              leaves out each writer in turn to see what it makes of messages by someone new, then learns from all of them (about 4 minutes)
 *   … -- --check                 only the first, and writes nothing
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { featurizeInTalk, featurizeMessage, MESSAGE_DIMENSION, MESSAGE_KINDS, TALK_DIMENSION } from "../src/domain/ai/features";
import { predict, serialize, trainSoftmax, type SoftmaxModel } from "../src/domain/ai/softmax";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), started = Date.now(), read = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
type Message = { by: string; as: string; text: string };
type Talk = { by: string; messages: Array<{ from: string; as: string; text: string }> };
const apart = read("ai/data/message-acts.json").messages as Message[], talks = read("ai/data/talk-supervision.json").talks as Talk[];
/** A text that stands more than once, as 네 and 알겠습니다 do, is learnt once, as what it is mostly said to be. */
const once = (all: Message[]) => {
  const said = new Map<string, Map<string, { n: number; one: Message }>>();
  for (const one of all) { const kinds = said.get(one.text) ?? new Map(); said.set(one.text, kinds); const kind = kinds.get(one.as) ?? { n: 0, one }; kinds.set(one.as, kind); kind.n++; }
  return [...said.values()].map((kinds) => [...kinds.values()].sort((a, b) => b.n - a.n)[0].one);
};
const messages = [...apart, ...talks.flatMap(({ by, messages: of }) => of.map(({ as, text }) => ({ by, as, text })))];
const SETTINGS = { dimension: MESSAGE_DIMENSION, epochs: 30, average: true }, AMONG = { dimension: TALK_DIMENSION, epochs: 60, average: true, learningRate: 0.3, l2: 1e-4 }, isHarsh = (as: string) => as === "menace" || as === "insult";
const learn = (from: Message[]) => trainSoftmax(once(from).map(({ text, as }) => ({ vector: featurizeMessage(text), label: as })), SETTINGS).model;
const seemsTo = (model: SoftmaxModel, text: string) => { const p = predict(model, featurizeMessage(text)); return MESSAGE_KINDS.map((kind) => p[model.labels.indexOf(kind)]); };

// ---- by someone it has not learnt from ------------------------------------------------------------------------------
const writers = [...new Set(messages.map((m) => m.by))], right = new Map<string, number>(), seen: number[][][] = talks.map(() => []);
for (const writer of writers) {
  const model = learn(messages.filter((m) => m.by !== writer));
  for (const { text, as } of messages.filter((m) => m.by === writer)) { const p = seemsTo(model, text); if (MESSAGE_KINDS[p.indexOf(Math.max(...p))] === as) right.set(as, (right.get(as) ?? 0) + 1); }
  talks.forEach((talk, t) => { if (talk.by === writer) seen[t] = talk.messages.map(({ text }) => seemsTo(model, text)); });
}
const rows = talks.flatMap((talk, t) => talk.messages.map(({ as }, k) => ({ by: talk.by, is: isHarsh(as), alone: seen[t][k][0] + seen[t][k][2], vector: featurizeInTalk(seen[t], talk.messages.map((m) => m.from), talk.messages.map((m) => m.text), k) })));
const learnAmong = (from: typeof rows) => trainSoftmax(from.map(({ vector, is }) => ({ vector, label: is ? "harsh" : "not" })), AMONG).model, among = new Map<(typeof rows)[number], number>();
for (const writer of new Set(talks.map((t) => t.by))) { const model = learnAmong(rows.filter((r) => r.by !== writer)); for (const r of rows) if (r.by === writer) among.set(r, predict(model, r.vector)[model.labels.indexOf("harsh")]); }
const part = (a: number, b: number) => Math.round((1000 * a) / Math.max(1, b)) / 10, of = (kind: string) => messages.filter((m) => m.as === kind).length;
const at = (score: (r: (typeof rows)[number]) => number, least: number) => { const taken = rows.filter((r) => score(r) >= least), hit = taken.filter((r) => r.is).length; return { least, right: part(hit, taken.length), found: part(hit, rows.filter((r) => r.is).length) }; };
const unseen = {
  accuracy: part([...right.values()].reduce((a, b) => a + b, 0), messages.length), byKind: Object.fromEntries(MESSAGE_KINDS.map((kind) => [kind, part(right.get(kind) ?? 0, of(kind))])),
  harshInTalks: { alone: [0.4, 0.5, 0.6, 0.7].map((least) => at((r) => r.alone, least)), among: [0.3, 0.4, 0.5, 0.6, 0.7].map((least) => at((r) => among.get(r)!, least)) },
};
console.log(`메시지 ${messages.length} (대화 ${talks.length}개의 ${rows.length}통 포함) · 작성자 ${writers.length}명을 하나씩 빼고 갈래를 맞힌 비율 ${unseen.accuracy}%`);
console.log(Object.entries(unseen.byKind).map(([kind, value]) => `${kind} ${value}%`).join(" · "));
for (const [name, list] of [["메시지만 보고", unseen.harshInTalks.alone], ["앞뒤까지 보고", unseen.harshInTalks.among]] as const) console.log(`대화 속 겁주는 말과 욕 · ${name}: ${list.map((one) => `${one.least} 맞음 ${one.right}% 찾음 ${one.found}%`).join(" · ")}`);

if (!process.argv.includes("--check")) {
  const store = (name: string, model: SoftmaxModel) => { const text = JSON.stringify(serialize(model)); writeFileSync(path.join(root, "src/domain/ai/models", name), text); return text.length; };
  const bytes = { message: store("message-acts.json", learn(messages)), talk: store("talk-acts.json", learnAmong(rows)) };
  writeFileSync(path.join(root, "ai/training/message-acts-run.json"), JSON.stringify({ data: ["ai/data/message-acts.json", "ai/data/talk-supervision.json"], messages: messages.length, talks: talks.length, writers: writers.length, settings: { message: SETTINGS, talk: AMONG }, unseen, bytes, seconds: Math.round((Date.now() - started) / 1000) }, null, 2) + "\n");
  console.log(`모두 배운 모델 ${Math.round(bytes.message / 1024)}KB + ${bytes.talk}바이트`);
}
