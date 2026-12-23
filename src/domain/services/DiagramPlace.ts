/**
 * Where cards go that new evidence adds to a map which already has its places: beside the cards they are tied to, on
 * lines that are short and cross little. Everything the user arranged stays where it is.
 */
import type { DiagramDocument } from "./DiagramDocument";
import { composeBoard, type BoardNode, type Point } from "./DiagramLayout";
import { boardTies, cardBox, crossing, inside, type Rect, type Segment } from "./DiagramRouting";
import type { RelationshipMap } from "./RelationshipGraph";
import { unstretched } from "./StructureLayout";

/** The least room between two cards, and the line that has to show on either side of a caption. */
const GAP = { x: 104, y: 84 }, ARM = { x: 46, y: 36 }, APART = 34;

const grow = (box: Rect, by: number): Rect => ({ left: box.left - by, right: box.right + by, top: box.top - by, bottom: box.bottom + by });
const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The document with a place for every card that has none; the same document when each has one, or none has. Cards of
 * `again` were hidden while the map went on without them: one that another card lies on by now gets a new place too.
 */
export function placeNewCards(graph: RelationshipMap, document: DiagramDocument, again?: ReadonlySet<string>): DiagramDocument {
  const unplaced = new Set(graph.nodes.filter((node) => !document.nodes[node.id]).map((node) => node.id));
  if (again?.size) {
    const boxes = composeBoard(graph, document).nodes.map((node) => ({ id: node.id, box: cardBox(node) })), standing = boxes.filter(({ id }) => !again.has(id)).map(({ box }) => box);
    for (const { id, box } of boxes) if (again.has(id)) {
      if (standing.some((other) => overlaps(other, box))) unplaced.add(id);
      else standing.push(box);
    }
  }
  const board = composeBoard(graph, document), { edges } = board, nodes = unstretched(board).nodes, fresh = nodes.filter((node) => unplaced.has(node.id)), placed = board.nodes.filter((node) => !unplaced.has(node.id));
  if (!fresh.length || !placed.length) return document;
  const next = structuredClone(document), ties = boardTies(nodes, edges, document), at = new Map<string, BoardNode>(placed.map((node) => [node.id, node]));
  const frames = document.groups.map((group): Rect => ({ left: group.x, right: group.x + group.width, top: group.y, bottom: group.y + group.height }));
  const tiesOf = (id: string) => ties.flatMap((tie) => {
    const other = at.get(tie.a === id ? tie.b : tie.b === id ? tie.a : "");
    return other ? [{ other, width: tie.width, height: tie.height }] : [];
  });
  const waiting = [...fresh];
  /** Where the row of cards starts that nobody is tied to: under everything else, once that has its places. */
  let row: Point | null = null;
  while (waiting.length) {
    // The card with the most ties to the map goes first; the others may be tied to it.
    let first = 0;
    waiting.forEach((node, index) => { if (tiesOf(node.id).length > tiesOf(waiting[first].id).length) first = index; });
    const [node] = waiting.splice(first, 1), known = tiesOf(node.id), standing = [...at.values()].map((one) => ({ node: one, box: cardBox(one) }));
    const lines = ties.flatMap((tie): Segment[] => { const a = at.get(tie.a), b = at.get(tie.b); return a && b ? [{ a, b }] : []; });
    const tried: Point[] = known.flatMap(({ other, width, height }) => {
      const x = 180 + Math.max(GAP.x, width + 2 * ARM.x), y = 118 + Math.max(GAP.y, height + 2 * ARM.y);
      return [1, 2, 3].flatMap((ring) => [-1, -0.5, 0, 0.5, 1].flatMap((share) => [
        { x: other.x + x * ring, y: other.y + y * share * ring }, { x: other.x - x * ring, y: other.y + y * share * ring },
        { x: other.x + x * share * ring, y: other.y + y * ring }, { x: other.x + x * share * ring, y: other.y - y * ring },
      ]));
    });
    if (known.length > 1) tried.push({ x: known.reduce((sum, { other }) => sum + other.x, 0) / known.length, y: known.reduce((sum, { other }) => sum + other.y, 0) / known.length });
    const under: Point = !known.length && row || { x: Math.min(...standing.map(({ box }) => box.left)) + 90, y: Math.max(...standing.map(({ box }) => box.bottom), ...frames.map((frame) => frame.bottom)) + 66 + GAP.y };
    if (!known.length) row = under;
    for (let index = 0; index <= standing.length; index++) tried.push({ x: under.x + index * 240, y: under.y });
    const middle = { x: standing.reduce((sum, one) => sum + one.node.x, 0) / standing.length, y: standing.reduce((sum, one) => sum + one.node.y, 0) / standing.length };
    let best: Point | null = null, least = Infinity;
    for (const [index, point] of tried.entries()) {
      const card = { ...node, x: Math.round(point.x), y: Math.round(point.y) }, box = cardBox(card), room = grow(box, APART);
      if (standing.some((one) => overlaps(one.box, room))) continue;
      let cost = index / 100 + Math.hypot(card.x - middle.x, card.y - middle.y) / 4000;
      for (const frame of frames) if (overlaps(frame, box)) cost += 2.5;
      for (const line of lines) if (inside(line.a, line.b, box) > 0) cost += 2;
      for (const { other, width, height } of known) {
        const across = Math.abs(card.x - other.x), down = Math.abs(card.y - other.y), whole = Math.hypot(across, down);
        cost += Math.hypot(across, down * 1.4) / 300;
        // What shows of the line between the two cards has to hold its caption and a little of itself on either side.
        const shown = whole - inside(card, other, box) - inside(card, other, cardBox(other)), taken = Math.min(across ? width * whole / across : Infinity, down ? height * whole / down : Infinity);
        cost += Math.max(0, taken + 56 - shown) / 40;
        for (const one of standing) if (one.node !== other && inside(card, other, grow(one.box, 10)) > 0) cost += 3;
        for (const line of lines) if (line.a !== other && line.b !== other && crossing(card, other, line.a, line.b) !== null) cost += 1.4;
      }
      if (cost < least) { least = cost; best = card; }
    }
    const { x, y } = best ?? { x: Math.round(under.x), y: Math.round(under.y) };
    at.set(node.id, { ...node, x, y });
    next.nodes[node.id] = { ...next.nodes[node.id], x, y };
  }
  return next;
}
