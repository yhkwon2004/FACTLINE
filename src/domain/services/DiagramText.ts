/** Text on the relationship map: how wide it is, where its lines break and what it adds to a statement. */
import type { RelationshipEdge } from "./RelationshipGraph";

/** What a caption adds when a sentence does not simply report the act. */
export const statementNotes: Record<RelationshipEdge["polarity"], string> = { reported: "", denied: "부인 진술", uncertain: "전언·불확실", planned: "예정·가정" };

const segmenter = new Intl.Segmenter("ko", { granularity: "grapheme" });
const graphemes = (text: string) => [...segmenter.segment(text)].map((part) => part.segment);
const FAMILY = 'Pretendard, "Malgun Gothic", sans-serif';

let measuring: CanvasRenderingContext2D | null | undefined;
/** The browser's own measure; off the page (tests, a server) there is none and widths are estimated. */
function pen() {
  if (measuring === undefined && typeof globalThis.document !== "undefined") measuring = globalThis.document.createElement("canvas").getContext("2d");
  return measuring ?? null;
}

/** How wide `text` is drawn at `size` pixels. */
export function textWidth(text: string, size: number, weight = 650) {
  const context = pen();
  if (!context) return graphemes(text).reduce((sum, part) => sum + (/^[\x20-\x7E]$/.test(part) ? size * 0.68 : size), 0);
  context.font = `${weight} ${size}px ${FAMILY}`;
  return context.measureText(text).width;
}

/** `text` in at most `maxLines` lines of about `maxCharacters` letters, broken at spaces where it can be. */
export function wrapDiagramText(text: string, maxCharacters = 16, maxLines = 3) {
  const context = pen();
  if (context) context.font = `650 13px ${FAMILY}`;
  const width = (part: string) => (context ? context.measureText(part).width : graphemes(part).length);
  const limit = context ? maxCharacters * 13 : maxCharacters, rows: string[] = [];
  for (const line of text.split("\n")) {
    let rest = line.trim();
    while (width(rest) > limit) {
      const letters = graphemes(rest);
      let count = 1;
      while (count < letters.length && width(letters.slice(0, count + 1).join("")) <= limit) count++;
      let cut = letters.slice(0, count).join("");
      const space = cut.lastIndexOf(" ");
      if (space > cut.length * 0.4) cut = cut.slice(0, space);
      rows.push(cut.trim());
      rest = rest.slice(cut.length).trim();
    }
    rows.push(rest);
  }
  if (rows.length <= maxLines) return rows;
  const result = rows.slice(0, maxLines);
  let last = result[maxLines - 1];
  while (last && width(last + "…") > limit) last = graphemes(last).slice(0, -1).join("");
  result[maxLines - 1] = last + "…";
  return result;
}
