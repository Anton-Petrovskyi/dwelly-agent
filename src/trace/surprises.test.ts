import { describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { cases, events, outbox } from "../db/schema";
import { freshDb } from "../testing/fakes";
import { recordTrace } from "./store";
import { collectSurprises, type SurpriseCategory } from "./surprises";
import { formatSurprises } from "./surprises-format";

const AT = Date.parse("2026-12-10T09:00:00.000Z");
const ISO = new Date(AT).toISOString();
const MINUTE_MS = 60_000;

function trace(db: Db, step: string, eventId: string | undefined, data: object): void {
  recordTrace(db, { step, eventId, data }, AT);
}

function storeEvent(db: Db, id: string, outcome: "handled" | "failed", simMs = 0): void {
  db.insert(events)
    .values({
      id,
      cursor: simMs,
      type: "message.received",
      channel: "email",
      simMs,
      occurredAt: ISO,
      payload: {},
      receivedAt: ISO,
      processedAt: ISO,
      outcome,
    })
    .run();
}

function outboxRow(db: Db, id: string, status: "unknown" | "succeeded", eventId: string): void {
  db.insert(outbox)
    .values({
      id,
      idempotencyKey: `${eventId}:${id}`,
      kind: "create_case",
      caseId: "case-1",
      causedByEventId: eventId,
      request: {},
      status,
      error: status === "unknown" ? "timeout" : null,
      createdAt: ISO,
      updatedAt: ISO,
    })
    .run();
}

function flaggedCase(db: Db, id: string): void {
  const at = { createdAt: ISO, updatedAt: ISO };
  const row = { id, title: "Leak", urgency: "high", status: "open", stage: "case_open" } as const;
  db.insert(cases)
    .values({ ...row, needsAttention: true, ...at })
    .run();
}

/** A run with one of each kind of surprise, some of them twice. */
function seededDb(): Db {
  const db = freshDb();
  trace(db, "event.discovered", "evt_1", { type: "tenant.typing" });
  trace(db, "event.discovered", "evt_2", { type: "tenant.typing" });
  trace(db, "event.discovered", "evt_3", { type: "case.deleted" });
  trace(db, "event.unexpected_shape", "evt_4", {
    issues: [
      'channel "sms" is not one of email, system',
      "lenient: message.received payload is not the assumed shape, read leniently",
      "ASSUMED: message.received payload.body is missing",
    ],
  });
  trace(db, "event.invalid", undefined, { error: "✖ Invalid input: cursor\n  → at cursor" });
  const timeout = { type: "no_response", timedOut: true, message: "aborted" };
  trace(db, "outbox.result", "evt_5", { kind: "create_case", result: timeout });
  const refused = { type: "response", status: 404, body: { error: "not_found" } };
  trace(db, "outbox.result", "evt_6", { kind: "patch_case", result: refused });
  const limited = { type: "response", status: 429, body: { error: "rate_limited" } };
  trace(db, "outbox.result", "evt_7", { kind: "send_message", result: limited });
  trace(db, "outbox.result", "evt_7", { kind: "send_message", result: { status: 202 } });
  trace(db, "poll.failed", undefined, { failure: { reason: "http_error", status: 502 } });
  storeEvent(db, "evt_8", "failed");
  storeEvent(db, "evt_9", "handled", 90 * MINUTE_MS);
  outboxRow(db, "o1", "unknown", "evt_5");
  outboxRow(db, "o2", "succeeded", "evt_9");
  flaggedCase(db, "case-1");
  const flag = { step: "case.needs_attention", caseId: "case-1", simMs: 30 * MINUTE_MS };
  recordTrace(db, { ...flag, data: { reasons: ["CREATE_CASE_UNKNOWN"] } }, AT);
  return db;
}

function category(found: SurpriseCategory[], id: SurpriseCategory["id"]) {
  return found.find((entry) => entry.id === id)?.groups;
}

describe("collectSurprises", () => {
  it("groups unknown event types, counted, with an example event each", () => {
    const groups = category(collectSurprises(seededDb()), "unknown_event_types");

    expect(groups).toEqual([
      { key: "tenant.typing", count: 2, example: "evt_1" },
      { key: "case.deleted", count: 1, example: "evt_3" },
    ]);
  });

  it("splits shape issues into lenient reads, ASSUMED fields and envelope surprises", () => {
    const found = collectSurprises(seededDb());

    expect(category(found, "lenient_payloads")).toEqual([
      {
        key: "message.received payload is not the assumed shape, read leniently",
        count: 1,
        example: "evt_4",
      },
    ]);
    expect(category(found, "assumed_fields")).toEqual([
      { key: "message.received payload.body is missing", count: 1, example: "evt_4" },
    ]);
    expect(category(found, "envelopes")).toEqual([
      { key: 'channel "sms" is not one of email, system', count: 1, example: "evt_4" },
      { key: "rejected: ✖ Invalid input: cursor", count: 1, example: null },
    ]);
  });

  it("lists world responses other than 2xx and 429, and failed reads of the feed", () => {
    const groups = category(collectSurprises(seededDb()), "world_responses");

    expect(groups).toEqual([
      { key: "GET /events: HTTP 502", count: 1, example: null },
      { key: "create_case: no response (timeout)", count: 1, example: "evt_5" },
      { key: "patch_case: HTTP 404 not_found", count: 1, example: "evt_6" },
    ]);
  });

  it("lists unknown outbox rows, failed events and flagged cases with their reasons", () => {
    const found = collectSurprises(seededDb());

    expect(category(found, "unknown_outbox_rows")).toEqual([
      { key: "create_case (timeout)", count: 1, example: "evt_5" },
    ]);
    expect(category(found, "failed_events")).toEqual([
      { key: "message.received", count: 1, example: "evt_8" },
    ]);
    expect(category(found, "needs_attention")).toEqual([
      { key: "CREATE_CASE_UNKNOWN", count: 1, example: "case-1" },
    ]);
  });

  it("finds nothing in a clean run", () => {
    const found = collectSurprises(freshDb());

    expect(found.every((entry) => entry.groups.length === 0)).toBe(true);
  });
});

describe("formatSurprises", () => {
  it("prints each category with counts, examples, and plain words for reason codes", () => {
    const text = formatSurprises(collectSurprises(seededDb()));

    expect(text).toContain("Unknown event types: 3");
    expect(text).toMatch(/2 {2}tenant\.typing {2}\(e\.g\. evt_1\)/);
    expect(text).toContain("CREATE_CASE_UNKNOWN: creating the world case got no clear answer");
    expect(text).toContain("Failed events (a handler threw): 1");
  });

  it("says none for an empty category", () => {
    expect(formatSurprises(collectSurprises(freshDb()))).toContain("Unknown event types: none");
  });
});
