// `bun run trace --surprises`: everything in a run that went other than we assumed, grouped
// and counted with one example id each, so the first minutes against the live world show at a
// glance which guesses were wrong. It only reads what the agent already recorded: traces of
// unknown types, odd shapes and world answers, plus unknown outbox rows, failed events and
// flagged cases.

import { eq, inArray } from "drizzle-orm";
import type { Queryable } from "../db/client";
import { events, outbox, traces } from "../db/schema";
import { issueTag } from "../world/payload-shape";
import { field, str } from "./format";
import { needsHumanCases } from "./needs-human";
import { type Sighting, worldResponseSightings } from "./surprise-responses";

type CategoryId =
  | "unknown_event_types"
  | "lenient_payloads"
  | "assumed_fields"
  | "envelopes"
  | "world_responses"
  | "unknown_outbox_rows"
  | "failed_events"
  | "needs_attention";

export type SurpriseGroup = { key: string; count: number; example: string | null };
export type SurpriseCategory = { id: CategoryId; title: string; groups: SurpriseGroup[] };

type TraceRow = typeof traces.$inferSelect;

const TRACE_STEPS = [
  "event.discovered",
  "event.unexpected_shape",
  "event.invalid",
  "outbox.result",
  "poll.failed",
];
/** A shape issue's text after its tag, e.g. "ASSUMED: x" → "x". */
const TAG_PATTERN = /^(?:lenient|ASSUMED): /;

export function collectSurprises(db: Queryable): SurpriseCategory[] {
  const rows = db.select().from(traces).where(inArray(traces.step, TRACE_STEPS)).all();
  const shapes = shapeSightings(rows);
  const sightings: [CategoryId, string, Sighting[]][] = [
    ["unknown_event_types", "Unknown event types", unknownTypes(rows)],
    ["lenient_payloads", "Payloads read leniently (the strict shape failed)", shapes.lenient],
    ["assumed_fields", "ASSUMED payload fields missing or of another type", shapes.assumed],
    ["envelopes", "Event envelopes unlike the spec", [...shapes.envelope, ...invalid(rows)]],
    ["world_responses", "World answers we did not expect", worldResponseSightings(rows)],
    ["unknown_outbox_rows", "Outbox rows in unknown (never re-sent)", unknownRows(db)],
    ["failed_events", "Failed events (a handler threw)", failedEvents(db)],
    ["needs_attention", "Cases that need a person, by reason", flaggedReasons(db)],
  ];
  return sightings.map(([id, title, seen]) => ({ id, title, groups: grouped(seen) }));
}

/** Counts sightings by key, keeping the first example; most frequent first, then by key. */
function grouped(sightings: Sighting[]): SurpriseGroup[] {
  const groups = new Map<string, SurpriseGroup>();
  for (const { key, example } of sightings) {
    const group = groups.get(key) ?? { key, count: 0, example };
    groups.set(key, { ...group, count: group.count + 1 });
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || compareText(a.key, b.key));
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

function ofStep(rows: TraceRow[], step: string): TraceRow[] {
  return rows.filter((row) => row.step === step);
}

function unknownTypes(rows: TraceRow[]): Sighting[] {
  return ofStep(rows, "event.discovered").map((row) => ({
    key: str(row.data, "type"),
    example: row.eventId,
  }));
}

function shapeSightings(rows: TraceRow[]): Record<"lenient" | "assumed" | "envelope", Sighting[]> {
  const found = {
    lenient: [] as Sighting[],
    assumed: [] as Sighting[],
    envelope: [] as Sighting[],
  };
  for (const row of ofStep(rows, "event.unexpected_shape")) {
    for (const issue of issuesOf(row.data)) {
      found[issueTag(issue)].push({ key: issue.replace(TAG_PATTERN, ""), example: row.eventId });
    }
  }
  return found;
}

function invalid(rows: TraceRow[]): Sighting[] {
  return ofStep(rows, "event.invalid").map((row) => {
    const firstLine = str(row.data, "error").split("\n")[0] ?? "";
    return { key: `rejected: ${firstLine}`, example: row.eventId };
  });
}

function unknownRows(db: Queryable): Sighting[] {
  const rows = db.select().from(outbox).where(eq(outbox.status, "unknown")).all();
  return rows.map((row) => ({
    key: `${row.kind} (${row.error ?? "no reason recorded"})`,
    example: row.causedByEventId,
  }));
}

function failedEvents(db: Queryable): Sighting[] {
  const rows = db
    .select({ id: events.id, type: events.type })
    .from(events)
    .where(eq(events.outcome, "failed"))
    .all();
  return rows.map((row) => ({ key: row.type, example: row.id }));
}

const NO_REASON = "no reason code traced";

function flaggedReasons(db: Queryable): Sighting[] {
  return needsHumanCases(db).flatMap((flagged) => {
    const reasons = flagged.reasons.length === 0 ? [NO_REASON] : flagged.reasons;
    return reasons.map((key) => ({ key, example: flagged.caseId }));
  });
}

function issuesOf(data: unknown): string[] {
  const issues = field(data, "issues");
  return Array.isArray(issues) ? issues.filter((issue) => typeof issue === "string") : [];
}
