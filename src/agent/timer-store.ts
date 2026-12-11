// Waits on people, in sim time, kept in SQLite so a restart neither loses nor repeats one. A
// timer is started when we begin waiting, fired once when it falls due (by the world's sim time,
// never the wall clock), and cancelled when the reply we waited for arrives.

import { and, asc, eq, lte } from "drizzle-orm";
import type { Queryable } from "../db/client";
import { timers } from "../db/schema";
import { isoAt } from "../lib/time";

export type TimerRow = typeof timers.$inferSelect;
type TimerKind = TimerRow["kind"];

type NewTimer = {
  caseId: string;
  kind: TimerKind;
  actorId: string;
  workOrderId?: string;
  /** What the wait is about, when not its order or case (the request that started it). */
  subject?: string;
  round: number;
  waitMs: number;
  /** Sim time the wait starts at; it falls due `waitMs` later. */
  fromSimMs: number;
};

/** Which pending timers to cancel: one order's, one kind on one case, or all on a case. */
type TimerScope = { workOrderId: string } | { caseId: string; kind?: TimerKind };

/** Starting the same wait twice is a no-op: the id names its kind, subject and round. */
export function startTimer(db: Queryable, timer: NewTimer, nowMs: number): void {
  const { fromSimMs, workOrderId, ...rest } = timer;
  const subject = timer.subject ?? workOrderId ?? timer.caseId;
  const at = isoAt(nowMs);
  db.insert(timers)
    .values({
      ...rest,
      subject,
      id: `${timer.kind}:${subject}:${timer.round}`,
      workOrderId: workOrderId ?? null,
      dueSimMs: fromSimMs + timer.waitMs,
      status: "pending",
      createdAt: at,
      updatedAt: at,
    })
    .onConflictDoNothing()
    .run();
}

/** Pending timers due at or before `simMs`, earliest first. */
export function dueTimers(db: Queryable, simMs: number): TimerRow[] {
  return db
    .select()
    .from(timers)
    .where(and(eq(timers.status, "pending"), lte(timers.dueSimMs, simMs)))
    .orderBy(asc(timers.dueSimMs), asc(timers.id))
    .all();
}

export function pendingTimers(db: Queryable): TimerRow[] {
  return db.select().from(timers).where(eq(timers.status, "pending")).all();
}

export function settleTimer(
  db: Queryable,
  id: string,
  status: "fired" | "cancelled",
  nowMs: number,
): void {
  db.update(timers)
    .set({ status, updatedAt: isoAt(nowMs) })
    .where(and(eq(timers.id, id), eq(timers.status, "pending")))
    .run();
}

/** Cancels the pending timers in scope; returns how many. */
export function cancelTimers(db: Queryable, scope: TimerScope, nowMs: number): number {
  const inScope =
    "workOrderId" in scope ? eq(timers.workOrderId, scope.workOrderId) : onCase(scope);
  const result = db
    .update(timers)
    .set({ status: "cancelled", updatedAt: isoAt(nowMs) })
    .where(and(eq(timers.status, "pending"), inScope))
    .run();
  return result.changes;
}

function onCase(scope: { caseId: string; kind?: TimerKind }) {
  const caseId = eq(timers.caseId, scope.caseId);
  return scope.kind === undefined ? caseId : and(caseId, eq(timers.kind, scope.kind));
}
