/**
 * Dialogue manager for the consultation-preparation conversation.
 *
 * Each turn is classified (statement, correction, question, description of a
 * document), analysed for timeline candidates, and answered with either a
 * grounded answer or one gentle follow-up question. The follow-up is chosen by
 * a policy over what the scene already covers, so the same thing is never
 * asked twice and the user is never pushed for more than one detail at a time.
 */
import type { Inspection } from "../../infrastructure/ai/local-worker";
import { answerQuestion, coreOf, type AnswerDocument, type EvidenceQuote } from "./answer";
import { classifyIntent } from "./classifiers";
import { ENGINE_NAME, inspectText } from "./inspect";
import { isLegalQuestion, legalAnswer } from "./legal";

export const INTENTS = ["진술", "정정", "질문", "자료 설명"] as const;
export type Intent = (typeof INTENTS)[number];

export const TOPIC_PROMPTS: Record<string, string> = {
  시점: "그 장면이 언제쯤이었는지 기억나는 만큼 들려주실래요? 정확한 날짜는 몰라도 괜찮아요.",
  "인물 관계": "이 장면에 나온 분들은 서로 어떤 사이였나요? 이름 대신 편한 호칭을 써도 괜찮아요.",
  장소: "그때 어디에 계셨는지 떠오르는 게 있을까요?",
  "알게 된 경위": "그 일을 어떻게 알게 되셨는지, 편한 만큼 들려주실래요?",
  자료: "이 장면과 함께 살펴보고 싶은 기록이 있을까요? 지금 찾지 않아도 괜찮아요.",
  "이후 변화": "그 뒤 달라진 점 중 상담에서 이야기하고 싶은 것이 있을까요?",
  "상담 목표": "상담을 받게 된다면 어떤 도움을 가장 먼저 받고 싶으세요?",
};

const DECLINE =
  /^(?:(?:지금은?|오늘은)\s*)?(?:그만(?:할래요?|할게요)?|건너뛰(?:기|고\s*싶어요|어\s*주세요)|쉬고\s*싶어요|말하(?:기\s*싫어요|고\s*싶지\s*않아요)|잘\s*모르겠어요|모르겠어요|기억(?:이)?\s*(?:안\s*나요|나지\s*않아요))[.!\s]*$/;

export type InterviewHistory = { text: string; reply?: string };
export type InterviewInput = {
  message: string;
  referenceDate: string;
  /** Earlier turns of the same scene, oldest first. */
  history?: InterviewHistory[];
  /** Topics already asked about or already answered in this scene. */
  covered?: Iterable<string>;
  /** Statements of this scene the user confirmed for the timeline. */
  confirmed?: string[];
  /** Optional reference document the user attached to the turn. */
  source?: { name: string; text: string } | null;
  /** Other analysed records of the case, searched when the user asks a question. */
  documents?: AnswerDocument[];
  knownNames?: Iterable<string>;
};
export type InterviewReply = {
  answer: string;
  intent: Intent;
  topic?: string;
  inspection: Inspection;
  model: string;
  classifier: string;
  evidenceQuotes?: EvidenceQuote[];
  /** Short replies the user can tap instead of typing. */
  suggestions: string[];
};

export const INTERVIEW_CLASSIFIER = ENGINE_NAME + " · 발화 의도 분류기";
const INTERVIEW_MODEL = ENGINE_NAME + " · 대화 관리자(기기 실행)";

export function detectIntent(message: string): Intent {
  const top = classifyIntent(message)[0]?.label as Intent | undefined;
  // A trailing question mark settles what the classifier may leave open.
  if (/[?？]\s*$/.test(message.trim()) && top !== "질문") return "질문";
  return top && (INTENTS as readonly string[]).includes(top) ? top : "진술";
}

/** Topics the scene has not covered yet, in the order they are worth asking. */
export function followUpOptions(analysis: Inspection, covered: Iterable<string>, message: string) {
  const asked = new Set(covered);
  const relations = analysis.relations ?? [];
  if (analysis.candidates.some((c) => c.datetime)) asked.add("시점");
  if (analysis.candidates.some((c) => c.location)) asked.add("장소");
  if (relations.some((r) => r.kind === "family" || r.kind === "work")) asked.add("인물 관계");
  if (/직접\s*(?:봤|보았|들었|겪)|제가\s*(?:봤|보았)|내가\s*(?:봤|보았)/.test(message)) asked.add("알게 된 경위");
  if (/캡처|녹음|사진|영상|문자|카톡|메시지|내역|계약서|영수증|진단서/.test(message)) asked.add("자료");

  const hearsay = relations.some((r) => r.polarity === "uncertain");
  const people = new Set(relations.flatMap((r) => [r.actor, r.target].filter(Boolean)));
  // What is most useful to learn next depends on what the statement left open.
  const priority = [
    hearsay ? "알게 된 경위" : null,
    "시점",
    people.size >= 2 ? "인물 관계" : null,
    "장소",
    "알게 된 경위",
    "자료",
    "인물 관계",
    "이후 변화",
    "상담 목표",
  ].filter((topic): topic is string => !!topic);
  return [...new Set(priority)].filter((topic) => !asked.has(topic));
}

function acknowledge(analysis: Inspection) {
  const candidate = analysis.candidates.find((c) => analysis.relations?.some((r) => r.candidateId === c.id)) ?? analysis.candidates[0];
  if (!candidate) return "";
  const relation = analysis.relations?.find((r) => r.candidateId === candidate.id);
  if (!relation) return "";
  const note =
    relation.polarity === "denied" ? " 부인하는 내용으로" :
    relation.polarity === "uncertain" ? " 전해 들은 내용으로" :
    relation.polarity === "planned" ? " 예정·요청으로" : "";
  const core = coreOf(candidate.quote);
  return `‘${core.length > 70 ? core.slice(0, 70) + "…" : core}’ 부분을${note} 기록 후보로 잡아 두었어요.`;
}

function suggestionsFor(topic: string | undefined, intent: Intent) {
  if (intent === "질문") return ["지금까지의 일을 정리해 주세요", "제가 더 확인할 부분이 있을까요?"];
  const byTopic: Record<string, string[]> = {
    시점: ["정확한 날짜는 기억나지 않아요", "지난주였어요"],
    장소: ["기억나지 않아요", "온라인에서 있었던 일이에요"],
    "인물 관계": ["직장 동료예요", "친구 사이예요", "가족이에요"],
    "알게 된 경위": ["직접 봤어요", "다른 사람에게 들었어요", "자료에서 확인했어요"],
    자료: ["캡처해 둔 대화가 있어요", "아직 없어요"],
    "이후 변화": ["그 뒤로 연락이 없어요", "아직 달라진 건 없어요"],
    "상담 목표": ["어떤 절차가 있는지 알고 싶어요", "기록을 정리하고 싶어요"],
  };
  return [...(topic ? byTopic[topic] ?? [] : []), "지금까지의 일을 정리해 주세요"].slice(0, 3);
}

function contextDocuments(input: InterviewInput): AnswerDocument[] {
  const documents: AnswerDocument[] = [];
  (input.history ?? []).forEach((turn, i) =>
    documents.push({ id: "turn-" + i, name: "앞선 대화", text: turn.text, date: input.referenceDate }),
  );
  (input.confirmed ?? []).forEach((text, i) => documents.push({ id: "confirmed-" + i, name: "확인한 원문", text, date: input.referenceDate }));
  if (input.source?.text) documents.push({ id: "source", name: input.source.name, text: input.source.text.slice(0, 12000), date: input.referenceDate });
  return [...documents, ...(input.documents ?? [])];
}

export async function interviewTurn(input: InterviewInput): Promise<InterviewReply> {
  const message = input.message.trim();
  if (!message || message.length > 1000) throw new Error("메시지 길이를 확인해 주세요.");
  const intent = detectIntent(message);
  const analysis = inspectText(message, { referenceDate: input.referenceDate, knownNames: input.knownNames });
  const base = { intent, inspection: analysis, classifier: INTERVIEW_CLASSIFIER };

  if (DECLINE.test(message))
    return {
      ...base,
      inspection: { ...analysis, candidates: [], relations: [] },
      answer: "괜찮아요. 이 부분은 비워 둘게요. 나중에 떠오르거나 다른 이야기를 하고 싶을 때 이어 가세요.",
      model: "상담 진행 안내",
      suggestions: ["다른 장면을 이야기할게요", "지금까지의 일을 정리해 주세요"],
    };

  const documents = contextDocuments(input);
  if (intent === "질문" || /[?？]/.test(message)) {
    if (isLegalQuestion(message)) {
      const checked = await legalAnswer(message, [message, ...documents.map((d) => d.text)].join("\n").slice(0, 20000));
      return {
        ...base,
        intent: "질문",
        inspection: { ...analysis, candidates: [], relations: [] },
        answer: checked.answer,
        model: checked.model,
        suggestions: suggestionsFor(undefined, "질문"),
      };
    }
    const reply = answerQuestion(message, documents, { referenceDate: input.referenceDate });
    // A question carries no new facts to file.
    return {
      ...base,
      intent: "질문",
      inspection: { ...analysis, candidates: [], relations: [] },
      answer: reply.answer,
      evidenceQuotes: reply.evidenceQuotes,
      model: reply.model,
      suggestions: suggestionsFor(undefined, "질문"),
    };
  }

  const topic = followUpOptions(analysis, input.covered ?? [], message)[0];
  const preface =
    intent === "정정" ? "바로잡아 주셔서 고마워요. 앞서 한 말과 구분해서 남겨 둘게요." :
    intent === "자료 설명" ? "어떤 자료인지 들려주셔서 고마워요." :
    input.history?.length ? "" : "말씀해 주셔서 고마워요.";
  const answer = [preface, acknowledge(analysis), topic ? TOPIC_PROMPTS[topic] : "여기서 쉬거나, 원문을 보면서 고치고 싶은 부분을 알려주셔도 괜찮아요."]
    .filter(Boolean)
    .join(" ");
  return { ...base, answer, topic: topic ?? "", model: INTERVIEW_MODEL, suggestions: suggestionsFor(topic, intent) };
}

/**
 * Rebuild structured input from the serialised context the review screen shows
 * the user before anything is sent to a server.
 */
export function parseInterviewContext(context: string) {
  const covered: string[] = [];
  const history: InterviewHistory[] = [];
  const confirmed: string[] = [];
  let source: { name: string; text: string } | null = null;
  for (const block of context.split(/\n\n+/)) {
    const header = /^(?:이미 물어본 항목|다시 묻지 않을 항목): (.*)$/.exec(block.trim());
    if (header) {
      covered.push(...header[1].split(", ").filter((t) => t && t !== "없음"));
    } else if (block.startsWith("이 장면에서 확인한 원문: ")) {
      confirmed.push(block.slice("이 장면에서 확인한 원문: ".length));
    } else if (block.startsWith("참고 자료 발췌\n")) {
      source = { name: "참고 자료", text: block.slice("참고 자료 발췌\n".length) };
    } else if (block.startsWith("사용자: ")) {
      const [user, ...rest] = block.split("\n도우미 초안: ");
      history.push({ text: user.slice("사용자: ".length), reply: rest.join("\n도우미 초안: ") || undefined });
    }
  }
  return { covered, history, confirmed, source };
}
