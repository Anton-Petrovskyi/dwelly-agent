// What a restart does with a call that was caught mid-flight: the world may or may not have
// acted on it. A patch is safe to repeat, so it goes back to the queue, due now. A create or a
// message is not, so it becomes `unknown` and is reconciled from the feed, never resent blindly.

import type { Logger } from "pino";
import type { Db } from "../db/client";
import { isoAt } from "../lib/time";
import { isIdempotent } from "./outbox-outcome";
import { inFlightRows, type OutboxRow, type Transition, transition } from "./outbox-store";

const RESTART_ERROR = "interrupted mid-call by a restart";
const RECOVERED_STEP = "outbox.recovered";

type RecoveryDeps = { db: Db; now: () => number; logger: Logger };

export function recoverInFlight({ db, now, logger }: RecoveryDeps): void {
  for (const row of inFlightRows(db)) {
    const nowMs = now();
    const change = recoveryFor(row, nowMs);
    db.transaction((tx) => transition(tx, row, change, nowMs));
    const fields = { outboxId: row.id, kind: row.kind, status: change.changes.status };
    logger.warn(fields, "in-flight call recovered after restart");
  }
}

function recoveryFor(row: OutboxRow, nowMs: number): Transition {
  const changes = isIdempotent(row.kind)
    ? { status: "pending" as const, nextAttemptAt: isoAt(nowMs) }
    : { status: "unknown" as const, error: RESTART_ERROR };
  return { changes, step: RECOVERED_STEP, data: { from: "in_flight", to: changes.status } };
}
