/** Cuts a text into the pieces of words an encoder was taught with, each with where it stands in the text. */

const PUNCTUATION = /[!-/:-@[-`{-~\p{P}]/u, SPACE = /\s/u, CONTROL = /[\p{Cc}\p{Cf}\ufffd]/u;
const LONGEST = 100;

export type Pieces = { ids: Int32Array; /** The start and end of each piece in the text; 0 and 0 for the marks that open and close it. */ offsets: Int32Array };
export class WordPieces {
  private readonly ids: Map<string, number>;
  constructor(vocabulary: string) { this.ids = new Map(vocabulary.split("\n").filter(Boolean).map((piece, id) => [piece.replace(/\r$/, ""), id])); }
  private id(piece: string) { return this.ids.get(piece)!; }

  /** The pieces of a text, opened and closed as the encoder expects, and no more than `most` of them. */
  cut(text: string, most = 512): Pieces {
    const ids = [this.id("[CLS]")], offsets = [0, 0], unknown = this.id("[UNK]");
    const add = (id: number, start: number, end: number) => { ids.push(id); offsets.push(start, end); };
    for (const [start, end] of wordsOf(text)) {
      const chars = [...text.slice(start, end)].filter((c) => !CONTROL.test(c));
      if (chars.length > LONGEST) { add(unknown, start, end); continue; }
      // The longest piece that begins the rest of the word, again and again; a word with a piece no one knows is unknown as a whole.
      const found: Array<[number, number, number]> = [];
      let from = 0, at = start;
      while (from < chars.length) {
        let to = chars.length, id: number | undefined;
        while (to > from && (id = this.ids.get((from ? "##" : "") + chars.slice(from, to).join(""))) === undefined) to--;
        if (id === undefined) break;
        const length = chars.slice(from, to).join("").length;
        found.push([id, at, at + length]);
        from = to; at += length;
      }
      if (from < chars.length) add(unknown, start, end); else for (const [id, a, b] of found) add(id, a, b);
    }
    const kept = Math.min(ids.length, most - 1);
    return { ids: Int32Array.from([...ids.slice(0, kept), this.id("[SEP]")]), offsets: Int32Array.from([...offsets.slice(0, 2 * kept), 0, 0]) };
  }
}
/** The words of a text and its marks one by one, by where they start and end. */
function wordsOf(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let open = -1, at = 0;
  for (const c of text) {
    const space = SPACE.test(c), mark = !space && PUNCTUATION.test(c);
    if ((space || mark) && open >= 0) { out.push([open, at]); open = -1; }
    if (mark) out.push([at, at + c.length]); else if (!space && open < 0) open = at;
    at += c.length;
  }
  if (open >= 0) out.push([open, at]);
  return out;
}
