/**
 * Reads the shapes and lines of a draw.io (diagrams.net) file. The text comes from outside the app, so everything in it
 * is taken as plain data: no entity but the five of XML is looked up, markup in a label is reduced to its words, and
 * sizes are capped. What is read here becomes part of the map in DiagramDrawioMerge.
 */
import type { Point } from "./DiagramLayout";

export type DrawioBox = { x: number; y: number; width: number; height: number };
/** A line of a label. `small` is type of 14 pixels or less, in which the app sets what adds to a name or a statement. */
export type DrawioRow = { text: string; small: boolean };
export type DrawioCell = {
  id: string;
  parent: string;
  kind: "shape" | "line" | "layer";
  rows: DrawioRow[];
  style: Map<string, string>;
  /** As written in the file: from its parent's corner or, on a line, as a share of the way along it. */
  box: DrawioBox;
  relative: boolean;
  offset: Point;
  /** From the page's corner. */
  at: DrawioBox;
  source?: string;
  target?: string;
  /** The hint draw.io shows over it: the whole of a text that the app had to cut. */
  tip: string;
  points: Point[];
  from?: Point;
  to?: Point;
};
export type DrawioPage = { /** draw.io keeps it for as long as the page is saved anew. */ id: string; name: string; cells: DrawioCell[]; /** What the app wrote into the file about itself. */ note: string };

/** The key in a style that says what one of the app's own shapes is; a copy made in draw.io keeps it. */
export const DRAWIO_KIND = "eumlogCard";
const MEGABYTE = 1024 * 1024, LARGEST = 10 * MEGABYTE, CELLS = 3000, DEPTH = 60, LABEL = 20000;
/** How much the pages of a file may hold together once they are unpacked, and how many of them are read. */
const UNPACKED = 20 * MEGABYTE, PAGES = 50;
/** The attribute of a page's first cell that holds the app's own note. */
export const DRAWIO_NOTE = "eumlog";

type Element = { name: string; attributes: Map<string, string>; children: Element[]; text: string };
const broken = () => Error("draw.io 파일의 내용을 읽을 수 없어요. draw.io에서 다시 저장한 뒤 골라 주세요.");
const tooLarge = () => Error("그림이 너무 커요. 필요한 부분만 남겨 저장한 뒤 다시 골라 주세요.");

const letters: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decoded = (text: string) => text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,6}));/gi, (whole, hex, decimal, name) => {
  if (name) return letters[name.toLowerCase()] ?? whole;
  const code = parseInt(hex ?? decimal, hex ? 16 : 10);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : "";
});

function parse(source: string): Element {
  const top: Element = { name: "", attributes: new Map(), children: [], text: "" }, open = [top];
  const token = /<!--[^]*?-->|<\?[^]*?\?>|<!\[CDATA\[([^]*?)\]\]>|<!DOCTYPE[^>[]*(?:\[[^\]]*\]\s*)?>|<\/([^\s>]+)\s*>|<([^\s/>!?=]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|[^<]+/y;
  let count = 0;
  while (token.lastIndex < source.length) {
    const found = token.exec(source);
    if (!found) throw broken();
    const [whole, literal, closing, name, attributes, empty] = found, inside = open[open.length - 1];
    if (closing !== undefined) {
      if (open.length < 2 || inside.name !== closing) throw broken();
      open.pop();
    } else if (name !== undefined) {
      const element: Element = { name, attributes: new Map(), children: [], text: "" };
      for (const [, key, quoted] of attributes.matchAll(/([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*')/g)) element.attributes.set(key, decoded(quoted.slice(1, -1)));
      inside.children.push(element);
      if (++count > CELLS * 12 || open.length > DEPTH) throw tooLarge();
      if (!empty) open.push(element);
    } else if (literal !== undefined) inside.text += literal;
    else if (whole[0] !== "<") inside.text += decoded(whole);
  }
  if (open.length !== 1) throw broken();
  return top;
}

/** A page that draw.io packed: deflated, in base64, and escaped as in a web address. It may hold `room` letters. */
async function unpacked(packed: string, room = UNPACKED): Promise<string> {
  if (typeof DecompressionStream === "undefined") throw Error("이 브라우저에서는 압축된 draw.io 파일을 열 수 없어요. draw.io의 파일 → 속성에서 ‘압축됨’을 끄고 저장해 주세요.");
  let text = "", full = false;
  try {
    const bytes = Uint8Array.from(atob(packed.replace(/\s/g, "")), (letter) => letter.charCodeAt(0)), decoder = new TextDecoder();
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      // A letter takes up to nine places in the escaped text.
      if ((full = size > room * 9 || size > UNPACKED * 3)) { await reader.cancel(); throw tooLarge(); }
      text += decoder.decode(value, { stream: true });
    }
    text = decodeURIComponent(text + decoder.decode());
  } catch { throw full ? tooLarge() : broken(); }
  if (text.length > room) throw tooLarge();
  return text;
}

const BLOCK = /^(?:div|p|li|ul|ol|h[1-6]|table|tr|blockquote|pre|center|section)$/, UNSEEN = /^(?:style|script|title|template|svg|math)$/;
/**
 * The words of a label, line by line. Where the app broke a long text to make it fit it left a mark no one sees, one
 * zero-width space inside a word and two at a space: there the text goes on.
 */
export function labelRows(label: string, markup: boolean): DrawioRow[] {
  const rows: DrawioRow[] = [];
  let line = "", small = false, unseen = 0;
  const end = () => {
    const text = line.replace(/\u200b/g, "").replace(/[\s\u00a0\ufeff]+/g, " ").trim();
    if (text) rows.push({ text, small });
    line = "";
  };
  if (!markup) {
    for (const row of label.split("\n")) { line = row; end(); }
    return rows;
  }
  const open: Array<{ name: string; small: boolean }> = [];
  for (const [, closing, tag, attributes, words] of label.matchAll(/<(\/?)([a-z][a-z0-9]*)\b((?:"[^"]*"|'[^']*'|[^<>"'])*)>|<!--(?:[^]*?-->|[^]*$)|([^<]+|<)/gi)) {
    if (words !== undefined) {
      if (unseen) continue;
      if (!line.trim() && words.trim()) small = open[open.length - 1]?.small ?? false;
      line += decoded(words.replace(/\s+/g, " "));
      continue;
    }
    const name = tag?.toLowerCase() ?? "";
    if (UNSEEN.test(name)) unseen = Math.max(0, unseen + (closing ? -1 : 1));
    else if (name === "br" || name === "hr") {
      if (/\u200b\u200b\s*$/.test(line)) line = line.replace(/\u200b\u200b\s*$/, " ");
      else if (/\u200b\s*$/.test(line)) line = line.replace(/\u200b\s*$/, "");
      else end();
    } else if (name) {
      if (BLOCK.test(name)) end();
      if (closing) {
        for (let at = open.length - 1; at >= 0; at--) if (open[at].name === name) { open.length = at; break; }
      } else if (!/^(?:img|input|wbr|col)$/.test(name) && open.length < 200) {
        const size = /font-size:\s*(\d+(?:\.\d+)?)px/i.exec(attributes);
        open.push({ name, small: size ? Number(size[1]) <= 15 : open[open.length - 1]?.small ?? false });
      }
    }
  }
  end();
  return rows;
}

/** The name and the description on a card. Typed anew, its first line is the name; an account is all one text. */
export function cardWords({ rows, style }: DrawioCell): [name: string, info: string] {
  const small = rows.findIndex((row) => row.small), names = rows.slice(0, small >= 0 ? small : style.get(DRAWIO_KIND) === "note" ? rows.length : 1);
  return [names.map((row) => row.text).join(" "), rows.slice(names.length).map((row) => row.text).join("\n")];
}
/** The statements in a caption, each with the note set small under it, and without the mark of a person taken from the sentences around it (GUESS). */
export function captionWords({ rows }: DrawioCell): Array<[label: string, note: string]> {
  const mark = /^[●○]\s*/, said = rows.filter((row) => !(row.small && /^외 \d+건$/.test(row.text))), listed = said.some((row) => mark.test(row.text));
  const statements: Array<[string, string]> = [];
  for (const { text: whole, small } of said) {
    const text = whole.replace(/\s*\*$/, "");
    if (!statements.length || (listed && mark.test(text))) statements.push(["", ""]);
    const last = statements[statements.length - 1], part = small ? 1 : 0;
    last[part] = [last[part], listed ? text.replace(mark, "") : text].filter(Boolean).join(small ? " · " : " ");
  }
  return statements;
}

const styleOf = (style: string) => new Map(style.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
  const at = part.indexOf("=");
  return at < 0 ? [part, ""] as const : [part.slice(0, at), part.slice(at + 1)] as const;
}));
const measure = (value: string | undefined) => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? Math.max(-1e6, Math.min(1e6, number)) : 0;
};
const pointOf = (element: Element): Point => ({ x: measure(element.attributes.get("x")), y: measure(element.attributes.get("y")) });

function pageOf(id: string, name: string, model: Element): DrawioPage {
  const root = model.children.find((one) => one.name === "root");
  if (!root) throw broken();
  if (root.children.length > CELLS) throw tooLarge();
  const cells = new Map<string, DrawioCell>(), unseen = new Set<string>();
  let note = "";
  for (const outer of root.children) {
    const cell = outer.name === "mxCell" ? outer : outer.children.find((one) => one.name === "mxCell");
    if (!cell) continue;
    const read = (key: string) => cell.attributes.get(key), id = outer.attributes.get("id") ?? read("id") ?? "";
    if (!id || cells.has(id)) continue;
    if (cell.attributes.get("visible") === "0") unseen.add(id);
    note ||= outer.attributes.get(DRAWIO_NOTE) ?? "";
    const style = styleOf(read("style") ?? ""), label = ((outer === cell ? read("value") : outer.attributes.get("label")) ?? "").slice(0, LABEL);
    const geometry = cell.children.find((one) => one.name === "mxGeometry"), size = (key: string) => measure(geometry?.attributes.get(key));
    const places = new Map((geometry?.children ?? []).filter((one) => one.name === "mxPoint").map((one) => [one.attributes.get("as") ?? "", pointOf(one)]));
    const box = { x: size("x"), y: size("y"), width: size("width"), height: size("height") };
    cells.set(id, {
      id, parent: read("parent") ?? "", kind: read("edge") === "1" ? "line" : read("vertex") === "1" ? "shape" : "layer",
      rows: labelRows(label, style.get("html") === "1"), style,
      box, relative: geometry?.attributes.get("relative") === "1", offset: places.get("offset") ?? { x: 0, y: 0 }, at: box,
      source: read("source"), target: read("target"), tip: (outer.attributes.get("tooltip") ?? "").slice(0, LABEL), from: places.get("sourcePoint"), to: places.get("targetPoint"),
      points: (geometry?.children ?? []).find((one) => one.name === "Array" && one.attributes.get("as") === "points")?.children.filter((one) => one.name === "mxPoint").map(pointOf) ?? [],
    });
  }
  // What lies in a layer or a shape that is switched off is not seen either.
  for (let size = -1; unseen.size > size; ) {
    size = unseen.size;
    for (const cell of cells.values()) if (unseen.has(cell.parent)) unseen.add(cell.id);
  }
  for (const id of unseen) cells.delete(id);
  // Places are written from the corner of what a shape lies in: add up the corners.
  const corners = new Map<string, Point>();
  const corner = (id: string, depth = 0): Point => {
    const known = corners.get(id), cell = cells.get(id);
    if (known) return known;
    if (!cell || depth > DEPTH) return { x: 0, y: 0 };
    const out = corner(cell.parent, depth + 1), at = cell.kind === "shape" && !cell.relative ? { x: out.x + cell.box.x, y: out.y + cell.box.y } : out;
    corners.set(id, at);
    return at;
  };
  for (const cell of cells.values()) {
    const out = corner(cell.parent), shift = (p: Point): Point => ({ x: p.x + out.x, y: p.y + out.y });
    cell.at = { ...cell.box, ...shift(cell.box) };
    cell.points = cell.points.map(shift);
    if (cell.from) cell.from = shift(cell.from);
    if (cell.to) cell.to = shift(cell.to);
  }
  return { id, name, cells: [...cells.values()], note };
}

/** The pages of a draw.io file: plain or packed, or kept inside an SVG that draw.io exported. */
export async function readDrawio(source: string): Promise<DrawioPage[]> {
  if (source.length > LARGEST) throw Error("파일이 너무 커요. 10MB 이하의 draw.io 파일을 골라 주세요.");
  const text = source.replace(/^\ufeff/, "").trim();
  if (text[0] !== "<") throw Error("draw.io 파일이 아니에요. draw.io에서 저장한 .drawio 파일을 골라 주세요.");
  let top = parse(text).children.find((one) => ["mxfile", "mxGraphModel", "svg"].includes(one.name));
  if (top?.name === "svg") {
    const kept = top.attributes.get("content")?.trim();
    if (!kept) throw Error("그림으로 저장한 SVG에는 고칠 수 있는 내용이 없어요. draw.io에서 저장한 .drawio 파일을 골라 주세요.");
    top = parse(kept[0] === "<" ? kept : kept[0] === "%" ? decodeURIComponent(kept) : await unpacked(kept)).children.find((one) => one.name === "mxfile" || one.name === "mxGraphModel");
  }
  if (!top) throw Error("draw.io 파일이 아니에요. draw.io에서 저장한 .drawio 파일을 골라 주세요.");
  if (top.name === "mxGraphModel") return [pageOf("", "", top)];
  const pages: DrawioPage[] = [];
  let room = UNPACKED;
  for (const diagram of top.children.filter((one) => one.name === "diagram").slice(0, PAGES)) {
    let model = diagram.children.find((one) => one.name === "mxGraphModel");
    if (!model && diagram.text.trim()) {
      const page = await unpacked(diagram.text, room);
      room -= page.length;
      model = parse(page).children.find((one) => one.name === "mxGraphModel");
    }
    if (model) pages.push(pageOf(diagram.attributes.get("id") ?? "", diagram.attributes.get("name") ?? "", model));
  }
  if (!pages.length) throw broken();
  return pages;
}
