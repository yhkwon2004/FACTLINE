/**
 * Work done in steps, so that a screen can be drawn and a tap be answered in between.
 *
 * A long conversation takes a phone several seconds to read. What reads it is written once, as steps, and is either run at once (in a test, on a
 * server) or in turns with whatever else the page has to do.
 */
export type Steps<T> = Generator<void, T>;

export function atOnce<T>(steps: Steps<T>): T {
  for (;;) { const step = steps.next(); if (step.done) return step.value; }
}

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve));
/** No step is cut short: `longest` is how many milliseconds the steps of one turn may have taken before the next turn has to wait. */
export async function inTurns<T>(steps: Steps<T>, longest = 30, pause: () => Promise<void> = nextTurn): Promise<T> {
  let since = Date.now();
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (Date.now() - since >= longest) { await pause(); since = Date.now(); }
  }
}
