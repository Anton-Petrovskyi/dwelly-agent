// How the agent is put together, in one place, so `bun run agent` and the scenario runner can
// never drift apart: the same locked database, world client, limiter and outbox. Both
// composition roots call these two functions; only the clock, logger and fetch differ. The
// handlers are built after this, because the real ones first read the world (knowledge.ts).

import type { Logger } from "pino";
import type { Config } from "../config/env";
import { type Db, openDb } from "../db/client";
import { acquireInstanceLock, type InstanceLock } from "../db/instance-lock";
import { recordTrace } from "../trace/store";
import { createWorldClient } from "../world/client";
import { createLimiter } from "../world/limiter";
import { createOutbox } from "../world/outbox";
import { currentSimMs } from "./sim-clock";

type Fetch = (request: Request) => Promise<Response>;

type RuntimeOptions = {
  config: Config;
  db: Db;
  now: () => number;
  logger: Logger;
  /** The real network when left out. */
  fetch?: Fetch;
};

/** Everything the loop needs except its handlers and its sleep. */
export function createAgentRuntime(options: RuntimeOptions) {
  const { config, db, now, logger } = options;
  const client = createWorldClient({
    baseUrl: config.worldUrl,
    token: config.worldToken,
    fetch: options.fetch,
  });
  const limiter = createLimiter({ perMinute: config.mutationsPerMinute, now });
  const simNow = () => currentSimMs(db, now());
  const outbox = createOutbox({ db, client, limiter, dryRun: config.dryRun, now, simNow, logger });
  return { db, client, outbox, logger, config, now };
}

type OpenDeps = { logger: Logger; now: () => number };

/** Takes the single-agent lock, then opens the db; `close` closes it and releases the lock. */
export function openAgentDb(path: string, deps: OpenDeps): { db: Db; close: () => void } {
  const lock = acquireInstanceLock(path);
  try {
    const { db, close } = openDb(path);
    reportTakeover(db, deps, lock);
    return {
      db,
      close: () => {
        close();
        lock.release();
      },
    };
  } catch (error) {
    lock.release();
    throw error;
  }
}

function reportTakeover(db: Db, deps: OpenDeps, lock: InstanceLock): void {
  if (lock.takeover === undefined) {
    return;
  }
  const data = { stalePid: lock.takeover.stalePid, lockPath: lock.path };
  deps.logger.warn(data, "took over the lock of an agent that is no longer running");
  recordTrace(db, { step: "agent.lock_taken_over", data }, deps.now());
}
