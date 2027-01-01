import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { describe, it } from "node:test";
import { wholeTextReader } from "../../../scripts/whole-text-node";
import { inspectText, partToRead } from "./inspect";
import { MOST_SENTENCES } from "./relations";
import { namesFrom } from "./names-seen";
import { kindsWith, namesSeen, WHOLE_TEXT, opinionsOf, readHead, stretchesOf, stretchesToRead, weighedWith, type ReadStretch, type WholeText, type WholeTextHead } from "./whole-text";
import { WordPieces } from "./wordpiece";

const VOCABULARY = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "박지", "##훈", "##이", "저", "##를", "밀", "##쳤", "##어요", ".", "이모", "##가", "“", "”"].join("\n");

describe("the pieces of words an encoder reads", () => {
  const pieces = new WordPieces(VOCABULARY);
  const cut = (text: string, most?: number) => { const { ids, offsets } = pieces.cut(text, most); return [...ids].map((id, k) => [VOCABULARY.split("\n")[id], text.slice(offsets[2 * k], offsets[2 * k + 1])]); };

  it("cuts each word into the longest pieces there are, with where each stands", () => {
    assert.deepEqual(cut("박지훈이 저를 밀쳤어요."), [["[CLS]", ""], ["박지", "박지"], ["##훈", "훈"], ["##이", "이"], ["저", "저"], ["##를", "를"], ["밀", "밀"], ["##쳤", "쳤"], ["##어요", "어요"], [".", "."], ["[SEP]", ""]]);
  });
  it("takes a word as a whole for unknown when a part of it is", () => {
    assert.deepEqual(cut("저는 이모가").slice(1, -1), [["[UNK]", "저는"], ["이모", "이모"], ["##가", "가"]]);
  });
  it("keeps its places in a text with signs of two units and with none to be seen", () => {
    assert.deepEqual(cut("😀 이모\u200b가 “저를”").slice(1, -1), [["[UNK]", "😀"], ["이모", "이모"], ["##가", "\u200b"], ["“", "“"], ["저", "저"], ["##를", "를"], ["”", "”"]]);
  });
  it("reads no more than it is asked to, and closes the text all the same", () => {
    assert.deepEqual(cut("박지훈이 저를 밀쳤어요.", 5).map(([piece]) => piece), ["[CLS]", "박지", "##훈", "##이", "[SEP]"]);
  });
});

describe("the stretches a long text is read in", () => {
  it("reads a short text at once, and a long one in stretches that share a half", () => {
    assert.deepEqual(stretchesOf(0), [[0, 0]]);
    assert.deepEqual(stretchesOf(510), [[0, 510]]);
    assert.deepEqual(stretchesOf(900), [[0, 510], [255, 765], [510, 900]]);
  });
  it("opens and closes each stretch, and leaves no piece out", () => {
    const text = "이모가 ".repeat(700), read = stretchesToRead(new WordPieces(VOCABULARY).cut(text, Infinity)), seen = new Set<number>();
    assert.ok(read.length > 2);
    for (const { ids, offsets } of read) {
      assert.equal(ids[0], 2); assert.equal(ids[ids.length - 1], 3); assert.ok(ids.length <= 512); assert.equal(offsets.length, 2 * ids.length);
      for (let k = 1; k < ids.length - 1; k++) { assert.equal(text.slice(offsets[2 * k], offsets[2 * k + 1]), ids[k] === 13 ? "이모" : "가"); seen.add(offsets[2 * k]); }
    }
    assert.equal(seen.size, 1400);
  });
});

/** An encoder made up for these tests: each piece is of one of six people, begins a name or goes on with it, and a clause goes with whoever its act is marked as. */
const PEOPLE = 8, INNER = 256, BEGINS = 6, GOES_ON = 7;
function madeUpHead(): WholeTextHead {
  const zeros = (...shape: number[]) => ({ shape, values: new Float32Array(shape.reduce((a, b) => a * b, 1)) }), weights: WholeTextHead["weights"] = {};
  for (const part of ["S", "O"]) {
    for (const [name, rows] of [["f", 2 * PEOPLE], ["c", PEOPLE]] as const) {
      const dense = zeros(rows, INNER);
      for (let p = 0; p < PEOPLE; p++) for (let d = p; d < INNER; d += PEOPLE) dense.values[p * INNER + d] = 9;
      weights[`${part}.${name}.0`] = dense; weights[`${part}.${name}.1`] = zeros(INNER);
    }
    Object.assign(weights, { [`${part}.fix`]: zeros(5, INNER), [`${part}.fb`]: zeros(2 * PEOPLE, 5), [`${part}.out.0`]: zeros(3 * INNER, INNER), [`${part}.out.1`]: zeros(INNER), [`${part}.v`]: zeros(INNER, 1), [`${part}.dist`]: zeros(16), [`${part}.here`]: zeros(2) });
  }
  const names = zeros(PEOPLE, 3), none = zeros(3), kinds = zeros(7);
  // Of the kinds of act, violence is likely where nothing says otherwise.
  kinds.values[0] = 3;
  names.values[BEGINS * 3 + 1] = 20; names.values[GOES_ON * 3 + 2] = 20; none.values[0] = 8;
  return { width: PEOPLE, inner: INNER, weights: { ...weights, "K.0": zeros(2 * PEOPLE, 7), "K.1": kinds, "N.0": names, "N.1": none } };
}
/** Reads a text a letter at a time: `of` says whose each stretch of it is. */
function madeUpReading(text: string, of: Record<string, number>): WholeText {
  const states = new Float32Array((text.length + 2) * PEOPLE), offsets = new Int32Array(2 * (text.length + 2));
  for (let k = 0; k < text.length; k++) { offsets[2 * k + 2] = k; offsets[2 * k + 3] = k + 1; }
  for (const [words, who] of Object.entries(of)) for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) for (let k = at; k < at + words.length; k++) states[(k + 1) * PEOPLE + who] = 1;
  return { text, head: madeUpHead(), stretches: [{ states, offsets }] };
}

describe("what an encoder makes of a clause", () => {
  const text = "이모가 왔어요. 고모도 왔어요. 그러더니 컵을 던졌어요.", place = (words: string): [number, number] => [text.indexOf(words), text.indexOf(words) + words.length];
  const people = new Map([["이모", [place("이모")]], ["고모", [place("고모")]]]), clauses = [{ id: "2.0", start: place("던졌어요")[0], end: place("던졌어요")[1] }];

  it("takes whoever the act goes with for the likelier", () => {
    const { subject } = opinionsOf(madeUpReading(text, { 이모: 1, 고모: 2, 던졌어요: 2 }), { people, clauses }).get("2.0")!;
    assert.ok(subject.people.get("고모")! > subject.people.get("이모")! + 3);
  });
  it("counts someone named in several places once for each", () => {
    const twice = "고모가 왔어요. 고모가 컵을 던졌어요.", at = twice.lastIndexOf("고모"), act = twice.indexOf("던졌어요"), asked = (places: Array<[number, number]>) => ({ people: new Map([["고모", places]]), clauses: [{ id: "1.0", start: act, end: act + 4 }] });
    const read = madeUpReading(twice, { 고모: 2, 던졌어요: 2 }), once = opinionsOf(read, asked([[at, at + 2]])).get("1.0")!.subject.people.get("고모")!, both = opinionsOf(read, asked([[0, 2], [at, at + 2]])).get("1.0")!.subject.people.get("고모")!;
    assert.ok(Math.abs(both - once - Math.log(2)) < 1e-3);
  });
  it("judges each clause of a long text once, where most of what came before it was read along", () => {
    const { head, stretches: [{ states, offsets }] } = madeUpReading(text, { 이모: 1, 고모: 2, 던졌어요: 2 });
    const part = (from: number, to: number): ReadStretch => ({ states: states.slice(from * PEOPLE, to * PEOPLE), offsets: offsets.slice(2 * from, 2 * to) });
    const opinions = opinionsOf({ head, stretches: [part(0, 20), part(8, offsets.length / 2)] }, { people, clauses: [...clauses, { id: "0.0", start: 4, end: 7 }] });
    assert.equal(opinions.size, 2);
    assert.ok(opinions.get("0.0")!.subject.people.has("이모"));
    assert.ok(opinions.get("2.0")!.subject.people.get("고모")! > 3);
  });
  it("says nothing of a clause that was never read", () => {
    assert.equal(opinionsOf(madeUpReading(text, {}), { people, clauses: [{ id: "9.0", start: 900, end: 910 }] }).size, 0);
  });
  it("gives the shares of the kinds of act, which make one whole", () => {
    const { kind } = opinionsOf(madeUpReading(text, {}), { people, clauses }).get("2.0")!;
    assert.ok(Math.abs(Object.values(kind).reduce((sum, v) => sum + Math.exp(v), 0) - 1) < 1e-6);
  });
});

describe("weighing the encoder's opinion with the reader's own", () => {
  const choices = [{ key: "이모", kind: "person" }, { key: "고모", kind: "person" }, { key: "?", kind: "unknown" }];
  const side = { people: new Map([["이모", 0], ["고모", 4]]), fixed: [0, 0, 0, 0, 0], here: [0, 0] };
  const shares = (scores: number[]) => { const all = scores.reduce((sum, s) => sum + Math.exp(s), 0); return scores.map((s) => Math.exp(s) / all); };

  it("leaves the scores as they are without one, and where there is nothing to choose", () => {
    const scores = [1, 2, 3];
    assert.equal(weighedWith(scores, choices, undefined), scores);
    assert.equal(kindsWith(scores, ["violence", "threat", "other"], undefined), scores);
    assert.deepEqual(weighedWith([5], choices.slice(0, 1), side), [5]);
  });
  it("leans to whoever the encoder takes for likelier, and rules no one out", () => {
    const [before, after] = [shares([2, 1.5, 0]), shares(weighedWith([2, 1.5, 0], choices, side))];
    assert.ok(before[0] > before[1] && after[1] > after[0]);
    assert.ok(after[0] > 0.05);
  });
  it("keeps to the reader where it is sure and the encoder is not", () => {
    const after = shares(weighedWith([9, 0, 0], choices, { ...side, people: new Map([["이모", 0], ["고모", 1]]) }));
    assert.ok(after[0] > 0.95);
  });
  it("keeps a kind of act that was ruled out so", () => {
    const opinion = { subject: side, other: side, kind: { violence: Math.log(0.9), threat: Math.log(0.05), payment: -9, work: -9, family: -9, communication: -9, other: Math.log(0.05) } };
    assert.equal(kindsWith([-Infinity, 1, 0], ["violence", "threat", "other"], opinion)[0], -Infinity);
  });
});

describe("a text read with what an encoder made of the whole of it", () => {
  const read = (text: string, whole?: WholeText) => inspectText(text, { referenceDate: "2026-12-20", ...(whole ? { whole: new Map([[text, whole]]) } : {}) });
  const told = (text: string, whole?: WholeText) => read(text, whole).relations!.map((r) => `${r.actor} → ${r.target ?? "-"} ${r.kind}`);

  it("names whoever the encoder is sure of where the reader is not", () => {
    const text = "이모가 놀러 왔어요. 고모도 왔어요. 이튿날 제 화분을 깨뜨렸어요.";
    assert.deepEqual(told(text).filter((line) => line.endsWith("violence")), []);
    assert.deepEqual(told(text, madeUpReading(text, { 이모: 1, 고모: 2, 깨뜨렸어요: 2 })).filter((line) => line.endsWith("violence")).map((line) => line.split(" ")[0]), ["고모"]);
  });
  it("names no one where no one knows who it was, or where the clause says who", () => {
    const unknown = "누가 뒤에서 저를 밀었어요. 이모가 일으켜 줬어요.", mine = "이모가 화를 냈어요. 그래서 제가 컵을 던졌어요.";
    assert.ok(!told(unknown, madeUpReading(unknown, { 이모: 1, 밀었어요: 1 })).some((line) => line.startsWith("이모") && line.endsWith("violence")));
    assert.ok(!told(mine, madeUpReading(mine, { 이모: 1, 던졌어요: 1 })).some((line) => line.startsWith("이모") && line.endsWith("violence")));
  });
  it("does not make whoever it was done to do it", () => {
    const text = "이모가 왔어요. 고모한테 욕을 했어요.";
    assert.ok(!told(text, madeUpReading(text, { 이모: 1, 고모: 2, "욕을 했어요": 2 })).some((line) => line.startsWith("고모") && line.endsWith("threat")));
  });
  it("makes no harm of what the words alone tell is none", () => {
    const text = "주말에 이모랑 피자 한 판 때렸어요.";
    assert.deepEqual(told(text, madeUpReading(text, {})).filter((line) => line.endsWith("violence")), []);
  });
  it("shows no harm where the whole of the text tells of none", () => {
    const by = (text: string, kind: number) => { const whole = madeUpReading(text, {}); whole.head.weights["K.1"].values[0] = 0; whole.head.weights["K.1"].values[kind] = 8; return told(text, whole).map((line) => line.split(" ").at(-1)); };
    // 손이 미끄러졌다: a word for harm, and an accident.
    assert.deepEqual(told("박지훈이 제 화분을 깨뜨렸어요.").map((line) => line.split(" ").at(-1)), ["violence"]);
    assert.deepEqual(by("박지훈이 제 화분을 깨뜨렸어요.", 6), ["other"]);
  });
  it("reads as it did where nothing was read of this very text, and says so", () => {
    const text = "박지훈이 저를 밀쳤어요. 이모가 말렸어요.", other = madeUpReading("다른 글이에요.", {});
    assert.deepEqual(inspectText(text, { whole: new Map([[other.text, other]]) }), inspectText(text));
    assert.match(read(text, madeUpReading(text, {})).model, /이야기 읽기 모델/);
    assert.doesNotMatch(read(text).model, /이야기 읽기 모델/);
  });
  it("asks for no more than the sentences it goes through", () => {
    const text = "이모가 왔어요. ".repeat(MOST_SENTENCES + 30);
    assert.equal(partToRead(text).match(/왔어요/g)!.length, MOST_SENTENCES);
    assert.equal(partToRead("이모가 왔어요."), "이모가 왔어요.");
  });
});

describe("the names an encoder sees", () => {
  /** A text whose names are marked by their first letter and the rest. */
  const seen = (text: string, ...names: string[]) => {
    const read = madeUpReading(text, {}), [{ states }] = read.stretches;
    for (const name of names) for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) for (let k = 0; k < name.length; k++) states[(at + k + 1) * PEOPLE + (k ? GOES_ON : BEGINS)] = 1;
    return read;
  };
  const told = (text: string, whole?: WholeText) => inspectText(text, { referenceDate: "2026-12-20", ...(whole ? { whole: new Map([[text, whole]]) } : {}) }).relations!.map((r) => `${r.actor} → ${r.target ?? "-"}`), toldWith = (text: string, ...names: string[]) => told(text, seen(text, ...names));
  const from = (text: string, ...names: string[]) => [...namesFrom([{ text, start: 0, end: text.length }], seen(text, ...names)).names];

  it("are taken without what a word has on it", () => {
    assert.deepEqual(from("외삼촌뻘 노서담이가 저를 비웃었다.", "노서담이"), ["노서담"]);
    assert.deepEqual(from("간밤에 서담이가 불을 껐다.", "서담이가"), ["서담"]);
    assert.deepEqual(from("서담 의자 걷어참.", "서담"), ["서담"]);
  });
  it("are words of every day only where what they take says so, or the encoder is very sure and the reader finds them doing something", () => {
    const places = (text: string, name: string) => [...namesFrom([{ text, start: 0, end: text.length }], seen(text, name)).places.values()].flat().length;
    assert.deepEqual([places("하늘이 맑아서 빨래를 널었다.", "하늘"), places("하늘이가 빨래를 널었다.", "하늘"), places("하늘이한테 빨래를 맡겼다.", "하늘")], [0, 1, 1]);
    assert.deepEqual(told("천둥이 쳤다. 창문을 닫았다."), toldWith("천둥이 쳤다. 창문을 닫았다.", "천둥"));
  });
  it("are no words for who someone is, and no single letter", () => {
    assert.deepEqual(from("팀장이 김 씨를 밀쳤다.", "팀장", "김"), []);
  });
  it("lead the reader to whoever it took for no one", () => {
    const text = "아침에 서지가 불을 끄라며 제 공책을 덮어 버렸다.", by = (whole?: WholeText) => inspectText(text, { referenceDate: "2026-12-20", ...(whole ? { whole: new Map([[text, whole]]) } : {}) }).relations!.map((r) => r.actor);
    assert.ok(!by().includes("서지"));
    assert.ok(by(seen(text, "서지")).includes("서지"));
  });
  it("are taken once from a text read in stretches", () => {
    const text = "서담이 왔다. 서담이 갔다.", { head, stretches: [{ states, offsets }] } = seen(text, "서담"), part = (a: number, b: number): ReadStretch => ({ states: states.slice(a * PEOPLE, b * PEOPLE), offsets: offsets.slice(2 * a, 2 * b) });
    assert.deepEqual(namesSeen({ head, stretches: [part(0, 12), part(6, offsets.length / 2)] }).map(({ start, end }) => text.slice(start, end)), ["서담", "서담"]);
  });
});

describe("the head as it is kept", () => {
  it("comes back as it was, to the last of its sixteen bits", () => {
    const values = [1, -0.5, 0.25, 0], scale = 1 / 32767, bytes = new Uint8Array(Int16Array.from(values, (v) => Math.round(v / scale)).buffer);
    const { weights } = readHead({ width: 2, inner: 2, weights: { "S.v": { shape: [2, 2], scale, data: btoa(String.fromCharCode(...bytes)) } } });
    values.forEach((v, k) => assert.ok(Math.abs(weights["S.v"].values[k] - v) < 1e-4));
  });
});

describe("the files the app ships", () => {
  it("are of one piece: a text is cut, read and judged by them", async () => {
    const text = "유진호가 제 우산을 꺾어 버렸어요. 지나가던 서지가 비를 막아 줬어요.", whole = (await (await wholeTextReader())([text])).get(text)!;
    assert.equal(whole.stretches.length, 1);
    assert.equal(whole.stretches[0].states.length, (whole.stretches[0].offsets.length / 2) * whole.head.width);
    assert.ok(whole.stretches[0].states.every(Number.isFinite));
    assert.deepEqual(namesSeen(whole).map(({ start, end }) => text.slice(start, end)), ["유진호", "서지"]);
    const { kind, subject } = opinionsOf(whole, { people: new Map([["유진호", [[0, 3]]], ["서지", [[24, 26]]]]), clauses: [{ id: "0.0", start: text.indexOf("꺾어"), end: text.indexOf("꺾어") + 7 }] }).get("0.0")!;
    assert.ok(kind.violence > kind.other && subject.people.get("유진호")! > subject.people.get("서지")!);
  });
  it("are as large and of the version the app says they are", () => {
    assert.equal(["encoder.onnx", "head.json", "vocab.txt"].reduce((sum, name) => sum + statSync(`public/whole-text/${name}`).size, 0), WHOLE_TEXT.bytes);
  });
});
