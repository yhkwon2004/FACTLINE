/**
 * Trains the router: which knowledge passages, if any, a message may be asking about.
 *
 *   node --import tsx scripts/llm/train-router.ts
 *
 * Two classifiers of the engine's own softmax regression (src/domain/ai/softmax.ts)
 * over particle-stripped words and the syllable pairs inside them, trained on
 * the same generated questions as the language model:
 *   topic   which situation, concept or guide, or "none" for messages that are
 *           not knowledge questions (greetings, feelings, things out of scope)
 *   aspect  for a situation, whether the question is about what to do, what to
 *           collect, or where to get help
 * They are measured on questions kept out of training (other wording, other
 * topics). The shipped weights are then trained on every pattern. The router
 * only proposes passages; whether one of them answers the message is decided
 * by the language model.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { CONCEPTS, GUIDES, SITUATIONS, clausesOf, nounsOf, plainWords } from "../../src/domain/ai/llm/knowledge";
import { NONE_CUTOFF, routerVector } from "../../src/domain/ai/llm/router";
import { deserialize, rank, serialize, trainSoftmax, type SoftmaxModel } from "../../src/domain/ai/softmax";
import { SEED } from "./build";
import { createCorpus, type Sample, type Split } from "./corpus";

export const ROUTER_DIMENSION = 32768;
const TRAIN = Number(process.env.ROUTER_SAMPLES ?? 60000);
const EPOCHS = Number(process.env.ROUTER_EPOCHS ?? 6);

const ASPECT = /\.(do|evidence|help)$/;
const topicOf = (sample: Sample) => (sample.family === "know" ? sample.key.replace(ASPECT, "") : "none");
const aspectOf = (sample: Sample) => ASPECT.exec(sample.key)?.[1] ?? null;
const usable = (sample: Sample) => sample.family !== "more" && sample.family !== "tool";
const vector = (text: string) => routerVector(text, ROUTER_DIMENSION);

/** The names and keywords of each topic on their own, so a message that only names the topic is still routed. */
function anchors() {
  const out: Array<{ text: string; label: string }> = [];
  const add = (label: string, texts: string[]) => {
    for (const text of texts) if (text.trim().length >= 2) out.push({ text: text.trim(), label });
  };
  for (const s of SITUATIONS) add(s.id, [...nounsOf(s), ...clausesOf(s).map((clause) => plainWords([clause])), s.keywords]);
  for (const c of CONCEPTS) add(c.id, [...c.term, c.keywords]);
  for (const g of GUIDES) add(g.id, [g.title, g.keywords]);
  return out;
}

function train(split: Split) {
  const corpus = createCorpus(SEED);
  // A different stream from the language model's conversations, so the two never share a random draw.
  const samples = corpus.generate(TRAIN, split, 31).filter(usable);
  const options = { dimension: ROUTER_DIMENSION, epochs: EPOCHS, learningRate: 0.5, l2: 1e-4, seed: SEED, average: true };
  const topic = trainSoftmax(
    [...samples.map((sample) => ({ vector: vector(sample.prompt.user), label: topicOf(sample) })), ...anchors().map(({ text, label }) => ({ vector: vector(text), label }))],
    options,
  );
  // Short follow-up questions ("그럼 증거는요?") name no topic, but they do say which side is asked about.
  const aspect = trainSoftmax(samples.filter(aspectOf).map((sample) => ({ vector: vector(sample.prompt.user), label: aspectOf(sample)! })), options);
  return { topic: topic.model, aspect: aspect.model, samples: samples.length };
}

function measure(topic: SoftmaxModel, aspect: SoftmaxModel, samples: Sample[]) {
  let questions = 0, topicFirst = 0, topicInTwo = 0, readAsOther = 0, situations = 0, aspectFirst = 0, aspectInTwo = 0, passageFirst = 0, others = 0, othersRouted = 0;
  let silenced = 0, othersShown = 0;
  for (const sample of samples) {
    const ranked = rank(topic, vector(sample.prompt.user));
    const gold = topicOf(sample);
    const none = ranked.find((entry) => entry.label === "none")?.score ?? 0;
    if (gold === "none") {
      others++;
      if (ranked[0].label !== "none") othersRouted++;
      if (none < NONE_CUTOFF) othersShown++;
      continue;
    }
    if (sample.family !== "know") continue;
    questions++;
    if (ranked[0].label === "none") readAsOther++;
    if (none >= NONE_CUTOFF) silenced++;
    const proposed = ranked.filter((entry) => entry.label !== "none").slice(0, 2).map((entry) => entry.label);
    const topicRight = proposed[0] === gold;
    if (topicRight) topicFirst++;
    if (proposed.includes(gold)) topicInTwo++;
    const goldAspect = aspectOf(sample);
    if (goldAspect) {
      situations++;
      const aspects = rank(aspect, vector(sample.prompt.user)).map((entry) => entry.label);
      if (aspects[0] === goldAspect) aspectFirst++;
      if (aspects.slice(0, 2).includes(goldAspect)) aspectInTwo++;
      if (topicRight && aspects[0] === goldAspect) passageFirst++;
    } else if (topicRight) passageFirst++;
  }
  const share = (count: number, total: number) => +(count / Math.max(1, total)).toFixed(4);
  return {
    questions, topicFirst: share(topicFirst, questions), topicInFirstTwo: share(topicInTwo, questions), questionsReadAsOther: share(readAsOther, questions),
    situationQuestions: situations, aspectFirst: share(aspectFirst, situations), aspectInFirstTwo: share(aspectInTwo, situations),
    passageFirst: share(passageFirst, questions), others, othersReadAsQuestion: share(othersRouted, others),
    cutoff: { none: NONE_CUTOFF, questionsGivenNoPassage: share(silenced, questions), othersGivenAPassage: share(othersShown, others) },
  };
}

const started = Date.now();
const split = train("train");
const valid = createCorpus(SEED).generate(8000, "valid", 31).filter(usable);
// Measure the weights as they would ship: after 8-bit quantisation.
const heldOut = measure(deserialize(serialize(split.topic)), deserialize(serialize(split.aspect)), valid);
const shipped = train("all");

const report = {
  version: 1,
  trainedAt: new Date().toISOString(),
  model: "소프트맥스 회귀 2개(주제, 측면) · 조사를 뗀 낱말과 낱말 안 두 글자 묶음의 해시 특징",
  dimension: ROUTER_DIMENSION,
  topics: shipped.topic.labels.length,
  examples: split.samples,
  epochs: EPOCHS,
  heldOut: { note: "학습에 쓰지 않은 질문 문형·주제로 만든 메시지에서, 빼 둔 문형 없이 학습한 분류기를 채점", ...heldOut },
  shipped: "측정 뒤 모든 문형으로 다시 학습한 가중치를 배포. 이 가중치의 빼 둔 평가는 없음.",
  seconds: Math.round((Date.now() - started) / 1000),
};
// The router that never saw the held-out patterns picks the confusable passages for the language model's training data.
mkdirSync("ai/llm/build", { recursive: true });
writeFileSync("ai/llm/build/router-train.json", JSON.stringify({ dimension: ROUTER_DIMENSION, topic: serialize(split.topic), aspect: serialize(split.aspect) }));
writeFileSync("src/domain/ai/llm/router.json", JSON.stringify({ dimension: ROUTER_DIMENSION, topic: serialize(shipped.topic), aspect: serialize(shipped.aspect) }));
writeFileSync("ai/training/llm-router.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
