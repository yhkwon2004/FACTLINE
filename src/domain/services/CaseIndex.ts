import type { Candidate } from "../../infrastructure/ai/local-worker";
import type { DeviceEvent, DeviceEvidence, DeviceState } from "./DeviceWorkspaceState";
import { orderedEvents } from "./DeviceWorkspaceState";
import { adoptDiagram, isNumbered } from "./DiagramAdopt";
import {
  cardOf,
  casePeople,
  guessed,
  isGrounded,
  namesIn,
  relationshipGraph,
  repairRelation,
  SELF_ID,
  type SourceRelation,
} from "./RelationshipGraph";
import { confirmedSentences, sentenceOf } from "./Sentences";

type File = Pick<
  DeviceEvidence,
  "id" | "name" | "text" | "analysis" | "versions" | "segments"
> & Pick<Partial<DeviceEvidence>, "origin" | "writer" | "type">;
/** A conversation that says itself who kept it (회원님, 나), until the user says who they are in it. */
const keptByUser = (file: File) => !file.writer && !!file.analysis?.talk?.me;
type Span = { start: number; end: number };
type Person = {
  id: string;
  name: string;
  ambiguous: boolean;
  /** Read as a name only as a guess, wherever the case gives it. */
  tentative: boolean;
  fileName: string;
};
export type CaseRow = {
  id: string;
  evidenceId: string;
  /** Which sentence of the record it is, where the record as it stands has it. */
  candidateId: string | null;
  fileName: string;
  quote: string;
  sourceText: string | null;
  span: Span | null;
  previousVersion: boolean;
  datetime: string | null;
  approximate: boolean;
  dayOnly: boolean;
  location: string | null;
  reviewedId: string | null;
  sceneId: string | null;
  relations: SourceRelation[];
  missing: string[];
  audioRange: {start:number; end:number} | null;
};
const unknown = "unknown";
const koreanDay = new Intl.DateTimeFormat("ko-KR", {timeZone:"Asia/Seoul", dateStyle:"medium"});
const koreanClock = new Intl.DateTimeFormat("ko-KR", {timeZone:"Asia/Seoul", dateStyle:"medium", timeStyle:"short"});
export const caseTimeLabel = (value:string|null, dayOnly=false) =>
  value ? (dayOnly ? koreanDay : koreanClock).format(new Date(value)) : "시점 미상";
const seoulClock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** A day given without a time of day is kept at midnight and marked approximate; show it as a day. */
export const dayOnlyEvent = (event: { datetime: string | null; approximate: boolean }) =>
  !!event.datetime && event.approximate && seoulClock.format(new Date(event.datetime)) === "00:00";
/** When something happened, as it stands beside its sentence. Where only the day is known, the day itself is not approximate. */
export const caseTimeText = (event: { datetime: string | null; approximate: boolean; dayOnly?: boolean }) => {
  const day = event.dayOnly || dayOnlyEvent(event);
  return caseTimeLabel(event.datetime, day) + (event.datetime && event.approximate && !day ? " · 대략" : "");
};
const validSpan = (text: string, quote: string, span?: Span) =>
  !!span &&
  Number.isInteger(span.start) &&
  Number.isInteger(span.end) &&
  span.start >= 0 &&
  span.end > span.start &&
  span.end <= text.length &&
  text.slice(span.start, span.end) === quote;

function locate(text: string, quote: string, hint?: Span): Span | null {
  if (validSpan(text, quote, hint)) return hint!;
  if (!quote) return null;
  const start = text.indexOf(quote);
  // Old records have no offsets; repeated quotations cannot identify one occurrence.
  return start >= 0 && text.indexOf(quote, start + 1) < 0
    ? { start, end: start + quote.length }
    : null;
}

export function indexCase(item: {
  id: string;
  evidence: File[];
  events: DeviceEvent[];
  /** Turns of the conversation; a file with a turn's id is that turn's text record. Masked terms are names. */
  conversation?: Array<{ id: string; hiddenTerms?: string[] }>;
}) {
  const people: Person[] = [],
    times: Array<string | null> = [],
    rows: CaseRow[] = [];
  const cells: Array<[person: number, time: number, event: number]> = [];
  const personIndices = new Map<string, number>(),
    timeIndices = new Map<string | null, number>();
  const confirmations = new Map<string, DeviceEvent[]>();
  for (const event of item.events) {
    const same = confirmations.get(event.evidenceId);
    if (same) same.push(event);
    else confirmations.set(event.evidenceId, [event]);
  }
  const projected = new Set<string>();
  const filesById = new Map(item.evidence.map((f) => [f.id, f]));
  // A text record from the conversation is the user's own account: its first person is the user.
  const turns = new Set((item.conversation ?? []).map((turn) => turn.id));
  // What the whole case says of its people: 김하루 vouches for 하루, and 김도하 대리, 도하 are one 김도하.
  const toldIn = (f: File) => [...(f.analysis?.relations ?? []), ...(f.versions ?? []).flatMap((v) => v.analysis?.relations ?? [])];
  const known = casePeople(
    item.evidence.flatMap(toldIn),
    (item.conversation ?? []).flatMap((turn) => turn.hiddenTerms ?? []),
    item.evidence.flatMap((f) => (f.writer && !f.writer.me && f.writer.name) || []),
    item.evidence.filter((f) => f.origin === "chat" || turns.has(f.id) || f.writer?.me || keptByUser(f)).flatMap(toldIn),
  );
  /** Whose words a record is, which says who its "저" is. */
  const sourceOf = (file: File) => ({
    id: file.id, name: file.name, own: file.origin === "chat" || turns.has(file.id) || keptByUser(file),
    ...(file.writer ? { writer: file.writer } : {}), ...(file.type?.startsWith("audio/") ? { spoken: true } : {}),
  });
  const names = new Map<string, ReadonlySet<string>>();
  const namesOf = (file: File | undefined) => {
    if (!file) return new Set<string>();
    let found = names.get(file.id);
    if (!found) names.set(file.id, (found = namesIn([...(file.analysis?.relations ?? []), ...(file.versions ?? []).flatMap((v) => v.analysis?.relations ?? [])])));
    return found;
  };
  const graphFiles: Parameters<typeof relationshipGraph>[0] = [];
  const graphFacts: Parameters<typeof relationshipGraph>[1] = [];
  const rangesByFile = new Map(item.evidence.map(file => {
    let at = 0;
    const ranges = [];
    for (const s of file.segments ?? []) {
      if (!s.text.trim()) continue;
      const start = file.text.indexOf(s.text, at);
      if (start < 0 || file.text.slice(at,start).trim() || !Number.isFinite(s.start) || !Number.isFinite(s.end) || s.end<=s.start || s.start<0 || (ranges.length && s.start<ranges[ranges.length-1].start)) {ranges.length=0; break;}
      at = start + s.text.length;
      ranges.push({from:start,to:at,start:s.start,end:s.end});
    }
    return [file.id, file.text.slice(at).trim() ? [] : ranges] as const;
  }));

  function add(
    file: File | undefined,
    candidate: Candidate | undefined,
    reviewed: DeviceEvent | undefined,
    relations: SourceRelation[],
    sourceText: string | null,
    previousVersion: boolean,
  ) {
    const quote = reviewed?.quote ?? candidate!.quote;
    const fileId = file?.id ?? reviewed!.evidenceId;
    const matches = (value: string | null | undefined) =>
      !!value && quote.includes(value);
    const actor = reviewed?.actor ?? candidate?.actor;
    const participants = new Set<number>();
    // The same people as the cards of the map: "저", "제" and "나" of one writer are one, so are 남편 of two messages.
    const writer = file ? sourceOf(file) : { id: fileId };
    function participant(
      name: string,
      kind: "person" | "organization",
      ambiguous = false,
      tentative: boolean | undefined = false,
    ) {
      const card = name ? cardOf(name, kind, writer, ambiguous, known) : null;
      const id = card?.id ?? unknown;
      let index = personIndices.get(id);
      if (index === undefined) {
        index = people.length;
        personIndices.set(id, index);
        people.push({
          id,
          name: card?.label ?? "인물 미상",
          ambiguous: card?.unnamed ?? false,
          tentative: !!tentative,
          fileName: file?.name ?? "",
        });
      } else if (tentative === false) people[index].tentative = false;
      participants.add(index);
    }
    const byName = namesOf(file);
    for (const relation of relations) {
      const stands = (label: string, kind: "person" | "organization", ambiguous: boolean | undefined, is: string | undefined) =>
        is && sourceText?.includes(is) ? participant(is, "person", !byName.has(is), undefined) : participant(label, kind, ambiguous, guessed(relation, label));
      stands(relation.actor, relation.actorKind, relation.actorAmbiguous, relation.actorIs);
      if (relation.target) stands(relation.target, relation.targetKind ?? "person", relation.targetAmbiguous, relation.targetIs);
      const pointing = new Set([relation.actorIs && relation.actor, relation.targetIs && relation.target]);
      // 집주인 남편이: neither 집주인 nor the writer's own 남편, but the one that both words tell of.
      const parties = [relation.actor, relation.target].filter((label): label is string => !!label);
      const within = (word: string) => !parties.includes(word) && parties.some((label) => label.length > word.length && ` ${label} `.includes(` ${word} `));
      for (const m of relation.mentions ?? []) {
        if (
          matches(m.text) &&
          !pointing.has(m.text) &&
          !within(m.text) &&
          (m.kind === "person" || m.kind === "organization")
        )
          participant(m.text, m.kind as "person" | "organization", m.ambiguous, !!m.tentative);
      }
    }
    if (!participants.size) participant(matches(actor) ? actor! : "", "person");
    const rawDate = reviewed ? reviewed.datetime : candidate?.datetime;
    const datetime =
      rawDate && Number.isFinite(Date.parse(rawDate))
        ? new Date(rawDate).toISOString()
        : null;
    const approximate = reviewed
      ? reviewed.approximate
      : candidate?.isApproximateTime !== false;
    const dayOnly =
      !!datetime &&
      approximate &&
      !!candidate?.approximateTimeText &&
      !/(?:\d\s*시|\d:\d|(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*시(?:\s|$|쯤|경|반)|자정|정오)/.test(candidate.approximateTimeText) &&
      (!reviewed ||
        Date.parse(reviewed.datetime ?? "") ===
          Date.parse(candidate.datetime ?? ""));
    const time = dayOnly
      ? new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
          new Date(datetime!),
        )
      : datetime;
    let timeIndex = timeIndices.get(time);
    if (timeIndex === undefined) {
      timeIndex = times.length;
      timeIndices.set(time, timeIndex);
      times.push(time);
    }
    for (const p of participants) cells.push([p, timeIndex, rows.length]);

    const span =
      sourceText === null
        ? null
        : locate(
            sourceText,
            quote,
            candidate?.sourceSpan ?? relations[0]?.sourceSpan,
          );
    const missing: string[] = [];
    if (!datetime) missing.push("시점");
    // 저 어제 맞았어요: it tells whom it was done to, and not who did it.
    if ((!matches(actor) && !relations.length) || candidate?.doer) missing.push("행위자");
    // In the user's own words "저" is the user, and whoever a sentence leaves out is marked as worked out.
    const unknownTo = (label: string | null, kind: "person" | "organization" | null | undefined, ambiguous: boolean | undefined, implied: boolean | undefined) =>
      !!label && !!ambiguous && !implied && !cardOf(label, kind ?? "person", writer, true, known).self;
    if (relations.some((r) => unknownTo(r.actor, r.actorKind, r.actorAmbiguous, r.actorImplied) || unknownTo(r.target, r.targetKind, r.targetAmbiguous, r.targetImplied)))
      missing.push("인물 식별");
    if (
      !candidate?.doer && relations.some(
        (r) =>
          !r.target &&
          ["payment", "threat", "violence", "communication", "family"].includes(
            r.kind,
          ),
      )
    )
      missing.push("상대방");
    if (relations.some((r) => r.kind === "payment") && !relations.some((r) => r.amount))
      missing.push("금액");
    if (!span) missing.push(sourceText === null ? "근거 원문" : "원문 위치");
    if (previousVersion) missing.push("현재 원문 대조");
    const audio = !previousVersion && span ? rangesByFile.get(fileId)?.filter(s => s.from < span.end && s.to > span.start) : [];
    rows.push({
      audioRange: audio?.length ? {start:audio[0].start,end:audio[audio.length-1].end} : null,
      id: JSON.stringify([
        item.id,
        fileId,
        candidate?.id ?? null,
        reviewed?.id ?? null,
      ]),
      evidenceId: fileId,
      candidateId: candidate?.id ?? null,
      fileName: file?.name ?? "기기에서 찾을 수 없는 자료",
      quote,
      sourceText,
      span,
      previousVersion,
      datetime,
      approximate,
      dayOnly,
      relations,
      reviewedId: reviewed?.id ?? null,
      sceneId: reviewed?.sceneId ?? reviewed?.id ?? null,
      missing,
      location: reviewed ? reviewed.location : (candidate?.location ?? null),
    });
  }

  for (const file of item.evidence) {
    const analysis = file.analysis;
    if (!analysis) continue;
    const relationsByCandidate = new Map<string, SourceRelation[]>();
    for (const stored of analysis.relations ?? []) {
      // Names an earlier analysis got wrong are repaired here, where every view reads them.
      const r = repairRelation(stored, known.vouched);
      if (!r || !isGrounded(r, file.text) || !validSpan(file.text, r.quote, r.sourceSpan)) continue;
      const list = relationsByCandidate.get(r.candidateId) ?? [];
      list.push(r);
      relationsByCandidate.set(r.candidateId, list);
    }
    const validRelations: SourceRelation[] = [];
    const validCandidates = [];
    const confirmed = confirmedSentences(confirmations.get(file.id) ?? [], analysis.candidates);
    for (const candidate of analysis.candidates) {
      if (!candidate.quote || !file.text.includes(candidate.quote)) continue;
      if (
        candidate.sourceSpan &&
        !validSpan(file.text, candidate.quote, candidate.sourceSpan)
      )
        continue;
      const relations = (relationsByCandidate.get(candidate.id) ?? []).filter(
        (r) =>
          r.quote === candidate.quote &&
          (!candidate.sourceSpan ||
            r.sourceSpan.start === candidate.sourceSpan.start),
      );
      validRelations.push(...relations);
      const reviewed = confirmed.get(candidate.id);
      if (reviewed) {
        projected.add(reviewed.id);
        graphFacts.push({
          id: reviewed.id,
          title: reviewed.quote,
          rawStatement: reviewed.quote,
          evidenceIds: [file.id],
          actor: reviewed.actor,
          candidateId: candidate.id,
        });
      }
      add(file, candidate, reviewed, relations, file.text, false);
      const row = rows[rows.length-1];
      const revised = reviewed && (reviewed.datetime !== candidate.datetime || reviewed.approximate !== (candidate.isApproximateTime !== false));
      const reviewedTime = revised ? (row.datetime ? caseTimeLabel(row.datetime,row.dayOnly)+(row.approximate && !row.dayOnly ? " 무렵" : "") : "") : undefined;
      validCandidates.push({...candidate, reviewedTime, audioRange:row.audioRange ?? undefined});
    }
    graphFiles.push({
      ...sourceOf(file),
      analysis: { relations: validRelations, candidates: validCandidates },
    });
  }
  for (const reviewed of item.events) {
    if (projected.has(reviewed.id)) continue;
    const file = filesById.get(reviewed.evidenceId);
    const current = !!reviewed.quote && !!file?.text.includes(reviewed.quote);
    const version = file?.versions
      ?.slice()
      .reverse()
      .find((v) => !!reviewed.quote && v.text.includes(reviewed.quote));
    const text = current ? file!.text : (version?.text ?? null);
    const oldCandidate = sentenceOf(version?.analysis?.candidates, reviewed);
    const oldRelations = (version?.analysis?.relations ?? [])
      .flatMap((stored) => repairRelation(stored, known.vouched) ?? [])
      .filter(
      (r) =>
        r.candidateId === oldCandidate?.id &&
        r.quote === reviewed.quote &&
        validSpan(version!.text, r.quote, r.sourceSpan) &&
        isGrounded(r, version!.text),
    );
    add(
      file,
      current ? undefined : oldCandidate,
      reviewed,
      current ? [] : oldRelations,
      text,
      !current && !!version,
    );
    // A legacy reviewed sentence can remain on the timeline even if its original is unavailable.
    if (current)
      graphFacts.push({
        id: reviewed.id,
        title: reviewed.quote,
        rawStatement: reviewed.quote,
        evidenceIds: [reviewed.evidenceId],
        actor: reviewed.actor,
        candidateId: reviewed.candidateId,
      });
  }
  return {
    caseId: item.id,
    people,
    times,
    rows,
    cells,
    graph: relationshipGraph(graphFiles, graphFacts, known),
    timeline: orderedEvents(item),
    pendingFiles: item.evidence.filter((f) => !f.analysis).length,
  };
}
export type CaseIndex = ReturnType<typeof indexCase>;

/** Those the records tell of besides the user, the ones told of most first, each as often as there are sentences of theirs. */
export function whoAppears(index: CaseIndex, most = 8): Array<{ name: string; mentions: number }> {
  const told = new Map<number, Set<string>>();
  for (const [person, , row] of index.cells) {
    const { id } = index.people[person];
    if (id === unknown || id === SELF_ID || index.rows[row].previousVersion) continue;
    told.set(person, (told.get(person) ?? new Set()).add(index.rows[row].evidenceId + "\n" + index.rows[row].quote));
  }
  return [...told].map(([person, quotes]) => ({ name: index.people[person].name, mentions: quotes.size })).sort((a, b) => b.mentions - a.mentions).slice(0, most);
}

/**
 * Maps that know their statements by number get them under their names before any record is read anew: from then on the
 * numbers would stand for other sentences.
 */
export function settleDiagrams(state: DeviceState): DeviceState {
  const cases = state.cases.map((item) => {
    const { document } = item.diagram;
    if (![document.nodes, document.edges].some((patches) => Object.keys(patches).some(isNumbered))) return item;
    // A map must not keep the vault shut.
    try {
      const next = adoptDiagram(indexCase(item).graph, document);
      return next === document ? item : { ...item, diagram: { ...item.diagram, document: next } };
    } catch { return item; }
  });
  return cases.every((item, i) => item === state.cases[i]) ? state : { ...state, cases };
}

// A sparse person × time × scene array. Each coordinate points back to the reviewed statements.
export function consultationRecord(index: CaseIndex) {
  const events = new Map(index.timeline.map(e => [e.id,e]));
  const people: CaseIndex["people"] = [], times: CaseIndex["times"] = [], scenes: string[] = [];
  const coordinates = new Map<string,{at:[number,number,number]; records:string[]}>();
  const personSlots = new Map<number,number>(), timeSlots = new Map<number,number>(), sceneSlots = new Map<string,number>();
  for (const [p,t,row] of index.cells) {
    const id = index.rows[row].reviewedId;
    if (!id) continue;
    const scene = events.get(id)?.sceneId ?? id;
    if (!personSlots.has(p)) personSlots.set(p, people.push(index.people[p])-1);
    if (!timeSlots.has(t)) timeSlots.set(t, times.push(index.times[t])-1);
    if (!sceneSlots.has(scene)) sceneSlots.set(scene, scenes.push(scene)-1);
    const at: [number,number,number] = [personSlots.get(p)!,timeSlots.get(t)!,sceneSlots.get(scene)!];
    const key = at.join(",");
    if (!coordinates.has(key)) coordinates.set(key,{at,records:[]});
    coordinates.get(key)!.records.push(id);
  }
  const sources = index.rows.filter(r=>r.reviewedId).map(r=>({recordId:r.reviewedId,evidenceId:r.evidenceId,
    name:r.fileName,quote:r.quote,span:r.span,audioRange:r.audioRange,dayOnly:r.dayOnly,previousVersion:r.previousVersion,missing:r.missing,
    relations:r.relations.map(v=>({from:v.actor,to:v.target,action:v.action,kind:v.kind,polarity:v.polarity}))}));
  return {version:1,people,times,scenes,cells:[...coordinates.values()],timeline:index.timeline,sources};
}

export function selectCaseRows(
  index: CaseIndex,
  person: string,
  time: string,
  event: string,
  missingOnly: boolean,
) {
  const indices = new Set<number>();
  for (const [p, t, e] of index.cells) {
    if (person && index.people[p].id !== person) continue;
    if (time && (index.times[t] ?? unknown) !== time) continue;
    if (event && index.rows[e].id !== event && index.rows[e].sceneId !== event) continue;
    if (!missingOnly || index.rows[e].missing.length) indices.add(e);
  }
  return Array.from(indices, (i) => index.rows[i]).sort(
    (a, b) =>
      (a.datetime ? Date.parse(a.datetime) : Infinity) -
      (b.datetime ? Date.parse(b.datetime) : Infinity),
  );
}
