/**
 * Trains the router: what a message is, before the language model replies.
 *
 *   node --import tsx scripts/llm/train-router.ts
 *
 * Two classifiers of the engine's own softmax regression (src/domain/ai/softmax.ts)
 * over particle-stripped words and short character pieces, trained on the same
 * generated messages as the language model:
 *   topic   which situation, concept or guide a question is about, or which
 *           kind of conversation the message is (a greeting, a feeling, a
 *           request outside the app's scope, …)
 *   aspect  for a situation, whether the question is about what to do, what
 *           to collect, or where to get help
 * Besides the message they are told one thing about the conversation: whether
 * the reply before it quoted a knowledge passage, which is when "그럼 증거는요?"
 * or "더 알려 줘" has something to refer to.
 * They are measured on messages kept out of training (other wording, other
 * topics); a held-out message that typing noise made equal to a training
 * message is left out of the measurement. The shipped weights are then
 * trained on every pattern.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { CONCEPTS, GUIDES, SITUATIONS, clausesOf, nounsOf, plainWords } from "../../src/domain/ai/llm/knowledge";
import { createRouter, isKnowledge, pack, routerVector, type RouterData } from "../../src/domain/ai/llm/router";
import { serialize, trainSoftmax } from "../../src/domain/ai/softmax";
import { SEED } from "./build";
import { createCorpus, labelOf, type Sample, type Split } from "./corpus";

export const ROUTER_DIMENSION = 32768;
const TRAIN = Number(process.env.ROUTER_SAMPLES ?? 80000);
const EPOCHS = Number(process.env.ROUTER_EPOCHS ?? 6);
/** 8-bit weights below this are not stored. The held-out numbers below are those of the pruned weights. */
const PRUNE = 6;

const ASPECT = /\.(do|evidence|help)$/;
const aspectOf = (sample: Sample) => (sample.family === "know" || sample.family === "follow" ? (ASPECT.exec(sample.key)?.[1] ?? null) : null);
const vector = (text: string, sample?: Sample) => routerVector(text, ROUTER_DIMENSION, { afterPassage: sample?.afterPassage });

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

function train(split: Split): { data: RouterData; samples: number; messages: Set<string> } {
  // A different stream from the language model's conversations, so the two never share a random draw.
  const samples = createCorpus(SEED).generate(TRAIN, split, 31).filter((sample) => labelOf(sample));
  const options = { dimension: ROUTER_DIMENSION, epochs: EPOCHS, learningRate: 0.5, l2: 1e-4, seed: SEED, average: true };
  const topic = trainSoftmax(
    [...samples.map((sample) => ({ vector: vector(sample.prompt.user, sample), label: labelOf(sample)! })), ...anchors().map(({ text, label }) => ({ vector: vector(text), label }))],
    options,
  );
  // Short follow-up questions ("그럼 증거는요?") name no topic, but they do say which side is asked about.
  const aspect = trainSoftmax(samples.filter(aspectOf).map((sample) => ({ vector: vector(sample.prompt.user, sample), label: aspectOf(sample)! })), options);
  const messages = new Set(samples.map((sample) => sample.prompt.user.trim()));
  return { data: { dimension: ROUTER_DIMENSION, topic: pack(serialize(topic.model), PRUNE), aspect: serialize(aspect.model) }, samples: samples.length, messages };
}

function measure(data: RouterData, samples: Sample[]) {
  const router = createRouter(data);
  let questions = 0, routedKnow = 0, topicFirst = 0, passageFirst = 0, passageProposed = 0, situations = 0, aspectFirst = 0;
  let others = 0, routedFree = 0, kindRight = 0;
  const byFamily: Record<string, { messages: number; right: number }> = {};
  for (const sample of samples) {
    const gold = labelOf(sample);
    if (!gold) continue;
    const reading = router.read(sample.prompt.user, { afterPassage: sample.afterPassage });
    if (isKnowledge(gold)) {
      questions++;
      if (reading.route === "know") routedKnow++;
      if (reading.proposals[0]?.id.replace(ASPECT, "") === gold) topicFirst++;
      if (reading.proposals[0]?.id === sample.key) passageFirst++;
      if (reading.proposals.some((proposal) => proposal.id === sample.key)) passageProposed++;
      if (ASPECT.test(sample.key)) {
        situations++;
        if (reading.aspect === ASPECT.exec(sample.key)![1]) aspectFirst++;
      }
      continue;
    }
    others++;
    const family = (byFamily[sample.family] ??= { messages: 0, right: 0 });
    family.messages++;
    if (reading.route === "free") routedFree++;
    if (reading.route === "free" && reading.hint === gold) {
      kindRight++;
      family.right++;
    }
  }
  const share = (count: number, total: number) => +(count / Math.max(1, total)).toFixed(4);
  return {
    questions, questionsRoutedToKnowledge: share(routedKnow, questions), topicFirst: share(topicFirst, questions),
    rightPassageFirst: share(passageFirst, questions), rightPassageProposed: share(passageProposed, questions), situationQuestions: situations, aspectFirst: share(aspectFirst, situations),
    conversation: others, conversationRoutedToFree: share(routedFree, others), kindRight: share(kindRight, others),
    kindRightByFamily: Object.fromEntries(Object.entries(byFamily).map(([family, total]) => [family, { ...total, accuracy: share(total.right, total.messages) }])),
  };
}

const started = Date.now();
const split = train("train");
const generated = createCorpus(SEED).generate(8000, "valid", 31);
// Dropping a mark or a space can turn a held-out message into one that was trained on; those are not unseen.
const valid = generated.filter((sample) => !split.messages.has(sample.prompt.user.trim()));
// Measure the weights as they would ship: after 8-bit quantisation (the serialised form).
const heldOut = measure(split.data, valid);
const shipped = train("all");

const report = {
  version: 2,
  trainedAt: new Date().toISOString(),
  model: "소프트맥스 회귀 2개(주제·대화 종류, 측면) · 조사를 뗀 낱말과 2~3글자 조각의 해시 특징",
  dimension: ROUTER_DIMENSION,
  labels: { knowledge: shipped.data.topic.labels.filter(isKnowledge).length, conversation: shipped.data.topic.labels.filter((label) => !isKnowledge(label)).length },
  examples: split.samples,
  epochs: EPOCHS,
  pruning: `8비트 가중치 중 절댓값 ${PRUNE} 미만은 저장하지 않음. 아래 수치는 잘라 낸 가중치로 잰 것`,
  heldOut: {
    note: "학습에 쓰지 않은 질문 문형·주제·메시지에서, 빼 둔 것을 보지 않고 학습한 분류기를 채점. 입력 흉내를 거쳐 학습 메시지와 같아진 메시지는 채점에서 뺌",
    generated: generated.length,
    leftOutAsSeen: generated.length - valid.length,
    ...heldOut,
  },
  shipped: "측정 뒤 모든 문형으로 다시 학습한 가중치를 배포. 이 가중치의 빼 둔 평가는 없음.",
  seconds: Math.round((Date.now() - started) / 1000),
};
// The router that never saw the held-out patterns reads the messages of the language model's training data.
mkdirSync("ai/llm/build", { recursive: true });
writeFileSync("ai/llm/build/router-train.json", JSON.stringify(split.data));
writeFileSync("src/domain/ai/llm/router.json", JSON.stringify(shipped.data));
writeFileSync("ai/training/llm-router.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
