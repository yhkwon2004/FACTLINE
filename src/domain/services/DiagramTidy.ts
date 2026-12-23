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

/** Puts the chosen cards at even distances between the two outermost, further out where they would lie on each other. */
export function evenly(nodes: BoardNode[], chosen: ReadonlySet<string>, axis: "x" | "y"): { at: Map<string, Point>; apart: boolean } {
  const cards = nodes.filter((node) => chosen.has(node.id)).sort((a, b) => a[axis] - b[axis]), [low, high] = axis === "y" ? (["top", "bottom"] as const) : (["left", "right"] as const);
  if (cards.length < 2) return { at: new Map(), apart: false };
  const first = cards[0][axis], last = cards[cards.length - 1][axis], boxes = cards.map(cardBox);
  const drawn = (gap: number) => cards.map((card, i) => ({ ...card, [axis]: Math.round((first + last) / 2 + gap * (i - (cards.length - 1) / 2)) }));
  const wide = (last - first) / (cards.length - 1), least = Math.max(...boxes.map((box) => box[high] - box[low])) + APART;
  const placed = drawn(wide).map(cardBox), apart = placed.some((box, i) => placed.some((other, k) => k > i && near(box, other, 0)));
  return { at: new Map(drawn(apart ? Math.max(wide, least) : wide).map((card) => [card.id, { x: card.x, y: card.y }])), apart };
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
