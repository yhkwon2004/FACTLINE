/**
 * The relationship map as a draw.io (diagrams.net) file, so that it can be finished in a full drawing tool.
 *
 * The file is put together on the device. It holds what the picture shows, each card, frame, line and caption as a
 * shape draw.io can move and edit, and nothing else: no sentence quoted from a record, no material and no id that
 * tells whose it is. An element carries a digest of its id, salted with the case's own id, by which the map knows it
 * again when the file is brought back (DiagramDrawioMerge). A note on the page says where everything stood and, in
 * digests alone, what it said, so that what was changed in draw.io can be told from what the app has changed since.
 */
import { z } from "zod";
import type { DiagramDocument } from "./DiagramDocument";
import { faded, frameLook, inkOf, rimOf, tintOf, type BoardNode, type Point } from "./DiagramLayout";
import { legendOf, MIXED_LABEL } from "./DiagramLegend";
import { relationInfo, roleInfo } from "./DiagramRoles";
import { captionWords, cardWords, DRAWIO_KIND, DRAWIO_NOTE, readDrawio, type DrawioCell, type DrawioPage } from "./DiagramDrawioRead";
import { cardText, DASHES, drawingBounds, GUESS, MIXED, outlineOf, type Rect, type Route } from "./DiagramRouting";
import { wrapDiagramText } from "./DiagramText";
import { isSourceFrame } from "./StructureLayout";

/** What the map says about reading it; it goes with every copy that leaves the app. */
export const READING_NOTE = "관계도를 해석할 때는 연결된 원문과 진술 방식을 함께 확인하세요.";
/** The ids of the title, of what stands under it and of the text that explains the colours and the marks. None comes back as a card. */
export const DRAWIO_TITLE = "map-title", DRAWIO_LEGEND = "map-legend", DRAWIO_FACTS = "map-facts";
const FONT = "Pretendard, Malgun Gothic, Apple SD Gothic Neo, sans-serif";
const TEXT = "#182435", QUIET = "#475569";

/** A short digest of every id. Without the case's id it cannot be traced back, not even by trying names. */
export async function drawioTags(caseId: string, ids: Iterable<string>): Promise<Map<string, string>> {
  const encoder = new TextEncoder();
  return new Map(await Promise.all([...new Set(ids)].map(async (id) => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(caseId + "\n" + id)));
    return [id, [...digest.subarray(0, 10)].map((byte) => byte.toString(16).padStart(2, "0")).join("")] as const;
  })));
}

const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "\n": "&#10;", "\r": "&#13;", "\t": "&#9;" };
/** A text without what no XML file can hold, such as a control character that was pasted with it. */
export const plainXml = (text: string) => text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "");
const attribute = (text: string) => plainXml(text).replace(/[&<>"\n\r\t]/g, (letter) => entities[letter]);
const html = (text: string) => text.replace(/[&<>"]/g, (letter) => entities[letter]);
const number = (value: number) => String(Math.round(value * 100) / 100);

type Style = Record<string, string | number>;
const styled = (style: Style) => Object.entries(style).map(([key, value]) => (value === "" ? key : key + "=" + value) + ";").join("");
type Box = { x: number; y: number; width: number; height: number };
const boxed = (rect: Rect): Box => ({ x: rect.left, y: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top });
const geometry = (box: Box, more = "", inner = "") =>
  `<mxGeometry x="${number(box.x)}" y="${number(box.y)}" width="${number(box.width)}" height="${number(box.height)}"${more} as="geometry"${inner ? `>${inner}</mxGeometry>` : "/>"}`;
/** A shape. Text that the picture cuts short is given whole as the shape's tooltip. */
function vertex(id: string, parent: string, value: string, style: Style, geometryXml: string, tooltip = "", flags = "") {
  const cell = `<mxCell${tooltip ? "" : ` id="${id}" value="${attribute(value)}"`} style="${attribute(styled(style))}" vertex="1"${flags} parent="${parent}">${geometryXml}</mxCell>`;
  return tooltip ? `<object label="${attribute(value)}" tooltip="${attribute(tooltip)}" id="${id}">${cell}</object>` : cell;
}

/** The inner outline of a card; "나" has a ring round it that draw.io's card goes without. */
export const shapeBox = (node: BoardNode): Rect => outlineOf(node, 0);

/** Where a line that ran from `inner` to `end` meets the outline of `box`. */
function onto(inner: Point, end: Point, box: Rect): Point {
  const dx = end.x - inner.x, dy = end.y - inner.y;
  let share = 1;
  // The line stops a little short of the card: go on until it touches it.
  const reach = [dx > 0 ? (box.left - inner.x) / dx : dx < 0 ? (box.right - inner.x) / dx : -Infinity, dy > 0 ? (box.top - inner.y) / dy : dy < 0 ? (box.bottom - inner.y) / dy : -Infinity];
  const first = Math.max(...reach);
  if (Number.isFinite(first)) share = first;
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
  return { x: clamp(inner.x + dx * share, box.left, box.right), y: clamp(inner.y + dy * share, box.top, box.bottom) };
}

/** Rows of `text` as HTML. Breaks that only make it fit are marked as `labelRows` reads them, those of the text itself are not. */
function rowsOf(rows: string[], text: string) {
  let at = 0;
  return rows.map((row, index) => {
    at = Math.max(at, text.indexOf(row, at)) + row.length;
    const gap = /^\s*/.exec(text.slice(at))![0];
    return html(row) + (index === rows.length - 1 ? "" : gap.includes("\n") ? "<br>" : gap ? "\u200b\u200b<br>" : "\u200b<br>");
  }).join("");
}
function cardLabel(node: BoardNode) {
  const { names, info, step } = cardText(node);
  return `<div style="line-height:${step}px">${rowsOf(names, node.label)}</div>` +
    (info.length ? `<div style="font-size:14px;font-weight:400;color:${QUIET};line-height:17px;margin-top:4px">${rowsOf(info, node.subtitle)}</div>` : "");
}

/** The caption of a line, a row for each of its statements. */
function captionLabel(route: Route) {
  const listed = route.caption.rows.length > 1;
  const rows = route.caption.rows.map((row) => {
    const ink = inkOf(row.edge.color), mark = listed ? `<span style="color:${ink}">●</span> ` : "", guess = row.guess ? `<span style="color:#64748b">${GUESS}</span>` : "";
    const note = row.note ? `<div style="font-size:15px;font-weight:${row.edge.detail ? 600 : 500};color:${row.edge.detail ? ink : QUIET};line-height:19px${listed ? ";padding-left:16px" : ""}">${html(row.note)}${row.lines.length ? "" : guess}</div>` : "";
    return `<div style="line-height:${listed ? 20 : 22}px${listed ? ";margin-bottom:6px" : ""}">${mark}${rowsOf(row.lines, row.edge.label).replaceAll("<br>", listed ? "<br>&nbsp;&nbsp;&nbsp;&nbsp;" : "<br>")}${row.lines.length ? guess : ""}${note}</div>`;
  });
  if (route.caption.more) rows.push(`<div style="font-size:14px;color:${QUIET}">외 ${route.caption.more}건</div>`);
  return rows.join("");
}

const measure = z.number().finite();
const noteSchema = z.object({
  v: z.literal(1),
  /** The tag of the case itself, by which a file is known to be of it even when nothing in it is on the map any more. */
  case: z.string().optional(),
  /** How far the drawing was moved to begin at the paper's corner. */
  at: z.tuple([measure, measure]),
  cells: z.record(z.string(), z.object({
    /** Its box; on a line, its share of the way along it and its distance from there. */
    box: z.array(measure).length(4).optional(),
    /** How much taller a card is drawn than what it shows. */
    spare: measure.optional(),
    /** Digests of its texts. */
    words: z.array(z.string()).optional(),
    look: z.array(z.string()).optional(),
    points: z.array(measure).optional(),
    /** The tags of the statements a line stands for. */
    says: z.array(z.string()).optional(),
    /** What a line runs from and to. */
    ends: z.tuple([z.string(), z.string()]).optional(),
    /** The frame a card lies in. */
    frame: z.string().optional(),
    /** Drawn by hand: the file is all there is of it if the map was never saved. */
    hand: z.boolean().optional(),
  })),
});
export type DrawioNote = z.infer<typeof noteSchema>;
export type DrawioMark = DrawioNote["cells"][string];

/** An element the app wrote, by its id in the file. */
export const drawioElement = (id: string) => /^(frame|card|role|line|text|strike)-([0-9a-f]{20})$/.exec(id);
/** What a line or a shape looks like, as far as the map can take it over. */
export function lookOf({ kind, style }: DrawioCell): string[] {
  const colour = (key: string) => (style.get(key) ?? "").toLowerCase().slice(0, 60);
  if (kind !== "line") return [colour("fillColor"), colour("strokeColor")];
  const head = (key: string, usual: string) => (["", "none"].includes(style.get(key) ?? usual) ? "" : "head");
  return [colour("strokeColor"), style.get("dashed") === "1" ? "dashed" : "", /orth|elbow|segment|entity|isometric|loop|side|top/i.test(style.get("edgeStyle") ?? "") ? "elbow" : "straight", head("startArrow", "none"), head("endArrow", "classic")];
}
/** The texts of an element, each of which can be changed for itself. */
export function wordsOf(cell: DrawioCell): string[] {
  const kind = drawioElement(cell.id)?.[1];
  return kind === "card" ? cardWords(cell) : kind === "text" ? captionWords(cell).flat() : [cell.rows.map((row) => row.text).join(" ")];
}
/** Digests of texts that, like those of the ids, say nothing without the case's own id. */
export async function digestsOf(caseId: string, texts: Iterable<string>) {
  const digests = await drawioTags(caseId, texts);
  return (text: string) => (text && digests.has(text) ? digests.get(text)!.slice(0, 12) : "");
}
async function noteOn(page: DrawioPage, caseId: string, at: Point, more: Map<string, Partial<DrawioMark>>): Promise<string> {
  const cells = page.cells.filter((cell) => cell.id === DRAWIO_TITLE || /^(?:frame|card|line|text)$/.test(drawioElement(cell.id)?.[1] ?? ""));
  const digest = await digestsOf(caseId, cells.flatMap(wordsOf)), mark = (await drawioTags(caseId, [""])).get("");
  const note: DrawioNote = { v: 1, case: mark, at: [at.x, at.y], cells: Object.fromEntries(cells.map((cell): [string, DrawioMark] => [cell.id, { ...more.get(cell.id), ...(cell.kind === "line"
    ? { look: lookOf(cell), points: cell.points.flatMap((p) => [p.x, p.y]), ends: [cell.source ?? "", cell.target ?? ""] }
    : { box: cell.relative ? [cell.box.x, cell.box.y, cell.offset.x, cell.offset.y] : [cell.at.x, cell.at.y, cell.at.width, cell.at.height], words: wordsOf(cell).map(digest), ...(cell.relative ? {} : { look: lookOf(cell) }) }) }])) };
  return btoa(JSON.stringify(note));
}
/** The app's note on a page, or null when there is none it can use. */
export function readNote(page: DrawioPage): DrawioNote | null {
  try { return noteSchema.parse(JSON.parse(atob(page.note))); } catch { return null; }
}

export type DrawioMap = {
  /** The id of the case, which stays out of the file. */
  caseId: string;
  nodes: BoardNode[];
  routes: Route[];
  document: DiagramDocument;
  /** What the sheet says of itself under its title (factsOf). */
  facts?: string[];
  /** The picture on each card (a silhouette, a photo, a sign) as an SVG in a data URI, by the card's id. */
  pictures: Map<string, string>;
};

/** The picture's box above the origin of a card: what `pictures` have to be drawn in. */
export const PICTURE_BOX = { x: -27, y: -57, width: 54, height: 54 };

export async function drawioFile({ caseId, nodes, routes, document, pictures, facts = [] }: DrawioMap): Promise<string> {
  const tags = await drawioTags(caseId, [...nodes, ...document.groups, ...routes.flatMap((route) => [route, ...route.edges])].map(({ id }) => id));
  const bounds = drawingBounds(nodes, document.groups, routes), titles = wrapDiagramText(document.title, Math.max(16, Math.floor(bounds.width / 24)), 3);
  const said = facts.length ? wrapDiagramText(facts.join(" · "), Math.max(24, Math.floor(Math.max(320, bounds.width - 40) / 15)), 3) : [];
  const heading = titles.length * 32 + 14 + said.length * 20, tens = (value: number) => Math.round(value / 10) * 10;
  // The sheet starts at the paper's corner; draw.io prints it as one page.
  const dx = tens(20 - bounds.x), dy = tens(20 + heading - bounds.y);
  const tagOf = (id: string) => tags.get(id) ?? "", moved = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy });
  const frames = new Map(document.groups.map((group) => [group.id, { cell: "frame-" + tagOf(group.id), at: moved(group) }]));
  const frameOf = (node: BoardNode | undefined) => (node?.groupId ? frames.get(node.groupId) : undefined);
  const cards = new Map(nodes.map((node) => [node.id, node]));
  const cells: string[] = [];

  cells.push(vertex(DRAWIO_TITLE, "1", html(document.title), { text: "", html: 1, align: "left", verticalAlign: "middle", whiteSpace: "wrap", fontFamily: FONT, fontSize: 24, fontStyle: 1, fontColor: TEXT, connectable: 0 },
    geometry({ x: 40, y: 20, width: Math.max(320, bounds.width - 40), height: titles.length * 32 })));
  if (said.length) cells.push(vertex(DRAWIO_FACTS, "1", said.map(html).join("<br>"), { text: "", html: 1, align: "left", verticalAlign: "top", whiteSpace: "wrap", fontFamily: FONT, fontSize: 14, fontColor: QUIET, connectable: 0 },
    geometry({ x: 40, y: 20 + titles.length * 32, width: Math.max(320, bounds.width - 40), height: said.length * 20 })));
  for (const group of document.groups) {
    const { ink, rim, fill: tint } = frameLook(group.color), { cell, at } = frames.get(group.id)!;
    cells.push(vertex(cell, "1", html(group.label), {
      swimlane: "", html: 1, startSize: 48, horizontal: 1, rounded: 1, absoluteArcSize: 1, arcSize: 28, container: 1, collapsible: 0, recursiveResize: 0,
      fillColor: tint, swimlaneFillColor: tint, strokeColor: rim, strokeWidth: 1.4, fontFamily: FONT, fontSize: 20, fontStyle: 1, fontColor: ink, align: "left", spacingLeft: 14,
    }, geometry({ ...at, width: group.width, height: group.height })));
  }

  // Lines lie under the cards, and the dashed ones last: draw.io breaks the later of two lines that cross.
  const order = [...routes].reverse().sort((a, b) => Number(a.dashed) - Number(b.dashed));
  const lines = order.map((route) => {
    // The line runs the way of the statement that places it; others joined in it may name its ends the other way round.
    const lead = route.edges.find((edge) => edge.id === route.id)!, from = cards.get(lead.source)!, to = cards.get(lead.target)!;
    const a = shapeBox(from), b = shapeBox(to), inside = frameOf(from) && frameOf(from) === frameOf(to) ? frameOf(from) : undefined;
    const points = route.points, ends = [onto(points[1], points[0], a), onto(points[points.length - 2], points[points.length - 1], b)];
    const share = (p: Point, box: Rect) => [(p.x - box.left) / (box.right - box.left), (p.y - box.top) / (box.bottom - box.top)].map((value) => Math.round(value * 1e5) / 1e5);
    const [exitX, exitY] = share(ends[0], a), [entryX, entryY] = share(ends[1], b), ink = inkOf(route.color), tag = tagOf(route.id);
    const origin = inside ? { x: inside.at.x - dx, y: inside.at.y - dy } : { x: -dx, y: -dy }, local = (p: Point): Point => ({ x: p.x - origin.x, y: p.y - origin.y });
    const style: Style = {
      edgeStyle: lead.route === "elbow" ? "orthogonalEdgeStyle" : "none", rounded: 1, arcSize: lead.route === "elbow" ? 28 : 92, orthogonalLoop: 1, jettySize: "auto", html: 1,
      exitX, exitY, exitDx: 0, exitDy: 0, exitPerimeter: 0, entryX, entryY, entryDx: 0, entryDy: 0, entryPerimeter: 0,
      strokeColor: ink, strokeWidth: route.dashed ? 2.5 : 3.1, ...(route.dashed ? { dashed: 1, fixDash: 1, dashPattern: DASHES } : {}),
      startArrow: "none", endArrow: !route.directed ? "none" : route.open ? "block" : "classic", endFill: route.open ? 0 : 1, endSize: 9,
      jumpStyle: "gap", jumpSize: 14, fontFamily: FONT, fontSize: 15, fontColor: TEXT,
    };
    const bends = points.slice(1, -1).map(local).map((p) => `<mxPoint x="${number(p.x)}" y="${number(p.y)}"/>`).join("");
    const edge = `<mxCell id="line-${tag}" value="" style="${attribute(styled(style))}" edge="1" parent="${inside ? inside.cell : "1"}" source="card-${tagOf(from.id)}" target="card-${tagOf(to.id)}">` +
      `<mxGeometry relative="1" as="geometry">${bends ? `<Array as="points">${bends}</Array>` : ""}</mxGeometry></mxCell>`;
    // What rides on a line is placed by its share of the way along it, and a distance from there.
    const path = [ends[0], ...points.slice(1, -1), ends[1]], lengths = path.slice(1).map((p, index) => Math.hypot(p.x - path[index].x, p.y - path[index].y)), total = lengths.reduce((sum, length) => sum + length, 0) || 1;
    const riding = (at: Point, width: number, height: number) => {
      let best = { along: 0, foot: path[0], away: Infinity }, run = 0;
      lengths.forEach((length, index) => {
        const p = path[index], q = path[index + 1], t = length ? Math.max(0, Math.min(1, ((at.x - p.x) * (q.x - p.x) + (at.y - p.y) * (q.y - p.y)) / (length * length))) : 0;
        const foot = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }, away = Math.hypot(foot.x - at.x, foot.y - at.y);
        if (away < best.away) best = { along: run + length * t, foot, away };
        run += length;
      });
      return geometry({ x: (best.along / total) * 2 - 1, y: 0, width, height }, ' relative="1"', `<mxPoint x="${number(at.x - best.foot.x - width / 2)}" y="${number(at.y - best.foot.y - height / 2)}" as="offset"/>`)
        // The share along the line needs more places than a length does.
        .replace(/ x="[^"]*"/, ` x="${Math.round(((best.along / total) * 2 - 1) * 1e5) / 1e5}"`);
    };
    const riders: string[] = [];
    if (route.struck) riders.push(vertex("strike-" + tag, "line-" + tag, "", { shape: "umlDestroy", html: 1, fillColor: "none", strokeColor: ink, strokeWidth: 2.6 }, riding(route.struck, 14, 14), "", ' connectable="0"'));
    if (route.caption.width) {
      const listed = route.caption.rows.length > 1, cut = route.caption.more > 0 || route.caption.rows.some((row) => row.lines.length > 0 && row.lines.join("").replace(/\s/g, "") !== row.edge.label.replace(/\s/g, ""));
      riders.push(vertex("text-" + tag, "line-" + tag, captionLabel(route), {
        [DRAWIO_KIND]: "caption", rounded: 1, absoluteArcSize: 1, arcSize: 16, html: 1, whiteSpace: "wrap", fillColor: "#ffffff", strokeColor: faded(ink, 0.45), strokeWidth: 1.3, fontFamily: FONT, fontSize: listed ? 15 : 17, fontStyle: 1, fontColor: "#1f2937",
        align: listed ? "left" : "center", verticalAlign: listed ? "top" : "middle", spacing: 0, ...(listed ? { spacingLeft: 9, spacingTop: 8 } : {}),
      }, riding(route.label, route.caption.width + 8, route.caption.height), cut ? route.edges.map((edge) => [edge.label, edge.detail].filter(Boolean).join(" · ")).join("\n") : "", ' connectable="0"'));
    }
    return { inside: !!inside, xml: edge + riders.join("") };
  });
  cells.push(...lines.filter((line) => line.inside).map((line) => line.xml));

  for (const node of nodes) {
    const frame = frameOf(node), { color } = node, ink = inkOf(color);
    const box = boxed(shapeBox(node)), at = frame ? { ...box, x: box.x + dx - frame.at.x, y: box.y + dy - frame.at.y } : { ...box, x: box.x + dx, y: box.y + dy };
    const text = cardText(node), picture = pictures.get(node.id), tag = tagOf(node.id), me = node.role === "me", spare = (node.spare ?? 0) / 2;
    const whole = [node.label, node.subtitle].filter(Boolean).join("\n"), cut = [...text.names, ...text.info].join("").replace(/\s/g, "") !== whole.replace(/\s/g, "");
    cells.push(vertex("card-" + tag, frame ? frame.cell : "1", cardLabel(node), {
      shape: "label", [DRAWIO_KIND]: node.kind, rounded: 1, absoluteArcSize: 1, arcSize: node.kind === "note" ? 16 : 28, whiteSpace: "wrap", html: 1, container: 0, collapsible: 0, recursiveResize: 0,
      fillColor: me ? tintOf(color) : "#ffffff", strokeColor: rimOf(color), strokeWidth: me ? 3 : 1.7, fontFamily: FONT, fontSize: text.size, fontStyle: 1, fontColor: TEXT,
      // A card that stands taller for its lines keeps what it shows in its middle.
      verticalAlign: "top", spacing: 4 + spare, ...(spare ? { spacingLeft: -spare, spacingRight: -spare } : {}), spacingTop: 64, imageAlign: "center", imageVerticalAlign: "top", imageWidth: PICTURE_BOX.width, imageHeight: PICTURE_BOX.height,
      // A style is a list parted by semicolons, so draw.io writes a data URI without its ";base64".
      ...(picture ? { image: picture.replace(";base64,", ",") } : {}),
    }, geometry(at), cut ? whole : ""));
    if (node.role) cells.push(vertex("role-" + tag, "card-" + tag, html(roleInfo[node.role].label), {
      rounded: 1, absoluteArcSize: 1, arcSize: 21, html: 1, part: 1, resizable: 0, fillColor: ink, strokeColor: "none", fontFamily: FONT, fontSize: 12, fontStyle: 1, fontColor: "#ffffff", spacing: 0,
    }, geometry({ x: 6, y: 6, width: 16 + roleInfo[node.role].label.length * 12.5, height: 21 }), "", ' connectable="0"'));
  }
  // A line from card to card across frames has to lie over the frames, and its caption over the cards.
  cells.push(...lines.filter((line) => !line.inside).map((line) => line.xml));

  const legend = legendOf(nodes, routes, document);
  const dot = (mark: string, color: string, text: string) => `<span style="color:${color}">${mark}</span> ${html(text)}`;
  const explained = [
    ...legend.kinds.map((kind) => dot("━", inkOf(relationInfo[kind].color), relationInfo[kind].label)),
    ...(legend.mixed ? [dot("━", inkOf(MIXED), MIXED_LABEL)] : []),
    ...legend.roles.map((role) => dot("●", inkOf(roleInfo[role].color), roleInfo[role].label)),
    ...legend.marks.map((mark) => dot({ solid: "──", dashed: "- -", open: "▷", struck: "✕", guess: "*" }[mark.kind], QUIET, mark.label)),
  ].join(" &nbsp;&nbsp; ");
  const width = Math.max(520, bounds.width - 40), rows = Math.ceil(explained.replace(/<[^>]*>|&nbsp;/g, "").length * 14 / width) + 1;
  cells.push(vertex(DRAWIO_LEGEND, "1", (explained ? explained + "<br>" : "") + html(READING_NOTE), { text: "", html: 1, align: "left", verticalAlign: "top", whiteSpace: "wrap", fontFamily: FONT, fontSize: 14, fontColor: QUIET, connectable: 0 },
    geometry({ x: 40, y: tens(bounds.y + bounds.height + dy), width, height: rows * 21 + 8 })));

  const paper = { width: tens(Math.max(bounds.width, width + 40) + 60), height: tens(bounds.y + bounds.height + dy + rows * 21 + 50) };
  // By the id of its page a file is known again when it is brought back a second time.
  const id = crypto.randomUUID(), file = (note: string) => `<mxfile host="eumlog" type="device"><diagram id="${id}" name="${attribute(document.title)}">` +
    `<mxGraphModel dx="${paper.width}" dy="${paper.height}" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${paper.width}" pageHeight="${paper.height}" math="0" shadow="0">` +
    `<root><object label="" ${DRAWIO_NOTE}="${note}" id="0"><mxCell/></object><mxCell id="1" parent="0"/>${cells.join("")}</root></mxGraphModel></diagram></mxfile>\n`;
  // The note is made of the file as it will be read, so that a file nobody touched always reads as unchanged.
  const [page] = await readDrawio(file(""));
  return file(await noteOn(page, caseId, { x: dx, y: dy }, new Map<string, Partial<DrawioMark>>([
    ...document.groups.map((group) => ["frame-" + tagOf(group.id), isSourceFrame(group) ? {} : { hand: true }] as const),
    ...nodes.map((node) => ["card-" + tagOf(node.id), { ...(node.spare ? { spare: node.spare } : {}), ...(frameOf(node) ? { frame: frameOf(node)!.cell } : {}), ...(node.manual ? { hand: true } : {}) }] as const),
    ...routes.map((route) => ["line-" + tagOf(route.id), { says: route.edges.map((edge) => tagOf(edge.id)), ...(route.edges.every((edge) => edge.manual) ? { hand: true } : {}) }] as const),
  ])));
}
