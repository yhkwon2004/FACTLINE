/**
 * Does a piece of material back up a statement?
 *
 * A statement and a sentence of a document are compared on the things that
 * can actually be checked against each other: who is involved, how much, on
 * which day, and what kind of act it is. Shared wording only counts as a tie
 * breaker. The result says what agrees and what differs; it never says the
 * statement is true.
 */
import type { Candidate, Inspection } from "../../infrastructure/ai/local-worker";
import type { SourceRelation } from "../services/RelationshipGraph";
import { buildIndex, searchIndex } from "./bm25";
import { amountsIn, parseWon } from "./grounding";
import { conceptCounts, FIRST_PERSON, type Concept } from "./lexicon";

export type SupportStatus = "supports" | "partial" | "conflict";
export type Corroboration = {
  evidenceId: string;
  evidenceName: string;
  /** Verbatim sentence of the material. */
  quote: string;
  status: SupportStatus;
  score: number;
  /** What agrees. */
  agrees: string[];
  /** What differs, in words the user can check. */
  differs: string[];
};

type Analysed = Pick<Inspection, "candidates" | "relations">;
export type Material = { id: string; name: string; text: string; analysis?: Analysed | null };
export type Statement = { candidate: Candidate; relation?: SourceRelation };

const dayOf = (datetime: string | null | undefined) => (datetime ? datetime.slice(0, 10) : null);

function people(relation?: SourceRelation) {
  const names = new Set<string>();
  if (!relation) return names;
  for (const mention of relation.mentions) if (!FIRST_PERSON.has(mention.text)) names.add(mention.text);
  return names;
}

/** Concepts that describe the saying rather than what was said. */
const SAYING = new Set<Concept>(["speech", "question"]);
const actConcepts = (relation: SourceRelation) =>
  new Set([...conceptCounts(relation.action.split(/\s+/), []).keys()].filter((concept) => !SAYING.has(concept)));
/** What a whole sentence is about, apart from the saying of it. */
const topics = (relation: SourceRelation) =>
  new Set([...conceptCounts(relation.quote.split(/\s+/), []).keys()].filter((concept) => !SAYING.has(concept)));
const overlap = <T>(a: Set<T>, b: Set<T>) => [...a].some((value) => b.has(value));
/**
 * Are two relations about the same act? "때리지 않았다고 말했다" is filed as
 * something said, yet it is about hitting, so the kind alone cannot tell. And
 * two things both filed as communication are the same act only when what was
 * communicated matches: a phone call is not a remark about something else.
 */
function sameAct(a: SourceRelation, b: SourceRelation) {
  if (a.kind === b.kind && a.kind !== "other") {
    if (a.kind !== "communication") return true;
    const mine = topics(a), theirs = topics(b);
    return !mine.size || !theirs.size || overlap(mine, theirs);
  }
  return overlap(actConcepts(a), actConcepts(b));
}

function compare(statement: Statement, candidate: Candidate, relation: SourceRelation | undefined, lexical: number) {
  const agrees: string[] = [];
  const differs: string[] = [];
  let score = 0.12 * lexical;

  const mine = people(statement.relation);
  // A line of a statement or a log names people without saying who did what; the names still count.
  const theirs = relation ? people(relation) : new Set([...mine].filter((name) => candidate.quote.includes(name)));
  const shared = [...mine].filter((name) => theirs.has(name));
  if (mine.size && shared.length) {
    score += 0.34 * (shared.length / mine.size);
    agrees.push(shared.length === mine.size ? "인물 일치" : `인물 일부 일치(${shared.join(", ")})`);
  }

  const myAmount = statement.relation?.amount ? parseWon(statement.relation.amount) : null;
  const theirAmounts = relation?.amount ? new Map([[parseWon(relation.amount), relation.amount]]) : amountsIn(candidate.quote);
  const sameAmount = myAmount !== null && theirAmounts.has(myAmount);
  if (sameAmount) {
    score += 0.26;
    agrees.push("금액 일치");
  }

  const act = !!statement.relation && !!relation && sameAct(statement.relation, relation);
  // The same people at another time doing something else is a different event, not evidence of this one.
  // Neither is the same act with someone else in the other person's place ("빌려줬다" to a different borrower).
  const someoneElse = !!relation && mine.size >= 2 && shared.length < mine.size && theirs.size > shared.length;
  const related = shared.length > 0 && (act || sameAmount) && !someoneElse;

  if (related && myAmount !== null && theirAmounts.size && !sameAmount) differs.push(`금액 다름: 자료에는 ${[...theirAmounts.values()][0]}`);
  const myDay = dayOf(statement.candidate.datetime);
  const theirDay = dayOf(candidate.datetime);
  if (myDay && theirDay) {
    if (myDay === theirDay) {
      score += 0.16;
      agrees.push("날짜 일치");
    } else if (related && (statement.candidate.dateSource === "explicit" || candidate.dateSource === "explicit"))
      differs.push(`날짜 다름: 자료에는 ${theirDay}`);
  }
  if (act) {
    score += 0.12;
    agrees.push("같은 종류의 행위");
  }
  // One side denies what the other reports.
  if (act && shared.length) {
    const denied = (r: SourceRelation) => r.polarity === "denied";
    if (denied(statement.relation!) !== denied(relation!)) differs.push("한쪽은 부인하는 내용");
  }
  return { score, agrees, differs, related };
}

/**
 * A receipt or a transfer notice puts the names and the amount on separate
 * lines, so no single line matches. For a short document, every person the
 * statement names and its amount appearing anywhere is offered as a partial
 * match, quoting the line with the amount.
 */
function acrossLines(statement: Statement, material: Material): Corroboration | null {
  const amount = statement.relation?.amount ? parseWon(statement.relation.amount) : null;
  const names = people(statement.relation);
  if (amount === null || !names.size || material.text.length > 600) return null;
  if (![...names].every((name) => material.text.includes(name))) return null;
  const line = material.text.split(/\n+/).map((l) => l.trim()).find((l) => amountsIn(l).has(amount));
  if (!line) return null;
  return {
    evidenceId: material.id, evidenceName: material.name, quote: line, status: "partial", score: 0.6,
    agrees: ["인물 일치", "금액 일치"], differs: [],
  };
}

/**
 * The sentence in each material that best matches the statement, strongest
 * first. A material appears at most once, and only when something checkable
 * agrees.
 */
export function corroborate(statement: Statement, materials: Material[], analyse: (text: string) => Analysed): Corroboration[] {
  const results: Corroboration[] = [];
  for (const material of materials) {
    if (!material.text.trim()) continue;
    const analysis = material.analysis ?? analyse(material.text);
    const candidates = analysis.candidates.filter((c) => material.text.includes(c.quote));
    if (!candidates.length) continue;
    const relations = new Map((analysis.relations ?? []).map((r) => [r.candidateId, r]));
    const lexical = new Map(
      searchIndex(buildIndex(candidates, (c) => c.quote), statement.candidate.quote, candidates.length).map((hit) => [hit.document.id, hit.coverage]),
    );
    let best: Corroboration | null = null;
    for (const candidate of candidates) {
      const relation = relations.get(candidate.id);
      const { score, agrees, differs, related } = compare(statement, candidate, relation, lexical.get(candidate.id) ?? 0);
      // Shared wording or a shared name alone does not make a document evidence of a statement.
      if (!related || score < 0.3) continue;
      const strong = agrees.includes("인물 일치") && (agrees.includes("금액 일치") || agrees.includes("날짜 일치") || agrees.includes("같은 종류의 행위"));
      const status: SupportStatus = differs.length ? "conflict" : strong ? "supports" : "partial";
      if (!best || score > best.score)
        best = { evidenceId: material.id, evidenceName: material.name, quote: candidate.quote, status, score: Math.round(score * 1000) / 1000, agrees, differs };
    }
    best ??= acrossLines(statement, material);
    if (best) results.push(best);
  }
  return results.sort((a, b) => Number(b.status === "supports") - Number(a.status === "supports") || b.score - a.score);
}

export { SUPPORT_LABEL } from "./support";
