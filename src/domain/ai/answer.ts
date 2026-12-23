/**
 * Grounded question answering without a generative model.
 *
 * A question is typed (who, when, where, how much, summary, what is missing),
 * relevant sentences are retrieved with BM25, and the reply is assembled from
 * the analysis of those sentences. Every statement in a reply is a quotation
 * of the record plus a label for how it was said, so the engine cannot state a
 * fact the record does not contain.
 */
import type { Candidate, Inspection, LocalReference } from "../../infrastructure/ai/local-worker";
import type { SourceRelation } from "../services/RelationshipGraph";
import { buildIndex, searchIndex } from "./bm25";
import { hasFinal } from "./hangul";
import { isDenial, relationLabel, relationPeople } from "./labels";
import { conceptCounts } from "./lexicon";
import { ENGINE_NAME, inspectText } from "./inspect";
import { rankSentences } from "./textrank";

export type AnswerDocument = {
  id: string;
  name: string;
  text: string;
  date?: string;
  analysis?: Pick<Inspection, "candidates" | "relations"> | null;
};
export type EvidenceQuote = { name: string; text: string; start: number; documentId?: string };
export type GroundedAnswer = {
  answer: string;
  evidenceQuotes: EvidenceQuote[];
  references: LocalReference[];
  model: string;
  notice: string;
  method: "extractive" | "timeline" | "checklist" | "evidence-status" | "no-evidence";
};
/** A timeline record and the material linked to it. */
export type RecordStatus = {
  quote: string;
  datetime: string | null;
  /** True when the record was written in the chat rather than taken from a file. */
  textOnly: boolean;
  supports: Array<{ name: string; label: string }>;
};

export const ANSWER_MODEL = ENGINE_NAME + " · 근거 문장 추출 답변";
export const ANSWER_NOTICE = "기록에 있는 문장만 골라 정리한 초안입니다. 인용 원문을 확인해 주세요.";

/** Pick the particle form that agrees with the final sound of `word`. */
export function particle(word: string, pair: "이/가" | "은/는" | "을/를" | "과/와" | "으로/로") {
  const [closed, open] = pair.split("/");
  const last = word.trim().slice(-1);
  if (/[가-힣]/.test(last)) return hasFinal(last) ? closed : open;
  // Digits and Latin letters by how they are read aloud.
  if (/[013678]/.test(last) || /[lmnrLMNR]/.test(last)) return closed;
  return open;
}

const clock = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
const dayOnly = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" });

export function timeLabel(candidate: Pick<Candidate, "datetime" | "isApproximateTime" | "approximateTimeText" | "dateSource">) {
  if (!candidate.datetime) return candidate.approximateTimeText ? candidate.approximateTimeText + " (날짜 미확인)" : "시점 미확인";
  const date = new Date(candidate.datetime);
  const midnight = /T00:00:00/.test(candidate.datetime);
  const label = midnight ? dayOnly.format(date) : clock.format(date);
  return label + (candidate.isApproximateTime && !midnight ? "쯤" : "") + (candidate.dateSource?.startsWith("year-from") ? " (연도 확인 필요)" : "");
}

const LEADING_STAMP =
  /^(?:20\d{2}\s*년\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일(?:\s*(?:오전|오후))?(?:\s*\d{1,2}\s*시(?:\s*\d{1,2}\s*분|\s*반)?)?(?:쯤|경|에)?[\s,]+/;

/** A sentence without its leading calendar stamp and final punctuation, for display next to a time label. */
export function coreOf(quote: string) {
  const trimmed = quote.trim().replace(/[\s.!?…]+$/, "");
  const core = trimmed.replace(LEADING_STAMP, "");
  return core.length >= 4 ? core : trimmed;
}

type Row = {
  document: AnswerDocument;
  candidate: Candidate;
  /** What the sentence tells of who did what to whom, the act that matters most first. */
  relations: readonly SourceRelation[];
  /** The sentence without the leading date and the final full stop. */
  core: string;
};

function rowsOf(documents: AnswerDocument[], referenceDate?: string) {
  const rows: Row[] = [];
  for (const document of documents) {
    if (!document.text.trim()) continue;
    const analysis = document.analysis ?? inspectText(document.text, { referenceDate: document.date ?? referenceDate });
    for (const candidate of analysis.candidates) {
      if (!document.text.includes(candidate.quote)) continue;
      rows.push({ document, candidate, relations: (analysis.relations ?? []).filter((r) => r.candidateId === candidate.id), core: coreOf(candidate.quote) });
    }
  }
  return rows;
}

const GLOSS: Record<SourceRelation["polarity"], string> = {
  reported: "",
  denied: " — 하지 않았다는 진술이에요",
  uncertain: " — 전해 들었거나 확실하지 않은 내용이에요",
  planned: " — 예정·요청으로 적혀 있고, 실제 이행 여부는 기록에 없어요",
};

function describe(row: Row, withTime = true) {
  const time = withTime && (row.candidate.datetime || row.candidate.approximateTimeText) ? timeLabel(row.candidate) + ", " : "";
  return `${time}‘${row.core}’${row.relations.length ? GLOSS[row.relations[0].polarity] : ""}`;
}

const quoteOf = (row: Row): EvidenceQuote => ({
  name: row.document.name,
  text: row.candidate.quote,
  start: row.candidate.sourceSpan?.start ?? Math.max(0, row.document.text.indexOf(row.candidate.quote)),
  documentId: row.document.id,
});

const QUESTION_WORDS =
  /누가|누구(?:에게|한테|를|의)?|언제|어디(?:서|에서)?|얼마(?:를|나)?|무엇(?:을)?|뭐(?:를)?|뭘|어떻게|왜|몇\s*(?:번|차례|시|명)?|알려\s*주(?:세요|실래요)?|정리해\s*주(?:세요|실래요)?|요약해\s*주(?:세요|실래요)?|설명해\s*주(?:세요|실래요)?|해\s*주세요|인가요|일까요|했나요|있나요|한\s*문장으로|짧게|간단히|제가|내가|앞에서|앞서|말한|말씀드린/g;

export type QuestionKind = "summary" | "gaps" | "evidence" | "who" | "when" | "where" | "amount" | "general";

export function questionKind(question: string): QuestionKind {
  if (/증거|근거\s*자료|근거가|입증|뒷받침|자료가\s*(?:있|없|부족|연결)|연결(?:한|된)\s*자료|자료\s*상태/.test(question)) return "evidence";
  if (/확인할|빠진|빠뜨린|부족|더\s*필요|보완|뭘\s*더|무엇을\s*더|준비해야|준비할|챙겨야|놓친/.test(question)) return "gaps";
  if (/얼마|금액|액수|몇\s*(?:만\s*)?원/.test(question)) return "amount";
  if (/언제|몇\s*시|날짜|시점|며칠|무슨\s*요일/.test(question)) return "when";
  if (/어디/.test(question)) return "where";
  if (/누가|누구/.test(question)) return "who";
  // "무슨 일이 있었나요?" asks for the whole record, not for one sentence of it.
  if (/요약|정리|지금까지|순서|개요|전체|흐름|타임라인|한눈에|브리핑|무슨\s*일|어떤\s*일|어떻게\s*된|무슨\s*내용|어떤\s*내용|설명해/.test(question)) return "summary";
  return "general";
}

function chronological(rows: Row[]) {
  const dated = rows.filter((r) => r.candidate.datetime).sort((a, b) => Date.parse(a.candidate.datetime!) - Date.parse(b.candidate.datetime!));
  return { dated, undated: rows.filter((r) => !r.candidate.datetime) };
}

function summaryAnswer(rows: Row[]): GroundedAnswer {
  const { dated, undated } = chronological(rows);
  const lines: string[] = [];
  const used: Row[] = [];
  if (dated.length) {
    lines.push("기록을 시간순으로 정리하면 다음과 같아요.");
    dated.slice(0, 8).forEach((row, i) => {
      lines.push(`${i + 1}. ${describe(row)}`);
      used.push(row);
    });
    if (dated.length > 8) lines.push(`…외 ${dated.length - 8}개 문장이 더 있어요.`);
  }
  if (undated.length) {
    // Without dates, centrality in the text decides which sentences represent it.
    const scores = rankSentences(undated.map((r) => r.candidate.quote));
    const top = undated
      .map((row, i) => ({ row, i, score: scores[i] }))
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, dated.length ? 3 : 5)
      .sort((a, b) => a.i - b.i);
    lines.push(dated.length ? "\n시점이 확인되지 않은 주요 문장이에요." : "기록의 주요 내용을 원문 그대로 추리면 다음과 같아요.");
    for (const { row } of top) {
      lines.push(`· ${describe(row, false)}`);
      used.push(row);
    }
  }
  return { answer: lines.join("\n"), evidenceQuotes: used.map(quoteOf), references: [], model: ANSWER_MODEL, notice: ANSWER_NOTICE, method: "timeline" };
}

/** What a counsellor would still ask about, judged from the analysis alone. */
export function missingInformation(rows: Row[]) {
  const items: Array<{ label: string; detail: string; row: Row }> = [];
  const add = (label: string, detail: string, row: Row) => {
    if (items.filter((i) => i.label === label).length < 2) items.push({ label, detail, row });
  };
  for (const row of rows) {
    const { candidate, relations: [relation] } = row;
    if (!relation) continue;
    if (!candidate.datetime) add("시점", "언제 있었던 일인지", row);
    if (relation.polarity === "uncertain") add("알게 된 경위", "누구에게서 어떻게 들었는지, 직접 확인할 자료가 있는지", row);
    if (isDenial(relation)) add("서로 다른 진술", "부인하는 내용과 맞서는 다른 자료나 진술이 있는지", row);
    if (relation.polarity === "planned") add("약속의 이행", "그 뒤 실제로 이행되었는지", row);
    if (!relation.target && relation.polarity !== "uncertain" && ["payment", "violence", "threat", "communication"].includes(relation.kind))
      add("상대방", "누구에게 한 행동인지", row);
    if (relation.kind === "payment" && !row.relations.some((r) => r.amount)) add("금액", "얼마였는지", row);
    if (relation.kind === "payment" && relation.amount && !/계좌|이체|입금|송금|영수증|내역/.test(candidate.quote))
      add("지급 자료", "이체 내역이나 영수증 같은 원본이 있는지", row);
    if (!candidate.location && ["violence", "threat"].includes(relation.kind)) add("장소", "어디에서 있었던 일인지", row);
  }
  return items;
}

function gapsAnswer(rows: Row[]): GroundedAnswer {
  const items = missingInformation(rows);
  if (!items.length)
    return {
      answer: rows.length
        ? "분석한 문장에서는 시점·상대방·금액처럼 바로 눈에 띄는 빈칸을 찾지 못했어요. 원문과 대조해 인물과 날짜가 맞는지 한 번 더 확인해 주세요."
        : "아직 살펴볼 기록이 없어요. 있었던 일을 적거나 자료를 추가해 주세요.",
      evidenceQuotes: [], references: [], model: ANSWER_MODEL, notice: ANSWER_NOTICE, method: rows.length ? "checklist" : "no-evidence",
    };
  const lines = ["상담 전에 확인해 두면 좋은 부분이에요."];
  for (const item of items.slice(0, 7)) lines.push(`· ${item.label} — ${item.detail}: ‘${item.row.core}’`);
  return { answer: lines.join("\n"), evidenceQuotes: items.slice(0, 7).map((i) => quoteOf(i.row)), references: [], model: ANSWER_MODEL, notice: ANSWER_NOTICE, method: "checklist" };
}

function relevant(question: string, rows: Row[], limit: number) {
  const query = question.replace(QUESTION_WORDS, " ").replace(/[?？]/g, " ");
  const index = buildIndex(rows, (row) => row.candidate.quote);
  // A whole word in common (a name, "보증금") is evidence of relevance even when the rest of the
  // question is phrased in words the record never uses.
  const hits = searchIndex(index, query.trim() || question, limit * 2).filter((h) => h.matched.length > 0 || h.coverage >= 0.08);
  // Keep only sentences about as relevant as the best one; a shared name alone is not an answer.
  const floor = (hits[0]?.coverage ?? 0) * 0.6;
  return hits.filter((h) => h.coverage >= floor).slice(0, limit).map((h) => h.document);
}

/** Which records have material behind them and which are still words only. */
function evidenceAnswer(records: RecordStatus[]): GroundedAnswer {
  const base = { evidenceQuotes: [], references: [], model: ANSWER_MODEL, notice: ANSWER_NOTICE };
  if (!records.length)
    return { ...base, method: "no-evidence", answer: "아직 타임라인에 남긴 기록이 없어요. 있었던 일을 말씀해 주시면 글 기록으로 먼저 남기고, 자료는 나중에 연결할 수 있어요." };
  const backed = records.filter((r) => r.supports.length || !r.textOnly);
  const bare = records.filter((r) => !r.supports.length && r.textOnly);
  const line = (r: RecordStatus) => `· ‘${coreOf(r.quote).slice(0, 60)}’`;
  const lines = [`타임라인 기록 ${records.length}개 중 자료가 뒷받침하는 기록은 ${backed.length}개예요.`];
  for (const record of backed.slice(0, 6))
    lines.push(line(record) + (record.supports.length ? ` — ${record.supports.map((s) => `${s.name}(${s.label})`).join(", ")}` : " — 자료 원문에서 확인한 문장"));
  if (bare.length) {
    lines.push(`\n글 기록만 있고 자료를 아직 연결하지 않은 기록이 ${bare.length}개 있어요.`);
    for (const record of bare.slice(0, 6)) lines.push(line(record));
    lines.push("녹음, 캡처, 이체 내역 같은 자료가 있으면 대화에서 ‘자료 첨부’로 연결할 수 있어요.");
  }
  return { ...base, method: "evidence-status", answer: lines.join("\n") };
}

/** Of the acts a sentence tells, the one a question speaks of: 누가 밀쳤어요? of 팀장이 욕했고 사장이 밀쳤어요. */
function askedAbout(question: string, relations: readonly SourceRelation[]): SourceRelation | undefined {
  if (relations.length < 2) return relations[0];
  const asked = conceptCounts(question.split(/\s+/), []);
  // What the words mean first (밀쳤어요 of 밀었어요), then the words themselves (가방을).
  const worded = new Map(searchIndex(buildIndex([...relations], relationLabel), question, relations.length).map((hit) => [hit.document, hit.coverage]));
  const shares = (relation: SourceRelation) =>
    [...conceptCounts(relationLabel(relation).split(/\s+/), []).keys()].filter((concept) => asked.has(concept)).length + (worded.get(relation) ?? 0);
  return relations.reduce((best, relation) => (shares(relation) > shares(best) ? relation : best));
}

export function answerQuestion(
  question: string,
  documents: AnswerDocument[],
  options: { referenceDate?: string; records?: RecordStatus[] } = {},
): GroundedAnswer {
  const kind = questionKind(question);
  if (kind === "evidence" && options.records) return evidenceAnswer(options.records);
  const rows = rowsOf(documents, options.referenceDate);
  if (!rows.length)
    return {
      answer: "제공된 자료가 없어 시점이나 내용을 확인할 수 없어요. 관련 원문을 먼저 추가해 주세요.",
      evidenceQuotes: [], references: [], model: ANSWER_MODEL, notice: ANSWER_NOTICE, method: "no-evidence",
    };
  if (kind === "summary") return summaryAnswer(rows);
  if (kind === "gaps") return gapsAnswer(rows);

  let pool = relevant(question, rows, 4);
  // A typed question can be answered from the structured fields even when its wording shares nothing with the record.
  const typed: Record<Exclude<QuestionKind, "summary" | "gaps" | "general" | "evidence">, (row: Row) => boolean> = {
    amount: (row) => row.relations.some((r) => r.amount),
    when: (row) => !!row.candidate.datetime || !!row.candidate.approximateTimeText,
    where: (row) => !!row.candidate.location,
    who: (row) => row.relations.length > 0,
  };
  if (kind !== "general" && kind !== "evidence") {
    const matching = pool.filter(typed[kind]);
    pool = matching.length ? matching : rows.filter(typed[kind]).slice(0, 4);
  }
  if (!pool.length)
    return {
      answer:
        kind === "general" || kind === "evidence"
          ? "기록에서 이 질문에 답할 수 있는 문장을 찾지 못했어요. 관련 자료를 추가하거나, 인물·날짜를 넣어 조금 더 구체적으로 물어봐 주세요."
          : { amount: "기록에서 금액이 적힌 문장을 찾지 못했어요.", when: "기록에서 시점이 적힌 문장을 찾지 못했어요.", where: "기록에서 장소가 적힌 문장을 찾지 못했어요.", who: "기록에서 누가 한 일인지 드러나는 문장을 찾지 못했어요." }[kind],
      evidenceQuotes: [], references: [], model: ANSWER_MODEL, notice: ANSWER_NOTICE, method: "no-evidence",
    };

  const lead: Record<QuestionKind, string> = {
    amount: "기록에 적힌 금액은 다음과 같아요.",
    when: "기록에서 확인되는 시점은 다음과 같아요.",
    where: "기록에서 확인되는 장소는 다음과 같아요.",
    who: "기록에는 이렇게 적혀 있어요.",
    general: "질문과 관련된 기록은 다음과 같아요.",
    evidence: "질문과 관련된 기록은 다음과 같아요.",
    summary: "",
    gaps: "",
  };
  const lines = pool.map((row) => {
    const { candidate, relations } = row;
    const paid = kind === "amount" ? relations.find((r) => r.amount) : undefined, did = kind === "who" ? askedAbout(question, relations) : undefined;
    const detail =
      paid ? `${relationPeople(paid)} · ${paid.amount} · ` :
      kind === "where" && candidate.location ? `${candidate.location} · ` :
      did ? `${relationPeople(did)} · ${relationLabel(did)} · ` : "";
    return `· ${detail}${describe(row, kind !== "where")}`;
  });
  return {
    answer: lead[kind] + "\n" + lines.join("\n"),
    evidenceQuotes: pool.map(quoteOf),
    references: [],
    model: ANSWER_MODEL,
    notice: ANSWER_NOTICE,
    method: "extractive",
  };
}
