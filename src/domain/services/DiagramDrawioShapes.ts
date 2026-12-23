/**
 * What the shapes and lines of a draw.io drawing are on the relationship map: which shape is a card and which a frame,
 * who a card stands for, the map's colour nearest to one chosen there, and where a caption lies along its line.
 */
import { participantName, findMentions } from "../ai/mentions";
import { ORGANIZATION_SUFFIX } from "../ai/lexicon";
import { diagramColors, type DiagramColor } from "./DiagramDocument";
import { DRAWIO_FACTS, DRAWIO_LEGEND, DRAWIO_TITLE, drawioElement } from "./DiagramDrawio";
import type { DrawioBox, DrawioCell, DrawioPage } from "./DiagramDrawioRead";
import { boardPalette, frameLook, lineInk, type BoardNode, type Point } from "./DiagramLayout";
import type { Rect } from "./DiagramRouting";

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
export const middle = (box: DrawioBox): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
export const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
export const holds = (box: DrawioBox, p: Point) => p.x > box.x && p.x < box.x + box.width && p.y > box.y && p.y < box.y + box.height;

/** The colour of a style as numbers; the first when it names one for light and one for dark paper. */
function rgbOf(value: string): [number, number, number] | null {
  const hex = /#([0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(value)?.[1], parts = /rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(value);
  if (hex) return (hex.length === 3 ? [...hex].map((digit) => digit + digit) : hex.match(/../g)!).map((pair) => parseInt(pair, 16)) as [number, number, number];
  return parts ? [Number(parts[1]), Number(parts[2]), Number(parts[3])] : null;
}
/** The map's own colours, by how each of them is drawn; none for a card that has no colour. */
const OWN = new Map<string, DiagramColor | undefined>([
  ...diagramColors.flatMap((color) => [boardPalette[color].fill, boardPalette[color].stroke, lineInk[color], frameLook(color).fill, frameLook(color).rim].map((shade) => [shade, color] as const)),
  ...[boardPalette.plain.fill, boardPalette.plain.stroke, lineInk.plain, lineInk.mixed].map((shade) => [shade, undefined] as const),
]);
/** The colour of the map nearest to one chosen in draw.io; none for black, white and no colour at all. */
export function nearestColour(value: string): DiagramColor | undefined {
  if (OWN.has(value.toLowerCase())) return OWN.get(value.toLowerCase());
  const rgb = rgbOf(value);
  if (!rgb) return;
  const [r, g, b] = rgb, high = Math.max(r, g, b), low = Math.min(r, g, b), spread = high - low;
  if (high < 40 || low > 250) return;
  // How strong the colour is for its lightness: a pale tint counts as much as the ink it goes with.
  const strength = spread / (255 - Math.abs(high + low - 255));
  if (strength < 0.12) return "slate";
  const hue = ((high === r ? (g - b) / spread : high === g ? 2 + (b - r) / spread : 4 + (r - g) / spread) * 60 + 360) % 360;
  if (hue < 16 || hue >= 330) return "rose";
  if (hue < (high > 230 ? 37 : 28)) return "orange";
  if (hue < 70) return "amber";
  if (hue < 172) return "mint";
  if (hue < 200) return "teal";
  // The map's own grey is a bluish one.
  if (hue < 247) return strength < 0.3 && high < 200 ? "slate" : "blue";
  return "violet";
}

/** Who or what a new card stands for, as the reader of names takes its text to be the one who does something. */
export function kindOfCard(text: string): BoardNode["kind"] {
  const label = text.replace(/\s*[([].*$/, "").trim();
  if (!label || label.length > 16) return "note";
  if (/^(?:나|저|본인)$/.test(label)) return "person";
  if (/^(?:\(주\)|㈜|주식회사|사단법인|재단법인)/.test(text) || ORGANIZATION_SUFFIX.test(label)) return "organization";
  const last = label.charCodeAt(label.length - 1), closed = last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 > 0;
  const found = findMentions(`${label}${closed ? "이" : "가"} 저한테 말했어요.`).filter((one) => one.start < label.length && one.end >= label.length - 1).pop();
  return found && participantName(found.text, found.kind) ? found.kind : "note";
}

/** `whole` with the change made to it that turned `shown`, the part of it there was room for, into `edited`. */
export function carriedOver(shown: string, edited: string, whole: string) {
  const text = whole.replace(/[^\S\n]+/g, " ").trim(), kept = shown.slice(0, -1);
  return shown.endsWith("…") && edited.endsWith("…") && text.startsWith(kept) ? edited.slice(0, -1).trimEnd() + text.slice(kept.length) : edited;
}

/** What a new shape is on the map. */
export type Shape = "frame" | "card" | "part" | "glass";
/** Which shapes are cards, which hold others, and which only belong to one. `known` are those that are on the map already. */
export function shapesOf(page: DrawioPage, here: Map<string, DrawioCell>, known: Iterable<readonly [string, Shape]> = []) {
  const found = new Map<string, Shape>(known), under = new Map<string, DrawioCell[]>();
  for (const cell of page.cells) under.set(cell.parent, [...(under.get(cell.parent) ?? []), cell]);
  const shapeOf = (cell: DrawioCell, depth = 0): Shape => {
    const known = found.get(cell.id);
    if (known) return known;
    const own = drawioElement(cell.id)?.[1], parent = here.get(cell.parent), held = under.get(cell.id)?.some((one) => one.kind === "shape");
    const outer = parent && parent.kind !== "layer" && depth < 50 ? (parent.kind === "line" ? "part" : shapeOf(parent, depth + 1)) : undefined;
    const shape: Shape = own ? (own === "frame" ? "frame" : own === "card" ? "card" : "part")
      : cell.id === DRAWIO_TITLE || cell.id === DRAWIO_FACTS || cell.id === DRAWIO_LEGEND || outer === "card" || outer === "part" ? "part"
      : cell.style.has("group") || (held && !cell.rows.length && cell.style.get("fillColor") === "none" && cell.style.get("strokeColor") === "none") ? "glass"
      // A table or a class box is one thing with rows, not a frame round several.
      : !cell.style.has("childLayout") && (cell.style.has("swimlane") || (cell.style.get("container") === "1" && held)) ? "frame" : "card";
    found.set(cell.id, shape);
    return shape;
  };
  for (const cell of page.cells) if (cell.kind === "shape") shapeOf(cell);
  /** The frame a shape lies in. */
  const frameOf = (cell: DrawioCell): string | undefined => {
    for (let at = here.get(cell.parent), depth = 0; at && depth < 50; at = here.get(at.parent), depth++) if (found.get(at.id) === "frame") return at.id;
  };
  /** Everything written on the shapes that belong to one. */
  const partsOf = (cell: DrawioCell, depth = 0): DrawioCell[] => (depth > 8 ? [] : (under.get(cell.id) ?? []).filter((one) => one.kind === "shape").flatMap((one) => [one, ...partsOf(one, depth + 1)]));
  return { found, under, frameOf, partsOf };
}

/** Where a line of the file runs, from the outline of its first shape to that of its second. */
export function pathOf(line: DrawioCell, here: Map<string, DrawioCell>): Point[] {
  const end = (id: string | undefined, side: "exit" | "entry", loose: Point | undefined, next: Point | undefined): Point => {
    const shape = id === undefined ? undefined : here.get(id);
    if (!shape || shape.kind !== "shape") return loose ?? next ?? { x: 0, y: 0 };
    const { at } = shape, x = Number(line.style.get(side + "X")), y = Number(line.style.get(side + "Y"));
    if (line.style.has(side + "X") && line.style.has(side + "Y") && Number.isFinite(x) && Number.isFinite(y))
      return { x: at.x + at.width * x + (Number(line.style.get(side + "Dx")) || 0), y: at.y + at.height * y + (Number(line.style.get(side + "Dy")) || 0) };
    const centre = middle(at), toward = next ?? centre, dx = toward.x - centre.x, dy = toward.y - centre.y;
    const share = Math.min(1, ...[dx ? at.width / 2 / Math.abs(dx) : Infinity, dy ? at.height / 2 / Math.abs(dy) : Infinity]);
    return { x: centre.x + dx * share, y: centre.y + dy * share };
  };
  const far = (id: string | undefined, loose: Point | undefined) => (id !== undefined && here.get(id) ? middle(here.get(id)!.at) : loose), { points } = line;
  return [end(line.source, "exit", line.from, points[0] ?? far(line.target, line.to)), ...points, end(line.target, "entry", line.to, points[points.length - 1] ?? far(line.source, line.from))];
}
/** The middle of what rides on a line. */
export function ridingAt(rider: DrawioCell, path: Point[]): Point {
  const lengths = path.slice(1).map((p, index) => Math.hypot(p.x - path[index].x, p.y - path[index].y)), total = lengths.reduce((sum, length) => sum + length, 0);
  let rest = clamp((rider.box.x + 1) / 2, 0, 1) * total, index = 0;
  while (index < lengths.length - 1 && rest > lengths[index]) rest -= lengths[index++];
  const a = path[index], b = path[index + 1] ?? a, length = lengths[index] || 1, dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
  return { x: a.x + dx * rest + dy * rider.box.y + rider.offset.x + rider.box.width / 2, y: a.y + dy * rest - dx * rider.box.y + rider.offset.y + rider.box.height / 2 };
}

/** The nearest spot to `at` where a card `below` its origin tall lies clear of the others. */
export function clearOf(at: Point, below: number, taken: Rect[]): Point {
  const free = (p: Point) => !taken.some((box) => overlaps({ left: p.x - 108, right: p.x + 108, top: p.y - 84, bottom: p.y + below + 18 }, box));
  if (free(at)) return at;
  for (let ring = 20; ring <= 1600; ring += 20) for (let turn = 0; turn < 16; turn++) {
    const angle = (turn * Math.PI) / 8, p = { x: Math.round((at.x + Math.cos(angle) * ring) / 10) * 10, y: Math.round((at.y + Math.sin(angle) * ring) / 10) * 10 };
    if (free(p)) return p;
  }
  return at;
}
