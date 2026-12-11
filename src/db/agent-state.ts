// The run-level facts that must survive a restart: where we are in the event feed, when we
// first caught up with it (the sim-time estimate ignores the backlog before that), and whether
// the world has closed the session. Both live in the key/value `agent_state` table;
// these helpers keep the key names and value encoding in one place.

import { eq } from "drizzle-orm";
import type { Queryable } from "./client";
import { agentState } from "./schema";

const CURSOR_KEY = "cursor";
const SESSION_ENDED_KEY = "session_ended";
const CAUGHT_UP_KEY = "caught_up_at";

/** The `next_cursor` of the last committed poll, or undefined before the first one. */
export function readCursor(db: Queryable): number | undefined {
  const value = readValue(db, CURSOR_KEY);
  return value === undefined ? undefined : Number(value);
}

export function writeCursor(db: Queryable, cursor: number): void {
  writeValue(db, CURSOR_KEY, String(cursor));
}

/** Wall ms of the first poll that returned nothing, or undefined while still catching up. */
export function caughtUpAt(db: Queryable): number | undefined {
  const value = readValue(db, CAUGHT_UP_KEY);
  return value === undefined ? undefined : Number(value);
}

/** Records the first time the feed had nothing new; later calls keep that first time. */
export function markCaughtUp(db: Queryable, nowMs: number): void {
  if (caughtUpAt(db) === undefined) {
    writeValue(db, CAUGHT_UP_KEY, String(nowMs));
  }
}

export function isSessionEnded(db: Queryable): boolean {
  return readValue(db, SESSION_ENDED_KEY) === "true";
}

export function markSessionEnded(db: Queryable): void {
  writeValue(db, SESSION_ENDED_KEY, "true");
}

function readValue(db: Queryable, key: string): string | undefined {
  const row = db.select().from(agentState).where(eq(agentState.key, key)).get();
  return row?.value;
}

function writeValue(db: Queryable, key: string, value: string): void {
  db.insert(agentState)
    .values({ key, value })
    .onConflictDoUpdate({ target: agentState.key, set: { value } })
    .run();
}
