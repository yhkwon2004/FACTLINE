/**
 * Chooses how to lay a map out: every way is drawn with its lines and captions, and the drawing that reads best is taken.
 */
import type { DiagramDocument } from "./DiagramDocument";
import { arrangeDiagram, composeBoard, type BoardEdge, type BoardNode } from "./DiagramLayout";
import { meCentredDocument } from "./DiagramRoles";
import { boardRoutes, cardBox, crossing, drawingBounds, inside, type Route } from "./DiagramRouting";
import type { RelationshipMap } from "./RelationshipGraph";
import { isSourceFrame, type Wish } from "./StructureLayout";

/** What makes a drawing hard to read. */
export type Reading = { /** Pairs of cards that lie on each other. */ piled: number; /** Places where two lines cross. */ crossings: number; /** Captions that lie over another line or beside their own. */ astray: number; bends: number; /** All lines together, in pixels. */ length: number; /** How small the whole map is on a usual screen: 1 when it fits as it is. */ scale: number };

const SCREEN = { height: 640, /** How many times as wide as high it is, unless the page is said to be another. */ page: 1000 / 640 };
/** A map of this many cards is laid out in one way only; more would keep a slow machine waiting. */
const MANY = 36;

export function readingOf(nodes: BoardNode[], document: DiagramDocument, routes: Route[], page = SCREEN.page): Reading {
  const bounds = drawingBounds(nodes, document.groups, routes), result: Reading = { piled: 0, crossings: 0, astray: 0, bends: 0, length: 0, scale: Math.min(1, SCREEN.height * page / bounds.width, SCREEN.height / bounds.height) };
  const cards = nodes.map(cardBox);
  cards.forEach((a, i) => cards.forEach((b, k) => { if (k > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) result.piled++; }));
  routes.forEach((route, index) => {
    const { label, caption } = route, box = { left: label.x - caption.width / 2, right: label.x + caption.width / 2, top: label.y - caption.height / 2, bottom: label.y + caption.height / 2 };
    result.bends += route.points.length - 2;
    for (const { a, b } of route.segments) result.length += Math.hypot(a.x - b.x, a.y - b.y);
    if (route.anchor) result.astray++;
    routes.forEach((other, at) => {
      if (at === index) return;
      if (caption.width && other.segments.some(({ a, b }) => inside(a, b, box) > 0)) result.astray++;
      if (at > index) for (const one of route.segments) for (const two of other.segments) if (crossing(one.a, one.b, two.a, two.b) !== null) result.crossings++;
    });
  });
  return result;
}

/** The weight of what is hard to read, for as many lines as the map has. */
export const costOf = (reading: Reading, lines: number) =>
  (reading.piled * 6 + reading.crossings * 1.6 + reading.astray * 1.4 + reading.bends * 0.22 + reading.length / 2200) / Math.max(4, lines) + (1 / reading.scale - 1) * 1.1;

export type Arrangement = { name: "구조도" | "나 중심"; document: DiagramDocument; reading: Reading; cost: number };

/** The ways to lay the map out, the one that reads best first. A way that would take a frame the user drew off the map is left out. */
export function arrangements(graph: RelationshipMap, document: DiagramDocument, wish: Wish = {}): Arrangement[] {
  const board: { nodes: BoardNode[]; edges: BoardEdge[] } = composeBoard(graph, document), kept = (next: DiagramDocument) => document.groups.every((group) => isSourceFrame(group) || next.groups.some((one) => one.id === group.id));
  const judged = (name: Arrangement["name"], next: DiagramDocument): Arrangement => {
    const { nodes, edges } = composeBoard(graph, next), routes = boardRoutes(nodes, edges, next), reading = readingOf(nodes, next, routes, wish.page);
    return { name, document: next, reading, cost: costOf(reading, routes.length) };
  };
  const structure = judged("구조도", arrangeDiagram(graph, document, wish));
  if (board.nodes.length < 2 || board.nodes.length > MANY) return [structure];
  const round = meCentredDocument(board, structuredClone(document), wish);
  return (kept(round) ? [structure, judged("나 중심", round)] : [structure]).sort((a, b) => a.cost - b.cost);
}
