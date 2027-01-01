/** Text on the relationship map: how wide it is, where its lines break and what it adds to a statement. */
import { TOLD_AS, TOLD_BY_WRITER } from "../ai/labels";
import type { RelationshipEdge } from "./RelationshipGraph";

/** What a caption adds when a sentence does not simply report the act. What was said of the days ahead says so itself (갚겠다고 했어요). */
export const statementNotes: Record<RelationshipEdge["polarity"], string> = { reported: "", denied: TOLD_AS.denied, uncertain: TOLD_AS.uncertain, planned: "" };
/** What a caption adds to a line drawn by hand, and to a statement whose words were changed by hand. */
export const DRAWN_NOTE = "직접 작성", REWORDED_NOTE = "문구 고침";
/** What the app adds to the words of a line: that the user drew or reworded it, that who did it was asked of the user, and how the record tells it. */
export const marksOf = (edge: { manual: boolean; reworded?: unknown; sourceTold?: boolean; polarity: RelationshipEdge["polarity"] }) => [edge.manual ? DRAWN_NOTE : edge.reworded ? REWORDED_NOTE : "", edge.sourceTold ? TOLD_BY_WRITER : "", statementNotes[edge.polarity]].filter(Boolean);
/** Every such note, and what earlier files called them. */
const NOTES = [...Object.values(TOLD_AS), DRAWN_NOTE, REWORDED_NOTE, TOLD_BY_WRITER, "부인 진술", "전언·불확실", "예정·가정"];
/** A line of a caption read back from a file, without the notes the map put after the user's own words. */
export function withoutNotes(line: string) {
  let kept = line.trim();
  for (let note; (note = NOTES.find((one) => kept.endsWith(one))) !== undefined; ) {
    const before = kept.slice(0, -note.length);
    // 직접 작성 is taken off 11월 3일 · 직접 작성 and off a line of its own, not off words that end with it.
    if (before.trim() && !/·\s*$/.test(before)) break;
    kept = before.replace(/\s*·\s*$/, "").trim();
  }
  return kept;
}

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

/** 제 허벅지를, 안 줬어요, 300만 원을: a word that is not left at the end of a line. */
const LEADS = /^(?:제|내|네|그|이|저|한|두|세|몇|안|못|더|덜|잘|첫|새|각|약|총|[\d,.]+[십백천만억]*)$/;
/** 갚지 않았어요, 갚지는 못했어요: what denies an act stays beside it. */
const denies = (word: string, before: string) => /^(?:않|못|말)/.test(word) && /지[는도를]?$/.test(before);

/**
 * What a statement says, in at most `maxLines` lines of about `maxCharacters` letters, as even as its words allow. Where
 * that is not room enough the first words give way: a sentence tells what was done at its end (…제 허벅지를 만졌어요).
 */
export function captionLines(text: string, maxCharacters: number, maxLines: number) {
  const context = pen();
  if (context) context.font = `700 13px ${FAMILY}`;
  const width = (part: string) => (context ? context.measureText(part).width : graphemes(part).length);
  const limit = context ? maxCharacters * 13 : maxCharacters, words: string[] = [];
  for (const word of text.trim().split(/\s+/)) {
    const before = words[words.length - 1], one = before === undefined ? "" : before + " " + word;
    if (one && (LEADS.test(before) || denies(word, before)) && width(one) <= limit) words[words.length - 1] = one;
    else if (width(word) > limit) words.push(...wrapDiagramText(word, maxCharacters, Infinity));
    else words.push(word);
  }
  /** The lines from word `from` on, each as full as `room` lets it be. */
  const fill = (from: number, room: number) => {
    const lines = [(from ? "…" : "") + words[from]];
    for (const word of words.slice(from + 1)) {
      const longer = lines[lines.length - 1] + " " + word;
      if (width(longer) <= room) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    return lines;
  };
  const widest = (lines: string[]) => Math.max(...lines.map(width));
  let from = 0, lines = fill(0, limit);
  while (lines.length > maxLines && from < words.length - 1) lines = fill(++from, limit);
  // The same number of lines, each no longer than it has to be.
  for (;;) {
    const evener = fill(from, widest(lines) - 0.01);
    if (evener.length > lines.length || widest(evener) >= widest(lines)) return lines.slice(-maxLines);
    lines = evener;
  }
}
