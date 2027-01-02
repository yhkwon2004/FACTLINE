/**
 * What a user says of when, where and how they know before a statement is filed. It is kept with the offer
 * ("타임라인에 기록할까요?") and goes onto the record when the statement is filed, whichever way that happens.
 */
export type Held = {
  datetime?: string;
  approximate?: boolean;
  /** The day (YYYY-MM-DD) a correction takes back: only records on that day change. */
  replaces?: string;
  /** When it was in the user's own words, while no day is known. */
  timeText?: string;
  location?: string;
  basis?: "직접 경험" | "전해 들음" | "자료에서 확인";
};

/** An offer that holds one more thing. */
export const holding = <T extends Held>(ask: T, more: Held): T => ({ ...ask, ...more });

/** Of several sentences one place goes to those that tell none; when each tells its own, only to sentences that share one. */
export function takesPlace<T extends { location?: string | null }>(sentences: T[]): T[] {
  const without = sentences.filter((s) => !s.location);
  return without.length ? without : new Set(sentences.map((s) => s.location)).size === 1 ? sentences : [];
}

/** The part of an offer that goes onto the record besides the statement; only what was said is present. */
export function heldOf(ask: Held): Held {
  const time = ask.datetime
    ? { datetime: ask.datetime, approximate: ask.approximate, ...(ask.replaces ? { replaces: ask.replaces } : {}) }
    : ask.timeText ? { timeText: ask.timeText } : {};
  return { ...time, ...(ask.location ? { location: ask.location } : {}), ...(ask.basis ? { basis: ask.basis } : {}) };
}
