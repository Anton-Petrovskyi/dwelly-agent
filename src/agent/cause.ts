// What caused a step: an event, a timer or a raise. Its key prefixes every idempotency key the
// step queues, and its event id and sim time go on every trace it writes, so all case traces
// are written one way whatever caused them.

import type { Queryable } from "../db/client";
import { recordTrace } from "../trace/store";

export type Cause = { key: string; eventId?: string; simMs: number };

/** An event causes its own step: its id is the key and the trace's event id. */
export function eventCause(event: { id: string; simMs: number }): Cause {
  return { key: event.id, eventId: event.id, simMs: event.simMs };
}

/** Records a step about a case for this cause. */
export function traceForCause(db: Queryable, cause: Cause, caseId: string | undefined) {
  return (step: string, data: unknown, nowMs: number) =>
    recordTrace(db, { step, data, caseId, eventId: cause.eventId, simMs: cause.simMs }, nowMs);
}
