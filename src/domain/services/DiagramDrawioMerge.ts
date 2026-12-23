/**
 * Brings a relationship map that was edited in draw.io back into the app.
 *
 * The file says where everything stands: a card, a frame or a caption goes where it lies in the drawing. Whatever else
 * is taken over only where it was changed in draw.io, which the app's own note in the file tells (DiagramDrawio), so
 * what a case learnt after the file was saved stays. A line is the app's to draw again round the cards unless a hand
 * bent it. What rests on a record keeps its ends and its evidence: gone from the file, it is hidden and can be shown
 * again. New shapes and lines come in as elements drawn by hand.
 */
import { participantName, findMentions } from "../ai/mentions";
import { ORGANIZATION_SUFFIX } from "../ai/lexicon";
import { carryLines, diagramColors, diagramRoles, diagramSchema, LINE_CORNERS, type DiagramColor, type DiagramDocument, type DiagramEdgePatch, type DiagramRole } from "./DiagramDocument";
import { digestsOf, DRAWIO_FACTS, DRAWIO_LEGEND, DRAWIO_TITLE, drawioElement, drawioFile, drawioTags, lookOf, readNote, wordsOf, type DrawioMark } from "./DiagramDrawio";
import { captionWords, cardWords, DRAWIO_KIND, readDrawio, type DrawioBox, type DrawioCell, type DrawioPage } from "./DiagramDrawioRead";
import { boardPalette, frameLook, lineInk, type BoardEdge, type BoardNode, type Point } from "./DiagramLayout";
import { relationInfo, roleInfo } from "./DiagramRoles";
import { cardText, drawingBounds, type Rect, type Route } from "./DiagramRouting";
import { withoutNotes } from "./DiagramText";

export type DrawioCurrent = { caseId: string; nodes: BoardNode[]; edges: BoardEdge[]; routes: Route[]; document: DiagramDocument };
/** What came of a file, counted for the person who chose it. */
export type DrawioChanges = {
  moved: number;
  bent: number;
  texts: number;
  looks: number;
  cards: number;
  lines: number;
  frames: number;
  /** Taken off the map: what rests on a record is hidden, what was drawn by hand is gone. */
  hidden: number;
  removed: number;
  /** Lines of a record whose ends were changed in the file and stay as the record has them. */
  kept: number;
  /** Lines made solid or dashed in the file: here that says whether the user checked the statement. */
  strokes: number;
  /** In the file but not on the map any more. */
  gone: number;
  /** Shapes and lines that have no place here: without a text, without two ends, or beyond the limits. */
  left: number;
};

const LIMIT = 19000, CARDS = 60, LINES = 120, FRAMES = 30;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const place = (value: number) => Math.round(clamp(value, -LIMIT, LIMIT));
const middle = (box: DrawioBox): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const same = (a: Point, b: Point, by = 1) => Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by;
const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const holds = (box: DrawioBox, p: Point) => p.x > box.x && p.x < box.x + box.width && p.y > box.y && p.y < box.y + box.height;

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
type Shape = "frame" | "card" | "part" | "glass";
/** New shapes: which are cards, which hold others, and which only belong to one. */
function shapesOf(page: DrawioPage, here: Map<string, DrawioCell>) {
  const found = new Map<string, Shape>(), under = new Map<string, DrawioCell[]>();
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
function pathOf(line: DrawioCell, here: Map<string, DrawioCell>): Point[] {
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
function ridingAt(rider: DrawioCell, path: Point[]): Point {
  const lengths = path.slice(1).map((p, index) => Math.hypot(p.x - path[index].x, p.y - path[index].y)), total = lengths.reduce((sum, length) => sum + length, 0);
  let rest = clamp((rider.box.x + 1) / 2, 0, 1) * total, index = 0;
  while (index < lengths.length - 1 && rest > lengths[index]) rest -= lengths[index++];
  const a = path[index], b = path[index + 1] ?? a, length = lengths[index] || 1, dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
  return { x: a.x + dx * rest + dy * rider.box.y + rider.offset.x + rider.box.width / 2, y: a.y + dy * rest - dx * rider.box.y + rider.offset.y + rider.box.height / 2 };
}

/** The nearest spot to `at` where a card `below` its origin tall lies clear of the others. */
function clearOf(at: Point, below: number, taken: Rect[]): Point {
  const free = (p: Point) => !taken.some((box) => overlaps({ left: p.x - 108, right: p.x + 108, top: p.y - 84, bottom: p.y + below + 18 }, box));
  if (free(at)) return at;
  for (let ring = 20; ring <= 1600; ring += 20) for (let turn = 0; turn < 16; turn++) {
    const angle = (turn * Math.PI) / 8, p = { x: Math.round((at.x + Math.cos(angle) * ring) / 10) * 10, y: Math.round((at.y + Math.sin(angle) * ring) / 10) * 10 };
    if (free(p)) return p;
  }
  return at;
}

export async function mergeDrawio(source: string, { caseId, nodes, edges, routes, document }: DrawioCurrent): Promise<{ document: DiagramDocument; changes: DrawioChanges }> {
  const pages = await readDrawio(source), [now] = await readDrawio(await drawioFile({ caseId, nodes, routes, document, pictures: new Map() }));
  const tags = await drawioTags(caseId, [...nodes, ...edges, ...document.groups].map(({ id }) => id)), tag = (id: string) => tags.get(id)!;
  const known = new Set([...nodes.map(({ id }) => "card-" + tag(id)), ...document.groups.map(({ id }) => "frame-" + tag(id)), ...edges.map(({ id }) => "line-" + tag(id))]);
  const own = (page: DrawioPage) => page.cells.filter((cell) => known.has(cell.id)).length, drawn = (page: DrawioPage) => page.cells.filter((cell) => cell.kind !== "layer").length;
  const page = pages.reduce((best, one) => (own(one) > own(best) || (own(one) === own(best) && !drawn(best) && drawn(one)) ? one : best));
  const note = readNote(page);
  // A drawing of the app's that shares nothing with this map belongs to another case.
  if (!own(page) && (page.cells.some((cell) => drawioElement(cell.id)) || (note && !Object.keys(note.cells).some((id) => known.has(id))))) throw Error("이 사건의 관계도에서 저장한 파일이 아니에요. 이 관계도에서 내보낸 draw.io 파일을 골라 주세요.");
  if (!drawn(page)) throw Error("파일에 그려진 내용이 없어요.");

  const base = note ?? readNote(now)!, was = (id: string): DrawioMark | undefined => base.cells[id];
  const here = new Map(page.cells.map((cell) => [cell.id, cell])), today = new Map(now.cells.map((cell) => [cell.id, cell]));
  const digest = await digestsOf(caseId, [...page.cells, ...now.cells].flatMap((cell) => (cell.kind === "shape" ? wordsOf(cell) : [])));
  const next = structuredClone(document), changes: DrawioChanges = { moved: 0, bent: 0, texts: 0, looks: 0, cards: 0, lines: 0, frames: 0, hidden: 0, removed: 0, kept: 0, strokes: 0, gone: 0, left: 0 };
  /** The text at `index` of an element, if it was changed in draw.io, whole again where the drawing had cut it. */
  const rewritten = (cell: DrawioCell, index: number, whole: string, own = (line: string) => line): string | undefined => {
    const text = wordsOf(cell)[index] ?? "", before = was(cell.id)?.words?.[index] ?? "", shown = today.has(cell.id) ? wordsOf(today.get(cell.id)!)[index] ?? "" : "";
    if (digest(text) === before) return;
    const result = digest(shown) === before ? carriedOver(own(shown), own(text), whole) : own(text);
    return result === whole ? undefined : result;
  };
  /** The colour a shape was given in draw.io. */
  const recoloured = (cell: DrawioCell): DiagramColor | undefined => {
    const [fill, stroke] = lookOf(cell), [oldFill, oldStroke] = was(cell.id)?.look ?? [];
    if (oldFill === undefined) return;
    return (fill !== oldFill ? nearestColour(fill) : undefined) ?? (stroke !== oldStroke ? nearestColour(stroke) : undefined);
  };

  // Moving the whole drawing moves nothing on the map.
  const strides = page.cells.flatMap((cell) => {
    const box = was(cell.id)?.box;
    return known.has(cell.id) && !cell.id.startsWith("line-") && box ? [{ x: Math.round(cell.at.x + cell.at.width / 2 - box[0] - box[2] / 2), y: Math.round(cell.at.y + cell.at.height / 2 - box[1] - box[3] / 2) }] : [];
  });
  const alike = strides.map((stride) => strides.filter((other) => same(stride, other)).length), most = Math.max(0, ...alike);
  const drift = most >= strides.length * 0.7 && most ? strides[alike.indexOf(most)] : { x: 0, y: 0 };
  const [dx, dy] = [base.at[0] + drift.x, base.at[1] + drift.y], local = (p: Point): Point => ({ x: p.x - dx, y: p.y - dy });
  /** How far an element was moved by itself. */
  const strideOf = (id: string): Point => {
    const cell = here.get(id), box = was(id)?.box;
    return cell && box ? { x: middle(cell.at).x - box[0] - box[2] / 2 - drift.x, y: middle(cell.at).y - box[1] - box[3] / 2 - drift.y } : { x: 0, y: 0 };
  };

  const { found, under, frameOf, partsOf } = shapesOf(page, here);
  const title = here.get(DRAWIO_TITLE), heading = title && rewritten(title, 0, document.title);
  if (heading) { next.title = heading.slice(0, 120); changes.texts++; }

  // Frames that the map knows.
  const frames = new Map<string, string>();
  for (const group of [...next.groups]) {
    const id = "frame-" + tag(group.id), cell = here.get(id);
    if (!cell) {
      if (!note || !was(id)) continue;
      next.groups = next.groups.filter((one) => one !== group);
      for (const patch of Object.values(next.nodes)) if (patch.groupId === group.id) patch.groupId = null;
      changes.removed++;
      continue;
    }
    frames.set(id, group.id);
    const at = local(cell.at), box = { x: place(at.x), y: place(at.y), width: Math.round(clamp(cell.at.width, 180, 10000)), height: Math.round(clamp(cell.at.height, 150, 10000)) };
    if (!same(box, group) || !same({ x: box.width, y: box.height }, { x: group.width, y: group.height })) { Object.assign(group, box); changes.moved++; }
    const label = rewritten(cell, 0, group.label), color = recoloured(cell);
    if (label) { group.label = label.slice(0, 80); changes.texts++; }
    if (color && color !== group.color) { group.color = color; changes.looks++; }
  }

  // Cards that the map knows. What the file does not show stays where it is.
  const cards = new Map<string, string>(), boxes = new Map<string, Rect>(), hidden = new Set<string>();
  const boxOf = (at: Point, below: number): Rect => ({ left: at.x - 90, right: at.x + 90, top: at.y - 66, bottom: at.y + below });
  const later: BoardNode[] = [], moved = new Set<string>();
  for (const node of nodes) {
    const id = "card-" + tag(node.id), cell = here.get(id), mark = was(id);
    if (!cell && note && mark) {
      hidden.add(node.id);
      if (node.manual) {
        next.manualNodes = next.manualNodes.filter((one) => one.id !== node.id);
        next.manualEdges = next.manualEdges.filter((one) => one.source !== node.id && one.target !== node.id);
        delete next.nodes[node.id];
        changes.removed++;
      } else { next.nodes[node.id] = { x: node.x, y: node.y, ...next.nodes[node.id], hidden: true }; changes.hidden++; }
      continue;
    }
    const patch = (next.nodes[node.id] = { ...next.nodes[node.id], x: node.x, y: node.y });
    if (!cell) { later.push(node); continue; }
    cards.set(id, node.id);
    // A card has the size its text needs: resized in draw.io, it keeps its middle.
    const centre = local(middle(cell.at)), at = { x: place(centre.x), y: place(centre.y + 66 - ((mark?.box?.[3] ?? cell.at.height) - (mark?.spare ?? 0)) / 2) };
    if (!same(at, node)) { Object.assign(patch, at); moved.add(node.id); }
    const [name, info] = [rewritten(cell, 0, node.label), rewritten(cell, 1, node.subtitle)], color = recoloured(cell);
    if (name) { patch.label = name.slice(0, 80); changes.texts++; }
    if (info !== undefined) { patch.subtitle = info.slice(0, 240); changes.texts++; }
    if (color && color !== node.color) { patch.color = color; changes.looks++; }
    boxes.set(node.id, boxOf(patch, cardText({ ...node, label: patch.label ?? node.label, subtitle: patch.subtitle ?? node.subtitle }).bottom));
  }

  // New shapes.
  const alien = !own(page), fresh = page.cells.filter((cell) => cell.kind === "shape" && !drawioElement(cell.id)), joined = new Set(page.cells.flatMap((cell) => (cell.kind === "line" ? [cell.source, cell.target] : [])));
  changes.gone += page.cells.filter((cell) => /^(?:card|frame|line)$/.test(drawioElement(cell.id)?.[1] ?? "") && !known.has(cell.id)).length;
  type New = { cell: DrawioCell; name: string; info: string; role?: DiagramRole; kind: BoardNode["kind"]; below: number; at: Point };
  const added: New[] = [];
  for (const cell of fresh) {
    if (found.get(cell.id) !== "card") continue;
    const parts = partsOf(cell), copied = cell.style.get(DRAWIO_KIND), shape = `${cell.style.get("shape") ?? ""} ${[...cell.style.keys()][0] ?? ""}`;
    const role = copied ? diagramRoles.find((one) => one !== "me" && parts.some((part) => part.rows.some((row) => row.text === roleInfo[one].label))) : undefined;
    const rows = cell.rows.length || copied ? cell.rows : parts.flatMap((part) => part.rows), told = copied ? cardWords(cell) : undefined;
    const [first = "", ...rest] = rows.map((row) => row.text), more = copied || !cell.rows.length ? [] : parts.flatMap((part) => part.rows.map((row) => row.text));
    const whole = [first, ...rest].join(" ");
    if (!whole && !joined.has(cell.id)) { changes.left++; continue; }
    const kind = copied === "person" || copied === "organization" || copied === "note" ? copied : /umlactor|actor|person|user|people/i.test(shape) ? "person" : /note|document|callout/i.test(shape) ? "note" : kindOfCard(first);
    // An account is all one text; a person has a name and what is said about them.
    const [name, info] = told ?? (kind === "note" ? [whole, more.join("\n")] : [first, [...rest, ...more].join("\n")]);
    const label = (name || "이름 없음").slice(0, 80), subtitle = [name.slice(80), info].filter(Boolean).join("\n").slice(0, 240), below = cardText({ label, subtitle, kind }).bottom;
    added.push({ cell, name: label, info: subtitle, role, kind, below, at: { x: 0, y: 0 } });
  }
  if (alien && added.length) {
    // A drawing made for smaller shapes is spread until its cards lie apart, and put beside the map.
    const centres = added.map(({ cell }) => middle(cell.at));
    let spread = 1;
    centres.forEach((a, i) => centres.slice(0, i).forEach((b) => { spread = Math.max(spread, Math.min(240 / Math.max(1, Math.abs(a.x - b.x)), 210 / Math.max(1, Math.abs(a.y - b.y)))); }));
    spread = Math.min(spread, 3.2);
    const left = Math.min(...centres.map((p) => p.x)) * spread, top = Math.min(...centres.map((p) => p.y)) * spread;
    const bounds = nodes.length || document.groups.length ? drawingBounds(nodes, document.groups, routes) : null, from = bounds ? { x: bounds.x + bounds.width + 160, y: bounds.y + 120 } : { x: 0, y: 0 };
    added.forEach((one, index) => { one.at = { x: Math.round(centres[index].x * spread - left + from.x), y: Math.round(centres[index].y * spread - top + from.y) }; });
  } else for (const one of added) {
    const centre = local(middle(one.cell.at));
    one.at = { x: Math.round(centre.x), y: Math.round(centre.y + 66 - (66 + one.below) / 2) };
  }
  // A shape is drawn round others as often as it holds them.
  const encloses = (cell: DrawioCell) => cell.at.width >= 240 && cell.at.height >= 170 && [...page.cells].some((other) => other !== cell && found.get(other.id) === "card" && other.at.width * other.at.height < cell.at.width * cell.at.height * 0.6 && holds(cell.at, middle(other.at)));
  const around = added.filter(({ cell }) => encloses(cell));
  for (const { cell } of around) found.set(cell.id, "frame");
  const settled = new Set<string>();
  for (const one of added.filter((one) => !around.includes(one)).sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x)) {
    if (next.manualNodes.length >= CARDS) { changes.left++; continue; }
    const at = clearOf(one.at, one.below, [...boxes.values()]), id = "manual:" + crypto.randomUUID(), [fill, stroke] = lookOf(one.cell);
    if (same(at, one.at)) settled.add(one.cell.id);
    const colour = nearestColour(fill) ?? nearestColour(stroke), usual = one.role ? roleInfo[one.role].color : undefined;
    next.manualNodes.push({ id, label: one.name, kind: one.kind });
    next.nodes[id] = { x: place(at.x), y: place(at.y), subtitle: one.info, ...(one.role ? { role: one.role } : {}), ...(colour && colour !== usual ? { color: colour } : {}) };
    boxes.set(id, boxOf(at, one.below));
    cards.set(one.cell.id, id);
    for (const part of partsOf(one.cell)) cards.set(part.id, id);
    changes.cards++;
  }
  // Cards the map got after the file was saved give way to the drawing.
  for (const node of later) {
    const below = cardText(node).bottom, at = clearOf(node, below, [...boxes.values()]);
    Object.assign(next.nodes[node.id], { x: place(at.x), y: place(at.y) });
    boxes.set(node.id, boxOf(at, below));
  }

  // New frames, wide enough for the cards that now lie in them.
  for (const cell of [...fresh.filter((one) => found.get(one.id) === "frame")].sort((a, b) => b.at.width * b.at.height - a.at.width * a.at.height)) {
    const loose = around.some((one) => one.cell === cell);
    const members = [...cards].filter(([id]) => { const one = here.get(id); return one && found.get(id) === "card" && (frameOf(one) === cell.id || (loose && !frameOf(one) && holds(cell.at, middle(one.at)))); }).map(([, id]) => id);
    if (next.groups.length >= FRAMES || (!members.length && !cell.rows.length)) { changes.left++; continue; }
    const id = "group:" + crypto.randomUUID(), at = local(cell.at), [fill, stroke] = lookOf(cell), inside = members.map((one) => boxes.get(one)!);
    const drawnBox = alien && inside.length ? [] : [{ left: at.x, top: at.y, right: at.x + cell.at.width, bottom: at.y + cell.at.height }];
    const sides = [...drawnBox, ...inside.map((box) => ({ left: box.left - 26, top: box.top - 70, right: box.right + 26, bottom: box.bottom + 26 }))];
    const left = Math.min(...sides.map((box) => box.left)), top = Math.min(...sides.map((box) => box.top));
    next.groups.push({
      id, label: (cell.rows.map((row) => row.text).join(" ") || "관계 묶음").slice(0, 80), x: place(left), y: place(top), width: Math.round(clamp(Math.max(...sides.map((box) => box.right)) - left, 180, 10000)), height: Math.round(clamp(Math.max(...sides.map((box) => box.bottom)) - top, 150, 10000)),
      color: nearestColour(fill) ?? nearestColour(stroke) ?? "slate",
    });
    frames.set(cell.id, id);
    for (const one of members) next.nodes[one].groupId = id;
    changes.frames++;
  }
  // A card belongs to the frame it was put in.
  for (const node of nodes) {
    const cell = here.get("card-" + tag(node.id)), patch = next.nodes[node.id];
    if (!cell || !patch || hidden.has(node.id)) continue;
    const frame = frameOf(cell), group = frame ? frames.get(frame) : undefined;
    const old = patch.groupId;
    if (group) patch.groupId = group;
    else if (!frame && old && document.groups.some((one) => one.id === old)) patch.groupId = null;
    if (patch.groupId !== old) moved.add(node.id);
  }
  changes.moved += moved.size;

  // Lines that the map knows, each with the statements it stood for in the file and those it stands for now.
  const statement = new Map(edges.map((edge) => [tag(edge.id), edge])), routeOf = new Map(routes.flatMap((route) => route.edges.map((edge) => [edge.id, route] as const)));
  const near = (p: Point | undefined): string | undefined => {
    if (!p) return;
    const shape = page.cells.filter((cell) => cell.kind === "shape" && cards.has(cell.id)).map((cell) => ({ id: cards.get(cell.id)!, away: Math.hypot(Math.max(cell.at.x - p.x, 0, p.x - cell.at.x - cell.at.width), Math.max(cell.at.y - p.y, 0, p.y - cell.at.y - cell.at.height)) }));
    return shape.sort((a, b) => a.away - b.away).find(({ away }) => away <= 24)?.id;
  };
  const placed = new Set<string>();
  for (const [name, lead] of statement) {
    const id = "line-" + name, cell = here.get(id), mark = was(id);
    if (!cell && !(note && mark)) continue;
    if (hidden.has(lead.source) || hidden.has(lead.target)) continue;
    const said = [...new Set([lead, ...(mark?.says ?? []).flatMap((one) => statement.get(one) ?? []), ...(cell && routeOf.get(lead.id)?.id === lead.id ? routeOf.get(lead.id)!.edges : [])])];
    const revise = (edge: BoardEdge, patch: DiagramEdgePatch) => { next.edges[edge.id] = { ...next.edges[edge.id], ...patch }; };
    if (!cell) {
      for (const edge of said) {
        if (edge.manual) { next.manualEdges = next.manualEdges.filter((one) => one.id !== edge.id); delete next.edges[edge.id]; changes.removed++; }
        else { revise(edge, { hidden: true }); changes.hidden++; }
      }
      continue;
    }
    // Its ends.
    const ends = [cards.get(cell.source ?? "") ?? near(cell.from) ?? lead.source, cards.get(cell.target ?? "") ?? near(cell.to) ?? lead.target], drawnByHand = next.manualEdges.find((edge) => edge.id === lead.id);
    const look = lookOf(cell), old = mark?.look ?? look, turned = look[3] !== old[3] || look[4] !== old[4], back = turned && !!look[3] && !look[4];
    let bends = cell.points, fits = true;
    if (ends[0] !== lead.source || ends[1] !== lead.target || turned) {
      if (drawnByHand && ends[0] !== ends[1]) {
        [drawnByHand.source, drawnByHand.target] = back ? [ends[1], ends[0]] : [ends[0], ends[1]];
        if (turned) drawnByHand.directed = look[3] !== look[4];
        if (back) bends = [...bends].reverse();
        changes.looks++;
      } else { changes.kept++; fits = ends[0] === lead.source && ends[1] === lead.target; }
    }
    // Its shape and its way.
    if (look[2] !== old[2]) { for (const edge of said) revise(edge, { route: look[2] as "elbow" | "straight" }); changes.bent++; }
    const first = mark?.points ?? cell.points.flatMap((p) => [p.x, p.y]), stride = cell.points.length ? { x: cell.points[0].x - first[0], y: cell.points[0].y - first[1] } : { x: 0, y: 0 };
    const carried = cell.points.length * 2 === first.length && cell.points.every((p, index) => same(p, { x: first[index * 2] + stride.x, y: first[index * 2 + 1] + stride.y }))
      && [{ x: 0, y: 0 }, drift, ...["source", "target"].map((end) => strideOf("card-" + tag(lead[end as "source" | "target"]))).map((one) => ({ x: one.x + drift.x, y: one.y + drift.y }))].some((one) => same(one, stride));
    if (fits && !carried) {
      const { viaX: _x, viaY: _y, points: _p, ...patch } = next.edges[lead.id] ?? {}, points = bends.map(local).map((p) => ({ x: place(p.x), y: place(p.y) }));
      next.edges[lead.id] = points.length && points.length <= LINE_CORNERS ? { ...patch, points } : patch;
      placed.add(lead.id);
      changes.bent++;
    }
    // Its caption.
    const text = here.get("text-" + name), told = was("text-" + name);
    if (text?.relative && told?.box && (Math.abs(text.box.x - told.box[0]) > 0.002 || Math.abs(text.box.y - told.box[1]) > 1 || !same(text.offset, { x: told.box[2], y: told.box[3] }))) {
      const at = local(ridingAt(text, pathOf(cell, here)));
      revise(lead, { labelX: place(at.x), labelY: place(at.y) });
      placed.add(lead.id);
      changes.moved++;
    }
    const listed = (mark?.says ?? said.map((edge) => tag(edge.id))).map((one) => statement.get(one)), count = (told?.words?.length ?? 0) / 2;
    if (text && told?.words && captionWords(text).length === count) for (let index = 0; index < count; index++) {
      const edge = listed[index];
      if (!edge) continue;
      const label = rewritten(text, index * 2, edge.label);
      if (label !== undefined) { revise(edge, { label: label.slice(0, 120) }); changes.texts++; }
      // Under it the note gives the detail and, after it, how the statement was made, which is not for a hand to change.
      const detail = rewritten(text, index * 2 + 1, edge.detail, withoutNotes);
      if (detail !== undefined) { revise(edge, { detail: detail.slice(0, 160) }); changes.texts++; }
    } else if (note && told && !text && said.length === 1) {
      // Its words deleted, or typed on the line itself.
      const label = cell.rows.map((row) => row.text).join(" ").slice(0, 120);
      if (label !== lead.label) { revise(lead, { label }); changes.texts++; }
    }
    // Its colour and its stroke.
    const colour = look[0] !== old[0] ? nearestColour(look[0]) : undefined;
    if (colour && said.some((edge) => edge.color !== colour)) { for (const edge of said) revise(edge, { color: colour }); changes.looks++; }
    if (look[1] !== old[1]) changes.strokes++;
  }

  // New lines.
  for (const cell of page.cells) {
    if (cell.kind !== "line" || drawioElement(cell.id)) continue;
    const [from, to] = [cards.get(cell.source ?? "") ?? (cell.source ? undefined : near(cell.from)), cards.get(cell.target ?? "") ?? (cell.target ? undefined : near(cell.to))];
    if (!from || !to || from === to || next.manualEdges.length >= LINES) { changes.left++; continue; }
    const id = "manual:" + crypto.randomUUID(), [stroke, , route, start, end] = lookOf(cell), back = !!start && !end, colour = nearestColour(stroke);
    const riders = (under.get(cell.id) ?? []).flatMap((part) => (part.style.get(DRAWIO_KIND) === "caption" ? captionWords(part).map(([label]) => label) : part.rows.map((row) => row.text)));
    const label = [...cell.rows.map((row) => row.text), ...riders].filter(Boolean).join(" ").slice(0, 120);
    next.manualEdges.push({ id, source: back ? to : from, target: back ? from : to, label: label || "연결", directed: !!start !== !!end });
    const settledEnds = !alien && [cell.source, cell.target].every((one) => one && (drawioElement(one) || settled.has(one))), points = settledEnds ? cell.points.map(local).map((p) => ({ x: place(p.x), y: place(p.y) })) : [];
    if (back) points.reverse();
    next.edges[id] = { route: route as "elbow" | "straight", ...(label ? {} : { label }), ...(colour && colour !== relationInfo.other.color ? { color: colour } : {}), ...(points.length && points.length <= LINE_CORNERS ? { points } : {}) };
    changes.lines++;
  }

  carryLines({ nodes, edges }, next, placed);

  // A map that takes nothing over is left as it was, its cards not even pinned where they are.
  const { gone: _gone, left: _left, kept: _kept, strokes: _strokes, ...taken } = changes;
  if (!Object.values(taken).some(Boolean)) return { document, changes };
  const result = diagramSchema.safeParse(next);
  if (!result.success) throw Error("파일의 내용이 관계도에 담을 수 있는 크기를 넘어요. 카드와 선을 줄인 뒤 다시 골라 주세요.");
  return { document: result.data, changes };
}

/** What came of the file, in words. */
export function drawioNotice(changes: DrawioChanges): string {
  const count = (unit: string, amount: number, measure: string) => (amount ? [`${unit} ${amount}${measure}`] : []);
  /** 카드 2장과 선 1개: joined as the last syllable of each asks. */
  const list = (parts: string[]) => parts.reduce((text, part) => (text ? `${text}${/개$/.test(text) ? "와" : "과"} ${part}` : part), "");
  const objects = (parts: string[]) => list(parts) + (/개$/.test(parts[parts.length - 1]) ? "를" : "을");
  const edited = [...count("자리", changes.moved, "곳"), ...count("선 모양", changes.bent, "개"), ...count("글", changes.texts, "곳"), ...count("색·선 종류", changes.looks, "곳")];
  const added = [...count("카드", changes.cards, "장"), ...count("선", changes.lines, "개"), ...count("묶음", changes.frames, "개")];
  const said = [
    edited.length ? `${objects(edited)} 바꾸었어요.` : "", added.length ? `${objects(added)} 새로 넣었어요.` : "",
    changes.hidden ? `파일에서 지운 기록 요소 ${changes.hidden}개는 숨겼어요. ‘정렬·버전’에서 다시 표시할 수 있어요.` : "", changes.removed ? `직접 그린 요소 ${changes.removed}개를 지웠어요.` : "",
    changes.kept ? `기록에서 온 선 ${changes.kept}개는 잇는 대상과 방향을 그대로 두었어요.` : "",
    changes.strokes ? "실선과 점선은 원문을 확인했는지를 나타내므로 바꾸지 않았어요." : "",
  ].filter(Boolean);
  const aside = [changes.gone ? `지금 관계도에 없는 요소 ${changes.gone}개` : "", changes.left ? `옮길 수 없는 도형이나 선 ${changes.left}개` : ""].filter(Boolean);
  if (aside.length) said.push(`${aside.join("와 ")}는 가져오지 않았어요.`);
  return said.length ? `draw.io 파일을 반영했어요. ${said.join(" ")}` : "파일에서 바뀐 내용이 없어요.";
}
