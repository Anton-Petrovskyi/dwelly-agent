// The contractor directory, kept usable for the whole run. It is read at startup; an empty or
// unreadable one is read again with backoff (every turn calls `refresh`), and a good one is
// re-read once it is older than MAX_AGE_MS, so a contractor the world adds later can be chosen.
// A failed or empty re-read never replaces a list we already have.

import type { Logger } from "pino";
import type { Contractor } from "../core/contractor-choice";
import { backoffMs } from "../lib/backoff";

const MAX_AGE_MS = 10 * 60_000;
const RETRY_CAP_MS = 60_000;

export type Directory = {
  /** The contractors as last read; empty only until the first good read. */
  list: () => readonly Contractor[];
  /** Re-reads the directory if it is empty or stale and no backoff is running. */
  refresh: () => Promise<void>;
};

type DirectoryDeps = {
  /** One read of the world's directory; empty when it could not be read. */
  load: () => Promise<Contractor[]>;
  now: () => number;
  logger: Logger;
};

type State = { contractors: Contractor[]; loadedAtMs: number; failures: number; retryAtMs: number };

/** Reads the directory once now; later reads happen through `refresh`. */
export async function openDirectory(deps: DirectoryDeps): Promise<Directory> {
  const state: State = { contractors: [], loadedAtMs: 0, failures: 0, retryAtMs: 0 };
  await reload(deps, state);
  return {
    list: () => state.contractors,
    refresh: async () => {
      if (isDue(state, deps.now())) await reload(deps, state);
    },
  };
}

function isDue(state: State, nowMs: number): boolean {
  if (nowMs < state.retryAtMs) {
    return false;
  }
  return state.contractors.length === 0 || nowMs - state.loadedAtMs >= MAX_AGE_MS;
}

async function reload(deps: DirectoryDeps, state: State): Promise<void> {
  const loaded = await deps.load();
  const nowMs = deps.now();
  if (loaded.length > 0) {
    Object.assign(state, { contractors: loaded, loadedAtMs: nowMs, failures: 0, retryAtMs: 0 });
    return;
  }
  state.failures += 1;
  state.retryAtMs = nowMs + backoffMs(state.failures, RETRY_CAP_MS);
  const data = { failures: state.failures, kept: state.contractors.length };
  deps.logger.warn(data, "contractor directory empty or unreadable; will try again");
}
