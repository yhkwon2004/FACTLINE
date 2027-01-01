import { TOLD_AS } from "../../domain/ai/labels";
import { namesOfMention, participantName } from "../../domain/ai/mentions";
import { sixW, type SixW } from "../../domain/ai/sixw";
import { SUPPORT_LABEL } from "../../domain/ai/support";
import { isChatRecord, isOwnWords, turnEvents, type DeviceCase, type DeviceEvidence, type DeviceEvent, type InterviewTurn } from "../../domain/services/DeviceWorkspaceState";
import { calledBy, type Writer } from "../../domain/services/RelationshipGraph";
import { sentenceOf } from "../../domain/services/Sentences";
import type { Inspection } from "../../infrastructure/ai/local-worker";

/**
 * Names this case already established: people in analysed records and in
 * terms the user chose to mask. The engine accepts them without further
 * evidence, so a name it could not recognise once is recognised afterwards.
 */
export function caseKnownNames(item: Pick<DeviceCase, "evidence" | "conversation" | "events">) {
  const names = new Set<string>();
  const add = (value?: string | null) => {
    const name = value?.trim();
    // Read through the engine's current rules, so a name an earlier analysis got wrong does not teach the next one.
    const repaired = name ? participantName(name) : null;
    if (repaired && /^(?:[가-힣]{2,4}|[A-Za-z][A-Za-z0-9]{1,24})$/.test(repaired)) names.add(repaired);
  };
  const fromRelations = (relations?: Array<{ mentions: Array<{ text: string; kind: string; ambiguous: boolean; tentative?: boolean }> }>) => {
    // A name read only from how the word looks is read again each time; it does not teach the rest of the case.
    // 김도하 대리, 채율이 엄마: the names in the wording, without the post or the family word.
    for (const relation of relations ?? [])
      for (const mention of relation.mentions)
        if (mention.kind === "person" && !mention.ambiguous && !mention.tentative) for (const part of namesOfMention(mention.text)) add(part.text);
  };
  for (const { analysis, writer } of item.evidence) {
    fromRelations(analysis?.relations);
    // Whom the user names as the writer of a record is somebody of the case.
    const who = writer && !writer.me && writer.name ? calledBy(writer.name) : null;
    if (who?.kind === "person" && !who.ambiguous) for (const part of namesOfMention(who.text)) add(part.text);
  }
  for (const turn of item.conversation ?? []) {
    fromRelations(turn.reply?.inspection.relations);
    for (const term of turn.hiddenTerms ?? []) add(term);
  }
  return [...names].slice(0, 200);
}

/** Records that have text but no analysis yet, in the order they were added. */
export function pendingAnalysis(item: Pick<DeviceCase, "evidence" | "locked">): DeviceEvidence[] {
  return item.locked ? [] : item.evidence.filter((e) => e.text.trim() && (!e.analysis || readBeforeTalks(e)));
}
/** [이름] [오후 3:15] …, 2026. 12. 7. 오후 3:15, 이름 : …: lines only a messenger writes. */
const SAVED_TALK = /^\[[^\[\]\n]{1,40}\] \[(?:오전|오후) \d{1,2}:\d{2}\] |^\d{4}(?:년 \d{1,2}월 \d{1,2}일|\. \d{1,2}\. \d{1,2}\.) (?:오전|오후) \d{1,2}:\d{2}, .{1,40} : /m;
/** A conversation analysed before conversations were read by who said what to whom: read once more. */
const readBeforeTalks = (e: DeviceEvidence) => !!e.analysis && !e.analysis.talk && SAVED_TALK.test(e.text);

/** Files that can back a statement up: everything except the chat's own text records. */
export type CaseMaterial = { id: string; name: string; text: string; analysis?: Inspection };
export function caseMaterials(item: Pick<DeviceCase, "evidence" | "conversation">): CaseMaterial[] {
  return item.evidence
    .filter((e) => !isChatRecord(item, e))
    .map((e) => ({ id: e.id, name: e.name, text: e.text, analysis: e.analysis }));
}

/** The sentences of a statement worth filing: those that say who did what, else the first. */
export function recordableCandidates(inspection: Pick<Inspection, "candidates" | "relations">) {
  const withRelation = inspection.candidates.filter((c) => inspection.relations?.some((r) => r.candidateId === c.id));
  return withRelation.length ? withRelation : inspection.candidates.slice(0, 1);
}

type Stated = { id: string; quote: string; approximateTimeText?: string | null; location?: string | null };

/**
 * A statement as cards show it: the sentence as it was written and its 육하원칙. Nothing is put in other words;
 * `tag` only says how the sentence states the act (denied, hearsay, planned).
 */
export function statementSummary(inspection: Pick<Inspection, "relations">, candidate: Stated) {
  const relations = (inspection.relations ?? []).filter((r) => r.candidateId === candidate.id);
  const six = sixW(candidate.quote, relations, { timeText: candidate.approximateTimeText, location: candidate.location });
  // The act the layout tells, which is not the first of the sentence where that is only the reason of another.
  const relation = relations.find((r) => six.how?.startsWith(r.action.replace(/[\s.!?…]+$/, ""))) ?? relations[0];
  // A threat is worded as a plan ("죽이겠다고") but is itself something that happened.
  const tag = !relation || relation.polarity === "reported" || (relation.kind === "threat" && relation.polarity === "planned") ? "" : TOLD_AS[relation.polarity];
  return { quote: candidate.quote, tag, six };
}

/** Name of the text record a turn becomes, so it can be found among the files: the date and how the sentence begins. */
export function textRecordName(turn: Pick<InterviewTurn, "date" | "reply">) {
  const inspection = turn.reply?.inspection;
  const quote = (inspection && recordableCandidates(inspection)[0]?.quote.trim()) || "";
  return `글 기록 · ${turn.date}${quote ? " · " + (quote.length > 40 ? quote.slice(0, 40) + "…" : quote) : ""}`;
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

/** The 육하원칙 of a timeline record, read from its own sentence; `tag` is set when the analysis says how it was stated. */
export function eventSixW(item: Pick<DeviceCase, "evidence">, event: Pick<DeviceEvent, "evidenceId" | "candidateId" | "quote">): { six: SixW; tag: string } {
  const analysis = item.evidence.find((e) => e.id === event.evidenceId)?.analysis;
  const candidate = sentenceOf(analysis?.candidates, event);
  if (analysis && candidate) return statementSummary(analysis, candidate);
  return { six: sixW(event.quote), tag: "" };
}

/** What cards and lists call the words of a record once the user has said whose they are. */
/** How much of a record was read: of a long conversation, how many of its messages were picked out. */
export const readOf = ({ candidates, talk, unread }: Inspection) => {
  const many = (n: number) => n.toLocaleString("ko-KR");
  return talk?.messages ? `메시지 ${many(talk.messages)}개 중 ${many(candidates.length)}개` : `문장 ${many(candidates.length)}개${unread ? ` (뒤 ${many(unread)}문장은 읽지 않음)` : ""}`;
};
export const writerLabel = (writer: Writer | undefined, spoken: boolean) =>
  !writer ? "" : writer.me && writer.name ? "대화 속 나: " + writer.name : writer.me ? (spoken ? "내가 한 말" : "내가 쓴 글") : writer.name ? writer.name + (spoken ? "의 말" : "의 글") : "";

/** What a record comes from: the conversation, another text or recording of the user's own words, or a file that backs it. */
export function sourceTitle(item: Pick<DeviceCase, "evidence" | "conversation">, evidenceId: string) {
  const source = item.evidence.find((e) => e.id === evidenceId);
  if (!source) return "원본 확인 필요";
  if (isChatRecord(item, source)) return "글 기록";
  return (source.writer?.me && !source.writer.name ? writerLabel(source.writer, source.type.startsWith("audio/")) : "근거") + " · " + source.name;
}

/** One line on what a record rests on: its own source and the files linked to it. */
export function eventBacking(item: Pick<DeviceCase, "evidence" | "conversation">, event: Pick<DeviceEvent, "evidenceId" | "supports">) {
  const source = item.evidence.find((e) => e.id === event.evidenceId), title = sourceTitle(item, event.evidenceId);
  const supports = eventSupports(item, event);
  if (supports.length) return title + " · 연결 자료 " + supports.map((s) => `${s.name}(${s.label})`).join(", ");
  return source && isOwnWords(item, source) ? title + " · 근거 자료 미연결" : title;
}

/** Every timeline record with what backs it, for the assistant and the brief. */
export function caseRecordStatuses(item: Pick<DeviceCase, "evidence" | "events" | "conversation">) {
  return item.events.map((event) => {
    const source = item.evidence.find((e) => e.id === event.evidenceId);
    return {
      quote: event.quote,
      datetime: event.datetime,
      textOnly: !source || isOwnWords(item, source),
      supports: eventSupports(item, event).map((s) => ({ name: s.name, label: s.label })),
    };
  });
}

/** Topics already settled for one statement, so the assistant does not ask again. */
export function coveredTopics(item: Pick<DeviceCase, "conversation" | "events">, turnId: string) {
  const covered = new Set<string>();
  for (const turn of item.conversation ?? []) {
    const ask = turn.reply?.ask;
    if (ask?.type === "detail" && ask.turnId === turnId && ask.topic) covered.add(ask.topic);
  }
  for (const event of turnEvents(item, turnId)) {
    if (event.datetime) covered.add("시점");
    if (event.location) covered.add("장소");
    if (event.basis) covered.add("알게 된 경위");
  }
  return covered;
}
