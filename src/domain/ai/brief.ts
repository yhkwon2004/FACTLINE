/**
 * Consultation brief: what happened in order, who appears, and what a
 * counsellor would still ask. Built only from records the user has analysed
 * or confirmed; nothing is inferred beyond them.
 */
import type { Inspection } from "../../infrastructure/ai/local-worker";
import { coreOf, missingInformation, type AnswerDocument } from "./answer";
import { timeLabel } from "./dates";
import { SUPPORT_LABEL } from "./support";
import { ENGINE_NAME } from "./inspect";
import { reviewLegal } from "./legal";
import { summarize } from "./textrank";

export type BriefEvent = {
  quote: string;
  datetime: string | null;
  approximate: boolean;
  /** When it was in the user's own words, while no day is known. */
  timeText?: string;
  actor?: string | null;
  location?: string | null;
  basis?: string;
  evidenceName?: string;
  /** Filed from the user's own words in the conversation rather than from a document. */
  textOnly?: boolean;
  /** Files linked to the record as backing, and how each compared with it. */
  supports?: Array<{ name: string; label: string }>;
};
export type CaseBrief = {
  title: string;
  overview: string;
  timeline: Array<{ when: string; quote: string; note: string }>;
  people: Array<{ name: string; mentions: number }>;
  highlights: string[];
  gaps: string[];
  legalChecks: Array<{ issue: string; question: string }>;
  model: string;
  notice: string;
};

type Analysed = AnswerDocument & { analysis?: Pick<Inspection, "candidates" | "relations"> | null };

const POLARITY_NOTE = { reported: "", denied: "부인", uncertain: "전언·미확인", planned: "예정·요청" } as const;

export function caseBrief(input: { title: string; events: BriefEvent[]; documents: Analysed[] }): CaseBrief {
  const { events, documents } = input;
  const relations = documents.flatMap((d) => d.analysis?.relations ?? []);
  const byQuote = new Map(relations.map((r) => [r.quote, r]));

  const ordered = [...events].sort((a, b) => {
    if (!a.datetime || !b.datetime) return a.datetime ? -1 : b.datetime ? 1 : 0;
    return Date.parse(a.datetime) - Date.parse(b.datetime);
  });
  const timeline = ordered.map((event) => {
    const relation = byQuote.get(event.quote);
    const notes = [
      relation ? POLARITY_NOTE[relation.polarity] : "",
      event.basis ?? "",
      event.location ?? "",
      event.textOnly ? "글 기록" : event.evidenceName ? "근거 · " + event.evidenceName : "",
      event.supports?.length
        ? "연결 자료 · " + event.supports.map((s) => `${s.name}(${s.label})`).join(", ")
        : event.textOnly ? "근거 자료 미연결" : "",
    ].filter(Boolean);
    return {
      when: (!event.datetime && event.timeText) || timeLabel({ datetime: event.datetime, isApproximateTime: event.approximate, approximateTimeText: null, dateSource: undefined }),
      quote: coreOf(event.quote),
      note: notes.join(" · "),
    };
  });

  const counts = new Map<string, number>();
  for (const relation of relations)
    for (const name of [relation.actor, relation.target])
      if (name && !(name === relation.actor ? relation.actorAmbiguous : relation.targetAmbiguous))
        counts.set(name, (counts.get(name) ?? 0) + 1);
  const people = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, mentions]) => ({ name, mentions }));

  // A time or a place the user gave for a confirmed record is on the record, not in the analysis of
  // its sentence: it is no longer something to ask about.
  const confirmed = new Map(events.map((e) => [e.quote, e]));
  const rows = documents.flatMap((document) =>
    (document.analysis?.candidates ?? []).map((candidate) => {
      const event = confirmed.get(candidate.quote);
      return {
        document,
        candidate: event
          ? { ...candidate, datetime: candidate.datetime ?? event.datetime, location: candidate.location ?? event.location ?? null }
          : candidate,
        timeText: event?.timeText,
        relation: document.analysis?.relations?.find((r) => r.candidateId === candidate.id),
        core: coreOf(candidate.quote),
      };
    }),
  );
  // A record that rests on words alone is the first thing to settle before a consultation.
  const unbacked = ordered.filter((e) => e.textOnly && !e.supports?.length);
  const differing = ordered.filter((e) => e.supports?.some((s) => s.label === SUPPORT_LABEL.conflict));
  const gaps = [
    ...unbacked.slice(0, 4).map((e) => `근거 자료 미연결 — 글 기록만 있어요: ‘${coreOf(e.quote)}’`),
    ...differing.slice(0, 2).map((e) => `자료와 다른 부분 — 원본을 확인해 주세요: ‘${coreOf(e.quote)}’`),
    ...missingInformation(rows).map((g) => `${g.label} — ${g.detail}: ‘${g.row.core}’`),
  ].slice(0, 8);

  const allText = documents.map((d) => d.text).join("\n");
  const highlights = summarize(allText, 3).map((s) => s.text);
  const legalChecks = reviewLegal(allText).issues.flatMap((issue) =>
    issue.checks.filter((c) => c.status === "missing").map((c) => ({ issue: issue.title, question: c.question })),
  ).slice(0, 6);

  const dated = ordered.filter((e) => e.datetime);
  const span =
    dated.length >= 2
      ? `${timeLabel({ datetime: dated[0].datetime, isApproximateTime: false, approximateTimeText: null, dateSource: undefined })}부터 ${timeLabel({ datetime: dated[dated.length - 1].datetime, isApproximateTime: false, approximateTimeText: null, dateSource: undefined })}까지`
      : dated.length === 1
        ? timeLabel({ datetime: dated[0].datetime, isApproximateTime: false, approximateTimeText: null, dateSource: undefined })
        : "";
  const backed = events.filter((e) => e.supports?.length).length;
  const overview = events.length
    ? `확인한 문장 ${events.length}개${span ? ` · ${span}` : ""}${people.length ? ` · 등장 인물 ${people.map((p) => p.name).join(", ")}` : ""}${
        unbacked.length || backed ? ` · 근거 자료 연결 ${backed}개, 글 기록만 ${unbacked.length}개` : ""
      }`
    : documents.length
      ? `자료 ${documents.length}개를 분석했어요. 타임라인에 넣을 문장을 확인하면 시간순 요약이 만들어져요.`
      : "아직 자료가 없어요.";

  return {
    title: input.title,
    overview,
    timeline,
    people,
    highlights,
    gaps,
    legalChecks,
    model: ENGINE_NAME + " · 상담 준비 요약",
    notice: "사용자가 확인한 기록을 순서대로 모은 초안입니다. 사실 인정이나 법적 판단이 아닙니다.",
  };
}

/** Plain text of a brief, for copying or for handing to a language model. */
export function briefText(brief: CaseBrief) {
  const lines = [brief.title, brief.overview, ""];
  if (brief.timeline.length) {
    lines.push("■ 시간순 기록");
    brief.timeline.forEach((t, i) => lines.push(`${i + 1}. ${t.when} — ${t.quote}${t.note ? ` (${t.note})` : ""}`));
    lines.push("");
  }
  if (brief.gaps.length) lines.push("■ 상담 전에 확인할 것", ...brief.gaps.map((g) => "· " + g), "");
  if (brief.legalChecks.length) lines.push("■ 법률 검토에서 물어볼 것", ...brief.legalChecks.map((c) => `· [${c.issue}] ${c.question}`), "");
  lines.push(brief.notice);
  return lines.join("\n");
}
