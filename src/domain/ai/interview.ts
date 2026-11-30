/**
 * Dialogue manager for the record-keeping conversation.
 *
 * A statement moves through three stages, one question at a time:
 *   1. record   — confirm it and file it as a text record, even with no material yet
 *   2. evidence — look for stored material that backs it up and offer to link it,
 *                 or ask whether there is something to attach
 *   3. detail   — fill in when, where and how the user knows, and write the
 *                 answers onto the record
 * The manager decides what happens; `realize` words it with the language model
 * in ./nn. It returns an `action` for the caller to carry out (the caller owns
 * storage) and an `ask` describing what it is waiting for, which the caller
 * hands back with the next message.
 */
import type { Inspection } from "../../infrastructure/ai/local-worker";
import { answerQuestion, coreOf, timeLabel, type AnswerDocument, type EvidenceQuote, type RecordStatus } from "./answer";
import { classifyIntent } from "./classifiers";
import { corroborate, type Material, type SupportStatus } from "./corroborate";
import { parseDate } from "./dates";
import { ENGINE_NAME, inspectText } from "./inspect";
import { isLegalQuestion, legalAnswer } from "./legal";
import { LOCATION_SUFFIX } from "./lexicon";
import { realize, seedFrom, type SlotValues } from "./nn/generator";
import type { Act } from "./nn/utterances";

export const INTENTS = ["진술", "정정", "질문", "자료 설명"] as const;
export type Intent = (typeof INTENTS)[number];

/** Questions the assistant may ask about a statement, by topic. */
export const TOPIC_ACTS: Record<string, Act> = {
  시점: "ASK_WHEN",
  장소: "ASK_WHERE",
  "알게 된 경위": "ASK_SOURCE",
  "인물 관계": "ASK_RELATION",
  "이후 변화": "ASK_AFTER",
  "상담 목표": "ASK_GOAL",
};

const DECLINE =
  /^(?:(?:지금은?|오늘은)\s*)?(?:그만(?:할래요?|할게요)?|건너뛰(?:기|고\s*싶어요|어\s*주세요)|쉬고\s*싶어요|말하(?:기\s*싫어요|고\s*싶지\s*않아요)|잘\s*모르겠어요|모르겠어요|(?:정확한\s*날짜는\s*)?기억(?:이)?\s*(?:안\s*나요|나지\s*않아요))[.!\s]*$/;
const YES = /^(?:네네?|넵|넹|예|응|웅|어|ㅇㅇ|ㅇㅋ|오케이|ok(?:ay)?|그래요?|좋아요?|맞아요?|물론이죠|당연하죠|부탁해요?|(?:네|예|응)[,\s]*.{0,14}(?:주세요|할게요|해요|줘요?)|(?:기록|연결|남겨|저장)해?\s*(?:주세요|줘요?))[.!~\s]*$/i;
const NO = /^(?:아니요?|아뇨|아니에요|ㄴㄴ|됐어요|괜찮아요|싫어요|안\s*할래요|넘어갈게요|하지\s*마세요|(?:아니요?|아뇨)[,\s]*.{0,16})[.!~\s]*$/;
const HAS_MATERIAL = /있어요|있습니다|있어$|첨부할게|올릴게|보낼게|찾았어/;
const NO_MATERIAL = /없어요|없습니다|없어$|못\s*찾|지웠|삭제했|안\s*남/;
const LATER = /나중|다음에|찾아\s*볼게|찾아\s*보고|천천히/;
const GREETING = /^(?:안녕(?:하세요|하십니까)?|반가워요|반갑습니다|처음\s*(?:왔어요|써\s*봐요)|도와\s*주세요|시작(?:할게요|해요|하고\s*싶어요))[.!~?？\s]*$/;
const HELP = /(?:뭘|무엇을|무얼|뭐를?|어떤\s*(?:걸|것을|일을))\s*(?:할\s*수|해\s*줄|해\s*주|도와)|어떻게\s*(?:쓰|써|사용|시작|하면\s*(?:돼|되))|사용법|사용\s*방법|도움말|쓰는지\s*알려/;
/** "I'll tell you what happened": an announcement, not yet a statement. */
const ANNOUNCE = /(?:적어|말해|이야기해|얘기해|써|남겨|기록해|정리해)\s*(?:볼게요|볼께요|드릴게요|볼래요|보려고)|(?:이야기|얘기|말씀)\s*(?:할게요|드릴게요|하려고)|(?:기록|정리)(?:을|를)?\s*(?:하고|남기고)\s*싶어요/;
const UPLOAD_INTENT = /(?:자료|파일|캡처|녹음|녹취|사진|문서|영상|문자|카톡)[^.?!]{0,12}(?:올릴게|올릴께|첨부할게|보낼게|올리고\s*싶|올려도|부터\s*올)/;

export type Pending =
  | { type: "record"; turnId: string; text: string }
  | { type: "link"; turnId: string; text: string; evidenceId: string; evidenceName: string; quote: string; status: SupportStatus; notes: string[] }
  | { type: "evidence"; turnId: string; text: string }
  | { type: "detail"; topic: string; turnId: string; text: string };

/** What the caller should do to the stored case because of this turn. */
export type TurnAction =
  | { type: "record"; turnId: string }
  | { type: "link"; turnId: string; evidenceId: string; quote: string; status: SupportStatus; notes: string[] }
  | { type: "attach"; turnId?: string }
  | { type: "text-only"; turnId: string }
  | { type: "detail"; turnId: string; datetime?: string; approximate?: boolean; location?: string; basis?: "직접 경험" | "전해 들음" | "자료에서 확인" };

export type InterviewHistory = { text: string; reply?: string };
export type InterviewInput = {
  message: string;
  referenceDate: string;
  /** Id of this turn. With it the manager runs the guided record → evidence → detail flow. */
  turnId?: string;
  /** What the previous reply was waiting for, if anything. */
  pending?: Pending | null;
  /** The day the pending statement was made, when it differs from today: "yesterday" in it counts from then. */
  statementDate?: string;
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
  /** Stored material that may back up a statement (not the chat's own text records). */
  materials?: Material[];
  /** Timeline records and what backs each of them, for questions about evidence. */
  records?: RecordStatus[];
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
  action?: TurnAction;
  ask?: Pending;
  /** How many sentences of the reply the language model wrote, out of how many. */
  wording?: { model: number; total: number };
};

export const INTERVIEW_CLASSIFIER = ENGINE_NAME + " · 발화 의도 분류기";
const INTERVIEW_MODEL = ENGINE_NAME + " · 대화 관리자 + 자체 언어 모델(기기 실행)";

export const CHIPS = {
  start: ["어떻게 쓰는지 알려 주세요", "자료부터 올릴게요"],
  record: ["네, 기록해 주세요", "아니요, 넘어갈게요"],
  link: ["네, 연결해 주세요", "아니요, 연결하지 않을게요"],
  evidence: ["자료 첨부할게요", "지금은 없어요", "나중에 할게요"],
  question: ["지금까지의 일을 정리해 주세요", "근거 자료가 부족한 기록이 있나요?"],
};
const DETAIL_CHIPS: Record<string, string[]> = {
  시점: ["어제였어요", "지난주였어요", "정확한 날짜는 기억나지 않아요"],
  장소: ["온라인에서 있었던 일이에요", "기억나지 않아요"],
  "알게 된 경위": ["직접 겪었어요", "다른 사람에게 들었어요", "자료에서 확인했어요"],
  "인물 관계": ["직장 동료예요", "친구 사이예요", "가족이에요"],
  "이후 변화": ["그 뒤로 연락이 없어요", "아직 달라진 건 없어요"],
  "상담 목표": ["어떤 절차가 있는지 알고 싶어요", "기록을 정리하고 싶어요"],
};

const CORRECTION_CUE = /아니요?[,\s]|아뇨|아니라|아니고|아니었|사실은|실제로는|정정|수정|잘못\s*(?:말|적)|착각|틀렸|바로잡|고칠게|고쳐|다시\s*말하|말실수|헷갈렸|알고\s*보니|정확히는/;
const MATERIAL_CUE = /자료|파일|캡처|녹음|녹취|사진|문서|계약서|영수증|내역|스크린샷|영상|문자|카톡|메시지|메일|진단서|기록물/;

export function detectIntent(message: string): Intent {
  const top = classifyIntent(message)[0]?.label as Intent | undefined;
  // A trailing question mark settles what the classifier may leave open.
  if (/[?？]\s*$/.test(message.trim()) && top !== "질문") return "질문";
  // A correction or a description of material has to say so; otherwise it is a statement.
  if (top === "정정" && !CORRECTION_CUE.test(message)) return "진술";
  if (top === "자료 설명" && !MATERIAL_CUE.test(message)) return "진술";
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

  const hearsay = relations.some((r) => r.polarity === "uncertain");
  const people = new Set(relations.flatMap((r) => [r.actor, r.target].filter(Boolean)));
  // What is most useful to learn next depends on what the statement left open.
  const priority = [
    hearsay ? "알게 된 경위" : null,
    "시점",
    "장소",
    "알게 된 경위",
    people.size >= 2 ? "인물 관계" : null,
    "이후 변화",
    "상담 목표",
  ].filter((topic): topic is string => !!topic);
  return [...new Set(priority)].filter((topic) => !asked.has(topic));
}

/** Composes a reply sentence by sentence and keeps count of who wrote each. */
function composer(seedText: string) {
  const parts: string[] = [];
  const wording = { model: 0, total: 0 };
  return {
    say(act: Act, slots: SlotValues = {}) {
      const realized = realize(act, slots, seedFrom(seedText + act + parts.length));
      parts.push(realized.text);
      wording.total++;
      if (realized.source === "model") wording.model++;
    },
    add(text: string) {
      if (text) parts.push(text);
    },
    // A sentence that ends in a filled slot ("…적어 두었어요: 사무실") still needs its full stop.
    text: () => parts.map((part) => (/[.?!…’”)\n]$/.test(part) ? part : part + ".")).join(" ").replace(/ ?\n ?/g, "\n"),
    wording,
  };
}

function reflectAct(analysis: Inspection, candidateId: string): Act {
  const polarity = analysis.relations?.find((r) => r.candidateId === candidateId)?.polarity;
  return polarity === "denied" ? "REFLECT_DENIED" : polarity === "uncertain" ? "REFLECT_HEARSAY" : polarity === "planned" ? "REFLECT_PLANNED" : "REFLECT";
}

/** The sentences of a statement worth filing: those that say who did what, else the first. */
export function recordable<T extends Pick<Inspection, "candidates" | "relations">>(analysis: T): T["candidates"] {
  const withRelation = analysis.candidates.filter((c) => analysis.relations?.some((r) => r.candidateId === c.id));
  return withRelation.length ? withRelation : analysis.candidates.slice(0, 1);
}

function worthRecording(analysis: Inspection, message: string, intent: Intent, afterDetailQuestion: boolean) {
  if (intent === "질문" || !analysis.candidates.length) return false;
  if (analysis.relations?.length) return true;
  if (afterDetailQuestion) return false;
  return message.length >= 15 || analysis.candidates.some((c) => c.datetime);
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

/** What a short answer to "when / where / how do you know" puts on the record. */
export function readDetail(topic: string, message: string, referenceDate: string) {
  const text = message.trim();
  if (topic === "시점") {
    const parsed = parseDate(text, referenceDate);
    if (!parsed.datetime) return null;
    return { datetime: parsed.datetime, approximate: parsed.isApproximateTime, label: timeLabel(parsed) };
  }
  if (topic === "장소") {
    const named = LOCATION_SUFFIX.exec(text)?.[1]?.trim();
    const bare = text.replace(/[.!~\s]+$/, "").replace(/(?:에서 있었던 일이에요|에서였어요|에서요?|이었어요|였어요|이에요|예요|이요|요|입니다)$/, "").trim();
    // A short answer is the place itself ("회사 사무실에서요"); a longer one is searched for a place word.
    const location = bare.length >= 2 && bare.length <= 24 && bare.split(/\s+/).length <= 3 ? bare : (named ?? null);
    return location ? { location, label: location } : null;
  }
  if (topic === "알게 된 경위") {
    const basis =
      /전해|소문|(?:한테|에게|께)\s*들|들었|라고\s*하더|다른\s*사람/.test(text) ? ("전해 들음" as const) :
      /자료|캡처|문자|카톡|녹음|사진|영상|내역|기록에서/.test(text) ? ("자료에서 확인" as const) :
      /직접|제가\s*(?:봤|겪|당)|내가\s*(?:봤|겪|당)|겪었|당했|봤어요|보았/.test(text) ? ("직접 경험" as const) : null;
    return basis ? { basis, label: basis } : null;
  }
  return null;
}

type Flow = ReturnType<typeof composer>;

/** Details that end up on the record itself; the guided flow asks only for these. */
const RECORD_DETAILS = new Set(["시점", "장소", "알게 된 경위"]);

/** After the evidence stage: ask the next open detail of the statement, or wind down. */
function continueWithDetail(flow: Flow, statement: { turnId: string; text: string }, analysis: Inspection, covered: Iterable<string>) {
  const topic = followUpOptions(analysis, covered, statement.text).find((t) => RECORD_DETAILS.has(t));
  if (!topic) {
    flow.say("NO_MORE");
    return { suggestions: CHIPS.question };
  }
  flow.say(TOPIC_ACTS[topic]);
  return {
    topic,
    ask: { type: "detail", topic, turnId: statement.turnId, text: statement.text } as Pending,
    suggestions: DETAIL_CHIPS[topic] ?? [],
  };
}

export async function interviewTurn(input: InterviewInput): Promise<InterviewReply> {
  const message = input.message.trim();
  if (!message || message.length > 1000) throw new Error("메시지 길이를 확인해 주세요.");
  const guided = Boolean(input.turnId);
  const pending = guided ? (input.pending ?? null) : null;
  const flow = composer(message);
  const empty = (analysis: Inspection): Inspection => ({ ...analysis, candidates: [], relations: [] });
  const inspect = (text: string) => inspectText(text, { referenceDate: input.referenceDate, knownNames: input.knownNames });
  const finish = (reply: Omit<InterviewReply, "answer" | "classifier" | "model" | "wording"> & { model?: string }): InterviewReply => ({
    ...reply,
    answer: flow.text(),
    classifier: INTERVIEW_CLASSIFIER,
    model: reply.model ?? INTERVIEW_MODEL,
    wording: flow.wording,
  });

  // --- A short answer to what the assistant just asked -----------------------
  if (pending && message.length <= 120) {
    const short = message.length <= 40;
    const statement = { turnId: pending.turnId, text: pending.text };
    const about = inspectText(pending.text, { referenceDate: input.statementDate ?? input.referenceDate, knownNames: input.knownNames });
    const yes = short && YES.test(message), no = short && NO.test(message);
    if (pending.type === "record" && (yes || no)) {
      if (no) {
        flow.say("SKIP_RECORD");
        return finish({ intent: "진술", inspection: empty(about), suggestions: CHIPS.question });
      }
      flow.say("RECORDED");
      // Look through stored material for something that backs the statement up.
      const matches = recordable(about).flatMap((candidate) =>
        corroborate({ candidate, relation: about.relations?.find((r) => r.candidateId === candidate.id) }, input.materials ?? [], inspect),
      );
      const best = matches.sort((a, b) => Number(b.status === "supports") - Number(a.status === "supports") || b.score - a.score)[0];
      if (best) {
        flow.say(best.status === "conflict" ? "SUGGEST_CONFLICT" : "SUGGEST_LINK", { F: best.evidenceName });
        const notes = [...best.agrees, ...best.differs];
        flow.add(`\n‘${coreOf(best.quote)}’${notes.length ? " · " + notes.join(" · ") : ""}`);
        return finish({
          intent: "진술", inspection: empty(about), action: { type: "record", turnId: pending.turnId }, suggestions: CHIPS.link,
          ask: { type: "link", ...statement, evidenceId: best.evidenceId, evidenceName: best.evidenceName, quote: best.quote, status: best.status, notes },
        });
      }
      flow.say("ASK_EVIDENCE");
      return finish({
        intent: "진술", inspection: empty(about), action: { type: "record", turnId: pending.turnId },
        suggestions: CHIPS.evidence, ask: { type: "evidence", ...statement },
      });
    }
    if (pending.type === "link" && (yes || no)) {
      if (yes) {
        flow.say("LINKED", { F: pending.evidenceName });
        const next = continueWithDetail(flow, statement, about, input.covered ?? []);
        return finish({
          intent: "진술", inspection: empty(about), ...next,
          action: { type: "link", turnId: pending.turnId, evidenceId: pending.evidenceId, quote: pending.quote, status: pending.status, notes: pending.notes },
        });
      }
      flow.say("DECLINE_LINK");
      return finish({ intent: "진술", inspection: empty(about), suggestions: CHIPS.evidence, ask: { type: "evidence", ...statement } });
    }
    if (pending.type === "evidence" && short && !/[?？]/.test(message)) {
      if (NO_MATERIAL.test(message) || no) {
        flow.say("TEXT_ONLY");
        const next = continueWithDetail(flow, statement, about, input.covered ?? []);
        return finish({ intent: "진술", inspection: empty(about), ...next, action: { type: "text-only", turnId: pending.turnId } });
      }
      if (LATER.test(message)) {
        flow.say("LATER");
        const next = continueWithDetail(flow, statement, about, input.covered ?? []);
        return finish({ intent: "진술", inspection: empty(about), ...next });
      }
      if (HAS_MATERIAL.test(message) || yes) {
        flow.say("ASK_ATTACH");
        return finish({
          intent: "자료 설명", inspection: empty(about), action: { type: "attach", turnId: pending.turnId },
          suggestions: ["지금은 없어요", "나중에 할게요"], ask: { type: "evidence", ...statement },
        });
      }
    }
    if (pending.type === "detail" && !/[?？]/.test(message)) {
      // A new statement is not an answer; it starts its own record below.
      const answersOnly = short || !inspect(message).relations?.length;
      if (DECLINE.test(message)) {
        flow.say("PAUSE");
        const next = continueWithDetail(flow, statement, about, [...(input.covered ?? []), pending.topic]);
        return finish({ intent: "진술", inspection: empty(about), ...next, model: "상담 진행 안내" });
      }
      const detail = answersOnly ? readDetail(pending.topic, message, input.referenceDate) : null;
      if (detail) {
        const { label, ...patch } = detail;
        flow.say(pending.topic === "시점" ? "DETAIL_WHEN" : pending.topic === "장소" ? "DETAIL_WHERE" : "DETAIL_SOURCE", { D: label });
        const next = continueWithDetail(flow, statement, about, [...(input.covered ?? []), pending.topic]);
        return finish({ intent: "진술", inspection: empty(about), ...next, action: { type: "detail", turnId: pending.turnId, ...patch } });
      }
      // An answer that cannot be put on the record is not thrown away or guessed at.
      if (answersOnly && !inspect(message).relations?.length) {
        flow.say("DETAIL_KEPT");
        const next = continueWithDetail(flow, statement, about, [...(input.covered ?? []), pending.topic]);
        return finish({ intent: "진술", inspection: empty(about), ...next });
      }
    }
  }

  // --- A new turn --------------------------------------------------------------
  const intent = detectIntent(message);
  const analysis = inspect(message);
  if (DECLINE.test(message)) {
    flow.say("PAUSE");
    return finish({ intent, inspection: empty(analysis), model: "상담 진행 안내", suggestions: ["다른 장면을 이야기할게요", CHIPS.question[0]] });
  }

  // A question or a greeting in the middle of a record leaves what was being asked open.
  const open = pending
    ? { ask: pending, suggestions: pending.type === "detail" ? (DETAIL_CHIPS[pending.topic] ?? []) : CHIPS[pending.type] }
    : null;
  if (!analysis.relations?.length && message.length <= 40) {
    if (GREETING.test(message) || HELP.test(message)) {
      flow.say("GREET");
      return finish({ intent: "질문", inspection: empty(analysis), model: "상담 진행 안내", suggestions: [CHIPS.start[1]], ...open });
    }
    if (UPLOAD_INTENT.test(message)) {
      flow.say("ASK_UPLOAD");
      return finish({ intent: "자료 설명", inspection: empty(analysis), model: "상담 진행 안내", action: { type: "attach" }, suggestions: [] });
    }
    if (ANNOUNCE.test(message)) {
      flow.say("INVITE");
      return finish({ intent: "진술", inspection: empty(analysis), model: "상담 진행 안내", suggestions: [CHIPS.start[1]] });
    }
  }

  const documents = contextDocuments(input);
  if (intent === "질문" || /[?？]/.test(message)) {
    if (isLegalQuestion(message)) {
      const checked = await legalAnswer(message, [message, ...documents.map((d) => d.text)].join("\n").slice(0, 20000));
      flow.add(checked.answer);
      return finish({ intent: "질문", inspection: empty(analysis), model: checked.model, suggestions: CHIPS.question, ...open });
    }
    const reply = answerQuestion(message, documents, { referenceDate: input.referenceDate, records: input.records });
    flow.add(reply.answer);
    // A question carries no new facts to file.
    return finish({ intent: "질문", inspection: empty(analysis), evidenceQuotes: reply.evidenceQuotes, model: reply.model, suggestions: CHIPS.question, ...open });
  }

  if (intent === "정정") flow.say("THANKS_CORRECTION");
  else if (intent === "자료 설명") flow.say("THANKS_MATERIAL");
  else if (!input.history?.length) flow.say("ACK");

  if (guided && worthRecording(analysis, message, intent, pending?.type === "detail")) {
    const target = recordable(analysis)[0];
    flow.say(reflectAct(analysis, target.id), { Q: coreOf(target.quote) });
    flow.say("ASK_RECORD");
    return finish({ intent, inspection: analysis, suggestions: CHIPS.record, ask: { type: "record", turnId: input.turnId!, text: message } });
  }

  // Nothing to file from this turn. The record-keeping chat asks for a sentence it can file.
  if (guided) {
    flow.say("NO_CANDIDATE");
    return finish({ intent, inspection: empty(analysis), suggestions: [CHIPS.start[1]] });
  }
  // Without a record to build, reflect what was said and ask about what is missing.
  const main = analysis.candidates.find((c) => analysis.relations?.some((r) => r.candidateId === c.id));
  if (main) flow.say(reflectAct(analysis, main.id), { Q: coreOf(main.quote) });
  const topic = followUpOptions(analysis, input.covered ?? [], message).find((t) => t in TOPIC_ACTS);
  if (topic) flow.say(TOPIC_ACTS[topic]);
  else if (!analysis.candidates.length) flow.say("NO_CANDIDATE");
  else flow.say("NO_MORE");
  return finish({
    intent, inspection: analysis, topic: topic ?? "",
    suggestions: topic ? [...(DETAIL_CHIPS[topic] ?? []), CHIPS.question[0]].slice(0, 3) : CHIPS.question,
  });
}

/**
 * The assistant's turn after a file was attached in the chat. With a target
 * statement the file is linked to its record and the conversation moves on to
 * the next open detail; without one the file is only stored.
 */
export function attachmentTurn(input: {
  fileName: string;
  referenceDate: string;
  /** The statement the file was attached to, if any. */
  statement?: { turnId: string; text: string } | null;
  /** How the file's text compared with the statement; null when nothing matched. */
  outcome?: { status: SupportStatus; quote: string; notes: string[] } | null;
  /** The file has no text yet (a recording not transcribed, an unreadable scan), so nothing was compared. */
  unread?: boolean;
  covered?: Iterable<string>;
  knownNames?: Iterable<string>;
}): Pick<InterviewReply, "answer" | "suggestions" | "ask" | "topic" | "wording" | "model"> {
  const flow = composer(input.fileName + (input.statement?.turnId ?? ""));
  if (!input.statement) {
    flow.say("STORED_ONLY", { F: input.fileName });
    return { answer: flow.text(), suggestions: [], wording: flow.wording, model: INTERVIEW_MODEL };
  }
  const { outcome } = input;
  flow.say(input.unread ? "ATTACHED_UNREAD" : !outcome ? "ATTACHED_PLAIN" : outcome.status === "conflict" ? "ATTACHED_CONFLICT" : "ATTACHED_MATCH", { F: input.fileName });
  if (outcome && !input.unread) flow.add(`\n‘${coreOf(outcome.quote)}’${outcome.notes.length ? " · " + outcome.notes.join(" · ") : ""}\n`);
  const about = inspectText(input.statement.text, { referenceDate: input.referenceDate, knownNames: input.knownNames });
  const next = continueWithDetail(flow, input.statement, about, input.covered ?? []);
  return { answer: flow.text(), ...next, wording: flow.wording, model: INTERVIEW_MODEL };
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
