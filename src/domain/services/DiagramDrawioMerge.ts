/**
 * Brings a relationship map that was edited in draw.io back into the app.
 *
 * Every part of an element is taken over only where it was changed in draw.io: against the app's own note in the file
 * (DiagramDrawio) and, once a file was read, against what it said then, which the map keeps (`drawings`). What was moved,
 * named or learnt in the app since stays, and a file that is kept open in draw.io and read again and again adds only
 * what is new in it. A line is the app's to draw again round the cards unless a hand bent it. What rests on a record
 * keeps its ends and its evidence: gone from the file, it is hidden and can be shown again. New shapes and lines come in
 * as elements drawn by hand.
 */
import { carryLines, diagramRoles, diagramSchema, LINE_CORNERS, MOST_KEPT, type DiagramColor, type DiagramDocument, type DiagramEdgePatch, type DiagramRole } from "./DiagramDocument";
import { digestsOf, DRAWIO_FACTS, DRAWIO_LEGEND, DRAWIO_TITLE, drawioElement, drawioFile, drawioTags, lookOf, readNote, wordsOf, type DrawioMark, type DrawioNote } from "./DiagramDrawio";
import { captionWords, cardWords, DRAWIO_KIND, readDrawio, type DrawioBox, type DrawioCell, type DrawioPage } from "./DiagramDrawioRead";
import { carriedOver, clearOf, holds, kindOfCard, middle, nearestColour, overlaps, pathOf, ridingAt, shapesOf, type Shape } from "./DiagramDrawioShapes";
import type { BoardEdge, BoardNode, Point } from "./DiagramLayout";
import { relationInfo, roleInfo } from "./DiagramRoles";
import { cardText, drawingBounds, type Rect, type Route } from "./DiagramRouting";
import { withoutNotes } from "./DiagramText";
import { nameFor } from "./Sentences";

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
  /** On the map again: what an earlier state of the file had taken off it, and what was drawn by hand and never saved. */
  shown: number;
  revived: number;
  /** Lines of a record whose ends were changed in the file and stay as the record has them. */
  kept: number;
  /** Lines made solid or dashed in the file: here that says whether the user checked the statement. */
  strokes: number;
  /** In the file but not on the map any more. */
  gone: number;
  /** Shapes and lines that have no place here: without a text, without two ends, or beyond the limits. */
  left: number;
  /** Rows of a caption that belong to no statement. */
  rows: number;
  /** Pages of the file besides the one that was read. */
  pages: number;
};

type Drawing = NonNullable<DiagramDocument["drawings"]>[number];
/** How an element stood in the file when that was last known, its place counted from the map's corner. */
type Mark = DrawioMark & { of?: string; gone?: true };

const LIMIT = 19000, CARDS = 60, LINES = 120, FRAMES = 30;
/** How many cells of all the drawings together a map keeps in mind. */
const MEMORY = 1500;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const place = (value: number) => Math.round(clamp(value, -LIMIT, LIMIT));
const tenth = (value: number) => Math.round(value * 10) / 10;
const same = (a: Point, b: Point, by = 1) => Math.abs(a.x - b.x) <= by && Math.abs(a.y - b.y) <= by;
const heart = ([x, y, width, height]: number[]): Point => ({ x: x + width / 2, y: y + height / 2 });
const brief = (text: string) => (text ? nameFor(text) : "");
const written = (cell: DrawioCell) => cell.rows.map((row) => row.text).join(" ");
/** The names of cells are other people's: only so much of one is kept. */
const short = (id: string | undefined) => (id ?? "").slice(0, MOST_KEPT.cellId);

/** How much two texts have in common, from 0 to 1, by the pairs of letters in them. */
function likeness(a: string, b: string): number {
  const pairs = (text: string) => { const bare = text.replace(/\s/g, ""); return new Set([...bare].map((letter, index) => letter + (bare[index + 1] ?? ""))); };
  const [one, other] = [pairs(a), pairs(b)], shared = [...one].filter((pair) => other.has(pair)).length;
  return shared ? (2 * shared) / (one.size + other.size) : 0;
}

/** The page and its note with the cards and statements under the names they have today: a fuller name found since gives a card another id. */
function underNames(page: DrawioPage, names: Map<string, string>): { page: DrawioPage; note: DrawioNote | null; today: (id: string) => string } {
  const there = new Set(page.cells.map((cell) => cell.id)), note = readNote(page);
  const today = (id: string) => {
    const [, kind, tag] = drawioElement(id) ?? [], name = tag && names.get(tag);
    return name && !there.has(`${kind}-${name}`) ? `${kind}-${name}` : id;
  };
  if (!names.size) return { page, note, today };
  const cells = page.cells.map((cell) => ({ ...cell, id: today(cell.id), parent: today(cell.parent), ...(cell.source ? { source: today(cell.source) } : {}), ...(cell.target ? { target: today(cell.target) } : {}) }));
  return {
    page: { ...page, cells }, today,
    note: note && { ...note, cells: Object.fromEntries(Object.entries(note.cells).map(([id, mark]) => [today(id), underNamesOf(mark, today, names)])) },
  };
}
const underNamesOf = <T extends Partial<DrawioMark>>(mark: T, today: (id: string) => string, names: Map<string, string>): T => ({
  ...mark, ...(mark.says ? { says: mark.says.map((tag) => names.get(tag) ?? tag) } : {}), ...(mark.ends ? { ends: mark.ends.map(today) as [string, string] } : {}), ...(mark.frame ? { frame: today(mark.frame) } : {}),
});

export async function mergeDrawio(source: string, { caseId, nodes, edges, routes, document }: DrawioCurrent): Promise<{ document: DiagramDocument; changes: DrawioChanges }> {
  const pages = await readDrawio(source), [now] = await readDrawio(await drawioFile({ caseId, nodes, routes, document, pictures: new Map() }));
  const older = [...nodes.flatMap((node) => (node.aliases ?? []).map((old) => [old, node.id] as const)), ...edges.flatMap((edge) => (edge.alias ? [[edge.alias, edge.id] as const] : []))];
  const tags = await drawioTags(caseId, ["", ...[...nodes, ...edges, ...document.groups].map(({ id }) => id), ...older.map(([old]) => old), ...Object.keys(document.nodes), ...Object.keys(document.edges), ...(document.dropped ?? [])]), tag = (id: string) => tags.get(id)!;
  const known = new Set([...nodes.map(({ id }) => "card-" + tag(id)), ...document.groups.map(({ id }) => "frame-" + tag(id)), ...edges.map(({ id }) => "line-" + tag(id))]);
  const names = new Map(older.map(([old, id]) => [tag(old), tag(id)] as const));
  const drawn = (page: DrawioPage) => page.cells.filter((cell) => cell.kind !== "layer").length;
  /** Drawings made from one template share the ids of all their parts: one that the app did not write is known again when half of its texts are the same. */
  const memoryOf = (page: DrawioPage): Drawing | undefined => [...(document.drawings ?? [])].reverse().find((one) => {
    if (one.key !== page.id.slice(0, 200)) return false;
    if (readNote(page)) return true;
    const texts = new Map(page.cells.map((cell) => [cell.id, new Set([written(cell), ...cell.rows.map((row) => row.text)].filter(Boolean).map(nameFor))]));
    const told = one.cells.filter((cell) => cell.words?.[0]), still = told.filter((cell) => texts.get(cell.id)?.has(cell.words![0]));
    return still.length * 2 >= told.length;
  });
  const own = (page: DrawioPage) => page.cells.filter((cell) => known.has(cell.id)).length + (memoryOf(page)?.cells.length ?? 0);
  const candidates = pages.map((page) => underNames(page, names)), rank = candidates.map(({ page }) => own(page));
  const best = candidates.reduce((most, { page }, index) => (rank[index] > rank[most] || (rank[index] === rank[most] && !drawn(candidates[most].page) && drawn(page)) ? index : most), 0);
  const { page, note, today } = candidates[best], ours = page.cells.some((cell) => drawioElement(cell.id));
  // A drawing of the app's that belongs to another case, or shares nothing with this map and does not say whose it is.
  if (note?.case ? note.case !== tag("") : (ours || note) && !page.cells.some((cell) => known.has(cell.id)) && !Object.keys(note?.cells ?? {}).some((id) => known.has(id))) throw Error("이 사건의 관계도에서 저장한 파일이 아니에요. 이 관계도에서 내보낸 draw.io 파일을 골라 주세요.");
  if (!drawn(page)) throw Error("파일에 그려진 내용이 없어요.");

  /** A drawing from elsewhere, which knows nothing of this map. */
  const foreign = !note && !ours, here = new Map(page.cells.map((cell) => [cell.id, cell])), shownToday = new Map(now.cells.map((cell) => [cell.id, cell]));
  const onMap = new Set([...nodes, ...edges, ...document.groups].map(({ id }) => id));
  let memory = memoryOf(page);
  // Everything that came of it was taken off the map again: it comes in anew.
  if (foreign && memory && !memory.cells.some((cell) => cell.of && onMap.has(cell.of))) memory = undefined;
  const first = note ?? (foreign ? null : readNote(now)!), at = memory?.at ?? first?.at ?? [0, 0];
  const noted = new Map(Object.entries(first?.cells ?? {}).map(([id, mark]): [string, Mark] => {
    const [x, y] = first!.at, riding = id.startsWith("text-");
    return [id, { ...mark, ...(mark.box && !riding ? { box: [mark.box[0] - x, mark.box[1] - y, mark.box[2], mark.box[3]] } : {}), ...(mark.points ? { points: mark.points.map((value, index) => value - (index % 2 ? y : x)) } : {}) }];
  }));
  const remembered = new Map((memory?.cells ?? []).map(({ id, ...mark }): [string, Mark] => [today(id), underNamesOf(mark, today, names)]));
  const was = (id: string): Mark | undefined => (remembered.has(id) ? { ...noted.get(id), ...remembered.get(id) } : noted.get(id));
  /** Whether an element was in the file when that was last known. */
  const there = (id: string) => (remembered.has(id) ? !remembered.get(id)!.gone : !!note?.cells[id]);
  /** The cell that stands for an element in this file: the one the app wrote for it, or the one it was made of. */
  const origin = new Map([...remembered].flatMap(([id, { of }]) => (of ? [[of, id] as const] : [])));
  const cellOf = (kind: "card" | "frame" | "line", id: string) => origin.get(id) ?? `${kind}-${tag(id)}`;
  const { found, under, frameOf, partsOf } = shapesOf(page, here, [...remembered].flatMap(([id, { of }]): Array<[string, Shape]> => (of && here.get(id)?.kind === "shape" ? [[id, of.startsWith("group:") ? "frame" : "card"]] : [])));

  // The frame a card lies in: the one draw.io ties it to, or else the smallest shape that is only drawn round it.
  const size = (cell: DrawioCell) => cell.at.width * cell.at.height;
  const looseFrames = () => page.cells.filter((cell) => found.get(cell.id) === "frame" && !drawioElement(cell.id) && !cell.style.has("swimlane") && cell.style.get("container") !== "1").sort((a, b) => size(a) - size(b));
  let loose = looseFrames();
  const frameFor = (cell: DrawioCell): string => frameOf(cell) ?? loose.find((frame) => frame !== cell && holds(frame.at, middle(cell.at)))?.id ?? "";

  const next = structuredClone(document), made = new Map<string, string>(), rowTags = new Map<string, string[]>();
  const changes: DrawioChanges = { moved: 0, bent: 0, texts: 0, looks: 0, cards: 0, lines: 0, frames: 0, hidden: 0, removed: 0, shown: 0, revived: 0, kept: 0, strokes: 0, gone: 0, left: 0, rows: 0, pages: candidates.filter((one, index) => index !== best && drawn(one.page)).length };

  /** What a card says that did not come from the app, or was drawn there anew: a name and what adds to it. */
  const kindOf = (cell: DrawioCell, name: string): BoardNode["kind"] => {
    const copied = cell.style.get(DRAWIO_KIND), shape = `${cell.style.get("shape") ?? ""} ${[...cell.style.keys()][0] ?? ""}`;
    return copied === "person" || copied === "organization" || copied === "note" ? copied : /umlactor|actor|person|user|people/i.test(shape) ? "person" : /note|document|callout/i.test(shape) ? "note" : kindOfCard(name);
  };
  const described = (cell: DrawioCell): [name: string, info: string] => {
    const texts = (cells: DrawioCell[]) => cells.flatMap((one) => one.rows.map((row) => row.text));
    if (cell.style.has(DRAWIO_KIND)) return cardWords(cell);
    const parts = partsOf(cell), [name = "", ...rest] = cell.rows.length ? texts([cell]) : texts(parts), more = cell.rows.length ? texts(parts) : [];
    // An account is all one text; a person has a name and what is said about them.
    return kindOf(cell, name) === "note" ? [[name, ...rest].join(" "), more.join("\n")] : [name, [...rest, ...more].join("\n")];
  };
  /** Everything written on a line that the app did not write there. */
  const typedOn = (line: DrawioCell) => [line, ...(under.get(line.id) ?? []).filter((part) => part.kind === "shape" && !drawioElement(part.id))];
  const saidOn = (line: DrawioCell) => [line, ...(under.get(line.id) ?? [])].flatMap((part) => (part.style.get(DRAWIO_KIND) === "caption" ? captionWords(part).map(([label]) => label) : [written(part)])).filter(Boolean).join(" ");
  const textsOf = (cell: DrawioCell): string[] => (drawioElement(cell.id) || cell.id === DRAWIO_TITLE ? wordsOf(cell) : cell.kind === "line" ? [saidOn(cell)] : found.get(cell.id) === "card" ? described(cell) : [written(cell)]);

  const digest = await digestsOf(caseId, [...page.cells, ...now.cells].flatMap((cell) => (cell.kind === "layer" ? [] : textsOf(cell))));
  const told = (text: string, before = "") => before === digest(text) || before === brief(text);
  /** A text if it was changed in draw.io, whole again where the drawing had cut it. `shown` is what the map's own drawing says there today. */
  const revised = (text: string, before: string | undefined, shown: string, whole: string, bare = (line: string) => line): string | undefined => {
    if (told(text, before)) return;
    const result = told(shown, before) ? carriedOver(bare(shown), bare(text), whole) : bare(text);
    return result === whole ? undefined : result;
  };
  /** The text at `index` of the cell of an element that the app would write as the cell `drawnAs`. */
  const rewritten = (cell: DrawioCell, index: number, whole: string, drawnAs: string) => revised(textsOf(cell)[index] ?? "", was(cell.id)?.words?.[index], shownToday.has(drawnAs) ? wordsOf(shownToday.get(drawnAs)!)[index] ?? "" : "", whole);
  /** The colour a shape was given in draw.io. */
  const recoloured = (cell: DrawioCell): DiagramColor | undefined => {
    const [fill, stroke] = lookOf(cell), [oldFill, oldStroke] = was(cell.id)?.look ?? [];
    if (oldFill === undefined) return;
    return (fill !== oldFill ? nearestColour(fill) : undefined) ?? (stroke !== oldStroke ? nearestColour(stroke) : undefined);
  };

  // Moving the whole drawing moves nothing on the map. Where there is one card alone, the title tells the two apart.
  const strideFrom = (cell: DrawioCell): Point[] => {
    const box = was(cell.id)?.box, centre = middle(cell.at);
    return box && !cell.relative && cell.kind === "shape" ? [{ x: Math.round(centre.x - at[0] - heart(box).x), y: Math.round(centre.y - at[1] - heart(box).y) }] : [];
  };
  const strides = page.cells.filter((cell) => cell.id !== DRAWIO_TITLE).flatMap(strideFrom), alike = strides.map((stride) => strides.filter((other) => same(stride, other)).length), most = Math.max(0, ...alike);
  const drift = strides.length < 2 ? here.has(DRAWIO_TITLE) ? strideFrom(here.get(DRAWIO_TITLE)!)[0] ?? { x: 0, y: 0 } : { x: 0, y: 0 } : most >= strides.length * 0.7 ? strides[alike.indexOf(most)] : { x: 0, y: 0 };
  /** From a place on the page to one on the map; a drawing from elsewhere is spread for the map's larger cards. */
  let [dx, dy, spread] = [at[0] + drift.x, at[1] + drift.y, memory?.spread ?? 1];
  const local = (p: Point): Point => ({ x: (p.x - dx) * spread, y: (p.y - dy) * spread });
  const boxed = ({ x, y, width, height }: DrawioBox) => [x - dx, y - dy, width, height];
  const slid = (cell: DrawioCell) => { const box = was(cell.id)?.box, is = boxed(cell.at); return !box || !same(heart(is), heart(box)) || !same({ x: is[2], y: is[3] }, { x: box[2], y: box[3] }); };
  /** How far an element was moved by itself. */
  const strideOf = (id: string): Point => {
    const cell = here.get(id), box = was(id)?.box;
    if (!cell || !box) return { x: 0, y: 0 };
    const [is, before] = [heart(boxed(cell.at)), heart(box)];
    return { x: is.x - before.x, y: is.y - before.y };
  };

  const title = here.get(DRAWIO_TITLE), heading = title && rewritten(title, 0, document.title, DRAWIO_TITLE);
  if (heading) { next.title = heading.slice(0, 120); changes.texts++; }

  // What an earlier state of the file had taken off the map and this one has again.
  for (const [kind, patches] of [["card", next.nodes], ["line", next.edges]] as const) for (const [id, patch] of Object.entries(patches)) {
    const cell = `${kind}-${tag(id)}`;
    if (!patch.hidden || !here.has(cell) || !remembered.get(cell)?.gone) continue;
    for (const one of kind === "line" ? Object.keys(next.edges).filter((other) => other === id || was(cell)?.says?.includes(tag(other))) : [id]) if (patches[one].hidden) { delete patches[one].hidden; changes.shown++; }
  }

  // Frames that the map knows.
  const frames = new Map<string, string>();
  for (const group of [...next.groups]) {
    const id = cellOf("frame", group.id), cell = here.get(id);
    if (!cell) {
      if (!there(id)) continue;
      next.groups = next.groups.filter((one) => one !== group);
      for (const patch of Object.values(next.nodes)) if (patch.groupId === group.id) patch.groupId = null;
      changes.removed++;
      continue;
    }
    frames.set(id, group.id);
    if (drawioElement(id) && slid(cell)) {
      const corner = local(cell.at), box = { x: place(corner.x), y: place(corner.y), width: Math.round(clamp(cell.at.width, 180, 10000)), height: Math.round(clamp(cell.at.height, 150, 10000)) };
      if (!same(box, group) || !same({ x: box.width, y: box.height }, { x: group.width, y: group.height })) { Object.assign(group, box); changes.moved++; }
    }
    const label = rewritten(cell, 0, group.label, "frame-" + tag(group.id)), color = recoloured(cell);
    if (label) { group.label = label.slice(0, 80); changes.texts++; }
    if (color && color !== group.color) { group.color = color; changes.looks++; }
  }

  // Cards that the map knows. What the file does not show stays where it is.
  const cards = new Map<string, string>(), boxes = new Map<string, Rect>(), hidden = new Set<string>(), drawnAt = new Map<string, Point>();
  const boxOf = (at: Point, below: number): Rect => ({ left: at.x - 90, right: at.x + 90, top: at.y - 66, bottom: at.y + below });
  const belowOf = (id: string, node: { label: string; subtitle: string; kind: BoardNode["kind"] }) => cardText({ ...node, label: next.nodes[id]?.label ?? node.label, subtitle: next.nodes[id]?.subtitle ?? node.subtitle }).bottom;
  /** Where the origin of a card is whose shape lies there in the file: a card has the size its text needs and keeps its middle. */
  const seatOf = (cell: DrawioCell, below: number): Point => {
    const centre = local(middle(cell.at)), mark = was(cell.id), height = drawioElement(cell.id) ? (mark?.box?.[3] ?? cell.at.height) - (mark?.spare ?? 0) : 66 + below;
    return { x: place(centre.x), y: place(centre.y + 66 - height / 2) };
  };
  const later: BoardNode[] = [], moved = new Set<string>();
  for (const node of nodes) {
    const id = cellOf("card", node.id), cell = here.get(id);
    if (!cell && there(id)) {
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
    if (!drawioElement(id)) for (const part of partsOf(cell)) cards.set(part.id, node.id);
    const seat = seatOf(cell, belowOf(node.id, node)), [name, info] = [rewritten(cell, 0, node.label, "card-" + tag(node.id)), rewritten(cell, 1, node.subtitle, "card-" + tag(node.id))], color = recoloured(cell);
    drawnAt.set(node.id, seat);
    if (slid(cell) && !same(strideOf(id), { x: 0, y: 0 }) && !same(seat, node)) { Object.assign(patch, seat); moved.add(node.id); }
    if (name) { patch.label = name.slice(0, 80); changes.texts++; }
    if (info !== undefined) { patch.subtitle = info.slice(0, 240); changes.texts++; }
    if (color && color !== node.color) { patch.color = color; changes.looks++; }
    boxes.set(node.id, boxOf(patch, belowOf(node.id, node)));
  }
  // A card put there in the drawing gives way to one that the map has moved to the same place since.
  for (const node of nodes) {
    const box = boxes.get(node.id);
    if (!box || !moved.has(node.id)) continue;
    const others = [...boxes].filter(([id]) => id !== node.id), elsewhere = others.filter(([id]) => !moved.has(id) && !same(next.nodes[id], drawnAt.get(id)!));
    if (!elsewhere.some(([, one]) => overlaps(one, box))) continue;
    const spot = clearOf(next.nodes[node.id], box.bottom - next.nodes[node.id].y, others.map(([, one]) => one));
    Object.assign(next.nodes[node.id], { x: place(spot.x), y: place(spot.y) });
    boxes.set(node.id, boxOf(spot, box.bottom - box.top - 66));
  }

  // New shapes. One the map lacks though it was drawn by hand there, and nobody took it off, was lost with an unsaved map.
  const dropped = new Set((document.dropped ?? []).map(tag)), present = new Set([...known, ...[...origin].flatMap(([id, cell]) => (onMap.has(id) ? [cell] : []))]);
  const returns = ({ id }: DrawioCell) => {
    const [, kind, name] = drawioElement(id) ?? [];
    if (!kind || !/^(?:card|frame|line)$/.test(kind) || present.has(id) || !noted.get(id)?.hand) return false;
    return remembered.has(id) ? !!remembered.get(id)!.gone : !dropped.has(name);
  };
  /** Whether a cell says what it said when the file was last read. */
  const unchanged = (cell: DrawioCell, mark: Mark | undefined) => {
    if (!mark || mark.gone) return false;
    const { box, points, look, ends, frame, words } = markOf(cell), near = (a: number[] = [], b: number[] = [], by = 1) => a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) <= by);
    return near(box, mark.box, cell.relative ? 0.01 : 1) && near(points, mark.points) && String(look ?? "") === String(mark.look ?? "") && String(ends ?? "") === String(mark.ends ?? "") && (frame ?? "") === (mark.frame ?? "")
      && textsOf(cell).every((text, index) => told(text, mark.words?.[index])) && (mark.words ?? []).length <= Math.max(1, words?.length ?? 0);
  };
  const revived = new Set(page.cells.filter(returns).map(({ id }) => id));
  /** Whether a cell is to be made an element of the map: not one that is there, was taken off it, or had no place on it before. */
  const isNew = (cell: DrawioCell) => revived.has(cell.id) || (!drawioElement(cell.id) && !(remembered.has(cell.id) && (remembered.get(cell.id)!.of || unchanged(cell, remembered.get(cell.id)))));
  const joined = new Set(page.cells.flatMap((cell) => (cell.kind === "line" ? [cell.source, cell.target] : [])));
  type New = { cell: DrawioCell; name: string; info: string; role?: DiagramRole; kind: BoardNode["kind"]; below: number; at: Point };
  const added: New[] = [];
  for (const cell of page.cells) {
    if (cell.kind !== "shape" || found.get(cell.id) !== "card" || !isNew(cell)) continue;
    const parts = partsOf(cell), copied = cell.style.has(DRAWIO_KIND), taken = nodes.some((node) => node.role === "me");
    const role = copied ? diagramRoles.find((one) => (one !== "me" || (revived.has(cell.id) && !taken)) && parts.some((part) => part.rows.some((row) => row.text === roleInfo[one].label))) : undefined;
    const [name, info] = described(cell), kind = kindOf(cell, cell.rows.length || copied ? cell.rows[0]?.text ?? "" : name);
    if (!name && !info && !joined.has(cell.id)) { changes.left++; continue; }
    // What the drawing had cut stands whole in the hint over the card.
    const [whole = "", ...rest] = revived.has(cell.id) ? cell.tip.split("\n") : [], full = [carriedOver(name, name, whole), carriedOver(info, info, rest.join("\n"))];
    const label = (full[0] || "이름 없음").slice(0, 80), subtitle = [full[0].slice(80), full[1]].filter(Boolean).join("\n").slice(0, 240), below = cardText({ label, subtitle, kind }).bottom;
    added.push({ cell, name: label, info: subtitle, role, kind, below, at: { x: 0, y: 0 } });
  }
  if (foreign && !memory && added.length) {
    // A drawing made for smaller shapes is spread until its cards lie apart, and put beside the map.
    const centres = added.map(({ cell }) => middle(cell.at));
    centres.forEach((a, i) => centres.slice(0, i).forEach((b) => { spread = Math.max(spread, Math.min(240 / Math.max(1, Math.abs(a.x - b.x)), 210 / Math.max(1, Math.abs(a.y - b.y)))); }));
    spread = Math.min(spread, 3.2);
    const bounds = nodes.length || document.groups.length ? drawingBounds(nodes, document.groups, routes) : null, from = bounds ? { x: bounds.x + bounds.width + 160, y: bounds.y + 120 } : { x: 0, y: 0 };
    dx = Math.min(...centres.map((p) => p.x)) - from.x / spread;
    dy = Math.min(...centres.map((p) => p.y)) - from.y / spread;
  }
  for (const one of added) one.at = seatOf(one.cell, one.below);
  // A shape is drawn round others as often as it holds them.
  const encloses = (cell: DrawioCell) => cell.at.width >= 240 && cell.at.height >= 170 && page.cells.some((other) => other !== cell && found.get(other.id) === "card" && other.at.width * other.at.height < cell.at.width * cell.at.height * 0.6 && holds(cell.at, middle(other.at)));
  const around = added.filter(({ cell }) => !revived.has(cell.id) && encloses(cell));
  for (const { cell } of around) found.set(cell.id, "frame");
  loose = looseFrames();
  for (const one of added.filter((one) => !around.includes(one)).sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x)) {
    if (next.manualNodes.length >= CARDS) { changes.left++; continue; }
    const spot = clearOf(one.at, one.below, [...boxes.values()]), id = "manual:" + crypto.randomUUID(), [fill, stroke] = lookOf(one.cell);
    const colour = nearestColour(fill) ?? nearestColour(stroke), usual = one.role ? roleInfo[one.role].color : undefined;
    next.manualNodes.push({ id, label: one.name, kind: one.kind });
    next.nodes[id] = { x: place(spot.x), y: place(spot.y), subtitle: one.info, ...(one.role ? { role: one.role } : {}), ...(colour && colour !== usual ? { color: colour } : {}) };
    boxes.set(id, boxOf(spot, one.below));
    drawnAt.set(id, one.at);
    made.set(one.cell.id, id);
    cards.set(one.cell.id, id);
    for (const part of partsOf(one.cell)) cards.set(part.id, id);
    if (revived.has(one.cell.id)) changes.revived++; else changes.cards++;
  }
  // Cards the map got after the file was saved give way to the drawing.
  for (const node of later) {
    const below = cardText(node).bottom, spot = clearOf(node, below, [...boxes.values()]);
    Object.assign(next.nodes[node.id], { x: place(spot.x), y: place(spot.y) });
    boxes.set(node.id, boxOf(spot, below));
  }

  const membersOf = (frame: DrawioCell) => [...cards].filter(([id]) => found.get(id) === "card" && here.has(id) && frameFor(here.get(id)!) === frame.id).map(([, id]) => id);
  /** The box of a frame that came from draw.io: as it was drawn, and wide enough for the cards that now lie in it. */
  const wideFor = (cell: DrawioCell, members: string[]) => {
    const corner = local(cell.at), inside = members.flatMap((id) => boxes.get(id) ?? []);
    const sides = [...(foreign && inside.length ? [] : [{ left: corner.x, top: corner.y, right: corner.x + cell.at.width * spread, bottom: corner.y + cell.at.height * spread }]), ...inside.map((box) => ({ left: box.left - 26, top: box.top - 70, right: box.right + 26, bottom: box.bottom + 26 }))];
    const left = Math.min(...sides.map((box) => box.left)), top = Math.min(...sides.map((box) => box.top));
    return { x: place(left), y: place(top), width: Math.round(clamp(Math.max(...sides.map((box) => box.right)) - left, 180, 10000)), height: Math.round(clamp(Math.max(...sides.map((box) => box.bottom)) - top, 150, 10000)) };
  };
  for (const group of next.groups) {
    const cell = here.get(cellOf("frame", group.id));
    if (cell && !drawioElement(cell.id) && slid(cell)) { Object.assign(group, wideFor(cell, membersOf(cell))); changes.moved++; }
  }
  for (const cell of page.cells.filter((one) => one.kind === "shape" && found.get(one.id) === "frame" && isNew(one)).sort((a, b) => size(b) - size(a))) {
    const members = membersOf(cell), again = revived.has(cell.id);
    if (next.groups.length >= FRAMES || (!members.length && !cell.rows.length)) { changes.left++; continue; }
    const id = "group:" + crypto.randomUUID(), [fill, stroke] = lookOf(cell);
    next.groups.push({ id, label: (written(cell) || "관계 묶음").slice(0, 80), ...wideFor(cell, members), color: nearestColour(fill) ?? nearestColour(stroke) ?? "slate" });
    frames.set(cell.id, id);
    made.set(cell.id, id);
    if (again) changes.revived++; else changes.frames++;
  }
  // A card belongs to the frame it was put in, and one taken out of a frame to none.
  for (const [cellId, id] of cards) {
    const cell = here.get(cellId), patch = next.nodes[id];
    if (!cell || !patch || found.get(cellId) !== "card") continue;
    const inside = frameFor(cell), group = frames.get(inside);
    if (inside === (made.has(cellId) ? "" : was(cellId)?.frame ?? "")) continue;
    if (group ? patch.groupId === group : inside || !patch.groupId || ![...frames.values()].includes(patch.groupId)) continue;
    patch.groupId = group ?? null;
    if (onMap.has(id)) moved.add(id);
  }
  changes.moved += moved.size;

  // Lines that the map knows, each with the statements it stood for in the file and those it stands for now.
  const statement = new Map(edges.map((edge) => [tag(edge.id), edge])), routeOf = new Map(routes.flatMap((route) => route.edges.map((edge) => [edge.id, route] as const)));
  const near = (p: Point | undefined): string | undefined => {
    if (!p) return;
    const shape = page.cells.filter((cell) => cell.kind === "shape" && cards.has(cell.id)).map((cell) => ({ id: cards.get(cell.id)!, away: Math.hypot(Math.max(cell.at.x - p.x, 0, p.x - cell.at.x - cell.at.width), Math.max(cell.at.y - p.y, 0, p.y - cell.at.y - cell.at.height)) }));
    return shape.sort((a, b) => a.away - b.away).find(({ away }) => away <= 24)?.id;
  };
  /** Whether the cards at both ends of a line stand on the map as they do in the drawing, so that its corners fit. */
  const asDrawn = (line: DrawioCell) => !foreign && [line.source, line.target].every((end) => { const id = cards.get(end ?? ""); return id && drawnAt.has(id) && next.nodes[id] && same(next.nodes[id], drawnAt.get(id)!); });
  const cornersOf = (points: Point[]) => points.map(local).map((p) => ({ x: place(p.x), y: place(p.y) }));
  const placed = new Set<string>(), off = new Set<BoardEdge>();
  const revise = (edge: BoardEdge, patch: DiagramEdgePatch) => { next.edges[edge.id] = { ...next.edges[edge.id], ...patch }; };
  const takeOff = (edge: BoardEdge) => {
    if (off.has(edge)) return;
    off.add(edge);
    if (edge.manual) { next.manualEdges = next.manualEdges.filter((one) => one.id !== edge.id); delete next.edges[edge.id]; changes.removed++; }
    else { revise(edge, { hidden: true }); changes.hidden++; }
  };
  // A line goes by the statement that placed it; when that is off the map, by the next one it stood for.
  const orphans = [...noted].flatMap(([id, { says }]): Array<[string, BoardEdge]> => {
    const lead = id.startsWith("line-") && !present.has(id) && !revived.has(id) ? says?.flatMap((one) => statement.get(one) ?? [])[0] : undefined;
    if (lead) present.add(id);
    return lead ? [[id, lead]] : [];
  });
  for (const [id, lead] of [...edges.map((edge) => [cellOf("line", edge.id), edge] as const), ...orphans]) {
    const cell = here.get(id), mark = was(id), name = drawioElement(id)?.[2];
    if (cell ? cell.kind !== "line" : !there(id)) continue;
    if (hidden.has(lead.source) || hidden.has(lead.target)) continue;
    const said = [...new Set([lead, ...(mark?.says ?? []).flatMap((one) => statement.get(one) ?? []), ...(cell && name && routeOf.get(lead.id)?.id === lead.id ? routeOf.get(lead.id)!.edges : [])])].filter((edge) => !off.has(edge));
    if (!cell) { said.forEach(takeOff); continue; }
    // Its ends.
    const look = lookOf(cell), old = mark?.look ?? look, turned = look[3] !== old[3] || look[4] !== old[4], reversed = !name && !!old[3] && !old[4];
    const usual = reversed ? [lead.target, lead.source] : [lead.source, lead.target], before = mark?.ends ?? usual.map((end) => cellOf("card", end));
    const retied = short(cell.source) !== short(before[0]) || short(cell.target) !== short(before[1]);
    const [from, to] = retied ? [cards.get(cell.source ?? "") ?? near(cell.from) ?? usual[0], cards.get(cell.target ?? "") ?? near(cell.to) ?? usual[1]] : usual;
    let bends = cell.points, fits = true;
    if ((retied && (from !== usual[0] || to !== usual[1])) || turned) {
      const hand = next.manualEdges.find((edge) => edge.id === lead.id), back = !!look[3] && !look[4];
      if (hand && from !== to) {
        [hand.source, hand.target] = back ? [to, from] : [from, to];
        if (turned) hand.directed = look[3] !== look[4];
        if (back) bends = [...bends].reverse();
        changes.looks++;
      } else { changes.kept++; fits = from === lead.source && to === lead.target; }
    }
    // Its shape and its way.
    if (look[2] !== old[2]) { for (const edge of said) revise(edge, { route: look[2] as "elbow" | "straight" }); changes.bent++; }
    const points = cell.points.map((p) => ({ x: p.x - dx, y: p.y - dy })), base = mark?.points ?? points.flatMap((p) => [p.x, p.y]), stride = points.length && base.length ? { x: points[0].x - base[0], y: points[0].y - base[1] } : { x: 0, y: 0 };
    const carried = points.length * 2 === base.length && points.every((p, index) => same(p, { x: base[index * 2] + stride.x, y: base[index * 2 + 1] + stride.y }))
      && [{ x: 0, y: 0 }, { x: -drift.x, y: -drift.y }, strideOf(short(cell.source)), strideOf(short(cell.target))].some((one) => same(one, stride));
    if (fits && !carried && (name || asDrawn(cell))) {
      const { viaX: _x, viaY: _y, points: _p, ...patch } = next.edges[lead.id] ?? {}, corners = cornersOf(bends);
      next.edges[lead.id] = corners.length && corners.length <= LINE_CORNERS ? { ...patch, points: corners } : patch;
      placed.add(lead.id);
      changes.bent++;
    }
    // Its words.
    if (!name) {
      const label = rewritten(cell, 0, lead.label, "");
      if (label !== undefined) { revise(lead, { label: label.slice(0, 120) }); changes.texts++; }
    } else {
      const text = here.get("text-" + name), caption = was("text-" + name), typed = typedOn(cell).map((part) => ({ text: written(part), before: was(part.id)?.words?.[0] })), fresh = typed.filter(({ text: words, before: last }) => !told(words, last));
      if (text?.relative && caption?.box && (Math.abs(text.box.x - caption.box[0]) > 0.002 || Math.abs(text.box.y - caption.box[1]) > 1 || !same(text.offset, { x: caption.box[2], y: caption.box[3] }))) {
        const spot = local(ridingAt(text, pathOf(cell, here)));
        revise(lead, { labelX: place(spot.x), labelY: place(spot.y) });
        placed.add(lead.id);
        changes.moved++;
      }
      const count = Math.ceil((caption?.words?.length ?? 0) / 2), listed = (caption?.says ?? mark?.says ?? [name]).slice(0, count);
      const edgeOf = (one: string) => statement.get(one) ?? (one === name && origin.has(lead.id) ? lead : undefined);
      if (text) {
        const rows = captionWords(text), pairs = pairedRows(rows, listed.map((one, index) => ({ edge: edgeOf(one), label: caption?.words?.[index * 2], note: caption?.words?.[index * 2 + 1] })), told);
        rowTags.set(text.id, rows.map((_, row) => listed[pairs.indexOf(row)] ?? ""));
        listed.forEach((one, index) => {
          const edge = edgeOf(one), row = rows[pairs[index]];
          if (!edge) return;
          if (!row) {
            // A line without words says nothing; a statement whose row was struck out from among others is taken off.
            if (rows.length) takeOff(edge); else if (edge.label || edge.detail) { revise(edge, { label: "", detail: "" }); changes.texts++; }
            return;
          }
          const route = routeOf.get(edge.id), drawnAs = route && shownToday.get("text-" + tag(route.id)), shown = drawnAs && captionWords(drawnAs)[route.edges.findIndex((one) => one.id === edge.id)];
          const label = revised(row[0], caption?.words?.[index * 2], shown?.[0] ?? "", edge.label);
          if (label !== undefined) { revise(edge, { label: label.slice(0, 120) }); changes.texts++; }
          // Under it the note gives the detail and, after it, how the statement was made, which is not for a hand to change.
          const detail = revised(row[1], caption?.words?.[index * 2 + 1], shown?.[1] ?? "", edge.detail, withoutNotes);
          if (detail !== undefined) { revise(edge, { detail: detail.slice(0, 160) }); changes.texts++; }
        });
        changes.rows += rows.filter((row, index) => !pairs.includes(index) && !(remembered.get(text.id)?.words ?? []).includes(brief(row[0]))).length;
      } else if (there("text-" + name)) {
        // Its words deleted, or typed on the line itself in their place.
        const label = typed.map((part) => part.text).filter(Boolean).join(" ").slice(0, 120), several = listed.flatMap((one) => edgeOf(one) ?? []), all = several.length ? several : [lead];
        if (label || all.some((edge) => edge.label || edge.detail)) { all.forEach((edge, index) => revise(edge, { label: index ? "" : label, ...(index || !label ? { detail: "" } : {}) })); changes.texts++; }
        fresh.length = 0;
      }
      // Typed beside its caption, a text adds to what the line says; on a line drawn by hand without one it is the caption.
      for (const { text: words, before: last } of fresh) {
        const current = { ...lead, ...next.edges[lead.id] };
        if ((lead.manual && !text) || (last && told(current.label, last))) revise(lead, { label: words.slice(0, 120) });
        else {
          const parts = (current.detail ?? "").split(" · ").filter(Boolean), at = last ? parts.findIndex((part) => told(part, last)) : -1;
          if (at >= 0) parts.splice(at, 1, ...(words ? [words] : [])); else if (words) parts.push(words); else continue;
          revise(lead, { detail: parts.join(" · ").slice(0, 160) });
        }
        changes.texts++;
      }
    }
    // Its colour and its stroke.
    const colour = look[0] !== old[0] ? nearestColour(look[0]) : undefined;
    if (colour && said.some((edge) => edge.color !== colour)) { for (const edge of said) if (!off.has(edge)) revise(edge, { color: colour }); changes.looks++; }
    if (look[1] !== old[1]) changes.strokes++;
  }

  // New lines.
  for (const cell of page.cells) {
    if (cell.kind !== "line" || !isNew(cell)) continue;
    const [from, to] = [cards.get(cell.source ?? "") ?? (cell.source ? undefined : near(cell.from)), cards.get(cell.target ?? "") ?? (cell.target ? undefined : near(cell.to))];
    if (!from || !to || from === to || next.manualEdges.length >= LINES) { changes.left++; continue; }
    const id = "manual:" + crypto.randomUUID(), [stroke, , route, start, end] = lookOf(cell), back = !!start && !end, colour = nearestColour(stroke);
    const caption = revived.has(cell.id) ? (under.get(cell.id) ?? []).find((part) => part.style.get(DRAWIO_KIND) === "caption") : undefined, notes = caption ? captionWords(caption).map(([, note]) => withoutNotes(note)).filter(Boolean).join(" · ") : "";
    const text = saidOn(cell), label = (caption ? carriedOver(text, text, caption.tip.split("\n")[0].replace(notes && notes.length ? " · " + notes : /$/, "")) : text).slice(0, 120);
    next.manualEdges.push({ id, source: back ? to : from, target: back ? from : to, label: label || "연결", directed: !!start !== !!end });
    const points = asDrawn(cell) ? cornersOf(cell.points) : [];
    if (back) points.reverse();
    next.edges[id] = { ...(route !== (next.lines ?? "elbow") ? { route: route as "elbow" | "straight" } : {}), ...(label ? {} : { label }), ...(notes ? { detail: notes.slice(0, 160) } : {}), ...(colour && colour !== relationInfo.other.color ? { color: colour } : {}), ...(points.length && points.length <= LINE_CORNERS ? { points } : {}) };
    made.set(cell.id, id);
    if (revived.has(cell.id)) changes.revived++; else changes.lines++;
  }

  carryLines({ nodes, edges }, next, placed);
  changes.gone += page.cells.filter((cell) => (/^(?:card|frame|line)$/.test(drawioElement(cell.id)?.[1] ?? "") ? !known.has(cell.id) : !!remembered.get(cell.id)?.of) && !present.has(cell.id) && !made.has(cell.id) && !(memory && unchanged(cell, was(cell.id)))).length;

  // A map that takes nothing over is left as it was, its cards not even pinned where they are.
  const { gone: _gone, left: _left, kept: _kept, strokes: _strokes, rows: _rows, pages: _pages, ...taken } = changes;
  if (!Object.values(taken).some(Boolean)) return { document, changes };

  // What the file said, for the next time it is read: only what its own note does not say already.
  function markOf(cell: DrawioCell): Mark {
    const words = textsOf(cell).slice(0, 80).map(brief), look = lookOf(cell);
    return cell.kind === "line" ? { look, points: cell.points.slice(0, 200).flatMap((p) => [tenth(p.x - dx), tenth(p.y - dy)]), ends: [short(cell.source), short(cell.target)], words }
      : cell.relative ? { box: [cell.box.x, cell.box.y, cell.offset.x, cell.offset.y], words, ...(rowTags.has(cell.id) ? { says: rowTags.get(cell.id)!.slice(0, 40) } : {}) }
      : { box: boxed(cell.at).map(tenth), words, look, frame: short(found.get(cell.id) === "card" ? frameFor(cell) : "") };
  }
  const cells: Drawing["cells"] = [];
  for (const cell of page.cells) {
    const kind = drawioElement(cell.id)?.[1], shape = found.get(cell.id), rider = here.get(cell.parent)?.kind === "line" && !!drawioElement(cell.parent), of = made.get(cell.id) ?? remembered.get(cell.id)?.of;
    if (cell.kind === "layer" || !cell.id || cell.id.length > MOST_KEPT.cellId || kind === "role" || kind === "strike" || [DRAWIO_FACTS, DRAWIO_LEGEND].includes(cell.id) || (!kind && cell.id !== DRAWIO_TITLE && cell.kind === "shape" && shape !== "card" && shape !== "frame" && !rider)) continue;
    if (!of && unchanged(cell, noted.get(cell.id))) continue;
    cells.push({ id: cell.id, ...(of ? { of } : {}), ...markOf(cell) });
  }
  for (const id of new Set([...noted.keys(), ...remembered.keys()])) if (!here.has(id) && note?.cells[id] && id.length <= MOST_KEPT.cellId) cells.push({ id, gone: true });
  cells.sort((a, b) => Number(!!b.of) - Number(!!a.of));
  const drawings: Drawing[] = [{ key: page.id.slice(0, 200), at: [tenth(dx), tenth(dy)], ...(foreign ? { spread } : {}), cells: cells.slice(0, MOST_KEPT.cells) }];
  for (const one of [...(document.drawings ?? [])].reverse()) if (one !== memory && drawings.length < MOST_KEPT.drawings && drawings.reduce((sum, { cells: { length } }) => sum + length, one.cells.length) <= MEMORY) drawings.unshift(one);
  next.drawings = drawings;

  const result = diagramSchema.safeParse(next);
  if (!result.success) throw Error("파일의 내용이 관계도에 담을 수 있는 크기를 넘어요. 카드와 선을 줄인 뒤 다시 골라 주세요.");
  return { document: result.data, changes };
}

/** For each statement of a caption the row that stands for it now, or -1: the one that says the same, else the one most like it, else the next one left. */
function pairedRows(rows: Array<[label: string, note: string]>, statements: Array<{ edge?: BoardEdge; label?: string; note?: string }>, told: (text: string, before?: string) => boolean): number[] {
  const pairs = statements.map(() => -1), free = new Set(rows.keys());
  const pair = (index: number, row: number) => { pairs[index] = row; free.delete(row); };
  for (const strict of [true, false]) statements.forEach(({ label, note }, index) => {
    const row = pairs[index] < 0 ? [...free].find((at) => told(rows[at][0], label) && (!strict || told(rows[at][1], note))) : undefined;
    if (row !== undefined) pair(index, row);
  });
  const likely = statements.flatMap(({ edge }, index) => (pairs[index] < 0 && edge ? [...free].map((row) => ({ index, row, share: likeness(edge.label, rows[row][0]) })) : [])).filter(({ share }) => share >= 0.3).sort((a, b) => b.share - a.share);
  for (const { index, row } of likely) if (pairs[index] < 0 && free.has(row)) pair(index, row);
  statements.forEach((_, index) => { const [row] = free; if (pairs[index] < 0 && row !== undefined) pair(index, row); });
  return pairs;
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
    changes.revived ? `관계도에 없던 직접 그린 요소 ${changes.revived}개를 파일에서 되살렸어요.` : "", changes.shown ? `숨겼던 기록 요소 ${changes.shown}개를 다시 표시했어요.` : "",
    changes.hidden ? `파일에서 지운 기록 요소 ${changes.hidden}개는 숨겼어요. ‘정렬·버전’에서 다시 표시할 수 있어요.` : "", changes.removed ? `직접 그린 요소 ${changes.removed}개를 지웠어요.` : "",
    changes.kept ? `기록에서 온 선 ${changes.kept}개는 잇는 대상과 방향을 그대로 두었어요.` : "",
    changes.strokes ? "실선과 점선은 원문을 확인했는지를 나타내므로 바꾸지 않았어요." : "",
  ].filter(Boolean);
  const aside = [...count("지금 관계도에 없는 요소", changes.gone, "개"), ...count("옮길 수 없는 도형이나 선", changes.left, "개"), ...count("이어진 진술이 없는 글", changes.rows, "줄"), ...count("다른 페이지", changes.pages, "쪽")];
  const apart = aside.length ? `${aside.reduce((text, part) => (text ? `${text}${/개$/.test(text) ? "와" : "과"} ${part}` : part), "")}${/개$/.test(aside[aside.length - 1]) ? "는" : "은"} 가져오지 않았어요.` : "";
  if (!said.length) return ["파일에서 바뀐 내용이 없어요.", apart].filter(Boolean).join(" ");
  return ["draw.io 파일을 반영했어요.", ...said, apart].filter(Boolean).join(" ");
}
