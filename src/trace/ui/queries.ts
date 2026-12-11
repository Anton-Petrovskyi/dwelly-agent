// Read-only queries behind the pages. Each returns plain rows; turning rows into a timeline
// or into HTML happens elsewhere, so these stay easy to read next to the schema.

import { count, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { isSessionEnded } from "../../db/agent-state";
import type { Db } from "../../db/client";
import { caseMessages, cases, events, outbox, traces, workOrders } from "../../db/schema";
import { modelSpendUsd } from "../spend";
import { type TraceRow, tracesFor } from "../store";

export type EventRow = typeof events.$inferSelect;
export type OutboxRow = typeof outbox.$inferSelect;
export type WorkOrderRow = typeof workOrders.$inferSelect;
export type CaseRow = typeof cases.$inferSelect;
type CaseMessageRow = typeof caseMessages.$inferSelect;

/** Everything one page's timeline is built from. */
export type TimelineSources = {
  title: string;
  events: EventRow[];
  traces: TraceRow[];
  outbox: OutboxRow[];
  workOrders: WorkOrderRow[];
  messages: CaseMessageRow[];
};

/** A case page's sources: the timeline's rows plus the case row itself, for the header card. */
export type CaseSources = TimelineSources & { case: CaseRow };

export function caseSources(db: Db, caseId: string): CaseSources | undefined {
  const found = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (found === undefined) {
    return undefined;
  }
  const caseEvents = db.select().from(events).where(eventsOfCase(found)).all();
  const eventIds = caseEvents.map((event) => event.id);
  return {
    case: found,
    title: `${found.id}: ${found.title}`,
    events: caseEvents,
    traces: db
      .select()
      .from(traces)
      .where(or(eq(traces.caseId, caseId), inArray(traces.eventId, eventIds)))
      .orderBy(traces.id)
      .all(),
    outbox: db.select().from(outbox).where(eq(outbox.caseId, caseId)).all(),
    workOrders: db.select().from(workOrders).where(eq(workOrders.caseId, caseId)).all(),
    messages: db.select().from(caseMessages).where(eq(caseMessages.caseId, caseId)).all(),
  };
}

/**
 * Events routed to the case, plus world events that name its world case id in their payload
 * (`case.updated`, `work_order.*`): the router does not attach those to a case.
 */
function eventsOfCase(row: CaseRow): SQL | undefined {
  const routed = eq(events.caseId, row.id);
  if (row.worldCaseId === null) {
    return routed;
  }
  return or(routed, sql`json_extract(${events.payload}, '$.case_id') = ${row.worldCaseId}`);
}

export function eventSources(db: Db, eventId: string): TimelineSources | undefined {
  const event = db.select().from(events).where(eq(events.id, eventId)).get();
  const eventTraces = tracesFor(db, eventId);
  if (event === undefined && eventTraces.length === 0) {
    return undefined;
  }
  return {
    title: `Event ${eventId}`,
    events: event === undefined ? [] : [event],
    traces: eventTraces,
    outbox: db.select().from(outbox).where(eq(outbox.causedByEventId, eventId)).all(),
    workOrders: [],
    messages: [],
  };
}

export type CaseListRow = {
  case: CaseRow;
  reporter: string | undefined;
  workOrder: WorkOrderRow | undefined;
  /** Its traces that record a stage move, oldest first, for the stage popover. */
  stageTraces: TraceRow[];
};

/** Newest case first, each with who reported it and its latest work order. */
export function listCases(db: Db): CaseListRow[] {
  const orders = db.select().from(workOrders).orderBy(workOrders.createdAt).all();
  const latestOrder = new Map(orders.map((order) => [order.caseId, order]));
  const actorByEvent = new Map(
    db
      .select({ id: events.id, name: events.actorName })
      .from(events)
      .all()
      .map((event) => [event.id, event.name]),
  );
  const stageTraces = stageTracesByCase(db);
  return db
    .select()
    .from(cases)
    .orderBy(cases.createdAt)
    .all()
    .reverse()
    .map((row) => ({
      case: row,
      reporter: actorByEvent.get(row.openedByEventId ?? "") ?? undefined,
      workOrder: latestOrder.get(row.id),
      stageTraces: stageTraces.get(row.id) ?? [],
    }));
}

/** Each case's traces that record a stage move, oldest first. */
function stageTracesByCase(db: Db): Map<string, TraceRow[]> {
  const rows = db
    .select()
    .from(traces)
    .where(
      sql`${traces.caseId} is not null and json_extract(${traces.data}, '$.stagePath') is not null`,
    )
    .orderBy(traces.id)
    .all();
  const byCase = new Map<string, TraceRow[]>();
  for (const row of rows) {
    const caseId = row.caseId ?? "";
    byCase.set(caseId, [...(byCase.get(caseId) ?? []), row]);
  }
  return byCase;
}

export type RunStats = {
  eventCount: number;
  sessionEnded: boolean;
  dryRun: boolean;
  outboxByStatus: Record<string, number>;
  modelSpendUsd: number;
};

export function runStats(db: Db): RunStats {
  const eventCount = db.select({ n: count() }).from(events).get()?.n ?? 0;
  const byStatus = db
    .select({ status: outbox.status, n: count() })
    .from(outbox)
    .groupBy(outbox.status)
    .all();
  const outboxByStatus = Object.fromEntries(byStatus.map((row) => [row.status, row.n]));
  return {
    eventCount,
    sessionEnded: isSessionEnded(db),
    // The dry-run flag is config, not stored: a dry run shows up as rows it never sent.
    dryRun: (outboxByStatus.skipped_dry_run ?? 0) > 0,
    outboxByStatus,
    modelSpendUsd: modelSpendUsd(db),
  };
}
