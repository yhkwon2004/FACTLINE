"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Field, Input, Textarea } from "./UI";

/** What the fields of the map's panel share. */
export type Typing = {
  /** What was typed and is not in the map yet: the map takes it in before it is saved. */
  pending: Set<() => void>;
  /** A field was left: what is typed next is another step to undo. */
  onLeave: () => void;
  /** Enter or Escape: the cursor goes back to the panel, or on to what is `entered` next. */
  onDone: (entered: boolean) => void;
};
export const TypingContext = createContext<Typing>({ pending: new Set(), onLeave: () => {}, onDone: () => {} });

/** A pause of this length takes over what was typed so far. The map is not drawn anew for every letter. */
const PAUSE = 350;

/** What is being typed stays with its field until it is taken over with `write`, so that no default and no limit gets in the way of the next letter. */
function useDraft(write: (text: string) => void) {
  const { pending, onLeave, onDone } = useContext(TypingContext), [draft, setDraft] = useState<string | null>(null);
  const now = useRef<{ write: typeof write; text: string | null; timer?: ReturnType<typeof setTimeout> }>({ write, text: null });
  useEffect(() => { now.current.write = write; });
  const flush = useCallback(() => {
    const { text, timer } = now.current;
    clearTimeout(timer);
    now.current.text = null;
    if (text !== null) now.current.write(text);
  }, []);
  useEffect(() => {
    pending.add(flush);
    return () => { pending.delete(flush); flush(); };
  }, [pending, flush]);
  const leave = () => { flush(); setDraft(null); onLeave(); };
  return {
    draft, leave,
    /** `wait` says when it is taken over: after a pause, at once, or only when the field is left. */
    type(text: string, wait: number | null = PAUSE) {
      setDraft(text);
      clearTimeout(now.current.timer);
      now.current.text = text;
      if (wait === 0) flush();
      else if (wait !== null) now.current.timer = setTimeout(flush, wait);
    },
    /** Enter ends the typing, and so does Escape, but not while a syllable is still being put together. */
    keys: (one: "line" | "text" | "number") => (event: KeyboardEvent) => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key !== "Escape" && (event.key !== "Enter" || one === "text")) return;
      event.preventDefault();
      // A number is not on the map yet: Escape takes back what was typed.
      if (one === "number" && event.key === "Escape") now.current.text = null;
      flush();
      setDraft(null);
      onDone(event.key === "Enter");
      onLeave();
    },
  };
}

/** A line or a few lines of text of the map. */
export function TextField({ label, name = label, value, long = false, onWrite, ...rest }: { label: string; name?: string; value: string; long?: boolean; onWrite: (text: string) => void; maxLength: number; placeholder?: string; disabled?: boolean }) {
  const { draft, type, leave, keys } = useDraft(onWrite), shared = { "aria-label": name, value: draft ?? value, onBlur: leave, ...rest };
  return <Field label={label}>{long
    ? <Textarea {...shared} onChange={(event) => type(event.target.value)} onKeyDown={keys("text")} />
    : <Input {...shared} onChange={(event) => type(event.target.value)} onKeyDown={keys("line")} />}</Field>;
}

/** The title of the map, in its header. */
export function TitleField({ value, onWrite, ...rest }: { value: string; onWrite: (text: string) => void; placeholder: string; disabled: boolean }) {
  const { draft, type, leave, keys } = useDraft(onWrite);
  return <input aria-label="관계도 제목" value={draft ?? value} maxLength={120} onChange={(event) => type(event.target.value)} onBlur={leave} onKeyDown={keys("line")} {...rest} />;
}

/** A number of the map. What is typed counts, within its limits, when the field is left; a step up or down counts at once. */
export function NumberField({ label, name = label, value, min, max, onWrite, disabled }: { label: string; name?: string; value: number; min: number; max: number; onWrite: (value: number) => void; disabled?: boolean }) {
  const { draft, type, leave, keys } = useDraft((text) => { if (text.trim() && Number.isFinite(Number(text))) onWrite(Math.min(max, Math.max(min, Number(text)))); });
  return <Field label={label}><Input type="number" aria-label={name} value={draft ?? Math.round(value)} min={min} max={max} disabled={disabled} onBlur={leave} onKeyDown={keys("number")}
    onChange={(event) => type(event.target.value, /^(insert(?!Replacement)|delete|history)/.test((event.nativeEvent as InputEvent).inputType ?? "") ? null : 0)} /></Field>;
}
