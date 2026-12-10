// Our copy of the world's event feed. A batch and the cursor that follows it are saved in one
// transaction, so after any crash either both are on disk or neither is: no event is skipped
// and none is stored twice (the world's event id is the primary key). Processing state lives
// on the same row, which is what makes "exactly once across restarts" checkable.

import { asc, eq, isNull } from "drizzle-orm";
import { writeCursor } from "../db/agent-state";
import type { Db, Queryable } from "../db/client";
import { events } from "../db/schema";
import { isoAt } from "../lib/time";
import { recordTrace } from "../trace/store";
import { parseEvent, type WorldEvent } from "../world/event-schema";

export type StoredEvent = typeof events.$inferSelect;
type EventOutcome = NonNullable<StoredEvent["outcome"]>;

export type Batch = { events: unknown[]; nextCursor: number };
type StoreSummary = { stored: number; duplicate: number; invalid: number };
type StoreResult = keyof StoreSummary;
type Received = { event: WorldEvent; issues: string[] };

export function storeBatch(db: Db, batch: Batch, nowMs: number): StoreSummary {
  return db.transaction((tx) => {
    const summary: StoreSummary = { stored: 0, duplicate: 0, invalid: 0 };
    for (const raw of batch.events) {
      summary[storeOne(tx, raw, nowMs)] += 1;
    }
    // The world's next_cursor, never one we compute: cursors have gaps.
    writeCursor(tx, batch.nextCursor);
    return summary;
  });
}

/** Stored events not yet processed, in feed order. */
export function pendingEvents(db: Queryable): StoredEvent[] {
  return db
    .select()
    .from(events)
    .where(isNull(events.processedAt))
    .orderBy(asc(events.cursor))
    .all();
}

export function markProcessed(
  db: Queryable,
  eventId: string,
  outcome: EventOutcome,
  nowMs: number,
): void {
  db.update(events)
    .set({ processedAt: isoAt(nowMs), outcome })
    .where(eq(events.id, eventId))
    .run();
}

function storeOne(tx: Queryable, raw: unknown, nowMs: number): StoreResult {
  const parsed = parseEvent(raw);
  if (!parsed.ok) {
    const data = { error: parsed.error, raw };
    recordTrace(tx, { step: "event.invalid", eventId: rawEventId(raw), data }, nowMs);
    return "invalid";
  }
  const { event, issues } = parsed;
  if (!insertEvent(tx, event, nowMs)) {
    return "duplicate";
  }
  traceReceived(tx, { event, issues }, nowMs);
  return "stored";
}

/** True when the event is new; a re-delivered id is ignored. */
function insertEvent(tx: Queryable, event: WorldEvent, nowMs: number): boolean {
  const result = tx
    .insert(events)
    .values({
      id: event.id,
      cursor: event.cursor,
      type: event.type,
      channel: event.channel,
      actorId: event.actor?.id ?? null,
      actorRole: event.actor?.role ?? null,
      actorName: event.actor?.name ?? null,
      simMs: event.sim_ms,
      occurredAt: event.occurred_at,
      payload: event.payload,
      receivedAt: isoAt(nowMs),
    })
    .onConflictDoNothing({ target: events.id })
    .run();
  return result.changes > 0;
}

/** `issues`: what about the event differs from the spec, traced so it is never silent. */
function traceReceived(tx: Queryable, received: Received, nowMs: number): void {
  const { event, issues } = received;
  const ids = { eventId: event.id, simMs: event.sim_ms };
  const data = {
    type: event.type,
    cursor: event.cursor,
    channel: event.channel,
    actor: event.actor,
  };
  recordTrace(tx, { step: "event.received", ...ids, data }, nowMs);

  if (issues.length > 0) {
    recordTrace(tx, { step: "event.unexpected_shape", ...ids, data: { issues } }, nowMs);
  }
}

/** The id of an envelope we could not parse, if it has one, so its trace is still findable. */
function rawEventId(raw: unknown): string | undefined {
  if (typeof raw !== "object" || raw === null || !("id" in raw)) {
    return undefined;
  }
  return typeof raw.id === "string" ? raw.id : undefined;
}
