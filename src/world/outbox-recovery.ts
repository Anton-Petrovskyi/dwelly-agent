// What a restart does with a call that was caught mid-flight: the world may or may not have
// acted on it. A patch is safe to repeat, so it goes back to the queue, due now. A create or a
// message is not, so it becomes `unknown`, never resent blindly, and its kind's give-up hook
// runs as after any other `unknown` (a create_case flags its case for a person). Its traces
// carry the restarted turn's sim time.

import type { Logger } from "pino";
import type { Db } from "../db/client";
import { isoAt } from "../lib/time";
import { afterOutcome } from "./outbox-cases";
import { isIdempotent } from "./outbox-outcome";
import { inFlightRows, type OutboxRow, type Transition, transition } from "./outbox-store";

const RESTART_ERROR = "interrupted mid-call by a restart";
const RECOVERED_STEP = "outbox.recovered";

type RecoveryDeps = { db: Db; now: () => number; simNow?: () => number; logger: Logger };

export function recoverInFlight({ db, now, simNow, logger }: RecoveryDeps): void {
  for (const row of inFlightRows(db)) {
    const nowMs = now();
    const simMs = simNow?.();
    const change = { ...recoveryFor(row, nowMs), simMs };
    db.transaction((tx) => {
      const moved = transition(tx, row, change, nowMs);
      if (moved && change.changes.status === "unknown") {
        afterOutcome(
          { tx, row, body: undefined, nowMs, simMs },
          { status: "unknown", reason: RESTART_ERROR },
        );
      }
    });
    const fields = { outboxId: row.id, kind: row.kind, status: change.changes.status };
    logger.warn(fields, "in-flight call recovered after restart");
  }
}

function recoveryFor(row: OutboxRow, nowMs: number): Omit<Transition, "simMs"> {
  const changes = isIdempotent(row.kind)
    ? { status: "pending" as const, nextAttemptAt: isoAt(nowMs) }
    : { status: "unknown" as const, error: RESTART_ERROR };
  return { changes, step: RECOVERED_STEP, data: { from: "in_flight", to: changes.status } };
}
