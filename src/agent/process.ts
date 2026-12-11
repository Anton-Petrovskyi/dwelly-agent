// Runs every stored-but-unprocessed event through its handler, in feed order, and records
// the outcome. A sender's messages are first merged into one while they are still typing
// (debounce.ts): the group is handled once, as its first event, and every member gets the
// outcome. One failing handler marks its event `failed` and the loop moves on, so a bug in one
// handler cannot block the feed. A handler may ask to `retry` (the LLM failed: the try is
// counted, then a backoff) or to `wait` (the LLM is known to be down: no try, a set time).
// Handlers are async and SQLite transactions are not, so the outcome and its trace commit
// together after the handler; a crash before that commit re-runs the handler, which is safe
// because its outbox keys come from the (first) event id.

import type { Logger } from "pino";
import type { Config } from "../config/env";
import type { Db, Queryable } from "../db/client";
import { backoffMs } from "../lib/backoff";
import { describeError } from "../lib/describe-error";
import { recordTrace, type TraceSink } from "../trace/store";
import type { Outbox } from "../world/outbox";
import { dueWork, FRAGMENT_HOLD, type HoldWindows, type WorkItem } from "./debounce";
import {
  caseOfEvent,
  markMerged,
  markProcessed,
  pendingEvents,
  type StoredEvent,
  scheduleRetry,
  scheduleWait,
} from "./event-store";
import {
  type HandlerContext,
  type HandlerRegistry,
  type HandlerResult,
  handlerFor,
} from "./handlers";
import { currentSimMs } from "./sim-clock";

const PROCESSED_STEP = "event.processed";
const FAILED_STEP = "event.failed";
const RETRY_STEP = "event.retry_scheduled";
const WAIT_STEP = "event.waiting";
const MERGED_STEP = "event.merged";
const RETRY_CAP_MS = 60_000;
/** The trace steps that record an event's outcome: exactly one per processed event. */
export const OUTCOME_STEPS: readonly string[] = [PROCESSED_STEP, FAILED_STEP];

type ProcessDeps = {
  db: Db;
  outbox: Outbox;
  logger: Logger;
  config: Config;
  now: () => number;
  handlers: HandlerRegistry;
  /** How long a sender's fragments are held; FRAGMENT_HOLD unless a test needs none. */
  hold?: HoldWindows;
};

type Finished = { result: HandlerResult | { outcome: "failed" }; error?: string };

/** What to do after each event: the loop sends what it queued, so a reply never waits. */
type AfterEach = () => Promise<void>;

/** Returns how many items (an event, or a merged group) it processed or tried to. */
export async function processPending(deps: ProcessDeps, afterEach?: AfterEach): Promise<number> {
  const nowMs = deps.now();
  const simNowMs = currentSimMs(deps.db, nowMs);
  const hold = deps.hold ?? FRAGMENT_HOLD;
  const work = dueWork(pendingEvents(deps.db), { nowMs, simNowMs, hold });
  for (const item of work) {
    await processOne(deps, item);
    await afterEach?.();
  }
  return work.length;
}

async function processOne(deps: ProcessDeps, item: WorkItem): Promise<void> {
  const { event } = item;
  const ctx = contextFor(deps, event);
  const handler = handlerFor(deps.handlers, event.type);
  const finished = await runHandler(() => handler(event, ctx));
  if (finished.error !== undefined) {
    ctx.logger.error({ error: finished.error }, "handler failed");
  }
  saveOutcome(deps, item, finished);
}

async function runHandler(run: () => Promise<HandlerResult>): Promise<Finished> {
  try {
    return { result: await run() };
  } catch (error) {
    return { result: { outcome: "failed" }, error: describeError(error) };
  }
}

function saveOutcome(deps: ProcessDeps, item: WorkItem, finished: Finished): void {
  const nowMs = deps.now();
  const { result } = finished;
  if (result.outcome === "retry") {
    saveRetry(deps, item.members, nowMs);
    return;
  }
  if (result.outcome === "wait") {
    saveWait(deps, item.members, result.untilMs);
    return;
  }
  const { outcome } = result;
  const step = outcome === "failed" ? FAILED_STEP : PROCESSED_STEP;
  const data = { outcome, ...(finished.error === undefined ? {} : { error: finished.error }) };
  deps.db.transaction((tx) => {
    markProcessed(tx, item.event.id, outcome, nowMs);
    markGroup(tx, item, { outcome, nowMs });
    for (const member of item.members) {
      recordTrace(tx, { step, eventId: member.id, simMs: member.simMs, data }, nowMs);
    }
  });
}

type Outcome = { outcome: Exclude<Finished["result"]["outcome"], "retry" | "wait">; nowMs: number };

/** Every fragment shares the first one's outcome and case, under its id as the group id. */
function markGroup(tx: Queryable, item: WorkItem, { outcome, nowMs }: Outcome): void {
  if (item.members.length < 2) {
    return;
  }
  const groupId = item.event.id;
  const caseId = caseOfEvent(tx, groupId);
  const reasons = ["FRAGMENTS_MERGED", ...releaseReasons(item.release)];
  const data = { groupId, fragments: item.members.length, release: item.release, reasons };
  for (const member of item.members) {
    markMerged(tx, member.id, { outcome, groupId, caseId }, nowMs);
    recordTrace(tx, { step: MERGED_STEP, eventId: member.id, simMs: member.simMs, data }, nowMs);
  }
}

/** Why a group did not wait for its sender to go quiet, when it did not. */
function releaseReasons(release: WorkItem["release"]): string[] {
  if (release === "safety") return ["HOLD_SKIPPED_SAFETY_KEYWORD"];
  if (release === "max_hold") return ["MAX_HOLD_REACHED"];
  return [];
}

/** Not handled yet: count the try and wait a backoff before the next one. */
function saveRetry(deps: ProcessDeps, members: StoredEvent[], nowMs: number): void {
  const attempts = Math.max(...members.map((member) => member.attempts)) + 1;
  const retryAtMs = nowMs + backoffMs(attempts, RETRY_CAP_MS);
  deps.db.transaction((tx) => {
    for (const member of members) {
      scheduleRetry(tx, member, retryAtMs);
      const data = { attempts, retryInMs: retryAtMs - nowMs };
      recordTrace(tx, { step: RETRY_STEP, eventId: member.id, simMs: member.simMs, data }, nowMs);
    }
  });
}

/** Not tried at all: wait until the time the handler named, the try not counted. */
function saveWait(deps: ProcessDeps, members: StoredEvent[], untilMs: number): void {
  const nowMs = deps.now();
  deps.db.transaction((tx) => {
    for (const member of members) {
      scheduleWait(tx, member.id, untilMs);
      const data = { waitMs: untilMs - nowMs };
      recordTrace(tx, { step: WAIT_STEP, eventId: member.id, simMs: member.simMs, data }, nowMs);
    }
  });
}

function contextFor(deps: ProcessDeps, event: StoredEvent): HandlerContext {
  const trace: TraceSink = (step, data) =>
    recordTrace(deps.db, { step, data, eventId: event.id, simMs: event.simMs }, deps.now());
  const enqueue: HandlerContext["enqueue"] = (localKey, intent) =>
    deps.outbox.enqueue({
      ...intent,
      idempotencyKey: `${event.id}:${localKey}`,
      causedByEventId: event.id,
      causeSimMs: event.simMs,
    });
  return {
    db: deps.db,
    enqueue,
    trace,
    logger: deps.logger.child({ eventId: event.id }),
    config: deps.config,
    now: deps.now,
  };
}
