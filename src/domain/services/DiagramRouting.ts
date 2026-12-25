/**
 * Where the lines of the relationship map run and where their captions sit.
 *
 * Statements between the same two cards in the same direction share one line, and its caption lists them. An elbow
 * line takes the cheapest way over a grid of the free lanes between cards (A*, weighing length, bends, crossings,
 * running beside another line and passing under a caption). A straight line goes round a card that stands in its way
 * by the shortest path over the cards' corners. Every line is then drawn again knowing all the others and their
 * captions, and where two still cross, the one below is broken.
 */
import { isPlaced, LINE_CORNERS, type DiagramDocument, type DiagramEdgePatch } from "./DiagramDocument";
import type { BoardEdge, BoardNode, Point } from "./DiagramLayout";
import { captionLines, marksOf, textWidth, wrapDiagramText } from "./DiagramText";

export type Rect = { left: number; top: number; right: number; bottom: number };
export type Segment = { a: Point; b: Point };
/** One statement in a caption; `y` is measured from the caption's top. `guess`: its sentence does not say who or whom, and the user has not checked it. */
export type CaptionRow = { edge: BoardEdge; lines: string[]; note: string; guess: boolean; y: number; height: number };
export type Caption = { rows: CaptionRow[]; /** Statements there is no room to list. */ more: number; width: number; height: number; /** The room for their numbers on a map that is printed with a list of its sentences, else 0. */ tab: number };
/** A stretch of a line that shows. `head`: it ends where the arrowhead stands. */
export type Piece = { path: string; length: number; head: boolean };
/** The colour of a line that carries statements of more than one kind. */
export const MIXED = "mixed";
export type Route = {
  /** The statement whose patch places the line. */
  id: string;
  edges: BoardEdge[];
  points: Point[];
  segments: Segment[];
  /** The outlines of the cards it joins. */
  ends: [Rect, Rect];
  shape: BoardEdge["route"];
  /** The whole line: rounded corners, and an end that stops inside the arrowhead. */
  path: string;
  /** What shows of it: it breaks at captions and under the lines that cross over it. */
  pieces: Piece[];
  caption: Caption;
  label: Point;
  /** Where a caption that could not sit on its line points to; null when it touches the line. */
  anchor: Point | null;
  color: BoardEdge["color"] | typeof MIXED;
  directed: boolean;
  dashed: boolean;
  /** An empty arrowhead: every statement of the line is hearsay. */
  open: boolean;
  /** Where the line is struck through: every statement of the line says that it did not happen. */
  struck: Point | null;
};

const TIP = 4, STUB = 22, CLEAR = 9, AROUND = 24;
/** Between two lines side by side. */
const LANE = 20;
/** The gap between the captions of two lines that run one above the other. */
const STACK = 12;
/** How far short of its tip a line with an arrowhead stops. */
export const ARROW_BACK = 9;
/** An arrowhead and the straight run that has to lead into it, from the tip. */
const HEAD = 20;
/** How far from its card a line turns, the first of these there is room for; an arrowhead takes some of it. */
const TURNS = { headed: [44, 34, 27, STUB], plain: [32, 27, STUB] };
const COST = { bend: 64, cross: 130, beside: 4, upon: 36, caption: 5, hug: 0.12 };
/** The statements one caption lists; the rest are counted in its last row. */
const LISTED = 5;
/** What follows a statement whose sentence does not say who, or whom: worked out from what is told around it. */
export const GUESS = " *";
/** Dashes and the gaps between them. */
const DASH = 7, DASH_GAP = 4;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const grow = (box: Rect, by: number): Rect => ({ left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by });
const middleOf = (box: Rect): Point => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
const around = (at: Point, width: number, height: number): Rect => ({ left: at.x - width / 2, right: at.x + width / 2, top: at.y - height / 2, bottom: at.y + height / 2 });
const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** How a name can be set on a card, the largest letters first: their size, how many fill a line, the most lines and the room for each. */
const NAME_SETTINGS = { name: [[23, 7, 2, 24], [20, 8.1, 2, 22], [17, 9.5, 3, 20]], said: [[17, 10, 3, 21], [15, 11.2, 5, 18.5]] } as const;
/** What a card shows and how tall that makes it: a card with a name alone is shorter than one with a description. */
export function cardText(node: Pick<BoardNode, "label" | "subtitle" | "kind">) {
  const said = node.kind === "note", settings = NAME_SETTINGS[said ? "said" : "name"];
  // Smaller letters when a name would be cut; only the smallest cut it.
  let [size, letters, most, step] = settings[0] as readonly number[], names = wrapDiagramText(node.label, letters, most);
  for (let at = 1; at < settings.length && names[names.length - 1].endsWith("…") && !node.label.trim().endsWith("…"); at++) {
    [size, letters, most, step] = settings[at];
    names = wrapDiagramText(node.label, letters, most);
  }
  const nameY = said ? 18 : 22, last = nameY + (names.length - 1) * step;
  const info = wrapDiagramText(node.subtitle, 11, names.length > 1 ? 1 : 2).filter(Boolean);
  const infoY = last + 21, bottom = info.length ? infoY + (info.length - 1) * 17 + 14 : last + 20;
  return { names, info, nameY, infoY, step, size, bottom };
}
/** The outline of a card, `ring` pixels out from it. */
export function outlineOf(node: BoardNode, ring: number): Rect {
  const edge = ring + (node.spare ?? 0) / 2;
  return { left: node.x - 90 - ring, right: node.x + 90 + ring, top: node.y - 66 - edge, bottom: node.y + cardText(node).bottom + edge };
}
/** What a card takes up: "나" has a ring round it. */
export const cardBox = (node: BoardNode): Rect => outlineOf(node, node.role === "me" ? 6 : 0);

/** Which part of a-b lies inside `box`, as shares of a-b; null when none does. */
function within(a: Point, b: Point, box: Rect): [number, number] | null {
  const dx = b.x - a.x, dy = b.y - a.y;
  let from = 0, to = 1;
  for (const [step, room] of [[-dx, a.x - box.left], [dx, box.right - a.x], [-dy, a.y - box.top], [dy, box.bottom - a.y]]) {
    if (step === 0) {
      if (room <= 0) return null;
    } else if (step < 0) from = Math.max(from, room / step);
    else to = Math.min(to, room / step);
    if (from >= to) return null;
  }
  return [from, to];
}
/** The length of the part of a-b inside `box`. */
export function inside(a: Point, b: Point, box: Rect) {
  const part = within(a, b, box);
  return part ? (part[1] - part[0]) * Math.hypot(b.x - a.x, b.y - a.y) : 0;
}
/** Where a-b crosses c-d, as the share of a-b already run; null when they do not cross. */
export function crossing(a: Point, b: Point, c: Point, d: Point) {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y, turn = rx * sy - ry * sx;
  if (Math.abs(turn) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / turn, u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / turn;
  return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6 ? t : null;
}
function nearest(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x, dy = b.y - a.y, t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return { x: a.x + t * dx, y: a.y + t * dy };
}
const segmentsOf = (points: Point[]): Segment[] => points.slice(1).map((b, index) => ({ a: points[index], b }));
/** Without repeated points and points in the middle of a straight run. */
function tidy(points: Point[]) {
  const result: Point[] = [];
  for (const point of points) {
    const last = result.at(-1), before = result.at(-2);
    if (last && Math.abs(last.x - point.x) < 0.01 && Math.abs(last.y - point.y) < 0.01) continue;
    if (last && before) {
      const turn = (last.x - before.x) * (point.y - last.y) - (last.y - before.y) * (point.x - last.x);
      const onward = (last.x - before.x) * (point.x - last.x) + (last.y - before.y) * (point.y - last.y);
      if (Math.abs(turn) < 0.01 && onward >= 0) result.pop();
    }
    result.push(point);
  }
  return result;
}

type Way = {
  id: string;
  edges: BoardEdge[];
  a: BoardNode;
  b: BoardNode;
  from: Rect;
  to: Rect;
  straight: boolean;
  /** The corners a hand gave the line. */
  corners?: Point[];
  /** The corners it turned at in an earlier version. */
  bend?: Point[];
  pinned: Partial<Point>;
  caption: Caption;
  /** How far from the line between the two cards this way runs, to leave room for the others between them. */
  shift: Point;
  offset: number;
};

/** How wide the badge with a statement's number is. */
export const badgeWidth = (number: number) => 12 + String(number).length * 8;
/** Where the words of a caption begin, from its left edge. */
export const indentOf = ({ rows, more, tab }: Pick<Caption, "rows" | "more" | "tab">) => (rows.length + more > 1 ? (tab ? tab + 14 : 24) : tab ? tab + 16 : 12);
/** What the last row of a caption says of the statements it has no room for, and where the list has them. */
export function moreText(edges: BoardEdge[], shown: number) {
  const numbers = [...new Set(edges.slice(shown).flatMap((edge) => edge.number ?? []))].sort((a, b) => a - b), runs: string[] = [];
  for (let at = 0, end; at < numbers.length; at = end) {
    for (end = at + 1; numbers[end] === numbers[end - 1] + 1; ) end++;
    runs.push(...(end - at > 2 ? [numbers[at] + "~" + numbers[end - 1]] : numbers.slice(at, end).map(String)));
  }
  return "외 " + (edges.length - shown) + "건" + (runs.length ? " · " + runs.slice(0, 5).join(", ") + (runs.length > 5 ? " …" : "") : "");
}

function captionOf(edges: BoardEdge[], target: BoardNode): Caption {
  const shown = edges.length > LISTED ? edges.slice(0, LISTED - 1) : edges, listed = edges.length > 1;
  const tab = Math.max(0, ...shown.map((edge) => (edge.number ? badgeWidth(edge.number) : 0)));
  let y = 8;
  const rows = shown.map((edge): CaptionRow => {
    // A card that states the act itself says it already.
    const said = target.kind === "note" && target.label === edge.label ? "" : edge.label;
    const lines = said ? captionLines(said, listed ? 14 : 11, listed ? 2 : 3) : [];
    const note = [edge.detail && wrapDiagramText(edge.detail, 18, 1)[0], ...marksOf(edge)].filter(Boolean).join(" · ");
    const guess = !edge.confirmed && !!(edge.sourceImplied || edge.targetImplied);
    const height = lines.length * (listed ? 20 : 22) + (note ? 19 : 0), row = { edge, lines, note, guess, y, height };
    y += height + (listed ? 7 : 0);
    return row;
  });
  const more = edges.length - shown.length;
  if (more) y += 20;
  const widest = Math.max(0, ...rows.flatMap(({ lines, note, guess }) => [
    ...lines.map((line, at) => textWidth(line + (guess && at === lines.length - 1 ? GUESS : ""), listed ? 15.5 : 17.5, 700)), note ? textWidth(note + (guess && !lines.length ? GUESS : ""), 15) : 0,
  ]));
  if (!widest) return { rows, more, tab, ...(tab ? { width: tab + 14, height: 32 } : { width: 0, height: 0 }) };
  const words = Math.max(widest, tab && more ? textWidth(moreText(edges, shown.length), 14.5, 600) : 0);
  return { rows, more, tab, width: Math.ceil(words) + indentOf({ rows, more, tab }) + (listed ? 10 : 12), height: Math.ceil(y + (listed ? 1 : 6)) };
}

/** The corners of a line that was saved with the one place (`viaX`, `viaY`) an earlier version let it pass. */
function bendOf({ viaX, viaY }: DiagramEdgePatch, from: Rect, to: Rect): Point[] | undefined {
  if (viaX === undefined && viaY === undefined) return undefined;
  const a = middleOf(from), b = middleOf(to), beside = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const at = (along: number, across: number): Point => (beside ? { x: along, y: across } : { x: across, y: along });
  const x = viaX ?? (a.x + b.x) / 2, y = viaY ?? (a.y + b.y) / 2, [along, across, first, last] = beside ? [x, y, a.y, b.y] : [y, x, a.x, b.x];
  // Between the two cards it turned there once; outside of them it ran along both the row and the column of the place.
  if (across >= Math.min(first, last) && across <= Math.max(first, last)) return [at(along, first), at(along, last)];
  const before = beside ? (b.x < a.x ? to.right + STUB : to.left - STUB) : b.y < a.y ? to.bottom + STUB : to.top - STUB;
  return [at(along, first), at(along, across), at(before, across)];
}

/** The lines to draw: one for every pair of cards and direction, and one for each statement the user keeps apart. */
function waysOf(nodes: BoardNode[], edges: BoardEdge[], document: DiagramDocument): Way[] {
  const cards = new Map(nodes.map((node) => [node.id, { node, box: cardBox(node) }]));
  const bundles = new Map<string, BoardEdge[]>(), leads = new Map<string, BoardEdge>();
  for (const edge of edges) {
    if (edge.source === edge.target || !cards.has(edge.source) || !cards.has(edge.target)) continue;
    const patch = document.edges[edge.id], placed = isPlaced(patch);
    const ends = edge.directed || edge.source < edge.target ? [edge.source, edge.target] : [edge.target, edge.source];
    let key = JSON.stringify([...ends, edge.directed, edge.manual, edge.route]);
    // A second statement the user put in its place stays there, on a line of its own.
    if (patch?.apart || (placed && leads.has(key))) key = JSON.stringify([edge.id]);
    if (placed) leads.set(key, edge);
    const bundle = bundles.get(key);
    if (bundle) bundle.push(edge);
    else bundles.set(key, [edge]);
  }
  const ways = [...bundles].map(([key, statements]): Way => {
    const lead = leads.get(key) ?? statements[0], patch = document.edges[lead.id], a = cards.get(lead.source)!, b = cards.get(lead.target)!;
    return {
      id: lead.id, edges: statements, a: a.node, b: b.node, from: a.box, to: b.box, straight: lead.route === "straight",
      corners: patch?.points, bend: patch && bendOf(patch, a.box, b.box), pinned: { x: patch?.labelX, y: patch?.labelY }, caption: captionOf(statements, b.node), shift: { x: 0, y: 0 }, offset: 0,
    };
  });
  // Lines between the same two cards run side by side, far enough apart for their captions where the cards allow it.
  const pairs = new Map<string, Way[]>();
  for (const way of ways) {
    const key = JSON.stringify([way.a.id, way.b.id].sort());
    pairs.set(key, [...(pairs.get(key) ?? []), way]);
  }
  for (const beside of pairs.values()) {
    if (beside.length < 2) continue;
    const { x: ax, y: ay } = middleOf(beside[0].from), { x: bx, y: by } = middleOf(beside[0].to), length = Math.hypot(bx - ax, by - ay) || 1;
    const nx = Math.abs(by - ay) / length, ny = Math.abs(bx - ax) / length;
    /** Offsets around the middle, `room` apart for each two lines side by side. */
    const spread = (room: (one: Caption, two: Caption) => number) => {
      let across = 0;
      const at = beside.map((way, index) => (index ? (across += Math.max(26, room(beside[index - 1].caption, way.caption))) : 0));
      return at.map((value) => value - across / 2);
    };
    // Side by side cards have room for one caption above the other; elsewhere a caption keeps off the next line.
    const stacked = spread((one, two) => (one.height + two.height) / 2 + STACK);
    const upright = spread((one, two) => Math.max(one.width, two.width) / 2 + 12);
    const slanted = ny > 0.93 ? stacked : spread((one, two) => Math.max(one.width * nx + one.height * ny, two.width * nx + two.height * ny) / 2 + 12);
    beside.forEach((way, index) => { way.shift = { x: upright[index], y: stacked[index] }; way.offset = slanted[index]; });
  }
  return ways;
}

/**
 * What joins each two cards, and the room their captions need: side by side across a gap, or stacked down one. `stack` is
 * how far apart that sets the first and the last line of cards that stand side by side.
 */
export function boardTies(nodes: BoardNode[], edges: BoardEdge[], document: DiagramDocument) {
  const ties = new Map<string, { a: string; b: string; weight: number; lines: number; width: number; height: number; stack: number; last: number }>();
  for (const { a, b, edges: statements, caption } of waysOf(nodes, edges, document)) {
    const key = JSON.stringify([a.id, b.id].sort()), tie = ties.get(key), weight = 0.8 + 0.2 * Math.min(4, statements.length);
    if (!tie) ties.set(key, { a: a.id, b: b.id, weight, lines: 1, width: caption.width, height: caption.height, stack: 0, last: caption.height });
    else Object.assign(tie, {
      weight: tie.weight + weight / 3, lines: tie.lines + 1, width: Math.max(tie.width, caption.width), height: tie.height + caption.height + 8,
      stack: tie.stack + Math.max(26, (tie.last + caption.height) / 2 + STACK), last: caption.height,
    });
  }
  return [...ties.values()];
}

/** What a line must not run into (cards, the headings of frames) and what it had better not (lines, captions). */
type Scene = { cards: Rect[]; solid: Rect[]; lines: Map<string, Segment[]>; captions: Map<string, Rect> };
type Port = { tip: Point; stub: Point; upright: boolean; cost: number };

/** The places on a card's outline where a line can end, dearer the farther from the middle of their side. */
function portsOf(box: Rect, other: Rect, way: Way, taken: Point[], walls: Rect[], headed: boolean): Port[] {
  const ports: Port[] = [], centre = middleOf(box), facing = middleOf(other), turns = TURNS[headed ? "headed" : "plain"], near = walls.filter((wall) => wall !== box && overlaps(wall, grow(box, 2 * turns[0])));
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const sideways = dx !== 0, middle = sideways ? centre.y : centre.x;
    const room = (card: Rect) => sideways ? (card.bottom - card.top) / 2 - 15 : (card.right - card.left) / 2 - 22;
    // As far from the middle as both cards have room for, so that the line can meet them level.
    const reach = room(box), shared = Math.min(reach, room(other)), lane = clamp(sideways ? way.shift.y : way.shift.x, -shared, shared);
    const low = sideways ? Math.max(box.top, other.top) : Math.max(box.left, other.left);
    const high = sideways ? Math.min(box.bottom, other.bottom) : Math.min(box.right, other.right);
    // Level with the other card, the line runs straight.
    const spots = new Set([0, 18, -18, 36, -36, 54, -54].map((offset) => middle + lane + offset));
    spots.add((sideways ? facing.y : facing.x) + lane);
    if (high - low > 24) spots.add((low + high) / 2 + lane);
    for (const spot of spots) {
      if (Math.abs(spot - middle) > reach) continue;
      const at = (out: number): Point => sideways
        ? { x: (dx > 0 ? box.right : box.left) + dx * out, y: spot }
        : { x: spot, y: (dy > 0 ? box.bottom : box.top) + dy * out };
      const tip = at(TIP);
      let cost = Math.abs(spot - middle - lane) * 0.3;
      for (const end of taken) if (Math.abs(sideways ? end.x - tip.x : end.y - tip.y) < 1) cost += Math.max(0, 1 - Math.abs(sideways ? end.y - tip.y : end.x - tip.x) / 17) * 280;
      // Between two cards that face each other the line needs room to turn at both.
      const out = turns.find((far) => !near.some((wall) => (wall === other ? inside(tip, at(2 * far), wall) : inside(tip, at(far + 1), grow(wall, CLEAR))) > 0)) ?? STUB;
      ports.push({ tip, stub: at(out), upright: !sideways, cost });
    }
  }
  return ports;
}

const sorted = (values: Iterable<number>) => [...new Set(values)].sort((a, b) => a - b);
/** The index of the last value not above `value`. */
function floorIndex(values: number[], value: number) {
  let low = -1, high = values.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (values[middle] <= value) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** How far outside its two cards an elbow line looks for a way before the whole map is searched. */
const DETOUR = 420;
/** An elbow line: the cheapest way over the free lanes between cards, or null when the cards leave none. */
function elbow(way: Way, whole: Scene, taken: { from: Point[]; to: Point[] }, detour = DETOUR): Point[] | null {
  const a = middleOf(way.from), b = middleOf(way.to);
  const reached = grow({
    left: Math.min(way.from.left, way.to.left), right: Math.max(way.from.right, way.to.right), top: Math.min(way.from.top, way.to.top), bottom: Math.max(way.from.bottom, way.to.bottom),
  }, detour);
  const scene = { solid: whole.solid.filter((box) => overlaps(box, reached)), captions: [...whole.captions].filter(([id, box]) => id !== way.id && overlaps(box, reached)) };
  const starts = portsOf(way.from, way.to, way, taken.from, scene.solid, false), ends = portsOf(way.to, way.from, way, taken.to, scene.solid, way.edges[0].directed);
  const xLines: number[] = [], yLines: number[] = [];
  for (const port of [...starts, ...ends]) { xLines.push(port.stub.x); yLines.push(port.stub.y); }
  for (const box of scene.solid) {
    xLines.push(box.left - STUB, box.right + STUB);
    yLines.push(box.top - STUB, box.bottom + STUB);
  }
  xLines.push(a.x < b.x ? (way.from.right + way.to.left) / 2 : (way.to.right + way.from.left) / 2);
  yLines.push(a.y < b.y ? (way.from.bottom + way.to.top) / 2 : (way.to.bottom + way.from.top) / 2);
  const others: Segment[] = [];
  for (const [id, segments] of whole.lines) if (id !== way.id) for (const line of segments) {
    if (Math.max(line.a.x, line.b.x) > reached.left && Math.min(line.a.x, line.b.x) < reached.right && Math.max(line.a.y, line.b.y) > reached.top && Math.min(line.a.y, line.b.y) < reached.bottom) others.push(line);
  }
  for (const line of others) {
    if (line.a.x === line.b.x) xLines.push(line.a.x - LANE, line.a.x + LANE);
    else if (line.a.y === line.b.y) yLines.push(line.a.y - LANE, line.a.y + LANE);
  }
  for (const [, box] of scene.captions) {
    xLines.push(box.left - 10, box.right + 10);
    yLines.push(box.top - 10, box.bottom + 10);
  }
  // Outside the part searched stand cards that were left out.
  const xs = sorted(xLines.filter((x) => x > reached.left && x < reached.right)), ys = sorted(yLines.filter((y) => y > reached.top && y < reached.bottom)), nx = xs.length, ny = ys.length, goal = nx * ny * 2;

  // What each step costs besides its length: Infinity through a card.
  const across = new Float64Array(nx * ny), down = new Float64Array(nx * ny);
  const over = (box: Rect, add: (steps: Float64Array, index: number, length: number) => void) => {
    const left = Math.max(0, floorIndex(xs, box.left)), top = Math.max(0, floorIndex(ys, box.top));
    for (let y = top; y < ny && ys[y] < box.bottom; y++) for (let x = left; x < nx && xs[x] < box.right; x++) {
      if (ys[y] > box.top && x + 1 < nx) {
        const shared = Math.min(xs[x + 1], box.right) - Math.max(xs[x], box.left);
        if (shared > 0) add(across, y * nx + x, shared);
      }
      if (xs[x] > box.left && y + 1 < ny) {
        const shared = Math.min(ys[y + 1], box.bottom) - Math.max(ys[y], box.top);
        if (shared > 0) add(down, y * nx + x, shared);
      }
    }
  };
  for (const box of scene.solid) {
    over(grow(box, 34), (steps, index, length) => { steps[index] += length * COST.hug; });
    over(grow(box, CLEAR), (steps, index) => { steps[index] = Infinity; });
  }
  for (const [, box] of scene.captions) over(grow(box, 4), (steps, index, length) => { steps[index] += length * COST.caption; });
  for (const { a: p, b: q } of others) {
    const upright = p.x === q.x, level = p.y === q.y, low = Math.min(p.y, q.y), high = Math.max(p.y, q.y), left = Math.min(p.x, q.x), right = Math.max(p.x, q.x);
    if (!level) for (let y = Math.max(0, floorIndex(ys, low)); y < ny && ys[y] < high; y++) {
      if (ys[y] <= low) continue;
      const x = floorIndex(xs, p.x + ((ys[y] - p.y) * (q.x - p.x)) / (q.y - p.y));
      if (x >= 0 && x + 1 < nx) across[y * nx + x] += COST.cross;
    }
    if (!upright) for (let x = Math.max(0, floorIndex(xs, left)); x < nx && xs[x] < right; x++) {
      if (xs[x] <= left) continue;
      const y = floorIndex(ys, p.y + ((xs[x] - p.x) * (q.y - p.y)) / (q.x - p.x));
      if (y >= 0 && y + 1 < ny) down[y * nx + x] += COST.cross;
    }
    // Close beside another line is worse than further off, and on top of it the two would read as one.
    if (upright || level) for (const [room, each] of [[LANE - 3, COST.beside], [6, COST.upon]]) {
      over(upright ? { left: p.x - room, right: p.x + room, top: low, bottom: high } : { left, right, top: p.y - room, bottom: p.y + room }, (steps, index, length) => {
        if (steps === (upright ? down : across)) steps[index] += length * each;
      });
    }
  }

  const xAt = new Map(xs.map((value, index) => [value, index])), yAt = new Map(ys.map((value, index) => [value, index]));
  const stateOf = (point: Point, upright: boolean) => (yAt.get(point.y)! * nx + xAt.get(point.x)!) * 2 + Number(upright);
  // Between a card and the place where a line may first turn, no line turns round.
  for (const { tip, stub, upright } of [...starts, ...ends]) {
    const x = xAt.get(stub.x)!, y = yAt.get(stub.y)!;
    if (upright) for (let at = Math.max(0, floorIndex(ys, Math.min(tip.y, stub.y))); at + 1 < ny && ys[at] < Math.max(tip.y, stub.y); at++) down[at * nx + x] = Infinity;
    else for (let at = Math.max(0, floorIndex(xs, Math.min(tip.x, stub.x))); at + 1 < nx && xs[at] < Math.max(tip.x, stub.x); at++) across[y * nx + at] = Infinity;
  }
  const best = new Float64Array(goal + 1).fill(Infinity), came = new Int32Array(goal + 1).fill(-1), done = new Uint8Array(goal + 1);
  const arrivals = new Map<number, Port[]>();
  for (const port of ends) {
    const cell = stateOf(port.stub, false) >> 1;
    arrivals.set(cell, [...(arrivals.get(cell) ?? []), port]);
  }
  const box: Rect = { left: Math.min(...ends.map((p) => p.stub.x)), right: Math.max(...ends.map((p) => p.stub.x)), top: Math.min(...ends.map((p) => p.stub.y)), bottom: Math.max(...ends.map((p) => p.stub.y)) };
  const left = (x: number, y: number, target: Rect) => Math.max(target.left - x, x - target.right, 0) + Math.max(target.top - y, y - target.bottom, 0);
  const ahead = (state: number) => {
    if (state === goal) return 0;
    const cell = state >> 1;
    return left(xs[cell % nx], ys[Math.floor(cell / nx)], box);
  };
  // A binary heap of states by what the whole way through them would cost at least.
  const keys: number[] = [], states: number[] = [];
  const push = (key: number, state: number) => {
    let at = keys.length;
    keys.push(key); states.push(state);
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (keys[parent] <= key) break;
      keys[at] = keys[parent]; states[at] = states[parent]; at = parent;
    }
    keys[at] = key; states[at] = state;
  };
  const pop = () => {
    const top = states[0], key = keys.pop()!, state = states.pop()!, count = keys.length;
    let at = 0;
    while (count) {
      let child = 2 * at + 1;
      if (child >= count) break;
      if (child + 1 < count && keys[child + 1] < keys[child]) child++;
      if (keys[child] >= key) break;
      keys[at] = keys[child]; states[at] = states[child]; at = child;
    }
    if (count) { keys[at] = key; states[at] = state; }
    return top;
  };
  const reach = (state: number, cost: number, from: number) => {
    // Lanes can lie closer together than a sum of this size can tell: a state that is settled must not look cheaper from the next one.
    if (done[state] || cost >= best[state]) return;
    best[state] = cost; came[state] = from;
    push(cost + ahead(state), state);
  };
  const leaving = new Map<number, Port>(), arriving = new Map<number, Port>();
  for (const port of starts) {
    if (scene.solid.some((solid) => inside(port.tip, port.stub, solid) > 0 || overlaps(around(port.stub, 1, 1), solid))) continue;
    const state = stateOf(port.stub, port.upright);
    if (port.cost < best[state]) leaving.set(state, port);
    reach(state, port.cost, -2);
  }
  while (keys.length) {
    const state = pop();
    if (done[state]) continue;
    done[state] = 1;
    if (state === goal) break;
    const cell = state >> 1, upright = (state & 1) === 1, x = cell % nx, y = (cell - x) / nx, cost = best[state];
    for (const port of arrivals.get(cell) ?? []) {
      const total = cost + port.cost + (port.upright === upright ? 0 : COST.bend);
      if (total < best[goal]) arriving.set(goal, port);
      reach(goal, total, state);
    }
    reach(cell * 2 + Number(!upright), cost + COST.bend, state);
    if (upright) {
      if (y > 0) reach(state - nx * 2, cost + ys[y] - ys[y - 1] + down[cell - nx], state);
      if (y + 1 < ny) reach(state + nx * 2, cost + ys[y + 1] - ys[y] + down[cell], state);
    } else {
      if (x > 0) reach(state - 2, cost + xs[x] - xs[x - 1] + across[cell - 1], state);
      if (x + 1 < nx) reach(state + 2, cost + xs[x + 1] - xs[x] + across[cell], state);
    }
  }
  if (best[goal] === Infinity) return detour < Infinity ? elbow(way, whole, taken, Infinity) : null;
  const points: Point[] = [arriving.get(goal)!.tip];
  let state = came[goal], first = state;
  while (state >= 0) {
    const cell = state >> 1;
    points.push({ x: xs[cell % nx], y: ys[Math.floor(cell / nx)] });
    first = state;
    state = came[state];
  }
  points.push(leaving.get(first)!.tip);
  return tidy(points.reverse());
}

/** The way along the corners of the cards between two points that no straight line joins. */
function roundCorners(from: Point, to: Point, way: Way, scene: Scene): Point[] | null {
  const walls = scene.solid.map((box) => grow(box, CLEAR));
  const own = (index: number, box: Rect) => scene.solid[index] === box;
  const clear = (p: Point, q: Point) => !walls.some((wall, index) => !(p === from && own(index, way.from)) && !(q === to && own(index, way.to)) && inside(p, q, wall) > 0.5);
  const corners = scene.solid.flatMap((box) => {
    const { left, right, top, bottom } = grow(box, AROUND);
    return [{ x: left, y: top }, { x: right, y: top }, { x: left, y: bottom }, { x: right, y: bottom }];
  }).filter((corner) => !walls.some((wall) => corner.x > wall.left && corner.x < wall.right && corner.y > wall.top && corner.y < wall.bottom));
  const others: Segment[] = [];
  for (const [id, segments] of scene.lines) if (id !== way.id) others.push(...segments);
  const stops = [from, ...corners, to], cost = stops.map(() => Infinity), came = stops.map(() => -1), done = stops.map(() => false);
  cost[0] = 0;
  for (;;) {
    let at = -1;
    stops.forEach((_, index) => { if (!done[index] && cost[index] < Infinity && (at < 0 || cost[index] < cost[at])) at = index; });
    if (at < 0) return null;
    if (at === stops.length - 1) break;
    done[at] = true;
    stops.forEach((stop, index) => {
      if (done[index]) return;
      const step = cost[at] + distance(stops[at], stop) + 45;
      if (step >= cost[index] || !clear(stops[at], stop)) return;
      const total = step + others.filter((line) => crossing(stops[at], stop, line.a, line.b) !== null).length * COST.cross;
      if (total < cost[index]) { cost[index] = total; came[index] = at; }
    });
  }
  const path: Point[] = [];
  for (let at = stops.length - 1; at >= 0; at = came[at]) path.push(stops[at]);
  return path.reverse();
}

/** Where a line from inside `box` towards `out` leaves the box. */
function leave(from: Point, out: Point, box: Rect): Point {
  const dx = out.x - from.x, dy = out.y - from.y;
  const t = Math.min(dx ? ((dx > 0 ? box.right : box.left) - from.x) / dx : Infinity, dy ? ((dy > 0 ? box.bottom : box.top) - from.y) / dy : Infinity);
  return { x: from.x + dx * clamp(t, 0, 1), y: from.y + dy * clamp(t, 0, 1) };
}

/** Where a straight line can end on a card: where it would meet it anyway, a little along that side, or elsewhere on a side that faces the other card. */
function endsOf(box: Rect, met: Point, other: Point) {
  const edge = grow(box, TIP), centre = middleOf(box);
  // A slanted line that would meet the card at its corner meets it on the side beside it.
  const slanted = Math.min(Math.abs(other.x - centre.x), Math.abs(other.y - centre.y)) > 40, beside = Math.min(Math.abs(met.x - edge.left), Math.abs(met.x - edge.right)) < 0.5;
  const at = !slanted ? met : beside ? { x: met.x, y: clamp(met.y, box.top + 26, box.bottom - 26) } : { x: clamp(met.x, box.left + 26, box.right - 26), y: met.y };
  const ends = [{ at, cost: 0 }];
  const add = (x: number, y: number, extra: number) => ends.push({ at: { x, y }, cost: extra + Math.hypot(x - at.x, y - at.y) * 0.3 });
  for (const [x, facing] of [[edge.left, other.x < box.left], [edge.right, other.x > box.right]] as const) if (facing) {
    for (const y of [centre.y, centre.y - 28, centre.y + 28]) add(x, y, 4);
    if (Math.abs(at.x - x) < 0.5) for (const by of [-28, 28]) if (at.y + by > box.top + 12 && at.y + by < box.bottom - 12) add(x, at.y + by, 0);
  }
  for (const [y, facing] of [[edge.top, other.y < box.top], [edge.bottom, other.y > box.bottom]] as const) if (facing) {
    for (const x of [centre.x, centre.x - 45, centre.x + 45]) add(x, y, 4);
    if (Math.abs(at.y - y) < 0.5) for (const by of [-28, 28]) if (at.x + by > box.left + 14 && at.x + by < box.right - 14) add(at.x + by, y, 0);
  }
  return ends;
}

/** A line drawn straight from card to card, beside the others between the two, and round any card in its way. */
function straight(way: Way, scene: Scene, taken: { from: Point[]; to: Point[] }): Point[] {
  const a = middleOf(way.from), b = middleOf(way.to), length = distance(a, b) || 1;
  // One direction for both ways between two cards, so that they run on opposite sides.
  const flip = way.a.id < way.b.id ? 1 : -1, normal = { x: (-(b.y - a.y) / length) * flip, y: ((b.x - a.x) / length) * flip };
  const reachOf = (box: Rect) => Math.min(((box.right - box.left) / 2 - 16) / Math.max(Math.abs(normal.x), 0.01), ((box.bottom - box.top) / 2 - 14) / Math.max(Math.abs(normal.y), 0.01));
  const wanted = way.offset * (Math.abs(normal.y) > 0.75 ? Math.sign(normal.y) : Math.abs(normal.x) > 0.2 ? Math.sign(normal.x) : 1);
  const reach = Math.min(reachOf(way.from), reachOf(way.to)), offset = clamp(wanted, -reach, reach);
  const beside = (p: Point, by: number): Point => ({ x: p.x + normal.x * by, y: p.y + normal.y * by });
  const from = beside(a, offset), to = beside(b, offset);
  const walls = scene.solid.filter((box) => box !== way.from && box !== way.to).map((box) => grow(box, CLEAR));
  const start = grow(way.from, TIP), end = grow(way.to, TIP);
  if (Math.abs(wanted) - Math.abs(offset) > Math.max(20, way.caption.height * 0.42)) {
    // The cards are too small for the captions of all the lines between them: bow the outer ones.
    const bow = (t: number): Point => beside({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, wanted);
    const points = [leave(from, bow(0.34), start), bow(0.34), bow(0.66), leave(to, bow(0.66), end)];
    if (!segmentsOf(points).some((line) => walls.some((wall) => inside(line.a, line.b, wall) > 0.5))) return points;
  }
  const others = [...scene.lines].filter(([id]) => id !== way.id).flatMap(([, segments]) => segments);
  const captions = [...scene.captions].filter(([id]) => id !== way.id).map(([, box]) => grow(box, 5));
  const crowd = (at: Point, ends: Point[]) => ends.reduce((sum, one) => sum + Math.max(0, 1 - distance(one, at) / 27) * 70, 0);
  let best: Point[] | null = null, least = Infinity;
  const firsts = endsOf(way.from, leave(from, to, start), b), lasts = endsOf(way.to, leave(to, from, end), a);
  for (const one of firsts) for (const two of lasts) {
    const p = one.at, q = two.at;
    let cost = one.cost + two.cost + distance(p, q) * 0.12;
    if (cost >= least || walls.some((wall) => inside(p, q, wall) > 0.5) || inside(p, q, way.from) > 0.5 || inside(p, q, way.to) > 0.5) continue;
    cost += crowd(p, taken.from) + crowd(q, taken.to);
    for (const box of captions) cost += inside(p, q, box) * 1.6;
    if (cost >= least) continue;
    for (const line of others) if (crossing(p, q, line.a, line.b) !== null) cost += COST.cross;
    if (cost < least) { least = cost; best = [p, q]; }
  }
  if (best) return best;
  const path = roundCorners(from, to, way, scene) ?? [from, to];
  return tidy([leave(path[0], path[1], start), ...path.slice(1, -1), leave(path[path.length - 1], path[path.length - 2], end)]);
}

/** A line through the corners a hand gave it, or null when its cards now cover them all. */
function through(way: Way, given = way.corners ?? []): Point[] | null {
  const covered = (p: Point, box: Rect) => overlaps(around(p, 1, 1), grow(box, TIP + 3)), corners = [...given];
  while (corners.length && covered(corners[0], way.from)) corners.shift();
  while (corners.length && covered(corners[corners.length - 1], way.to)) corners.pop();
  if (!corners.length) return null;
  /** Where the line meets a card on its way from `next`; an elbow line turns once more to meet it square. */
  const meet = (box: Rect, next: Point, after: Point): Point[] => {
    const edge = grow(box, TIP), centre = middleOf(box);
    if (way.straight) return [leave(centre, next, edge)];
    const beside: Point = { x: next.x < centre.x ? edge.left : edge.right, y: centre.y }, above: Point = { x: centre.x, y: next.y < centre.y ? edge.top : edge.bottom };
    if (next.y > box.top + 6 && next.y < box.bottom - 6) return [{ x: beside.x, y: next.y }];
    if (next.x > box.left + 6 && next.x < box.right - 6) return [{ x: next.x, y: above.y }];
    return Math.abs(after.y - next.y) < Math.abs(after.x - next.x) ? [above, { x: centre.x, y: next.y }] : [beside, { x: next.x, y: centre.y }];
  };
  const points = [...meet(way.from, corners[0], corners[1] ?? middleOf(way.to)), ...corners, ...meet(way.to, corners[corners.length - 1], corners[corners.length - 2] ?? middleOf(way.from)).reverse()];
  if (way.straight) return tidy(points);
  // An elbow line has only level and upright stretches: between two corners that are not in line it turns once more.
  const square = [points[0]];
  for (const point of points.slice(1)) {
    const last = square[square.length - 1], before = square[square.length - 2];
    if (Math.abs(last.x - point.x) > 0.5 && Math.abs(last.y - point.y) > 0.5) square.push(before && Math.abs(before.x - last.x) < 0.5 ? { x: last.x, y: point.y } : { x: point.x, y: last.y });
    square.push(point);
  }
  // A stretch that turns straight back on itself, or has no length, leads nowhere: its far end is dropped.
  for (let index = 1; index < square.length - 1; index++) {
    const p = square[index - 1], q = square[index], r = square[index + 1], turn = (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x), onward = (q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y);
    if (Math.abs(turn) < 0.01 && onward <= 0) { square.splice(index, 1); index = Math.max(0, index - 2); }
  }
  return tidy(square);
}
/** A line that was bent in an earlier version. One that would run over its own cards now is left to the app again. */
function throughBend(way: Way): Point[] | null {
  const points = way.straight ? null : through(way, way.bend ?? []);
  return points && !segmentsOf(points).some(({ a, b }) => inside(a, b, way.from) > 1 || inside(a, b, way.to) > 1) ? points : null;
}

/** A part of a line to take hold of: a stretch between two corners, or a corner of a line that is not made of elbows. */
export type Grip = { at: Point; /** The number of the stretch, or of the corner. */ index: number; corner: boolean; /** Whether the stretch runs up and down, so that it moves sideways. */ upright: boolean };

/** Where a line can be taken hold of, clear of its caption and of the cross on it. */
export function gripsOf(route: Route): Grip[] {
  const grips: Grip[] = [], STEPS = 60;
  const taken = [...(route.caption.width ? [grow(around(route.label, route.caption.width, route.caption.height), 8)] : []), ...(route.struck ? [around(route.struck, 24, 24)] : [])];
  route.segments.forEach(({ a, b }, index) => {
    const at = (step: number): Point => ({ x: a.x + ((b.x - a.x) * step) / STEPS, y: a.y + ((b.y - a.y) * step) / STEPS });
    // The middle of the longest part of the stretch that nothing covers.
    let from = 0, best = [0, 0];
    for (let step = 0; step <= STEPS; step++) {
      if (taken.some((box) => overlaps(box, around(at(step), 0.1, 0.1)))) from = step + 1;
      else if (step - from > best[1] - best[0]) best = [from, step];
    }
    if (((best[1] - best[0]) / STEPS) * distance(a, b) >= 26) grips.push({ at: at((best[0] + best[1]) / 2), index, corner: false, upright: Math.abs(b.y - a.y) > Math.abs(b.x - a.x) });
  });
  if (route.shape === "straight") route.points.slice(1, -1).forEach((at, index) => grips.push({ at, index, corner: true, upright: false }));
  return grips;
}

/** The corners of a line once `grip` is dragged to `to`. An empty list leaves the line to the app. */
export function bent(route: Route, grip: Pick<Grip, "index" | "corner">, to: Point): Point[] {
  const corners = route.points.slice(1, -1), { index } = grip, last = route.segments.length - 1;
  if (route.shape === "straight") {
    if (grip.corner) corners[index] = to;
    else corners.splice(index, 0, to);
    // A corner put back in line with its neighbours is no corner any more. The ends turn with it, so a card counts by its middle.
    const whole = [middleOf(route.ends[0]), ...corners, middleOf(route.ends[1])];
    if (distance(nearest(to, whole[index], whole[index + 2]), to) < 9) corners.splice(index, 1);
  } else {
    const { a, b } = route.segments[index], upright = a.x === b.x, along = upright ? "x" : "y", across = upright ? "y" : "x";
    // Close to the next stretch that runs the same way, the two become one.
    const level = [route.segments[index - 2], route.segments[index + 2]].find((line) => line && Math.abs(line.a[along] - to[along]) < 8);
    if (level) to = { ...to, [along]: level.a[along] };
    // On the rim of its card a stretch would lose the corner that holds it there: it goes just inside, or clear of the card.
    for (const [box, meets] of [[route.ends[0], !index], [route.ends[1], index === last]] as const) if (meets) for (const [rim, out] of [[upright ? box.left : box.top, -1], [upright ? box.right : box.bottom, 1]]) {
      const over = (to[along] - rim) * out;
      if (over > -7 && over < STUB) to = { ...to, [along]: over < 6 ? rim - out * 7 : rim + out * STUB };
    }
    /** What the stretch needs at a card: nothing when it still meets the card's side, else a turn into the next side. */
    const turn = (box: Rect): Point[] => {
      const low = upright ? box.left : box.top, high = upright ? box.right : box.bottom, centre = middleOf(box);
      return to[along] > low + 6 && to[along] < high - 6 ? [] : [{ ...centre, [along]: to[along] }];
    };
    const start = index ? [{ ...a, [along]: to[along] }] : turn(route.ends[0]), end = index < last ? [{ ...b, [along]: to[along] }] : turn(route.ends[1]);
    const held = [...start, ...end];
    // A line of one stretch needs a point to hold it where it was put.
    if (!held.length) held.push({ ...a, [along]: to[along], [across]: (a[across] + b[across]) / 2 });
    corners.splice(Math.max(0, index - 1), (index ? 1 : 0) + (index < last ? 1 : 0), ...held);
  }
  const rounded = corners.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  return rounded.length > LINE_CORNERS ? route.points.slice(1, -1).slice(0, LINE_CORNERS) : rounded;
}

/**
 * A place for every caption: on its line where there is room to see the line on both sides, else beside it, clear of
 * cards, headings, other captions and arrowheads, and over as few other lines as can be.
 */
function placeCaptions(ways: Way[], lines: Map<string, Point[]>, solid: Rect[]) {
  const placed = new Map<string, { label: Point; anchor: Point | null }>(), boxes = new Map<string, Rect>();
  const segments = new Map(ways.map((way) => [way.id, segmentsOf(lines.get(way.id)!)]));
  type Spot = { at: Point; box: Rect; foot: Point; cost: number };
  const spots = new Map<string, Spot[]>();
  const HIDDEN = 100000;
  for (const way of ways) {
    const { width, height } = way.caption;
    if (!width) continue;
    const own = segments.get(way.id)!, total = own.reduce((sum, line) => sum + distance(line.a, line.b), 0), list: Spot[] = [];
    const pin = way.pinned, pinned = pin.x !== undefined && pin.y !== undefined, corners = own.slice(1).map((line) => line.a);
    // Everything a caption of this line can touch lies round the line, unless a hand holds it to a row or a column.
    const ends = lines.get(way.id)!, held = pin.x !== undefined || pin.y !== undefined;
    const reach = grow({ left: Math.min(...ends.map((p) => p.x)), right: Math.max(...ends.map((p) => p.x)), top: Math.min(...ends.map((p) => p.y)), bottom: Math.max(...ends.map((p) => p.y)) }, held ? Infinity : 3 * (width + height) + 40);
    const walls = solid.filter((wall) => overlaps(wall, reach));
    const passing = [...segments].filter(([id]) => id !== way.id).flatMap(([, all]) => all)
      .map(({ a, b }) => ({ a, b, box: { left: Math.min(a.x, b.x) - 0.5, right: Math.max(a.x, b.x) + 0.5, top: Math.min(a.y, b.y) - 0.5, bottom: Math.max(a.y, b.y) + 0.5 } })).filter((line) => overlaps(line.box, reach));
    // The arrowhead shows, and before it the cross on a line that says something did not happen.
    const headRoom = way.edges.every((edge) => edge.polarity === "denied") ? 48 : 26;
    let run = 0;
    const consider = (x: number, y: number, along: number, line: Segment, beside: number, aside = 0) => {
      const at = { x: pin.x ?? x, y: pin.y ?? y }, box = around(at, width, height), foot = nearest(at, line.a, line.b);
      let cost = Math.abs(along - total * 0.5) * 0.09 + aside + beside + (beside ? distance(at, foot) * 0.5 : 0);
      if (!pinned) {
        const room = grow(box, 5), near = grow(box, 10);
        for (const wall of walls) if (overlaps(room, wall)) cost += HIDDEN;
        if (cost < HIDDEN) {
          // Off the lines of others, and not so close beside one that it seems to belong to it.
          for (const other of passing) if (overlaps(other.box, near)) {
            const hidden = inside(other.a, other.b, box);
            // The longer the piece of the other line that it hides, the less there is left to follow.
            if (hidden > 0) cost += 170 + 6 * Math.max(0, hidden - 20);
            else if (inside(other.a, other.b, near) > 0) cost += 40;
          }
          // The thin line from a caption beside its line shows whole.
          if (beside) for (const wall of walls) if (inside(at, foot, wall) > 2) cost += 600;
          // Its own line shows on both sides of it, the arrowhead most of all.
          const first = own[0], last = own[own.length - 1];
          const head = { x: last.b.x - ((last.b.x - last.a.x) / (distance(last.a, last.b) || 1)) * headRoom, y: last.b.y - ((last.b.y - last.a.y) / (distance(last.a, last.b) || 1)) * headRoom };
          if (inside(head, last.b, room) > 0) cost += 700;
          if (inside(first.a, { x: first.a.x + ((first.b.x - first.a.x) / (distance(first.a, first.b) || 1)) * 14, y: first.a.y + ((first.b.y - first.a.y) / (distance(first.a, first.b) || 1)) * 14 }, room) > 0) cost += 160;
          const covered = own.reduce((sum, one) => sum + inside(one.a, one.b, box), 0);
          if (covered > total * 0.72 && total - covered < 80) cost += 90;
          // A caption on a corner hides where its line turns.
          if (corners.some((corner) => overlaps(box, around(corner, 24, 24)))) cost += 70;
        }
      }
      list.push({ at, box, foot, cost });
    };
    for (const line of own) {
      const length = distance(line.a, line.b), level = Math.abs(line.b.x - line.a.x) >= Math.abs(line.b.y - line.a.y), count = 2 * Math.max(1, Math.round(length / 44));
      const slope = length ? Math.abs(level ? (line.b.y - line.a.y) / (line.b.x - line.a.x) : (line.b.x - line.a.x) / (line.b.y - line.a.y)) : 0;
      const off = level ? height / 2 + slope * (width / 2) + 7 : width / 2 + slope * (height / 2) + 7;
      /** Off a slanted line the other way: level with it instead of above or below. */
      const aslant = slope > 0.2 ? (level ? width / 2 + height / 2 / slope + 7 : height / 2 + width / 2 / slope + 7) : 0;
      for (let step = 0; step <= count; step++) {
        const t = step / count, x = line.a.x + (line.b.x - line.a.x) * t, y = line.a.y + (line.b.y - line.a.y) * t, along = run + length * t;
        consider(x, y, along, line, 0);
        // Still on its line, but not in the middle of the caption: room for the captions of the lines beside it.
        for (const side of [-1, 1]) for (const [share, price] of [[0.12, 3], [0.24, 6], [0.35, 9], [0.44, 12]]) consider(x + (level ? 0 : side * share * width), y + (level ? side * share * height : 0), along, line, 0, price);
        for (const side of [-1, 1]) for (const level2 of [1, 1.9]) consider(x + (level ? 0 : side * off * level2), y + (level ? side * off * level2 : 0), along, line, 26 * level2);
        if (aslant) for (const side of [-1, 1]) for (const level2 of [1, 1.35, 1.9]) consider(x + (level ? side * aslant * level2 : 0), y + (level ? 0 : side * aslant * level2), along, line, 26 * level2);
      }
      run += length;
    }
    spots.set(way.id, list.sort((p, q) => p.cost - q.cost));
  }
  const chosen = new Map<string, { spot: Spot; cost: number }>();
  const settle = (id: string) => {
    let spot: Spot | undefined, cost = Infinity;
    for (const one of spots.get(id)!) {
      if (one.cost >= cost) break;
      const room = grow(one.box, 5), near = grow(one.box, STACK - 1);
      let total = one.cost;
      for (const [other, taken] of boxes) if (other !== id) {
        if (overlaps(room, taken)) total += HIDDEN;
        else {
          if (overlaps(near, taken)) total += 25;
          if (inside(one.at, one.foot, taken) > 2) total += 300;
        }
      }
      if (total < cost) { cost = total; spot = one; }
    }
    boxes.set(id, spot!.box);
    chosen.set(id, { spot: spot!, cost });
    return cost;
  };
  // Captions with the fewest free places choose first; then each looks again now that the others are set.
  const pinned = new Set(ways.filter((way) => way.pinned.x !== undefined || way.pinned.y !== undefined).map((way) => way.id));
  const free = new Map([...spots].map(([id, list]) => [id, list.filter((spot) => spot.cost < 150).length]));
  const order = ways.filter((way) => spots.has(way.id)).sort((p, q) => Number(pinned.has(q.id)) - Number(pinned.has(p.id)) || free.get(p.id)! - free.get(q.id)!);
  for (let round = 0; round < 3; round++) for (const way of order) settle(way.id);
  // One that got a poor place may take a better one when the captions in its way have others nearly as good.
  for (let round = 0; round < 3; round++) {
    let moved = false;
    for (const { id } of [...order].sort((p, q) => chosen.get(q.id)!.cost - chosen.get(p.id)!.cost)) {
      if (chosen.get(id)!.cost < 12) break;
      for (const spot of spots.get(id)!.slice(0, 90)) {
        const now = chosen.get(id)!;
        if (spot.cost >= now.cost - 1) break;
        const room = grow(spot.box, 5), inWay = [...boxes].filter(([other, box]) => other !== id && overlaps(room, box)).map(([other]) => other);
        if (!inWay.length || inWay.length > 3 || inWay.some((other) => pinned.has(other))) continue;
        const before = inWay.map((other) => [other, chosen.get(other)!] as const), was = before.reduce((sum, [, one]) => sum + one.cost, now.cost);
        boxes.set(id, spot.box); chosen.set(id, { spot, cost: spot.cost });
        for (const other of inWay) boxes.delete(other);
        if (inWay.reduce((sum, other) => sum + settle(other), spot.cost) < was - 1) { moved = true; break; }
        boxes.set(id, now.spot.box); chosen.set(id, now);
        for (const [other, one] of before) { boxes.set(other, one.spot.box); chosen.set(other, one); }
      }
    }
    if (!moved) break;
  }
  for (const way of order) {
    let { spot: { at, foot }, cost } = chosen.get(way.id)!;
    if (cost >= HIDDEN && !pinned.has(way.id)) {
      // No place near the line is free: the nearest free one along a row or a column.
      const taken = [...solid, ...[...boxes].filter(([id]) => id !== way.id).map(([, box]) => box)], own = segments.get(way.id)!;
      const footOf = (from: Point) => own.map((line) => nearest(from, line.a, line.b)).sort((p, q) => distance(p, from) - distance(q, from))[0];
      at = nearestGap(foot, way.caption, taken);
      foot = footOf(at);
      // Or one a little farther off, if its thin line would run under something from there.
      const price = (from: Point, to: Point) => distance(from, to) - inside(from, to, around(from, way.caption.width, way.caption.height)) + (taken.some((box) => inside(from, to, box) > 2) ? 160 : 0);
      let least = price(at, foot);
      for (const line of own) for (const t of [0.15, 0.3, 0.5, 0.7, 0.85]) for (let turn = 0; turn < 16; turn++) for (let out = 40; out <= 260; out += 20) {
        const spot = { x: line.a.x + (line.b.x - line.a.x) * t + Math.cos((turn * Math.PI) / 8) * out, y: line.a.y + (line.b.y - line.a.y) * t + Math.sin((turn * Math.PI) / 8) * out };
        const box = around(spot, way.caption.width + 10, way.caption.height + 10);
        if (taken.some((wall) => overlaps(box, wall))) continue;
        const to = footOf(spot), cost = price(spot, to);
        if (cost < least - 1) { least = cost; at = spot; foot = to; }
        break;
      }
      boxes.set(way.id, around(at, way.caption.width, way.caption.height));
    }
    const box = boxes.get(way.id)!, touches = segments.get(way.id)!.some((line) => inside(line.a, line.b, grow(box, 9)) > 0);
    placed.set(way.id, { label: at, anchor: touches ? null : foot });
  }
  return { placed, boxes };
}
function nearestGap(from: Point, size: { width: number; height: number }, taken: Rect[]): Point {
  const halfX = size.width / 2 + 6, halfY = size.height / 2 + 6;
  let best = from, least = Infinity;
  for (const axis of ["x", "y"] as const) for (const sign of [-1, 1]) {
    const walls = taken.filter((box) => axis === "x" ? from.y > box.top - halfY && from.y < box.bottom + halfY : from.x > box.left - halfX && from.x < box.right + halfX)
      .map((box) => axis === "x" ? [box.left - halfX, box.right + halfX] : [box.top - halfY, box.bottom + halfY]).sort((a, b) => sign > 0 ? a[0] - b[0] : b[1] - a[1]);
    let at = from[axis];
    for (const [low, high] of walls) if (at > low && at < high) at = sign > 0 ? high : low;
    if (Math.abs(at - from[axis]) < least) { least = Math.abs(at - from[axis]); best = axis === "x" ? { x: at, y: from.y } : { x: from.x, y: at }; }
  }
  return best;
}

const fixed = (value: number) => Math.round(value * 100) / 100;
/** Half the break a line leaves for another that crosses over it, and what it leaves on both sides of a caption. */
const BREAK = 7, OPEN = 4;
/** The points a rounded corner is drawn through. */
const BENDS = 8;
/** The line with its corners rounded and its end inside the arrowhead: as an SVG path, and as the points it runs through. */
function drawn(points: Point[], radius: number, back: number) {
  const at = (p: Point) => fixed(p.x) + " " + fixed(p.y), lines = segmentsOf(points), lengths = lines.map((line) => distance(line.a, line.b));
  const point = (index: number, along: number): Point => {
    const { a, b } = lines[index], t = lengths[index] ? along / lengths[index] : 0;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  // The last corner leaves the arrowhead a straight run to point along.
  const room = (index: number) => back && index === lengths.length - 1 ? Math.max(3, Math.min(lengths[index] - HEAD, lengths[index] / 2)) : (lengths[index] ?? 0) / 2;
  const turn = (index: number) => Math.min(radius, room(index), room(index + 1)), through = [points[0]];
  let path = "M" + at(points[0]);
  lines.forEach((line, index) => {
    const last = index === lines.length - 1, to = point(index, lengths[index] - (last ? Math.min(back, lengths[index] / 2) : turn(index)));
    path += "L" + at(to);
    through.push(to);
    if (last) return;
    const onward = point(index + 1, turn(index));
    path += "Q" + at(line.b) + " " + at(onward);
    for (let step = 1; step <= BENDS; step++) {
      const t = step / BENDS, blend = (from: number, corner: number, next: number) => (1 - t) ** 2 * from + 2 * t * (1 - t) * corner + t ** 2 * next;
      through.push({ x: blend(to.x, line.b.x, onward.x), y: blend(to.y, line.b.y, onward.y) });
    }
  });
  return { path, through };
}
/** What shows of a line: it breaks where another crosses over it, and before and after every caption it runs under. */
function piecesOf(through: Point[], crossings: Point[], captions: Rect[]): Piece[] {
  const lines = segmentsOf(through), starts = [0];
  for (const { a, b } of lines) starts.push(starts[starts.length - 1] + distance(a, b));
  const total = starts[starts.length - 1], gaps: Array<[number, number]> = [];
  for (const cross of crossings) {
    let best = 0, least = Infinity;
    lines.forEach(({ a, b }, index) => {
      const p = nearest(cross, a, b), off = distance(p, cross);
      if (off < least) { least = off; best = starts[index] + distance(a, p); }
    });
    gaps.push([best - BREAK, best + BREAK]);
  }
  for (const box of captions.map((caption) => grow(caption, OPEN))) lines.forEach(({ a, b }, index) => {
    const hidden = within(a, b, box), length = starts[index + 1] - starts[index];
    if (hidden) gaps.push([starts[index] + hidden[0] * length, starts[index] + hidden[1] * length]);
  });
  const pieces: Piece[] = [];
  const show = (from: number, to: number) => {
    const head = to > total - 0.5;
    // A crumb between two breaks is left out, but never what the arrowhead stands on.
    if (to - from < (head ? 0.5 : 3)) return;
    const at = (along: number) => {
      const index = Math.min(lines.length - 1, Math.max(0, starts.findIndex((start) => start >= along) - 1)), { a, b } = lines[index], t = (along - starts[index]) / (starts[index + 1] - starts[index] || 1);
      return fixed(a.x + (b.x - a.x) * t) + " " + fixed(a.y + (b.y - a.y) * t);
    };
    const corners = through.filter((_, index) => starts[index] > from + 0.01 && starts[index] < to - 0.01);
    pieces.push({ path: "M" + at(from) + corners.map((p) => "L" + fixed(p.x) + " " + fixed(p.y)).join("") + "L" + at(to), length: to - from, head });
  };
  let open = 0;
  for (const [low, high] of gaps.sort((p, q) => p[0] - q[0])) {
    if (low > open) show(open, Math.min(low, total));
    open = Math.max(open, high);
  }
  if (open < total) show(open, total);
  return pieces;
}
/**
 * How long a dashed stretch counts for its dashes: a whole number of them, so that it starts and ends with a full one and
 * none crumbles at a caption or an arrowhead.
 */
export const dashedLength = (length: number) => Math.max(0, Math.round((length - DASH) / (DASH + DASH_GAP))) * (DASH + DASH_GAP) + DASH;
export const DASHES = `${DASH} ${DASH_GAP}`;

/** A place for the strike on a line that says something did not happen: near its head, clear of its caption. */
function strikeAt(points: Point[], caption: Rect | undefined): Point | null {
  const lines = segmentsOf(points), total = lines.reduce((sum, line) => sum + distance(line.a, line.b), 0);
  for (const back of [34, 30, 26, 44, 56, 70, total - 14, total - 20, total - 30, total / 2]) {
    let along = total - back;
    if (along < 9 || back < 22) continue;
    const line = lines.find((one) => { const length = distance(one.a, one.b); if (along <= length) return true; along -= length; return false; });
    if (!line) continue;
    const t = along / (distance(line.a, line.b) || 1), at = { x: line.a.x + (line.b.x - line.a.x) * t, y: line.a.y + (line.b.y - line.a.y) * t };
    if (!caption || !overlaps(grow(caption, 8), around(at, 1, 1))) return at;
  }
  return null;
}

/** Everything that the lines of a board go by: as long as it stays the same, so do they. A title, a photo or the colour of a card is not among it. */
export const routesFrom = (nodes: BoardNode[], edges: BoardEdge[], document: DiagramDocument) => JSON.stringify([
  nodes.map(({ id, x, y, kind, label, subtitle, spare, role }) => [id, x, y, kind, label, subtitle, spare, role === "me"]),
  edges, edges.map((edge) => document.edges[edge.id]), document.groups.map(({ x, y, width, height, label }) => [x, y, width, height, label]),
]);

/** The route of every line of the board, in the order they are drawn. One round is enough while a card is being dragged. */
export function boardRoutes(nodes: BoardNode[], edges: BoardEdge[], document: DiagramDocument, rounds = 3): Route[] {
  const ways = waysOf(nodes, edges, document);
  const boxes = new Map<BoardNode, Rect>();
  for (const way of ways) { boxes.set(way.a, way.from); boxes.set(way.b, way.to); }
  const cards = nodes.map((node) => boxes.get(node) ?? cardBox(node));
  // Of the heading of a frame only its words are in the way: a line may pass beside them.
  const headings = document.groups.map((group): Rect => ({ left: group.x, top: group.y, right: Math.min(group.x + group.width, group.x + 58 + textWidth(group.label, 19, 700)), bottom: group.y + 48 }));
  const scene: Scene = { cards, solid: [...cards, ...headings], lines: new Map(), captions: new Map() };
  for (const way of ways) if (way.pinned.x !== undefined && way.pinned.y !== undefined && way.caption.width) {
    scene.captions.set(way.id, around({ x: way.pinned.x, y: way.pinned.y }, way.caption.width, way.caption.height));
  }
  const lines = new Map<string, Point[]>();
  const endsAt = (card: string, but: Way) => ways.flatMap((way) => {
    const line = way === but ? undefined : lines.get(way.id);
    return !line ? [] : [...(way.a.id === card ? [line[0]] : []), ...(way.b.id === card ? [line[line.length - 1]] : [])];
  });
  // The lines drawn by hand stay where they are; of the others, short ones have the least choice, so they go first.
  const order = [...ways].sort((p, q) => Number(!!(q.corners ?? q.bend)) - Number(!!(p.corners ?? p.bend)) || Number(q.straight) - Number(p.straight) || distance(middleOf(p.from), middleOf(p.to)) - distance(middleOf(q.from), middleOf(q.to)));
  let captions = placeCaptions([], lines, scene.solid);
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    const before = new Map(lines);
    const draw = (way: Way, points: Point[]) => {
      const old = before.get(way.id);
      if (!old || old.length !== points.length || old.some((p, index) => distance(p, points[index]) > 0.01)) moved = true;
      lines.set(way.id, points);
      scene.lines.set(way.id, segmentsOf(points));
    };
    for (const way of order) {
      const taken = { from: endsAt(way.a.id, way), to: endsAt(way.b.id, way) };
      draw(way, through(way) ?? throughBend(way) ?? (way.straight ? null : elbow(way, scene, taken)) ?? straight(way, scene, taken));
    }
    if (!moved) break;
    captions = placeCaptions(ways, lines, scene.solid);
    scene.captions = captions.boxes;
  }

  // Where two lines cross, the dashed one passes under the solid one, and of two alike the earlier one.
  const crossed = new Map(ways.map((way): [string, Point[]] => [way.id, []]));
  const solidLine = (way: Way) => !way.edges.every((edge) => edge.dashed);
  ways.forEach((under, index) => ways.slice(index + 1).forEach((over) => {
    const [below, above] = solidLine(under) && !solidLine(over) ? [over, under] : [under, over];
    for (const line of segmentsOf(lines.get(below.id)!)) for (const other of segmentsOf(lines.get(above.id)!)) {
      const t = crossing(line.a, line.b, other.a, other.b);
      if (t !== null) crossed.get(below.id)!.push({ x: line.a.x + (line.b.x - line.a.x) * t, y: line.a.y + (line.b.y - line.a.y) * t });
    }
  }));
  return ways.map((way): Route => {
    const points = lines.get(way.id)!, segments = segmentsOf(points), directed = way.edges[0].directed;
    const caption = captions.boxes.get(way.id), { label, anchor } = captions.placed.get(way.id) ?? { label: middleOf(around(points[0], 0, 0)), anchor: null };
    const longest = segments.reduce((best, line) => (distance(line.a, line.b) > distance(best.a, best.b) ? line : best));
    const every = (test: (edge: BoardEdge) => boolean) => way.edges.every(test);
    const { path, through } = drawn(points, way.straight ? 46 : 14, directed ? ARROW_BACK : 0);
    const struck = every((edge) => edge.polarity === "denied") ? strikeAt([...through, points[points.length - 1]], caption) : null;
    return {
      id: way.id, edges: way.edges, points, segments, ends: [way.from, way.to], shape: way.straight ? "straight" : "elbow", caption: way.caption, label: caption ? label : { x: (longest.a.x + longest.b.x) / 2, y: (longest.a.y + longest.b.y) / 2 }, anchor,
      path, pieces: piecesOf(through, crossed.get(way.id)!, [...captions.boxes.values()]),
      // A line that carries more than one kind of tie takes none of their colours; its caption shows them.
      color: every((edge) => edge.color === way.edges[0].color) ? way.edges[0].color : MIXED,
      directed, dashed: every((edge) => edge.dashed), open: every((edge) => edge.polarity === "uncertain"), struck,
    };
  });
}

/** What the caption of a line takes up. */
export const captionBox = ({ label, caption }: Route): Rect => around(label, caption.width, caption.height);
/** The paper a drawing needs: its cards, frames, lines and captions with a margin round them. */
export function drawingBounds(nodes: BoardNode[], groups: DiagramDocument["groups"], routes: Route[]) {
  const boxes: Rect[] = [
    ...nodes.map(cardBox), ...groups.map((group) => ({ left: group.x, top: group.y, right: group.x + group.width, bottom: group.y + group.height })),
    ...routes.flatMap((route) => [captionBox(route), ...route.points.map((point) => around(point, 18, 18))]),
  ];
  if (!boxes.length) return { x: 0, y: 0, width: 1100, height: 720 };
  const x = Math.min(...boxes.map((box) => box.left)) - 30, y = Math.min(...boxes.map((box) => box.top)) - 30;
  return { x, y, width: Math.max(...boxes.map((box) => box.right)) - x + 30, height: Math.max(...boxes.map((box) => box.bottom)) - y + 30 };
}
