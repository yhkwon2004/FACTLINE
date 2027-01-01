/**
 * The model that reads the whole of a text on this device, for who did what to whom (src/domain/ai/whole-text.ts).
 *
 * It is this project's own and comes from where the app comes from, once the user turns it on (device-model.ts). When it is
 * off, or loading, or failed, `wholeTextsFor` answers null and the reader goes by its own answer alone, exactly as before.
 */
import { isSavedTalk } from "../../domain/ai/chat";
import { WHOLE_TEXT, readHead, type ReadStretch, type StoredHead, type WholeText, type WholeTextHead, type WholeTexts } from "../../domain/ai/whole-text";
import { deviceEngine } from "./device-engine";
import { deviceModel } from "./device-model";

export const WHOLE_TEXT_SIZE = `${Math.round(WHOLE_TEXT.bytes / 1_000_000)}MB`;
/** How much of what was read is kept, in numbers of four bytes: some twenty pages. */
const KEEP = 8_000_000;
const kept = new Map<string, WholeText>();
let head: WholeTextHead | null = null;

export const wholeTextModel = deviceModel<{ read: ReadStretch[][]; head?: StoredHead }>({
  preference: "eumlog.whole-text", script: "/device-whole-text.js", called: "이야기 읽기 모델",
  // Nothing: the answer to it brings the head along.
  first: [],
  progressOf: ({ progress }) => (typeof progress === "number" ? progress : null),
  answerOf: ({ read, head: stored }) => (read ? { read: read as ReadStretch[][], head: stored as StoredHead | undefined } : null),
  onReady: ({ head: stored }) => { if (stored) head = readHead(stored); },
  onOff: () => kept.clear(),
});

/** What the model makes of texts, by the exact text the engine is given. Null when it is not ready. Not of conversations, each message of which is read by itself (talk.ts). */
export async function wholeTextsFor(texts: Array<string | null | undefined>): Promise<WholeTexts | null> {
  if (wholeTextModel.state().status !== "ready" || !head) return null;
  try {
    const engine = await deviceEngine(), wanted = new Set(texts.flatMap((text) => (text?.trim() && !isSavedTalk(text) ? [engine.textToInspect(text)] : []))), missing = [...wanted].filter((text) => !kept.has(text));
    if (missing.length) {
      const { read } = await wholeTextModel.ask(missing.map(engine.partToRead));
      missing.forEach((text, i) => kept.set(text, { text, head: head!, stretches: read[i] }));
      let size = 0;
      for (const { stretches } of kept.values()) for (const { states } of stretches) size += states.length;
      // Oldest first out: a long session does not grow without bound.
      for (const [text, { stretches }] of kept) { if (size <= KEEP) break; if (!wanted.has(text)) { kept.delete(text); for (const { states } of stretches) size -= states.length; } }
    }
    return new Map([...wanted].flatMap((text) => (kept.has(text) ? [[text, kept.get(text)!] as [string, WholeText]] : [])));
  } catch {
    return null;
  }
}
