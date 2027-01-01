/**
 * A line of a conversation saved from a messenger: who wrote it, when, and what. Every part is a span of the line
 * as it is, so nothing is rewritten.
 *
 *   [채율] [오후 3:15] 야 너 죽을래?                    KakaoTalk saved on a computer
 *   2026년 12월 7일 오후 3:15, 채율 : 야 너 죽을래?      KakaoTalk saved on Android
 *   2026. 12. 7. 오후 3:15, 채율 : 야 너 죽을래?         KakaoTalk saved on iPhone
 *   채율: 야 너 죽을래?                                  a conversation typed out by hand
 *
 * The first three say by their shape alone that someone wrote the line. In the last, the word before the colon
 * has to be someone (mentions.ts decides), or 참고: and 장소: would be people.
 */
export type ChatPart = { text: string; start: number; end: number };
export type ChatLine = { speaker: ChatPart; time: ChatPart | null; message: ChatPart; typed: boolean };

const CLOCK = String.raw`(?:(?:오전|오후)\s*)?\d{1,2}:\d{2}`;
const BRACKETED = new RegExp(String.raw`^(\s*)\[([^\[\]\n]{1,40})\]\s*\[(${CLOCK})\]\s*`);
const DAY = String.raw`(?:\d{4}년\s*\d{1,2}월\s*\d{1,2}일|\d{4}\.\s*\d{1,2}\.\s*\d{1,2}\.?)`;
const STAMPED = new RegExp(String.raw`^(\s*)(${DAY}\s*${CLOCK})\s*,\s*([^\n]{1,40}?) : `);
/** 채율: 야, 김민수 : 그만해. One word of a name before the colon, and something said after it. */
const TYPED = /^(\s*)([가-힣A-Za-z][가-힣A-Za-z0-9]{0,15})\s?:\s+(?=\S)/;
/** 채율 (21:07): 왜 초대함?, 채율 [오후 9:07] : 그만해: typed out by hand with the time in brackets after the name. */
const TYPED_TIMED = new RegExp(String.raw`^(\s*)([가-힣A-Za-z][가-힣A-Za-z0-9]{0,15})\s?[(\[](${CLOCK})[)\]]\s?:\s*(?=\S)`);

/** --------------- 2026년 12월 7일 일요일 ---------------: the day a saved conversation goes on with. */
export const DAY_LINE = /^[-=─\s]*(\d{4}년\s*\d{1,2}월\s*\d{1,2}일)(?:\s*[월화수목금토일]요일)?[-=─\s]*$/;
/** As much of a text as a record keeps, in letters, and as much of a conversation: some ten thousand messages. */
export const MOST_KEPT = 60_000, MOST_OF_TALK = 400_000;
/** Whether a text is a conversation that a messenger saved, by most of the lines at its beginning, in its middle and at its end. */
export function isSavedTalk(text: string): boolean {
  const from = [0, Math.floor(text.length / 2), Math.max(0, text.length - 6000)], parts = text.length < 18_000 ? [text] : from.map((at) => text.slice(at, at + 6000).replace(at ? /^[^\n]*\n/ : /^$/, ""));
  const lines = parts.flatMap((part) => part.split("\n")).filter((line) => line.trim() && !DAY_LINE.test(line));
  return lines.length >= 5 && lines.filter((line) => chatLine(line)?.typed === false).length >= lines.length * 0.4;
}
/**
 * What a record keeps of the text of a file: all of it, or its beginning. Of a conversation the lines on top, which say whose it is, and its end, from
 * the beginning of a day on: what it was saved for is mostly there. `note` tells the user what was left out.
 */
export function keptOf(text: string): { text: string; note?: string } {
  if (text.length <= MOST_KEPT) return { text };
  if (!isSavedTalk(text)) return { text: text.slice(0, MOST_KEPT), note: `글이 길어 앞 ${MOST_KEPT.toLocaleString("ko-KR")}자까지만 담았어요. 뒷부분은 나눠서 따로 올려 주세요.` };
  if (text.length <= MOST_OF_TALK) return { text };
  const head = text.slice(0, 400).split("\n").slice(0, 3).filter((line) => line.trim() && !DAY_LINE.test(line) && !chatLine(line)).join("\n"), end = text.slice(text.length - (MOST_OF_TALK - head.length - 2)), lines = end.split("\n");
  // From the first line of a day, where one comes within the first tenth of it, and else from the first whole line.
  let at = 1, size = lines[0].length + 1;
  for (let k = 1, read = size; k < lines.length && read < MOST_OF_TALK / 10; read += lines[k].length + 1, k++) if (DAY_LINE.test(lines[k])) { at = k; size = read; break; }
  const day = DAY_LINE.exec(lines[at])?.[1] ?? new RegExp(DAY).exec(lines[at])?.[0];
  return { text: (head ? head + "\n\n" : "") + end.slice(size), note: `대화가 길어 ${day ? `${day}부터의` : "최근"} 메시지만 담았어요. 그 앞은 기간을 나눠 따로 올려 주세요.` };
}

function part(line: string, start: number, text: string): ChatPart {
  return { text, start, end: start + text.length };
}

/** The message after the header, without the spaces that close the line; null when nothing was said. */
function message(line: string, from: number): ChatPart | null {
  const text = line.slice(from).replace(/\s+$/, "");
  return text ? part(line, from, text) : null;
}

/** The speaker, time and message of a saved messenger line, or null when the line is not one. */
export function chatLine(line: string): ChatLine | null {
  const bracketed = BRACKETED.exec(line);
  if (bracketed) {
    const [whole, lead, label, time] = bracketed;
    const name = label.trim();
    if (!name) return null;
    const speakerStart = lead.length + 1 + (label.length - label.trimStart().length);
    const timeStart = line.indexOf(time, lead.length + label.length + 2);
    const said = message(line, whole.length);
    return said ? { speaker: part(line, speakerStart, name), time: part(line, timeStart, time), message: said, typed: false } : null;
  }
  const stamped = STAMPED.exec(line);
  if (stamped) {
    const [whole, lead, time, label] = stamped;
    const name = label.trim();
    if (!name) return null;
    const speakerStart = line.indexOf(name, lead.length + time.length);
    const said = message(line, whole.length);
    return said ? { speaker: part(line, speakerStart, name), time: part(line, lead.length, time), message: said, typed: false } : null;
  }
  const timed = TYPED_TIMED.exec(line);
  if (timed) {
    const [whole, lead, name, time] = timed;
    const said = message(line, whole.length);
    return said ? { speaker: part(line, lead.length, name), time: part(line, line.indexOf(time, lead.length + name.length), time), message: said, typed: true } : null;
  }
  const typed = TYPED.exec(line);
  if (typed) {
    const [whole, lead, name] = typed;
    const said = message(line, whole.length);
    return said ? { speaker: part(line, lead.length, name), time: null, message: said, typed: true } : null;
  }
  return null;
}

/** A line a messenger saved, by its shape alone: such a line is kept whole as one sentence. */
export const isSavedChatLine = (line: string) => {
  const found = chatLine(line);
  return !!found && !found.typed;
};
