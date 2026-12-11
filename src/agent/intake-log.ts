// The intake's own record, in sim time: each understanding call charged to its sender, each
// attack screened out, and each code-written reply the intake sent. The throttle counts these
// rows (src/core/throttle.ts), so the budget survives a restart with no state of its own.

import { gt } from "drizzle-orm";
import type { IntakeEntry, IntakeKind } from "../core/throttle";
import type { Queryable } from "../db/client";
import { intakeLog } from "../db/schema";
import { isoAt } from "../lib/time";

/** The longest window anything is counted over: one attack reply per sender per 24 sim-hours. */
export const LONGEST_WINDOW_SIM_MS = 24 * 60 * 60_000;

type Entry = { eventId: string; actorId: string | null; kind: IntakeKind; simMs: number };

export function logIntake(db: Queryable, entry: Entry, nowMs: number): void {
  db.insert(intakeLog)
    .values({ ...entry, createdAt: isoAt(nowMs) })
    .run();
}

/** Every entry within the longest window before `simMs`. */
export function recentIntake(db: Queryable, simMs: number): IntakeEntry[] {
  return db
    .select({ actorId: intakeLog.actorId, kind: intakeLog.kind, simMs: intakeLog.simMs })
    .from(intakeLog)
    .where(gt(intakeLog.simMs, simMs - LONGEST_WINDOW_SIM_MS))
    .all();
}
