// Runs every stored-but-unprocessed event through its handler, in feed order, and records
// the outcome. One failing handler marks its event `failed` and the loop moves on, so a bug
// in one handler cannot block the feed. Handlers are async and SQLite transactions are not,
// so the outcome and its trace commit together after the handler; a crash before that commit
// re-runs the handler, which is safe because its outbox keys come from the event id.

import type { Logger } from "pino";
import type { Config } from "../config/env";
import type { Db } from "../db/client";
import { describeError } from "../lib/describe-error";
import { recordTrace, type TraceSink } from "../trace/store";
import type { Outbox } from "../world/outbox";
import { markProcessed, pendingEvents, type StoredEvent } from "./event-store";
import {
  type HandlerContext,
  type HandlerRegistry,
  type HandlerResult,
  handlerFor,
} from "./handlers";

const PROCESSED_STEP = "event.processed";
const FAILED_STEP = "event.failed";
/** The trace steps that record an event's outcome: exactly one per processed event. */
export const OUTCOME_STEPS: readonly string[] = [PROCESSED_STEP, FAILED_STEP];

type ProcessDeps = {
  db: Db;
  outbox: Outbox;
  logger: Logger;
  config: Config;
  now: () => number;
  handlers: HandlerRegistry;
};

type Finished = { outcome: HandlerResult["outcome"] | "failed"; error?: string };

/** Returns how many events it processed. */
export async function processPending(deps: ProcessDeps): Promise<number> {
  const pending = pendingEvents(deps.db);
  for (const event of pending) {
    await processOne(deps, event);
  }
  return pending.length;
}

async function processOne(deps: ProcessDeps, event: StoredEvent): Promise<void> {
  const ctx = contextFor(deps, event);
  const handler = handlerFor(deps.handlers, event.type);
  const finished = await runHandler(() => handler(event, ctx));
  if (finished.error !== undefined) {
    ctx.logger.error({ error: finished.error }, "handler failed");
  }
  saveOutcome(deps, event, finished);
}

async function runHandler(run: () => Promise<HandlerResult>): Promise<Finished> {
  try {
    const result = await run();
    return { outcome: result.outcome };
  } catch (error) {
    return { outcome: "failed", error: describeError(error) };
  }
}

function saveOutcome(deps: ProcessDeps, event: StoredEvent, finished: Finished): void {
  const nowMs = deps.now();
  const step = finished.outcome === "failed" ? FAILED_STEP : PROCESSED_STEP;
  deps.db.transaction((tx) => {
    markProcessed(tx, event.id, finished.outcome, nowMs);
    recordTrace(tx, { step, eventId: event.id, simMs: event.simMs, data: finished }, nowMs);
  });
}

function contextFor(deps: ProcessDeps, event: StoredEvent): HandlerContext {
  const trace: TraceSink = (step, data) =>
    recordTrace(deps.db, { step, data, eventId: event.id, simMs: event.simMs }, deps.now());
  return {
    db: deps.db,
    outbox: deps.outbox,
    trace,
    logger: deps.logger.child({ eventId: event.id }),
    config: deps.config,
    now: deps.now,
  };
}
