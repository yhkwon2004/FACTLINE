import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { trainNets, toSteps, type NetLesson } from "../../../scripts/party-nets";
import { formatStatements, parseStatements } from "../../../scripts/statements";
import { fromSteps, netScores, NET_PARTS, partSizes, unpackNet } from "./party-net";
import { hashOf } from "./parties";

describe("the small networks beside the tables", () => {
  /** 0 or 1 says which of two candidates is right, but only as two facts of the clause stand together. */
  const facts = ["a0", "a1", "b0", "b1"].map((name) => hashOf(name)), states = ["left", "right"].map((name) => hashOf(name));
  const lessons: NetLesson[] = Array.from({ length: 800 }, (_, k) => {
    const a = k & 1, b = (k >> 1) & 1;
    return { facts: [facts[a], facts[2 + b]], choices: [[states[0]], [states[1]]], gold: a ^ b };
  });

  it("weighs two facts together, which no table that adds them up can", () => {
    const net = unpackNet(trainNets(lessons, { width: 6, units: 16, members: 2, epochs: 30, drop: 0, least: 1 }));
    for (const { facts: said, choices, gold } of lessons.slice(0, 4)) {
      const scores = netScores(net, said, choices);
      assert.ok(scores[gold] > scores[1 - gold] + 1, JSON.stringify([gold, scores]));
    }
    // A fact or a state it never saw says nothing.
    assert.deepEqual(netScores(net, [hashOf("never")], [[hashOf("seen")]]).length, 1);
  });

  it("is trained the same from run to run and keeps what it holds when stored", () => {
    const settings = { width: 4, units: 5, members: 2, epochs: 1, drop: 0.3, least: 1 }, stored = trainNets(lessons, settings);
    assert.deepEqual(trainNets(lessons, settings), stored);
    const net = unpackNet(JSON.parse(JSON.stringify(stored))), sizes = partSizes(4, 5, 4, 2);
    assert.deepEqual([net.width, net.units, net.members.length, net.facts.size, net.states.size], [4, 5, 2, 4, 2]);
    for (const member of net.members) for (const name of NET_PARTS) {
      assert.equal(member[name].length, sizes[name], name);
      assert.ok(member[name].every(Number.isFinite), name);
    }
  });

  it("writes rising numbers as steps and reads them back", () => {
    const rising = [0, 1, 127, 128, 129, 16_511, 2_000_000, 16_777_215];
    assert.deepEqual(fromSteps(toSteps(rising)), rising);
    assert.deepEqual(fromSteps(toSteps([])), []);
  });
});

describe("the statements marked by hand", () => {
  it("are written and read back alike, with the acts told inside other clauses", () => {
    const json = '[\n{"by":"X1","text":"남편이 때린 걸 엄마가 봤어요. 남편은 사과를 안 했어요.","event":"신체 피해","acts":["봤어요|엄마|other fact","사과를 안 했어요|남편 > 나°|communication fact neg"],"asides":["때린|남편 > 나°|violence fact"],"times":[],"places":[]},\n{"by":"X1","text":"어제 둘이 싸웠어요.","event":"언어·협박","acts":["싸웠어요|나° = ?|threat fact"],"times":["어제|0|at|2026-12-19"],"places":[]}\n]\n';
    const [first, second] = parseStatements(json);
    assert.deepEqual(first.asides!.map((a) => [a.say, a.subj, a.subjHere, a.other, a.otherHere, a.dir]), [["때린", "남편", true, "나", false, ">"]]);
    assert.deepEqual([first.acts[1].neg, first.acts[0].other, second.asides, second.times[0].date], [true, null, undefined, "2026-12-19"]);
    assert.equal(formatStatements([first, second]), json);
  });
});
