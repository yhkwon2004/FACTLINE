/**
 * What a hand does to the cards of the relationship map: lining several up, spreading them evenly, putting them into a
 * frame or taking them out of it, and setting a new one down where there is room.
 */
import type { DiagramDocument } from "./DiagramDocument";
import type { BoardNode, Point } from "./DiagramLayout";
import { captionBox, cardBox, inside, type Rect, type Route } from "./DiagramRouting";
import { isSourceFrame } from "./StructureLayout";

/** Cards nearer than this look as if they touched; one that is moved out of the way of another keeps `APART` from it. */
const TOUCH = 12, APART = 40;
const up = (value: number) => Math.ceil(value / 20) * 20;
const near = (a: Rect, b: Rect, by: number) => a.left < b.right + by && b.left < a.right + by && a.top < b.bottom + by && b.top < a.bottom + by;

/**
 * Puts the chosen cards on one line through the middle of where they are: below each other for `x`, beside each other
 * for `y`. One that would lie on another card there is moved on along the line; `apart` says whether any was.
 */
export function aligned(nodes: BoardNode[], chosen: ReadonlySet<string>, axis: "x" | "y"): { at: Map<string, Point>; apart: boolean } {
  const along = axis === "x" ? "y" : "x", [low, high] = along === "y" ? (["top", "bottom"] as const) : (["left", "right"] as const);
  const cards = nodes.filter((node) => chosen.has(node.id)).sort((a, b) => a[along] - b[along]), standing = nodes.filter((node) => !chosen.has(node.id)).map(cardBox);
  const line = Math.round(cards.reduce((sum, card) => sum + card[axis], 0) / Math.max(1, cards.length) / 20) * 20, at = new Map<string, Point>();
  let apart = false;
  for (const card of cards) {
    let place = { ...card, [axis]: line }, box = cardBox(place);
    for (let hit = standing.find((other) => near(other, box, TOUCH)); hit; hit = standing.find((other) => near(other, box, TOUCH))) {
      place = { ...place, [along]: up(hit[high] + APART + place[along] - box[low]) };
      box = cardBox(place);
      apart = true;
    }
    standing.push(box);
    at.set(card.id, { x: place.x, y: place.y });
  }
  return { at, apart };
}

/**
 * Puts the chosen cards at even distances between the two outermost. Where they would lie on each other, or on a card
 * that was not chosen, they go further apart; `apart` says so.
 */
export function evenly(nodes: BoardNode[], chosen: ReadonlySet<string>, axis: "x" | "y"): { at: Map<string, Point>; apart: boolean } {
  const cards = nodes.filter((node) => chosen.has(node.id)).sort((a, b) => a[axis] - b[axis]), standing = nodes.filter((node) => !chosen.has(node.id)).map(cardBox);
  if (cards.length < 2) return { at: new Map(), apart: false };
  const first = cards[0][axis], last = cards[cards.length - 1][axis], [low, high] = axis === "y" ? (["top", "bottom"] as const) : (["left", "right"] as const);
  /** The cards `gap` apart. The first stays where it is when `hold` is 0, the last when it is 1, and half way the middle between the two. */
  const drawn = (gap: number, hold: number) => cards.map((card, i) => ({ ...card, [axis]: Math.round(first + (last - first) * hold + gap * (i - (cards.length - 1) * hold)) }));
  const crowded = (placed: BoardNode[]) => { const boxes = placed.map(cardBox); return boxes.some((box, i) => boxes.some((other, k) => k > i && near(box, other, 0))); };
  const clear = (placed: BoardNode[]) => !crowded(placed) && !placed.some((card) => standing.some((other) => near(cardBox(card), other, TOUCH)));
  const placed = (cards: BoardNode[], apart: boolean) => ({ at: new Map(cards.map((card) => [card.id, { x: card.x, y: card.y }])), apart });
  const wide = (last - first) / (cards.length - 1), plain = drawn(wide, 0.5);
  if (clear(plain)) return placed(plain, false);
  const least = crowded(plain) ? Math.max(wide, Math.max(...cards.map(cardBox).map((box) => box[high] - box[low])) + APART) : wide;
  for (let more = 0; more <= 1600; more += 20) for (const hold of [0.5, 0, 1]) {
    const further = drawn(least + more, hold);
    if (clear(further)) return placed(further, true);
  }
  return placed(drawn(least, 0.5), least > wide);
}

type Frame = DiagramDocument["groups"][number];
/** The frame that lies round the middle of a card; of frames inside each other the smallest. */
export function frameUnder(frames: Frame[], card: BoardNode): Frame | undefined {
  const box = cardBox(card), x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2;
  return frames.filter((frame) => x > frame.x && x < frame.x + frame.width && y > frame.y && y < frame.y + frame.height).sort((a, b) => a.width * a.height - b.width * b.height)[0];
}
/** Lets the cards in `put` belong to the frame they lie in now, and to none where they lie in none. `nodes` stand where they were put. */
export function settleInFrames(document: DiagramDocument, nodes: BoardNode[], put: ReadonlySet<string>) {
  for (const node of nodes) {
    if (!put.has(node.id)) continue;
    const patch = document.nodes[node.id], was = patch?.groupId ?? null, now = frameUnder(document.groups, node)?.id ?? null;
    if (now === was) continue;
    const next = document.nodes[node.id] = { x: node.x, y: node.y, ...patch, groupId: now }, left = document.groups.find((group) => group.id === was);
    // The app framed it for what a record says, and may do so again. Out of a frame of the user's own it stays out.
    if (!now && left && isSourceFrame(left)) delete (next as { groupId?: string | null }).groupId;
  }
}

/** What the heading of a frame takes of its top, and the room between a frame and the card at its edge. */
const HEADING = 56, EDGE = 16;
/**
 * Puts a card into the frame the user chose for it, or out of every frame when there is none: to the nearest place where
 * it lies on no other card. A frame without room for it grows. `nodes` are the cards of `document` as they stand.
 */
export function moveIntoFrame(document: DiagramDocument, nodes: BoardNode[], id: string, chosen: string | null) {
  const card = nodes.find((node) => node.id === id), frame = document.groups.find((group) => group.id === chosen);
  if (!card || (chosen && !frame)) return;
  const own = cardBox(card), size = { left: card.x - own.left, right: own.right - card.x, top: card.y - own.top, bottom: own.bottom - card.y }, others = nodes.filter((node) => node !== card).map(cardBox);
  const boxAt = (at: Point): Rect => ({ left: at.x - size.left, right: at.x + size.right, top: at.y - size.top, bottom: at.y + size.bottom });
  const settle = (at: Point) => { document.nodes[id] = { ...document.nodes[id], x: Math.round(at.x), y: Math.round(at.y), groupId: chosen }; };
  const free = (at: Point) => !others.some((other) => near(other, boxAt(at), 24)), belongs = (at: Point) => (frameUnder(document.groups, { ...card, ...at })?.id ?? null) === chosen;
  if (belongs(card)) { settle(card); return; }
  const nearest = (points: Point[]) => points.sort((a, b) => Math.hypot(a.x - card.x, a.y - card.y) - Math.hypot(b.x - card.x, b.y - card.y)).find((at) => free(at) && belongs(at));
  if (!frame) {
    // Out of the frames and clear of their edges.
    const walls = document.groups.map((group): Rect => ({ left: group.x, right: group.x + group.width, top: group.y, bottom: group.y + group.height }));
    const round = Array.from({ length: 101 * 101 }, (_, i) => ({ x: card.x + ((i % 101) - 50) * 40, y: card.y + (Math.floor(i / 101) - 50) * 40 })).filter((at) => !walls.some((wall) => near(wall, boxAt(at), 24)));
    settle(nearest(round) ?? { x: Math.max(...walls.map((wall) => wall.right), ...others.map((other) => other.right)) + 24 + size.left, y: card.y });
    return;
  }
  const from = { x: frame.x + EDGE + size.left, y: frame.y + HEADING + size.top }, to = { x: frame.x + frame.width - EDGE - size.right, y: frame.y + frame.height - EDGE - size.bottom };
  const inside: Point[] = [];
  for (let x = from.x; x <= to.x; x += 20) for (let y = from.y; y <= to.y; y += 20) inside.push({ x, y });
  const found = nearest(inside);
  if (found) { settle(found); return; }
  // No room: the frame grows to the side or downwards, wherever it takes in fewer cards that are not its own.
  const hold = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value)), strangers = nodes.filter((node) => node !== card && node.groupId !== chosen).map(cardBox);
  const grown = [[{ x: frame.x + frame.width + size.left + 8, y: hold(card.y, from.y, Math.max(from.y, to.y)) }, "x"], [{ x: hold(card.x, from.x, Math.max(from.x, to.x)), y: frame.y + frame.height + size.top + 8 }, "y"]] as const;
  const [best] = grown.map(([start, along]) => {
    const at: Point = { ...start };
    while (!free(at)) at[along] += 20;
    const box = boxAt(at), width = Math.max(frame.width, box.right + EDGE + 30 - frame.x), height = Math.max(frame.height, box.bottom + EDGE + 24 - frame.y), all: Rect = { left: frame.x, right: frame.x + width, top: frame.y, bottom: frame.y + height };
    return { at, width, height, taken: strangers.filter((other) => near(other, all, 0)).length };
  }).sort((a, b) => a.taken - b.taken || a.width * a.height - b.width * b.height);
  Object.assign(frame, { width: best.width, height: best.height });
  settle(best.at);
}

/** The place nearest to `at` where a new card lies neither on another card nor, if there is one near, across a line or its caption. */
export function freeSpot(at: Point, nodes: BoardNode[], routes: Route[] = []): Point {
  const cards = nodes.map(cardBox), captions = routes.filter((route) => route.caption.width).map(captionBox);
  const segments = routes.flatMap((route) => route.segments), taken = (point: Point, strict: boolean) => {
    const box: Rect = { left: point.x - 90, right: point.x + 90, top: point.y - 66, bottom: point.y + 52 };
    return cards.some((card) => near(card, box, 24)) || (strict && (captions.some((caption) => near(caption, box, 8)) || segments.some(({ a, b }) => inside(a, b, box) > 0)));
  };
  const steps = Array.from({ length: 21 * 21 }, (_, i) => ({ x: ((i % 21) - 10) * 40, y: (Math.floor(i / 21) - 10) * 40 })).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
  const place = (within: number, strict: boolean) => {
    const step = steps.find(({ x, y }) => Math.hypot(x, y) <= within && !taken({ x: at.x + x, y: at.y + y }, strict));
    return step && { x: at.x + step.x, y: at.y + step.y };
  };
  const right = Math.max(at.x, ...cards.map((card) => card.right + 130));
  return place(240, true) ?? place(Infinity, false) ?? { x: right, y: at.y };
}
