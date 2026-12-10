// Traces answer "why did the agent do that?" after the fact: every step writes one row,
// keyed by the event and/or case it concerns, so a timeline is a query, not a log grep.
// Callers inside a transaction pass the transaction, so a trace commits with the change it describes.

import { desc, eq, or } from "drizzle-orm";
import type { Queryable } from "../db/client";
import { traces } from "../db/schema";
import { isoAt } from "../lib/time";

type TraceInput = {
  step: string;
  data: unknown;
  eventId?: string;
  caseId?: string;
  simMs?: number;
};

export type TraceRow = typeof traces.$inferSelect;

/** Records one step about whatever the caller is working on (bound to an event, say). */
export type TraceSink = (step: string, data: unknown) => void;

export function recordTrace(db: Queryable, input: TraceInput, nowMs: number): void {
  db.insert(traces)
    .values({
      step: input.step,
      data: input.data,
      eventId: input.eventId ?? null,
      caseId: input.caseId ?? null,
      simMs: input.simMs ?? null,
      createdAt: isoAt(nowMs),
    })
    .run();
}

/** Every trace about one event or one case, oldest first. */
export function tracesFor(db: Queryable, id: string): TraceRow[] {
  return db
    .select()
    .from(traces)
    .where(or(eq(traces.eventId, id), eq(traces.caseId, id)))
    .orderBy(traces.id)
    .all();
}

/** The last `count` traces, oldest first so they read as a timeline. */
export function recentTraces(db: Queryable, count: number): TraceRow[] {
  const newestFirst = db.select().from(traces).orderBy(desc(traces.id)).limit(count).all();
  return newestFirst.reverse();
}
