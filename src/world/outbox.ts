// Every world-changing call goes through here (Transactional Outbox): the intent is written to
// the database before the call and the result after it, so a crash can never leave us unsure
// whether we meant to act. Keys derived from the triggering event make enqueueing idempotent,
// so re-running an event cannot send twice. Rows go out strictly in order (head of line), so a
// newer patch never lands before an older one. This module is the dispatcher; rows live in
// outbox-store.ts, calls in outbox-executors.ts, the retry decision in outbox-outcome.ts,
// world ids and per-kind result hooks in outbox-cases.ts and restart recovery in
// outbox-recovery.ts. Traces carry sim time: an enqueue its decision's, a send the sending turn's.

import type { Logger } from "pino";
import { isSessionEnded, markSessionEnded } from "../db/agent-state";
import type { Db } from "../db/client";
import { isoAt } from "../lib/time";
import type { WorldClient } from "./client";
import type { Limiter } from "./limiter";
import { afterOutcome, worldCallFor } from "./outbox-cases";
import { callWorld } from "./outbox-executors";
import {
  type CallCounts,
  type CallResult,
  classifyOutcome,
  isAmbiguous,
  type Outcome,
} from "./outbox-outcome";
import { NOT_SENT_REASON, type NotSentStatus, resultReason, rowError } from "./outbox-reason";
import { recoverInFlight } from "./outbox-recovery";
import {
  causingEventSimMs,
  findByKey,
  headRow,
  insertIntent,
  isDue,
  type OutboxRow,
  type Transition,
  traceRow,
  transition,
} from "./outbox-store";
import type { OutboxIntent } from "./outbox-types";

type OutboxDeps = {
  db: Db;
  client: WorldClient;
  limiter: Limiter;
  dryRun: boolean;
  now: () => number;
  /** The world's sim time now, for the traces of a send; the newest stored event's if absent. */
  simNow?: () => number;
  logger: Logger;
};

export type Outbox = {
  enqueue: (intent: OutboxIntent) => OutboxRow;
  /** Sends due rows in order; stops between rows once `signal` aborts. */
  dispatchDue: (signal?: AbortSignal) => Promise<void>;
  recoverInFlight: () => void;
};

/** What the row-only steps need: no client, limiter or logger. */
type RowDeps = Pick<OutboxDeps, "db" | "now" | "simNow">;

/** One finished call: its counts, what came back and what we decided. */
type CallRecord = CallCounts & { result: CallResult; outcome: Outcome };

export function createOutbox(deps: OutboxDeps): Outbox {
  return {
    enqueue: (intent) => enqueue(deps, intent),
    dispatchDue: (signal) => dispatchDue(deps, signal),
    recoverInFlight: () => recoverInFlight(deps),
  };
}

function enqueue({ db, now }: Pick<RowDeps, "db" | "now">, intent: OutboxIntent): OutboxRow {
  return db.transaction((tx) => {
    const existing = findByKey(tx, intent.idempotencyKey);
    if (existing !== undefined) {
      return existing;
    }
    const nowMs = now();
    const row = insertIntent(tx, intent, nowMs);
    const simMs = intent.causeSimMs ?? causingEventSimMs(tx, row);
    traceRow(tx, row, { step: "outbox.enqueued", data: { request: row.request }, simMs }, nowMs);
    return row;
  });
}

/**
 * Sends pending rows oldest first. Stops when the oldest is not due yet (nothing may overtake
 * it), when the limiter says to wait, or when the run is asked to stop.
 */
async function dispatchDue(deps: OutboxDeps, signal: AbortSignal | undefined): Promise<void> {
  while (signal?.aborted !== true) {
    const head = headRow(deps.db);
    if (head === undefined || !isDue(head, deps.now())) {
      return;
    }
    const carryOn = await dispatchOne(deps, head);
    if (!carryOn) {
      return;
    }
  }
}

/** Settles or sends one due row; false means the limiter has no token left for now. */
async function dispatchOne(deps: OutboxDeps, row: OutboxRow): Promise<boolean> {
  const notSent = notSentStatus(deps);
  if (notSent !== undefined) {
    finishWithoutCall(deps, row, { status: notSent, reason: NOT_SENT_REASON[notSent] });
    return true;
  }
  const call = worldCallFor(deps.db, row);
  if (!call.ok) {
    finishWithoutCall(deps, row, { status: "failed", reason: call.reason });
    return true;
  }
  const take = deps.limiter.tryTake();
  if (!take.ok) {
    deps.logger.debug({ waitMs: take.waitMs }, "outbox waiting for the limiter");
    return false;
  }
  await send(deps, row, call.request);
  return true;
}

function notSentStatus(deps: Pick<OutboxDeps, "dryRun" | "db">): NotSentStatus | undefined {
  if (deps.dryRun) {
    return "skipped_dry_run";
  }
  return isSessionEnded(deps.db) ? "blocked_session_ended" : undefined;
}

async function send(deps: OutboxDeps, row: OutboxRow, request: unknown): Promise<void> {
  const attempts = row.attempts + 1;
  if (!claim(deps, row, attempts)) {
    deps.logger.warn({ outboxId: row.id }, "outbox row already claimed elsewhere, skipped");
    return;
  }
  const result = await callWorld(deps.client, { kind: row.kind, request });
  const ambiguousFailures = row.ambiguousFailures + (isAmbiguous(result) ? 1 : 0);
  const outcome = classifyOutcome(row.kind, result, { attempts, ambiguousFailures });
  applyOutcome(deps, row, { attempts, ambiguousFailures, result, outcome });
}

/** Moves the row to in_flight only if it is still pending; false when someone else got it. */
function claim(deps: RowDeps, row: OutboxRow, attempts: number): boolean {
  const attempt: Transition = {
    changes: { status: "in_flight", attempts },
    onlyFrom: "pending",
    step: "outbox.attempt",
    data: { attempt: attempts, request: row.request },
    simMs: deps.simNow?.(),
  };
  return deps.db.transaction((tx) => transition(tx, row, attempt, deps.now()));
}

function applyOutcome(deps: OutboxDeps, row: OutboxRow, call: CallRecord): void {
  const { attempts, result, outcome } = call;
  const at = deps.now();
  const simMs = deps.simNow?.();
  const error = rowError(outcome, result);
  const changes = { ...resultColumns(call, at), error };
  const data = { attempt: attempts, outcome, reason: resultReason(outcome, result), result };
  const body = result.type === "response" ? result.body : undefined;
  deps.db.transaction((tx) => {
    transition(tx, row, { changes, step: "outbox.result", data, simMs }, at);
    afterOutcome({ tx, row, body, nowMs: at, simMs }, outcome);
    if (outcome.status === "blocked_session_ended") {
      markSessionEnded(tx);
    }
  });
  if (outcome.status === "pending" && outcome.rateLimited) {
    deps.limiter.pauseUntil(at + outcome.retryInMs);
  }
  logOutcome(deps.logger, row, outcome, error);
}

/** The row's new status, the response we got (if any) and when to try again (if ever). */
function resultColumns(call: CallRecord, at: number): Partial<OutboxRow> {
  const { result, outcome } = call;
  const response = result.type === "response" ? result : undefined;
  return {
    status: outcome.status,
    ambiguousFailures: call.ambiguousFailures,
    responseStatus: response?.status ?? null,
    responseBody: response?.body ?? null,
    nextAttemptAt: outcome.status === "pending" ? isoAt(at + outcome.retryInMs) : null,
  };
}

/** A row settled without calling the world: not sent at all, or not sendable (no world id). */
type Unsent = { status: NotSentStatus | "failed"; reason: string };

function finishWithoutCall(deps: RowDeps, row: OutboxRow, { status, reason }: Unsent): void {
  const data = { outcome: { status }, reason, called: false, request: row.request };
  const changes = status === "failed" ? { status, error: reason } : { status };
  const result: Transition = { changes, step: "outbox.result", data, simMs: deps.simNow?.() };
  deps.db.transaction((tx) => transition(tx, row, result, deps.now()));
}

function logOutcome(logger: Logger, row: OutboxRow, outcome: Outcome, error: string | null) {
  const fields = { outboxId: row.id, kind: row.kind, status: outcome.status, error };
  if (outcome.status === "succeeded" || outcome.status === "pending") {
    logger.info(fields, "outbox call finished");
    return;
  }
  logger.warn(fields, "outbox call did not succeed");
}
