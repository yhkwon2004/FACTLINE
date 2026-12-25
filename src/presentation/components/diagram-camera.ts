/** Where the paper of the relationship map stands in its window, and how large it is drawn. */
import type { Point } from "../../domain/services/DiagramLayout";
import type { Rect } from "../../domain/services/DiagramRouting";

export type Camera = { x: number; y: number; scale: number };
export type Size = { width: number; height: number };
type Box = { x: number; y: number; width: number; height: number };
/** How much of the window is taken at each edge, by a panel that lies over it or because the screen ends there. */
export type Edges = { top: number; right: number; bottom: number; left: number };
/** The room that something brought into sight keeps to the edges of the window. The zoom buttons stand at the bottom. */
export const EDGES: Edges = { top: 14, right: 14, bottom: 70, left: 14 };
/** The window of the map on a phone is about as wide as high: the parts of a first drawing go below each other there. */
export const PHONE_PAGE = 1;
const LARGEST = 2.5;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Where something on the paper lies in the window. */
export const onScreen = ({ left, right, top, bottom }: Rect, { x, y, scale }: Camera): Rect => ({ left: left * scale + x, right: right * scale + x, top: top * scale + y, bottom: bottom * scale + y });

function centred(box: Box, { width, height }: Size, edge: Edges): Camera {
  const wide = Math.max(40, width - edge.left - edge.right), high = Math.max(40, height - edge.top - edge.bottom);
  const scale = clamp(Math.min(wide / box.width, high / box.height), 0.005, 1.4);
  return { scale, x: edge.left + wide / 2 - (box.x + box.width / 2) * scale, y: edge.top + high / 2 - (box.y + box.height / 2) * scale };
}
const round = ({ width, height }: Size): Edges => { const edge = width < 500 || height < 320 ? 10 : 24; return { top: edge, right: edge, bottom: edge, left: edge }; };

const under = (at: Rect, button: Rect) => at.right > button.left - 4 && at.left < button.right + 4 && at.bottom > button.top - 4 && at.top < button.bottom + 4;
/** The whole of `box`, as large as the window has room for it. Where one of the `things` in it would lie under one of the `buttons` at the bottom of the window, it stands above them. */
export function fitted(box: Box, size: Size, things: Rect[] = [], buttons: Rect[] = []): Camera {
  const edge = round(size), whole = centred(box, size, edge), over = buttons.filter((button) => things.some((thing) => under(onScreen(thing, whole), button)));
  return over.length ? centred(box, size, { ...edge, bottom: Math.max(edge.bottom, size.height - Math.min(...over.map((button) => button.top)) + 8) }) : whole;
}
/** Whether all of `box` can be seen as it is: within the window less what is taken of it, and not under one of the `buttons`. */
export function isClear(camera: Camera, box: Rect, { width, height }: Size, taken: Edges, buttons: Rect[] = []) {
  const at = onScreen(box, camera);
  return at.left >= taken.left && at.right <= width - taken.right && at.top >= taken.top && at.bottom <= height - taken.bottom && !buttons.some((button) => under(at, button));
}

/** Moves the paper just far enough to show `box` clear of what lies over the window. One that is larger than the room there stands in its middle. */
export function brought(camera: Camera, box: Rect, { width, height }: Size, edge: Edges = EDGES): Camera {
  const step = (low: number, high: number, start: number, end: number) => (high - low > end - start ? (start + end - low - high) / 2 : low < start ? start - low : high > end ? end - high : 0);
  const at = onScreen(box, camera), dx = step(at.left, at.right, edge.left, width - edge.right), dy = step(at.top, at.bottom, edge.top, height - edge.bottom);
  return dx || dy ? { ...camera, x: camera.x + dx, y: camera.y + dy } : camera;
}

/** Keeps some of the drawing in the window, however far the paper is pushed. */
export function held(camera: Camera, box: Box, { width, height }: Size): Camera {
  const keep = (at: number, start: number, length: number, room: number) => {
    const low = at + start * camera.scale, high = low + length * camera.scale, least = Math.min(140, length * camera.scale, room / 2);
    return high < least ? at + least - high : low > room - least ? at + room - least - low : at;
  };
  return { ...camera, x: keep(camera.x, box.x, box.width, width), y: keep(camera.y, box.y, box.height, height) };
}
/** Pushes the paper as far as `held` lets it. Null where it goes no further the way it is mostly pushed. */
export function pushed(camera: Camera, dx: number, dy: number, box: Box, size: Size): Camera | null {
  const next = held({ ...camera, x: camera.x + dx, y: camera.y + dy }, box, size), along = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
  return Math.abs(next[along] - camera[along]) < 0.5 ? null : next;
}

/** The smallest the map gets by hand: half of what shows all of it, and never more than a quarter of its own size. */
export const leastScale = (box: Box, size: Size) => Math.min(0.25, centred(box, size, round(size)).scale / 2);
/** Zooms round `anchor`, down to `least`. */
export function zoomed(camera: Camera, factor: number, anchor: Point, least: number): Camera {
  const scale = clamp(camera.scale * factor, Math.min(least, camera.scale), LARGEST);
  return { scale, x: anchor.x - ((anchor.x - camera.x) / camera.scale) * scale, y: anchor.y - ((anchor.y - camera.y) / camera.scale) * scale };
}

/** Whether the middle of something can be seen. */
export function sees(camera: Camera, box: Rect, { width, height }: Size) {
  const { left, right, top, bottom } = onScreen(box, camera), x = (left + right) / 2, y = (top + bottom) / 2;
  return x > 0 && x < width && y > 0 && y < height;
}
