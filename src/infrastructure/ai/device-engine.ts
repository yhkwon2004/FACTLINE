/**
 * The in-house engine, loaded in the browser on first use.
 *
 * Everything reached through this module runs on the user's device. No text
 * passes through a network request, so it needs no masking and no consent step.
 */
type Engine = typeof import("../../domain/ai");

let loading: Promise<Engine> | null = null;

export function deviceEngine(): Promise<Engine> {
  loading ??= import("../../domain/ai").catch((error) => {
    loading = null;
    throw error;
  });
  return loading;
}
