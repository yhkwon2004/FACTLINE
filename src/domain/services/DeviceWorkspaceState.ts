import { calendarDay, hourText, keepingHour } from "../ai/dates";
import { heldOf, takesPlace, type Held } from "../ai/held";
import { ofScene } from "../ai/told";
import { toldWhen } from "../ai/when";
import { z } from "zod";
import { diagramSchema,emptyDiagram, type DiagramSnapshot } from "./DiagramDocument";
import { IncidentEvent } from "../entities/IncidentEvent";
import { TimelineService } from "./TimelineService";
import type {
  Inspection,
  Candidate,
} from "../../infrastructure/ai/local-worker";
import type { AudioSegment } from "../../presentation/components/AudioTranscript";
export type DeviceEvidence = {
  id: string;
  fileId?: string;
  name: string;
  type: string;
  hash: string;
  size: number;
  text: string;
  date: string;
  versions?: Array<{ text: string; analysis?: Inspection; createdAt: string }>;
  analysis?: Inspection;
  segments?: AudioSegment[];
  /** "chat": a text record written in the conversation, before or without any file. */
  origin?: "chat";
  createdAt: string;
};
export const supportStatuses = ["supports", "partial", "conflict", "attached"] as const;
/** Material linked to a record as its backing, and how the two compared when linked. */
export type SupportLink = {
  evidenceId: string;
  /** The sentence of the material that matched, when one was found. */
  quote?: string;
  status: typeof supportStatuses[number];
  notes?: string[];
  linkedAt: string;
};
export const knowledgeSources = ["직접 경험", "전해 들음", "자료에서 확인", "기억나지 않음"] as const;
export type DeviceEvent = {
  basis?: typeof knowledgeSources[number];
  sceneId?: string;
  id: string;
  evidenceId: string;
  candidateId: string;
  quote: string;
  datetime: string | null;
  approximate: boolean;
  /** When it was, in the user's own words, while no day is known ("작년 여름"). Gone as soon as a day is set. */
  timeText?: string;
  actor: string | null;
  location: string | null;
  /** Files that back this record up. A record can exist first and gain these later. */
  supports?: SupportLink[];
  createdAt: string;
};
export type DeviceCase = {
  id: string;
  title: string;
  isDemo?: boolean;
  description: string;
  createdAt: string;
  locked: boolean;
  evidence: DeviceEvidence[];
  events: DeviceEvent[];
  conversation?: InterviewTurn[];
  diagram: DiagramSnapshot;
};
export type InterviewTurn = {
  id: string; text: string; date: string; createdAt: string; sceneId?: string;
  sourceId?: string; reviewedIntent?: string; hiddenTerms?: string[];
  /** The user turned down filing this statement, or took its record back: it no longer counts as waiting to be filed. */
  declined?: boolean;
  /** Set when the turn is a file handed over in the chat instead of typed words. */
  attachment?: { evidenceId: string; name: string; forTurnId?: string };
  reply?: {
    answer: string; intent: string; model: string; inspection: Inspection; topic?: string;
    /** Which engine worded the answer. Absent on records made before engines could differ. */
    engine?: string; note?: string; suggestions?: string[];
    /** What the assistant is waiting for; handed back to the dialogue manager with the next message. */
    ask?: {
      type: string; turnId: string; text: string; topic?: string; evidenceId?: string; evidenceName?: string; quote?: string; status?: string; notes?: string[];
      /** A corrected time to put on the record when the user agrees to file it, and the day it takes back. */
      datetime?: string; approximate?: boolean; replaces?: string; timeText?: string; location?: string; basis?: Held["basis"];
    };
    wording?: { model: number; total: number };
    evidenceQuotes?: Array<{ name: string; text: string }>;
    /** Knowledge passages a conversational reply quotes. */
    sources?: Array<{ id: string; title: string }>;
    /** Result screens the reply points to. */
    links?: Array<{ label: string; view: string }>;
    verification?: { grounded: boolean; score: number; checked: number; removedLegalConclusions: number; issues: Array<{ type: string; text: string }> };
  };
};
export type DeviceState = { version: 1; cases: DeviceCase[] };
export function caseScenes(item: Pick<DeviceCase,"conversation"|"events">) {
  const scenes = new Map<string,string>();
  for (const turn of item.conversation ?? []) {
    const id = turn.sceneId ?? turn.id;
    if (!scenes.has(id)) scenes.set(id, turn.text);
  }
  for (const event of item.events) {
    const id = event.sceneId ?? event.id;
    if (!scenes.has(id)) scenes.set(id,event.quote);
  }
  return scenes;
}
export const newState = (): DeviceState => ({ version: 1, cases: [] });
export const newCase = (title: string): DeviceCase => ({
  id: crypto.randomUUID(),
  title,
  description: "",
  createdAt: new Date().toISOString(),
  locked: false,
  evidence: [],
  events: [],
  diagram: { revision: 0, updatedAt: null, document: emptyDiagram() },
});
export function validateState(input: unknown): DeviceState {
  if (!workspaceSchema.safeParse(input).success)
    throw Error("보관함 구조를 확인해 주세요.");
  // Preserve additional fields from older analyses and archives, including model provenance.
  return input as DeviceState;
}
const id = z.string().min(1).max(512);
const text = z.string(), date = text.refine(v => Number.isFinite(Date.parse(v)));
const analysis = z.object({
  text, candidates: z.array(z.object({
    id, quote: text, title: text, datetime: date.nullable(),
    actor: text.nullable(), location: text.nullable(), action: text,
  })), relations: z.array(z.object({
    id, candidateId: id, actor: text, target: text.nullable(), action: text, quote: text,
    kind: text, polarity: z.enum(["reported","denied","uncertain","planned"]),
    directed: z.boolean(), score: z.number(), actorKind: z.enum(["person","organization"]),
  })).optional(),
});
const uniqueIds = (rows: Array<{id:string}>) => new Set(rows.map(row => row.id)).size === rows.length;
const support = z.object({
  evidenceId: id, quote: text.optional(), status: z.enum(supportStatuses),
  notes: z.array(text).max(12).optional(), linkedAt: date,
});
const workspaceSchema = z.object({
  version: z.literal(1), cases: z.array(z.object({
    id, title: text, description: text, locked: z.boolean(), createdAt: date,
    evidence: z.array(z.object({
      id, fileId: id.optional(), name: text, type: text, size: z.number().int().nonnegative(),
      hash: text, text, date: text, createdAt: date, analysis: analysis.optional(), origin: z.literal("chat").optional(),
      versions: z.array(z.object({text, analysis: analysis.optional(), createdAt: date})).optional(),
      segments: z.array(z.object({start:z.number().nonnegative(),end:z.number().nonnegative(),text})).optional(),
    })).refine(uniqueIds),
    conversation: z.array(z.object({
      id, text: text.min(1).max(1000), date: z.iso.date(), createdAt: date, sceneId:id.optional(),
      sourceId: id.optional(), reviewedIntent: text.optional(), hiddenTerms: z.array(text).optional(), declined: z.boolean().optional(),
      attachment: z.object({evidenceId:id, name:text.max(300), forTurnId:id.optional()}).optional(),
      reply: z.object({answer:text, intent:text, model:text, topic:text.optional(), inspection:analysis.extend({
        classification:z.array(z.object({label:text,score:z.number()}))
      }),
        suggestions: z.array(text.max(80)).max(8).optional(),
        wording: z.object({model:z.number().int().nonnegative(), total:z.number().int().nonnegative()}).optional(),
        sources: z.array(z.object({id:text.max(60), title:text.max(80)})).max(4).optional(),
        links: z.array(z.object({label:text.max(40), view:z.enum(["timeline","report","evidence","review"])})).max(4).optional(),
        ask: z.object({
          type: z.enum(["record","link","evidence","detail"]), turnId: id, text: text.max(1000), topic: text.max(40).optional(),
          evidenceId: id.optional(), evidenceName: text.max(300).optional(), quote: text.max(2000).optional(),
          status: z.enum(supportStatuses).optional(), notes: z.array(text.max(200)).max(12).optional(),
          datetime: date.optional(), approximate: z.boolean().optional(), replaces: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          timeText: text.max(120).optional(), location: text.max(80).optional(), basis: z.enum(knowledgeSources).optional(),
        }).optional(),
      }).optional(),
    })).refine(uniqueIds).optional(),
    events: z.array(z.object({
      id, sceneId:id.optional(), basis:z.enum(knowledgeSources).optional(), evidenceId: text, candidateId: id, quote:text, datetime: date.nullable(), approximate: z.boolean(), timeText: text.max(120).optional(),
      actor: text.nullable(), location: text.nullable(), createdAt: date,
      supports: z.array(support).max(20).optional(),
    })).refine(uniqueIds),
    diagram: z.object({revision:z.number().int().nonnegative(),updatedAt:date.nullable(),document:diagramSchema}),
  })).max(200).refine(uniqueIds),
});
export function confirmCandidate(
  c: DeviceCase,
  evidenceId: string,
  candidate: Candidate,
) {
  if (c.locked) throw Error("잠긴 사건입니다.");
  const e = c.evidence.find((e) => e.id === evidenceId);
  if (
    !e ||
    !e.text.includes(candidate.quote) ||
    !e.analysis?.candidates.some(
      (x) => x.id === candidate.id && x.quote === candidate.quote,
    )
  )
    throw Error("근거 원문을 확인할 수 없습니다.");
  if (
    !c.events.some(
      (x) => x.evidenceId === evidenceId && x.candidateId === candidate.id,
    )
  ) {
    const timeText = candidate.datetime ? null : toldWhen(candidate.quote, e.date);
    c.events.push({
      id: crypto.randomUUID(),
      sceneId: c.conversation?.find(t => t.id === evidenceId)?.sceneId,
      evidenceId,
      candidateId: candidate.id,
      quote: candidate.quote,
      datetime: candidate.datetime,
      approximate: candidate.isApproximateTime !== false,
      ...(timeText ? { timeText } : {}),
      actor: candidate.actor,
      location: candidate.location,
      createdAt: new Date().toISOString(),
    });
  }
}
/** Is this piece of evidence a text record written in the conversation? */
export const isChatRecord = (c: Pick<DeviceCase, "conversation">, evidence: Pick<DeviceEvidence, "id" | "origin">) =>
  evidence.origin === "chat" || !!c.conversation?.some((turn) => turn.id === evidence.id);

/** Records filed from one conversation turn. */
export const turnEvents = (c: Pick<DeviceCase, "events">, turnId: string) => c.events.filter((e) => e.evidenceId === turnId);

/**
 * File a conversation turn as a text record: the user's own words become a
 * piece of evidence, and the chosen sentences go on the timeline. This is how
 * a record exists before there is any recording or document to back it.
 */
export function recordTurn(
  c: DeviceCase,
  turnId: string,
  file: { hash: string; size: number; type: string; name: string },
  candidateIds: string[],
) {
  if (c.locked) throw Error("잠긴 사건입니다.");
  const turn = c.conversation?.find((t) => t.id === turnId);
  if (!turn?.reply) throw Error("원문을 다시 확인해 주세요.");
  let evidence = c.evidence.find((e) => e.id === turnId);
  if (!evidence) {
    evidence = {
      id: turnId, name: file.name, text: turn.text, date: turn.date, createdAt: turn.createdAt,
      size: file.size, type: file.type, hash: file.hash, analysis: turn.reply.inspection, origin: "chat",
    };
    c.evidence.push(evidence);
  }
  if (evidence.text !== turn.text) throw Error("자료 화면에서 원문이 수정되었어요. 수정된 자료를 검토해 주세요.");
  const before = new Set(turnEvents(c, turnId).map((e) => e.id));
  for (const candidateId of candidateIds) {
    const candidate = evidence.analysis?.candidates.find((v) => v.id === candidateId);
    if (!candidate) throw Error("원문을 다시 확인해 주세요.");
    confirmCandidate(c, evidence.id, candidate);
  }
  // What the user said of when, where and how they know before filing goes onto the records it was about,
  // whichever way they are filed: by the answer "네", from the card, or with the others at once.
  const all = turnEvents(c, turnId);
  writeDetail(all.filter((e) => !before.has(e.id)), heldDetail(c, turnId), all);
  return all;
}

/** What was said of a statement before it was filed, as the conversation last left it. */
export function heldDetail(c: Pick<DeviceCase, "conversation">, turnId: string): Held {
  const ask = (c.conversation ?? []).map((t) => t.reply?.ask).filter((a) => a?.type === "record" && a.turnId === turnId).at(-1);
  return ask ? heldOf(ask) : {};
}

/**
 * The user turned down filing a statement. Its words stay in the conversation and it can still be
 * filed from its card; it is only left out of what is counted, and filed together, as waiting.
 */
export function declineTurn(c: DeviceCase, turnId: string) {
  if (c.locked) throw Error("잠긴 사건입니다.");
  const turn = c.conversation?.find((t) => t.id === turnId);
  if (turn) turn.declined = true;
}

/**
 * Take a turn's text record back off the timeline: its records and the text
 * record made for it are removed. The words stay in the conversation, and any
 * files that were linked stay in the case.
 */
export function unrecordTurn(c: DeviceCase, turnId: string) {
  if (c.locked) throw Error("잠긴 사건입니다.");
  const record = c.evidence.find((e) => e.id === turnId);
  if (record && !isChatRecord(c, record)) throw Error("대화에서 남긴 글 기록만 취소할 수 있어요.");
  const removed = turnEvents(c, turnId).length;
  c.events = c.events.filter((e) => e.evidenceId !== turnId);
  c.evidence = c.evidence.filter((e) => e.id !== turnId);
  // What the user took back is not offered again with the statements that were never answered.
  const turn = c.conversation?.find((t) => t.id === turnId);
  if (turn) turn.declined = true;
  return removed;
}

/** Attach material to every record filed from a turn. Linking the same file again updates it. */
export function linkSupport(c: DeviceCase, turnId: string, link: Omit<SupportLink, "linkedAt">) {
  if (c.locked) throw Error("잠긴 사건입니다.");
  if (link.evidenceId === turnId || !c.evidence.some((e) => e.id === link.evidenceId)) throw Error("연결할 자료를 찾지 못했어요.");
  const events = turnEvents(c, turnId);
  if (!events.length) throw Error("먼저 이 내용을 기록해 주세요.");
  for (const event of events) linkEventSupport(event, link);
  return events;
}

function linkEventSupport(event: DeviceEvent, link: Omit<SupportLink, "linkedAt">) {
  event.supports = (event.supports ?? []).filter((s) => s.evidenceId !== link.evidenceId);
  if (event.supports.length >= 20) throw Error("한 기록에 연결할 수 있는 자료는 20개까지예요.");
  event.supports.push({ ...link, notes: link.notes?.slice(0, 12), linkedAt: new Date().toISOString() });
}

/** Attach or detach material on one record, from the timeline. */
export function setEventSupport(c: DeviceCase, eventId: string, link: Omit<SupportLink, "linkedAt"> | { evidenceId: string; remove: true }) {
  if (c.locked) throw Error("잠긴 사건입니다.");
  const event = c.events.find((e) => e.id === eventId);
  if (!event) throw Error("기록을 찾지 못했어요.");
  if ("remove" in link) {
    event.supports = (event.supports ?? []).filter((s) => s.evidenceId !== link.evidenceId);
    return;
  }
  if (link.evidenceId === event.evidenceId || !c.evidence.some((e) => e.id === link.evidenceId)) throw Error("연결할 자료를 찾지 못했어요.");
  linkEventSupport(event, link);
}

/** Write what the user said about when, where or how they know onto a turn's records. */
export function detailTurn(
  c: DeviceCase,
  turnId: string,
  detail: Held,
) {
  if (c.locked) throw Error("잠긴 사건입니다.");
  return writeDetail(turnEvents(c, turnId), detail);
}
function writeDetail(events: DeviceEvent[], detail: Held, all = events) {
  // Beside what happened, "경찰에 신고했어요" has a day and a place of its own: one answer does not tell both.
  const asked = ofScene(events, all);
  // Words without a day never take the place of one, and of several records each keeps the time it tells itself.
  const undated = asked.filter((e) => !e.datetime), silent = undated.filter((e) => !e.timeText);
  const loose = silent.length ? silent : undated.length === 1 ? undated : [];
  // An hour added to a day is of what was asked about; a day set right is every record's that held the wrong one.
  const hourOnly = !!detail.replaces && calendarDay(detail.datetime) === detail.replaces;
  const placed = takesPlace(asked);
  for (const event of events) {
    // A correction that names the day it takes back leaves the turn's other records as they are, and a day
    // that takes none back goes to the records without one.
    if (detail.datetime && (detail.replaces ? calendarDay(event.datetime) === detail.replaces && (!hourOnly || asked.includes(event)) : undated.length ? loose.includes(event) : asked.includes(event))) {
      const at = keepingHour(detail.datetime, event.datetime);
      // Only the day changed: an hour set exactly stays exact.
      if (!hourText(event.datetime) || hourText(at) !== hourText(event.datetime)) event.approximate = detail.approximate !== false;
      event.datetime = at;
      delete event.timeText;
    }
    if (detail.timeText && loose.includes(event)) event.timeText = detail.timeText.slice(0, 120);
    if (detail.location && placed.includes(event)) event.location = detail.location.slice(0, 80);
    if (detail.basis) event.basis = detail.basis;
  }
  return events;
}

export function orderedEvents(c: Pick<DeviceCase,"id"|"events">) {
  const entries = c.events.map(
    (e) =>
      new IncidentEvent({
        id: e.id,
        caseId: c.id,
        title: e.quote,
        rawStatement: e.quote,
        description: e.quote,
        datetime: e.datetime ? new Date(e.datetime) : null,
        isApproximateTime: e.approximate,
        createdAt: new Date(e.createdAt),
      }),
  );
  return new TimelineService()
    .generate(entries)
    .map((e) => c.events.find((v) => v.id === e.id)!);
}

export type FictionalScenario = {
  caseId: string;
  title: string;
  notice: string;
  createdAt: string;
  files: Array<{
    id: string;
    name: string;
    text: string;
    date: string;
    sha256: string;
    analysis: Inspection;
  }>;
};
export function fictionalCase(demo: FictionalScenario): DeviceCase {
  const c = newCase(demo.title);
  c.id = demo.caseId;
  c.description = demo.notice;
  c.isDemo = true;
  c.createdAt = demo.createdAt;
  for (const f of demo.files) {
    c.evidence.push({
      id: f.id,
      name: f.name,
      type: "text/plain",
      hash: f.sha256,
      size: new TextEncoder().encode(f.text).length,
      text: f.text,
      date: f.date,
      createdAt: demo.createdAt,
      analysis: f.analysis,
    });
    for (const candidate of f.analysis.candidates)
      confirmCandidate(c, f.id, candidate);
  }
  c.diagram.document.title = "가상 행사 정산 · 인물과 진술";
  return c;
}
