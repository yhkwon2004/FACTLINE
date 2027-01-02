import { heldOf } from "../../domain/ai/held";
import type { Pending } from "../../domain/ai/interview";
import { relationLabel } from "../../domain/ai/labels";
import { deniesAct, secondHand } from "../../domain/ai/relations";
import { SUPPORT_LABEL } from "../../domain/ai/support";
import { ofScene, recordable } from "../../domain/ai/told";
import { leftToAsk } from "../../domain/ai/when";
import { isChatRecord, turnEvents, type DeviceCase, type DeviceEvidence, type DeviceEvent, type InterviewTurn } from "../../domain/services/DeviceWorkspaceState";
import type { Inspection } from "../../infrastructure/ai/local-worker";

const POLARITY: Record<string, string> = { reported: "", denied: "부인", uncertain: "전언·미확인", planned: "예정·요청" };

/**
 * Names this case already established: people in analysed records and in
 * terms the user chose to mask. The engine accepts them without further
 * evidence, so a name it could not recognise once is recognised afterwards.
 */
export function caseKnownNames(item: Pick<DeviceCase, "evidence" | "conversation" | "events">) {
  const names = new Set<string>();
  const add = (value?: string | null) => {
    const name = value?.trim();
    if (name && /^(?:[가-힣]{2,4}|[A-Za-z][A-Za-z0-9]{1,24})$/.test(name)) names.add(name);
  };
  const fromRelations = (relations?: Array<{ mentions: Array<{ text: string; kind: string; ambiguous: boolean }> }>) => {
    for (const relation of relations ?? [])
      for (const mention of relation.mentions) if (mention.kind === "person" && !mention.ambiguous) add(mention.text);
  };
  for (const evidence of item.evidence) fromRelations(evidence.analysis?.relations);
  for (const turn of item.conversation ?? []) {
    fromRelations(turn.reply?.inspection.relations);
    for (const term of turn.hiddenTerms ?? []) add(term);
  }
  return [...names].slice(0, 200);
}

/** Records that have text but no analysis yet, in the order they were added. */
export function pendingAnalysis(item: Pick<DeviceCase, "evidence" | "locked">): DeviceEvidence[] {
  return item.locked ? [] : item.evidence.filter((e) => e.text.trim() && !e.analysis);
}

/** Files that can back a statement up: everything except the chat's own text records. */
export type CaseMaterial = { id: string; name: string; text: string; analysis?: Inspection };
export function caseMaterials(item: Pick<DeviceCase, "evidence" | "conversation">): CaseMaterial[] {
  return item.evidence
    .filter((e) => !isChatRecord(item, e))
    .map((e) => ({ id: e.id, name: e.name, text: e.text, analysis: e.analysis }));
}

/** The sentences of a statement worth filing, by the same rule the assistant offers them with. */
export const recordableCandidates = recordable;

/** The sentences of a statement the assistant offered to file that are not on the timeline. */
export function unfiledSentences(item: Pick<DeviceCase, "events">, turn: InterviewTurn) {
  if (!turn.reply) return [];
  return recordableCandidates(turn.reply.inspection).filter((v) => !item.events.some((e) => e.evidenceId === turn.id && e.candidateId === v.id));
}

/** How an offer to record was answered, in conversations stored before a turn kept the answer itself: the whole message. */
const SAID_NO =
  /^(?:아니요?|아뇨|아니에요|ㄴㄴ|됐어요|괜찮아요|싫어요|안\s*할래요|넘어갈게요|하지\s*마세요|패스|건너뛰기)[,.!\s]*(?:넘어갈게요|괜찮아요|됐어요|안\s*할래요|하지\s*마세요|기록하지\s*(?:마세요|말아\s*주세요|않을게요))?[.!~\s]*$/;
const SAID_YES = /^(?=[가-힣])(?:네네?|넵|예|응|좋아요|그래요)?[,.!\s]*(?:(?:기록|남겨|저장)해?\s*(?:주세요|줘요?))?[.!~\s]*$/;

/**
 * Did the user turn down filing this statement, or take its record back? A turn keeps that itself.
 * One stored before it did is read from the message that answered the offer: a no, or a yes whose
 * record is no longer on the timeline. Such a statement is never counted as waiting or filed with the
 * others. A statement that merely follows ("아니 근데 오늘은 …") answers nothing.
 */
export function turnedDown(item: Pick<DeviceCase, "events" | "conversation">, turn: InterviewTurn) {
  if (turn.declined !== undefined) return turn.declined;
  const offer = turn.reply?.ask;
  if (offer?.type !== "record" || offer.turnId !== turn.id) return false;
  const all = item.conversation ?? [];
  const answer = all[all.indexOf(turn) + 1]?.text.trim() ?? "";
  return SAID_NO.test(answer) || (SAID_YES.test(answer) && !item.events.some((e) => e.evidenceId === turn.id));
}

/** Statements with such sentences that the user has neither filed nor turned down: what the chat counts as "아직 기록 전". */
export function waitingTurns(item: Pick<DeviceCase, "events" | "conversation">) {
  return (item.conversation ?? []).filter(
    (t) => !!t.reply && !t.attachment && (t.reviewedIntent ?? t.reply.intent) !== "질문" && unfiledSentences(item, t).length > 0 && !turnedDown(item, t),
  );
}

/**
 * What the assistant is waiting for, in the shape the dialogue manager expects. It stays live only while its
 * statement is still in the conversation.
 */
export function openQuestion(item: Pick<DeviceCase, "events" | "conversation">): Pending | null {
  const turns = item.conversation ?? [], ask = turns.at(-1)?.reply?.ask;
  if (!ask || !turns.some((t) => t.id === ask.turnId && t.text === ask.text && t.reply)) return null;
  const base = { turnId: ask.turnId, text: ask.text };
  if (ask.type === "record") return { type: "record", ...base, ...heldOf(ask) };
  // Questions about linking and details presuppose a filed record; they lapse when it is taken back.
  if (!item.events.some((e) => e.evidenceId === ask.turnId)) return null;
  if (ask.type === "evidence") return { type: "evidence", ...base };
  if (ask.type === "detail" && ask.topic) return { type: "detail", topic: ask.topic, ...base };
  if (ask.type === "link" && ask.evidenceId && ask.evidenceName && ask.quote && (ask.status === "supports" || ask.status === "partial" || ask.status === "conflict"))
    return { type: "link", ...base, evidenceId: ask.evidenceId, evidenceName: ask.evidenceName, quote: ask.quote, status: ask.status, notes: ask.notes ?? [] };
  return null;
}

/** The statement filed last, whichever way it was filed: by an answer, from its card, or with the others at once. */
export function lastFiledTurn(item: Pick<DeviceCase, "events" | "conversation">) {
  let latest: InterviewTurn | null = null, at = -Infinity;
  for (const t of item.conversation ?? []) {
    if (t.attachment) continue;
    const filed = Math.max(...item.events.filter((e) => e.evidenceId === t.id).map((e) => Date.parse(e.createdAt)));
    if (filed >= at) [latest, at] = [t, filed];
  }
  return at > -Infinity ? latest : null;
}

/** "김민수 → 이서연 · 송금 · 7만 원": a statement in the short form used on cards. */
export function statementSummary(inspection: Pick<Inspection, "relations">, candidate: { id: string; quote: string }) {
  const relation = inspection.relations?.find((r) => r.candidateId === candidate.id);
  if (!relation) return { title: candidate.quote.replace(/[\s.!?…]+$/, ""), tag: "" };
  const who = relation.target ? `${relation.actor} → ${relation.target}` : relation.actor;
  const label = relationLabel(relation);
  // A threat is worded as a plan ("죽이겠다고") but is itself something that happened.
  // "Uncertain" also marks a sentence with two subjects; only second-hand or guessed wording is tagged as such.
  // Likewise "denied" also marks what was simply not done (월급을 안 줬어요), which is no one's denial.
  const tag =
    (relation.kind === "threat" && relation.polarity === "planned") ||
    (relation.polarity === "uncertain" && !secondHand(candidate.quote)) ||
    (relation.polarity === "denied" && !deniesAct(candidate.quote, relation.actor))
      ? "" : (POLARITY[relation.polarity] ?? "");
  return { title: [who, label, relation.amount].filter(Boolean).join(" · "), tag };
}

/** Name of the text record a turn becomes, so it can be found among the files. */
export function textRecordName(turn: Pick<InterviewTurn, "date" | "reply">) {
  const inspection = turn.reply?.inspection;
  const candidate = inspection && recordableCandidates(inspection)[0];
  const title = inspection && candidate ? statementSummary(inspection, candidate).title.slice(0, 40) : "";
  return `글 기록 · ${turn.date}${title ? " · " + title : ""}`;
}

export type SupportView = { evidenceId: string; name: string; label: string; status: string; quote?: string; notes: string[] };

export function eventSupports(item: Pick<DeviceCase, "evidence">, event: Pick<DeviceEvent, "supports">): SupportView[] {
  return (event.supports ?? []).map((s) => ({
    evidenceId: s.evidenceId,
    name: item.evidence.find((e) => e.id === s.evidenceId)?.name ?? "삭제된 자료",
    label: SUPPORT_LABEL[s.status] ?? s.status,
    status: s.status,
    quote: s.quote,
    notes: s.notes ?? [],
  }));
}

/** "김민수 → 이서연 · 송금 · 30만 원" for a timeline record, when its sentence says who did what. */
export function eventTitle(item: Pick<DeviceCase, "evidence">, event: Pick<DeviceEvent, "evidenceId" | "candidateId" | "quote">) {
  const analysis = item.evidence.find((e) => e.id === event.evidenceId)?.analysis;
  const candidate = analysis?.candidates.find((c) => c.id === event.candidateId && c.quote === event.quote);
  if (!analysis || !candidate || !analysis.relations?.some((r) => r.candidateId === candidate.id)) return "";
  const { title, tag } = statementSummary(analysis, candidate);
  return tag ? `${title} · ${tag}` : title;
}

/** One line on what a record rests on: its own source and the files linked to it. */
export function eventBacking(item: Pick<DeviceCase, "evidence" | "conversation">, event: Pick<DeviceEvent, "evidenceId" | "supports">) {
  const source = item.evidence.find((e) => e.id === event.evidenceId);
  const own = source ? (isChatRecord(item, source) ? "글 기록" : "근거 · " + source.name) : "원본 확인 필요";
  const supports = eventSupports(item, event);
  if (supports.length) return own + " · 연결 자료 " + supports.map((s) => `${s.name}(${s.label})`).join(", ");
  return source && isChatRecord(item, source) ? own + " · 근거 자료 미연결" : own;
}

/** Every timeline record with what backs it, for the assistant and the brief. */
export function caseRecordStatuses(item: Pick<DeviceCase, "evidence" | "events" | "conversation">) {
  return item.events.map((event) => {
    const source = item.evidence.find((e) => e.id === event.evidenceId);
    return {
      quote: event.quote,
      datetime: event.datetime,
      ...(event.timeText ? { timeText: event.timeText } : {}),
      ...(event.location ? { location: event.location } : {}), ...(event.basis ? { basis: event.basis } : {}),
      turnId: source && isChatRecord(item, source) ? source.id : undefined,
      textOnly: !source || isChatRecord(item, source),
      supports: eventSupports(item, event).map((s) => ({ name: s.name, label: s.label })),
    };
  });
}

/** When the one record of a statement says it happened, in words; null when it names a day or nothing. */
export function toldTime(item: Pick<DeviceCase, "events">, turnId: string) {
  const events = ofScene(turnEvents(item, turnId));
  return events.length === 1 ? (events[0].timeText ?? null) : null;
}

/** Topics already settled for one statement, so the assistant does not ask again. */
export function coveredTopics(item: Pick<DeviceCase, "conversation" | "events">, turnId: string) {
  const covered = new Set<string>();
  for (const turn of item.conversation ?? []) {
    const ask = turn.reply?.ask;
    if (ask?.type === "detail" && ask.turnId === turnId && ask.topic) covered.add(ask.topic);
  }
  // "오늘 병원에 갔어요" beside the blow does not tell when and where the blow was.
  const events = ofScene(turnEvents(item, turnId));
  // Two records that each tell their own time ("작년", "재작년") have no one answer to when it was.
  if (events.length > 1 && events.every((e) => e.datetime || e.timeText)) covered.add("시점");
  for (const event of events) {
    // "작년 봄" is as much as the question asks for; "작년" and "지난주" leave something to ask.
    if (event.datetime || !leftToAsk(event.timeText)) covered.add("시점");
    if (event.location) covered.add("장소");
    if (event.basis) covered.add("알게 된 경위");
  }
  return covered;
}
