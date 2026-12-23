/**
 * What the map screen draws for the document of a case: the first drawing of a map that nobody has edited, and the
 * places of cards that came in after the last edit. Both go by what the reader has already seen, so that one more
 * record does not turn the map round.
 */
import { arrangements } from "./DiagramChoice";
import type { DiagramDocument } from "./DiagramDocument";
import { arrangeDiagram, composeBoard, type BoardEdge, type BoardNode, type Point } from "./DiagramLayout";
import { placeNewCards } from "./DiagramPlace";
import { meCentredDocument } from "./DiagramRoles";
import { cardBox } from "./DiagramRouting";
import type { RelationshipMap } from "./RelationshipGraph";

/** What the app has drawn of its own accord. Nobody has chosen it, so it is no part of the document. */
export type Drawn = {
  /** The drawing of a map that nobody has edited, and what it was made for. */
  map: { of: string; document: DiagramDocument } | null;
  /** Where it put the cards that an edited map had no place for. */
  places: Record<string, Point>;
};

/** Another way to lay the map out has to read this much better before the reader is shown it. */
const BETTER = { times: 1.3, more: 0.12 };

export const isUntouched = (document: DiagramDocument) => !document.groups.length && !document.manualNodes.length && !document.manualEdges.length &&
  !Object.keys(document.nodes).length && !Object.keys(document.edges).length;

/** Everything on the board that a layout goes by. Whether a statement has been checked is not among it. */
const drawnFor = ({ nodes, edges }: { nodes: BoardNode[]; edges: BoardEdge[] }, document: DiagramDocument) => JSON.stringify([document,
  nodes.map(({ id, label, subtitle, kind, role }) => [id, label, subtitle, kind, role]),
  edges.map(({ id, source, target, label, detail, directed, kind }) => [id, source, target, label, detail, directed, kind])]);

/** The first drawing of a map. The user's own records start it from "나"; other cases start the way that reads best. */
function firstDrawing(graph: RelationshipMap, document: DiagramDocument, board: { nodes: BoardNode[]; edges: BoardEdge[] }, last?: DiagramDocument, page?: number): DiagramDocument {
  const wish = { seen: last && new Map(Object.entries(last.nodes)), page };
  if (board.nodes.some((node) => node.role === "me")) return meCentredDocument(board, document, wish);
  if (board.nodes.length > 14) return last?.lines === "straight" ? meCentredDocument(board, document, wish) : arrangeDiagram(graph, document, wish);
  const ways = arrangements(graph, document, wish), same = last && ways.find((way) => way.document.lines === last.lines);
  return (same && same.cost <= ways[0].cost * BETTER.times + BETTER.more ? same : ways[0]).document;
}

/** An edited map with a place for every card: the place the app gave it last, or one beside the cards it is tied to. */
function withPlaces(graph: RelationshipMap, document: DiagramDocument, places: Record<string, Point>): DiagramDocument {
  const waiting = graph.nodes.filter((node) => !document.nodes[node.id] && places[node.id]);
  if (!waiting.length) return placeNewCards(graph, document);
  const next = { ...document, nodes: { ...document.nodes } };
  for (const { id } of waiting) next.nodes[id] = { x: places[id].x, y: places[id].y };
  const boxes = new Map(composeBoard(graph, next).nodes.map((node) => [node.id, cardBox(node)]));
  // Somebody may have put another card there since.
  const standing = [...boxes].filter(([id]) => document.nodes[id]).map(([, box]) => box);
  for (const { id } of waiting) {
    const box = boxes.get(id);
    if (!box) continue;
    if (standing.some((other) => box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom)) delete next.nodes[id];
    else standing.push(box);
  }
  return placeNewCards(graph, next);
}

/**
 * What is drawn for `stored`, and what to hand over the next time. Asked again for the same map it answers the same.
 * `page` says how many times as wide as high the first drawing of a map may be; a phone has room below, not beside.
 */
export function shownDiagram(graph: RelationshipMap, stored: DiagramDocument, before: Drawn | null, page?: number): { document: DiagramDocument; drawn: Drawn } {
  const drawn = before ?? { map: null, places: {} };
  if (!isUntouched(stored)) {
    const document = withPlaces(graph, stored, drawn.places), given = Object.keys(document.nodes).filter((id) => !stored.nodes[id]);
    return { document, drawn: given.length ? { ...drawn, places: { ...drawn.places, ...Object.fromEntries(given.map((id) => [id, { x: document.nodes[id].x, y: document.nodes[id].y }])) } } : drawn };
  }
  if (!graph.nodes.length) return { document: stored, drawn };
  const board = composeBoard(graph, stored), of = drawnFor(board, stored);
  if (drawn.map?.of === of) return { document: drawn.map.document, drawn };
  const document = firstDrawing(graph, stored, board, drawn.map?.document, page);
  return { document, drawn: { ...drawn, map: { of, document } } };
}
