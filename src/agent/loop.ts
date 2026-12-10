// The agent's heartbeat: read the feed, process what arrived, send what is due, rest.
// On start it first settles what a crash may have left behind (calls caught mid-flight,
// events stored but not processed). The outbox is served on every turn, even when the feed
// cannot be read. Time and sleep are injected so tests run instantly.

import type { Logger } from "pino";
import type { Config } from "../config/env";
import type { Db } from "../db/client";
import { backoffMs } from "../lib/backoff";
import type { Sleep } from "../lib/sleep";
import { recordTrace } from "../trace/store";
import type { WorldClient } from "../world/client";
import type { Outbox } from "../world/outbox";
import type { HandlerRegistry } from "./handlers";
import { type PollFailure, type PollResult, pollOnce } from "./poller";
import { processPending } from "./process";

const POLL_BACKOFF_CAP_MS = 30_000;
const NO_WAIT_MS = 0;

type LoopDeps = {
  db: Db;
  client: WorldClient;
  outbox: Outbox;
  logger: Logger;
  config: Config;
  now: () => number;
  sleep: Sleep;
  handlers: HandlerRegistry;
};

export async function runLoop(deps: LoopDeps, signal: AbortSignal): Promise<void> {
  deps.outbox.recoverInFlight();
  await processPending(deps);

  let failedPolls = 0;
  while (!signal.aborted) {
    const poll = await pollOnce(deps);
    failedPolls = poll.ok ? 0 : failedPolls + 1;
    const waitMs = await afterPoll(deps, poll, failedPolls);
    await deps.outbox.dispatchDue(signal);
    if (waitMs > NO_WAIT_MS) {
      await deps.sleep(waitMs, signal);
    }
  }
}

/** Processes what a good poll stored; returns how long to rest before the next poll. */
async function afterPoll(deps: LoopDeps, poll: PollResult, failedPolls: number) {
  if (!poll.ok) {
    return waitAfterFailure(deps, poll.failure, failedPolls);
  }
  await processPending(deps);
  // Poll again at once only if the feed moved on; re-delivered duplicates alone mean rest.
  const madeProgress = poll.stored > 0 || poll.cursorMoved;
  return madeProgress ? NO_WAIT_MS : deps.config.pollIntervalMs;
}

/** Traces a failed read and returns how long to back off before the next one. */
function waitAfterFailure(deps: LoopDeps, failure: PollFailure, failedPolls: number): number {
  const waitMs = backoffMs(failedPolls, POLL_BACKOFF_CAP_MS);
  deps.logger.warn({ failure, waitMs }, "poll failed, backing off");
  recordTrace(deps.db, { step: "poll.failed", data: { failure, waitMs } }, deps.now());
  return waitMs;
}
