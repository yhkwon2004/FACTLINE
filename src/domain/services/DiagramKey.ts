/**
 * The way back from a map on paper to the records. Every sentence with a line on the map has a number, in the order
 * things happened, and the list that goes with the map gives it as it was said, with its day and its record.
 */
import { caseTimeText, type CaseIndex, type CaseRow } from "./CaseIndex";
import { adoptDiagram } from "./DiagramAdopt";
import type { DiagramDocument } from "./DiagramDocument";
import { composeBoard, type BoardEdge, type BoardNode } from "./DiagramLayout";
import { factsOf, legendOf } from "./DiagramLegend";
import { boardRoutes, drawingBounds } from "./DiagramRouting";
import { shownDiagram, type Drawn } from "./DiagramView";

export type KeyRow = {
  number: number;
  /** The sentence as it stands in its record. */
  quote: string;
  when: string;
  evidenceId: string; record: string;
  /** What the user confirmed it as. */
  reviewedId: string | null;
  /** Between whom, by the names on the cards. */
  people: string[];
  /** The statements of the map that come from it. */
  edges: string[];
};

/** The sentences behind the lines of a board, from the first thing that happened to the last; those without a day come after, as the records give them. */
export function mapKey(nodes: BoardNode[], edges: BoardEdge[], rows: CaseRow[]): KeyRow[] {
  const sentence = (evidenceId: string | null, candidateId: string) => JSON.stringify([evidenceId, candidateId]);
  const names = new Map(nodes.map((node) => [node.id, node])), rowOf = new Map<string, CaseRow>(), told = new Map<CaseRow, BoardEdge[]>();
  for (const row of rows) {
    if (row.candidateId !== null) rowOf.set(sentence(row.evidenceId, row.candidateId), row);
    if (row.reviewedId) rowOf.set("approved:" + row.reviewedId, row);
  }
  for (const edge of edges) {
    const row = edge.manual ? undefined : rowOf.get(edge.candidateId === null ? edge.id : sentence(edge.evidenceId, edge.candidateId));
    if (row) told.set(row, [...(told.get(row) ?? []), edge]);
  }
  const between = ({ source, target, directed }: BoardEdge) => {
    const from = names.get(source)?.label ?? "", to = names.get(target);
    return !to || to.kind === "note" ? from : from + (directed ? " → " : " — ") + to.label;
  };
  // Times are kept in one form, so they compare as words do. "~" comes after every one of them.
  const time = (row: CaseRow) => row.datetime ?? "~";
  return rows.filter((row) => told.has(row)).map((row, index) => ({ row, index }))
    .sort((a, b) => (time(a.row) < time(b.row) ? -1 : time(a.row) > time(b.row) ? 1 : a.index - b.index))
    .map(({ row }, index): KeyRow => ({
      number: index + 1, quote: row.quote, when: caseTimeText(row),
      evidenceId: row.evidenceId, record: row.fileName, reviewedId: row.reviewedId,
      people: [...new Set(told.get(row)!.map(between))], edges: told.get(row)!.map((edge) => edge.id),
    }));
}

/** The room of an A4 sheet inside margins of 12 mm, in the pixels of a page, and what the heading and the legend take of its height. */
const PAPER = { short: 703, long: 1031, words: 150 };
/** How a drawing goes on paper: on a sheet that lies on its side where it is read much better there, and how large. */
export function paperOf({ width, height }: { width: number; height: number }) {
  const scale = (across: number, down: number) => Math.min(1, across / width, (down - PAPER.words) / height);
  const upright = scale(PAPER.short, PAPER.long), lying = scale(PAPER.long, PAPER.short), flat = lying > 1.15 * upright;
  return { flat, scale: flat ? lying : upright };
}

/** A map to be printed: what the screen shows of `stored`, with the numbers of `key` on its lines. Null where there is nothing to draw. */
export function mapSheet(index: CaseIndex, stored: DiagramDocument, before: Drawn | null = null, page?: number) {
  const { graph } = index, { document } = shownDiagram(graph, adoptDiagram(graph, stored), before, page), board = composeBoard(graph, document);
  if (!board.nodes.length) return null;
  const key = mapKey(board.nodes, board.edges, index.rows), numberOf = new Map(key.flatMap((row) => row.edges.map((id) => [id, row.number] as const)));
  const routes = boardRoutes(board.nodes, board.edges.map((edge) => ({ ...edge, number: numberOf.get(edge.id) })), document);
  const recordOf = new Map(index.rows.map((row) => [row.evidenceId, row.fileName]));
  return {
    document, nodes: board.nodes, routes, key, bounds: drawingBounds(board.nodes, document.groups, routes),
    legend: legendOf(board.nodes, routes, document), facts: factsOf(graph, board.edges),
    /** What the records tell besides. */
    besides: (graph.offMap ?? []).map((one) => ({ ...one, record: recordOf.get(one.evidenceId) ?? "" })),
  };
}
export type MapSheet = NonNullable<ReturnType<typeof mapSheet>>;
