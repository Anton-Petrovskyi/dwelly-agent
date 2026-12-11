// The outbox's rows and their traces in SQLite. Every function takes the db or an open
// transaction, and every state change (`transition`) writes the trace that explains it, so the
// two always commit together. Each trace carries the sim time of when its step happened: an
// enqueue the time of the decision that queued it, a send or its result the sim time of the
// turn doing the sending. A caller that knows neither gets the newest stored event's.

import { randomUUID } from "node:crypto";
import { and, asc, eq, max, type SQL, sql } from "drizzle-orm";
import type { Queryable } from "../db/client";
import { events, outbox as outboxTable } from "../db/schema";
import { isoAt } from "../lib/time";
import { recordTrace } from "../trace/store";
import type { OutboxIntent } from "./outbox-types";

export type OutboxRow = typeof outboxTable.$inferSelect;

export function findByKey(db: Queryable, key: string): OutboxRow | undefined {
  return db.select().from(outboxTable).where(eq(outboxTable.idempotencyKey, key)).get();
}

export function insertIntent(db: Queryable, intent: OutboxIntent, nowMs: number): OutboxRow {
  const at = isoAt(nowMs);
  return db
    .insert(outboxTable)
    .values({
      id: randomUUID(),
      idempotencyKey: intent.idempotencyKey,
      kind: intent.kind,
      caseId: intent.caseId ?? null,
      causedByEventId: intent.causedByEventId ?? null,
      request: intent.request,
      status: "pending",
      nextAttemptAt: at,
      createdAt: at,
      updatedAt: at,
    })
    .returning()
    .get();
}

/** The oldest pending row, due or not: the head of the queue. Insertion order breaks ties. */
export function headRow(db: Queryable): OutboxRow | undefined {
  return db
    .select()
    .from(outboxTable)
    .where(eq(outboxTable.status, "pending"))
    .orderBy(asc(outboxTable.createdAt), sql`rowid`)
    .limit(1)
    .get();
}

export function isDue(row: OutboxRow, nowMs: number): boolean {
  return row.nextAttemptAt === null || row.nextAttemptAt <= isoAt(nowMs);
}

/** `simMs`: when the step happened in the world; the newest stored event's when undefined. */
type RowStep = { step: string; data: object; simMs: number | undefined };
/**
 * A row change and the trace that explains it; callers run it inside their transaction.
 * With `onlyFrom`, the change applies only while the row still has that status.
 */
export type Transition = RowStep & {
  changes: Partial<OutboxRow>;
  onlyFrom?: OutboxRow["status"];
};

export function inFlightRows(db: Queryable): OutboxRow[] {
  return db.select().from(outboxTable).where(eq(outboxTable.status, "in_flight")).all();
}

/** Applies the change and traces it; false (and no trace) when `onlyFrom` no longer holds. */
export function transition(
  db: Queryable,
  row: OutboxRow,
  change: Transition,
  nowMs: number,
): boolean {
  const result = db
    .update(outboxTable)
    .set({ ...change.changes, updatedAt: isoAt(nowMs) })
    .where(rowMatcher(row, change.onlyFrom))
    .run();
  if (result.changes === 0) {
    return false;
  }
  traceRow(db, row, { step: change.step, data: change.data, simMs: change.simMs }, nowMs);
  return true;
}

function rowMatcher(row: OutboxRow, onlyFrom: OutboxRow["status"] | undefined): SQL | undefined {
  const byId = eq(outboxTable.id, row.id);
  return onlyFrom === undefined ? byId : and(byId, eq(outboxTable.status, onlyFrom));
}

/** One trace about `row`, findable by its event and case, with the row's identity in data. */
export function traceRow(db: Queryable, row: OutboxRow, rowStep: RowStep, nowMs: number) {
  const { step, data, simMs } = rowStep;
  recordTrace(
    db,
    {
      step,
      eventId: row.causedByEventId ?? undefined,
      caseId: row.caseId ?? undefined,
      simMs: simMs ?? latestSimMs(db),
      data: { outboxId: row.id, kind: row.kind, key: row.idempotencyKey, ...data },
    },
    nowMs,
  );
}

/** For an intent that names no decision time: its causing event's sim time, if stored. */
export function causingEventSimMs(db: Queryable, row: OutboxRow): number | undefined {
  return row.causedByEventId === null ? undefined : eventSimMs(db, row.causedByEventId);
}

function eventSimMs(db: Queryable, eventId: string): number | undefined {
  const row = db.select({ simMs: events.simMs }).from(events).where(eq(events.id, eventId)).get();
  return row?.simMs;
}

/** The newest sim time in the feed we have stored, or undefined before the first event. */
function latestSimMs(db: Queryable): number | undefined {
  const row = db
    .select({ simMs: max(events.simMs) })
    .from(events)
    .get();
  return row?.simMs ?? undefined;
}
