// The one real sleep the agent uses between polls: it ends early when the run is asked to stop,
// and never rejects, so callers only check their abort signal afterwards.

import { setTimeout as sleepFor } from "node:timers/promises";

/** Resolves after `ms`, or early when `signal` aborts; never rejects. */
export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

export const sleepUnlessAborted: Sleep = async (ms, signal) => {
  try {
    await sleepFor(ms, undefined, { signal });
  } catch {
    // Aborted: the caller checks the signal and exits.
  }
};
