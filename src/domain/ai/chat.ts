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
