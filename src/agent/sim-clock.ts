// The world's sim time as the agent best knows it now: the recent events we stored (their
// sim_ms and when we received them) run through the pure estimate in src/core/sim-time.ts.
// Only events stored after the feed first caught up count: the backlog read at startup arrives
// all at once and says nothing about the world's speed. Read fresh each time, so it holds right
// after a restart with no state of its own.

import { desc, gt } from "drizzle-orm";
import { estimateSpeed, type Observed, simNow } from "../core/sim-time";
import { caughtUpAt } from "../db/agent-state";
import type { Queryable } from "../db/client";
import { events } from "../db/schema";
import { isoAt } from "../lib/time";

/** Enough events to average out polling lag, few enough to follow a change of speed. */
const SPEED_WINDOW = 50;

export function currentSimMs(db: Queryable, nowMs: number): number {
  const [latest] = latestObservations(db, undefined, 1);
  const since = caughtUpAt(db);
  const window = since === undefined ? [] : latestObservations(db, since, SPEED_WINDOW);
  return simNow(latest, estimateSpeed(window), nowMs);
}

/** The latest `limit` events (received after `sinceMs`, if given), oldest first. */
function latestObservations(db: Queryable, sinceMs: number | undefined, limit: number): Observed[] {
  const rows = db
    .select({ simMs: events.simMs, receivedAt: events.receivedAt })
    .from(events)
    .where(sinceMs === undefined ? undefined : gt(events.receivedAt, isoAt(sinceMs)))
    .orderBy(desc(events.cursor))
    .limit(limit)
    .all();
  return rows
    .reverse()
    .map((row) => ({ simMs: row.simMs, receivedAtMs: Date.parse(row.receivedAt) }));
}
