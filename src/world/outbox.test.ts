import { describe, expect, it } from "vitest";
import { storeBatch } from "../agent/event-store";
import { isSessionEnded } from "../db/agent-state";
import type { Db } from "../db/client";
import {
  CASE_BODY,
  CREATE_CASE_INTENT,
  fakeOutbox,
  outboxRows,
  PATCH_CASE_INTENT,
  worldEvent,
} from "../testing/fakes";
import { formatTimeline } from "../trace/format";
import { tracesFor } from "../trace/store";

function onlyRow(db: Db) {
  const [row, ...rest] = outboxRows(db);
  expect(rest).toHaveLength(0);
  if (row === undefined) throw new Error("no outbox row");
  return row;
}

describe("outbox", () => {
  it("keeps one row when the same idempotency key is enqueued twice", () => {
    const { db, outbox } = fakeOutbox([]);

    const first = outbox.enqueue(CREATE_CASE_INTENT);
    const second = outbox.enqueue(CREATE_CASE_INTENT);

    expect(second.id).toBe(first.id);
    expect(outboxRows(db)).toHaveLength(1);
    expect(tracesFor(db, "evt_1").map((trace) => trace.step)).toEqual(["outbox.enqueued"]);
  });

  it("sends a due row through the real client and stores the response", async () => {
    const { db, world, outbox } = fakeOutbox([Response.json(CASE_BODY, { status: 201 })]);
    outbox.enqueue(CREATE_CASE_INTENT);

    await outbox.dispatchDue();

    expect(world.requests[0]?.method).toBe("POST");
    expect(world.requests[0]?.url).toBe("http://world.test/cases");
    expect(await world.requests[0]?.json()).toEqual(CREATE_CASE_INTENT.request.body);
    expect(onlyRow(db)).toMatchObject({
      status: "succeeded",
      attempts: 1,
      responseStatus: 201,
      responseBody: CASE_BODY,
    });
  });

  it("in dry run, records the request as skipped and never calls the world", async () => {
    const { db, world, outbox } = fakeOutbox([], { dryRun: true });
    outbox.enqueue(CREATE_CASE_INTENT);

    await outbox.dispatchDue();

    expect(world.requests).toHaveLength(0);
    expect(onlyRow(db)).toMatchObject({ status: "skipped_dry_run", attempts: 0 });
    const result = tracesFor(db, "evt_1").find((trace) => trace.step === "outbox.result");
    expect(result?.data).toMatchObject({ called: false, request: CREATE_CASE_INTENT.request });
  });

  it("retries a 429 after the hinted wait: one succeeded row, two attempts", async () => {
    const rateLimited = Response.json(
      { error: "rate_limited", hint: "retry in 12 seconds" },
      { status: 429 },
    );
    const { db, clock, world, outbox } = fakeOutbox([
      rateLimited,
      Response.json(CASE_BODY, { status: 201 }),
    ]);
    outbox.enqueue(CREATE_CASE_INTENT);

    await outbox.dispatchDue();
    expect(onlyRow(db)).toMatchObject({ status: "pending", attempts: 1 });

    clock.advance(11_999);
    await outbox.dispatchDue();
    expect(world.requests).toHaveLength(1);

    clock.advance(1);
    await outbox.dispatchDue();
    expect(world.requests).toHaveLength(2);
    expect(onlyRow(db)).toMatchObject({ status: "succeeded", attempts: 2 });
  });

  it("on 403, blocks this row and every later one without calling, and remembers it", async () => {
    const sessionEnded = Response.json({ error: "session_ended" }, { status: 403 });
    const { db, world, outbox } = fakeOutbox([sessionEnded]);
    outbox.enqueue(CREATE_CASE_INTENT);
    outbox.enqueue(PATCH_CASE_INTENT);

    await outbox.dispatchDue();
    outbox.enqueue({ ...PATCH_CASE_INTENT, idempotencyKey: "evt_3:patch_case" });
    await outbox.dispatchDue();

    expect(world.requests).toHaveLength(1);
    expect(outboxRows(db).map((row) => row.status)).toEqual([
      "blocked_session_ended",
      "blocked_session_ended",
      "blocked_session_ended",
    ]);
    expect(isSessionEnded(db)).toBe(true);
  });

  it("marks a timed-out POST /cases as unknown and never calls again", async () => {
    const timeout = new DOMException("The operation timed out.", "TimeoutError");
    const { db, clock, world, outbox } = fakeOutbox([timeout]);
    outbox.enqueue(CREATE_CASE_INTENT);

    await outbox.dispatchDue();
    clock.advance(10 * 60_000);
    await outbox.dispatchDue();

    expect(world.requests).toHaveLength(1);
    expect(onlyRow(db)).toMatchObject({ status: "unknown", attempts: 1 });
    expect(onlyRow(db).error).toContain("TimeoutError");
  });

  it("retries a PATCH /cases that got a 5xx, after backoff", async () => {
    const { db, clock, world, outbox } = fakeOutbox([
      Response.json({ error: "internal" }, { status: 503 }),
      Response.json(CASE_BODY),
    ]);
    outbox.enqueue(PATCH_CASE_INTENT);

    await outbox.dispatchDue();
    expect(onlyRow(db)).toMatchObject({ status: "pending", attempts: 1 });

    clock.advance(1_000);
    await outbox.dispatchDue();

    expect(world.requests.map((request) => request.url)).toEqual([
      "http://world.test/cases/world-case-1",
      "http://world.test/cases/world-case-1",
    ]);
    expect(onlyRow(db)).toMatchObject({ status: "succeeded", attempts: 2 });
  });

  it("fails a 400 and keeps the world's error code and hint", async () => {
    const invalid = Response.json(
      { error: "validation_failed", details: { title: "too long" }, hint: "shorten the title" },
      { status: 400 },
    );
    const { db, outbox } = fakeOutbox([invalid]);
    outbox.enqueue(CREATE_CASE_INTENT);

    await outbox.dispatchDue();

    expect(onlyRow(db)).toMatchObject({
      status: "failed",
      error: "HTTP 400 | validation_failed | hint: shorten the title",
    });
  });

  it("stops sending when the limiter runs out and resumes when it refills", async () => {
    const { db, clock, world, outbox } = fakeOutbox(
      [Response.json(CASE_BODY, { status: 201 }), Response.json(CASE_BODY)],
      { perMinute: 1 },
    );
    outbox.enqueue(CREATE_CASE_INTENT);
    outbox.enqueue(PATCH_CASE_INTENT);

    await outbox.dispatchDue();
    expect(world.requests).toHaveLength(1);

    clock.advance(60_000);
    await outbox.dispatchDue();
    expect(outboxRows(db).map((row) => row.status)).toEqual(["succeeded", "succeeded"]);
  });
});

describe("outbox traces", () => {
  it("says why a call ended as it did, and keeps the full response in the data", async () => {
    const body = { error: "rate_limited", hint: "retry in 9 seconds" };
    const { db, outbox } = fakeOutbox([Response.json(body, { status: 429 })]);
    outbox.enqueue(CREATE_CASE_INTENT);

    await outbox.dispatchDue();

    expect(formatTimeline(tracesFor(db, "evt_1"))).toContain(
      "create_case → pending (429, retry in 9s)",
    );
    const result = tracesFor(db, "evt_1").find((trace) => trace.step === "outbox.result");
    expect(result?.data).toMatchObject({ result: { type: "response", status: 429, body } });
  });

  it("says why a row was settled without a call", async () => {
    const { db, outbox } = fakeOutbox([], { dryRun: true });
    outbox.enqueue(CREATE_CASE_INTENT);

    await outbox.dispatchDue();

    expect(formatTimeline(tracesFor(db, "evt_1"))).toContain(
      "create_case → skipped_dry_run (dry run, not sent)",
    );
  });

  it("stamps the enqueue with the causing event's sim time and the send with the newest one", async () => {
    const { db, outbox } = fakeOutbox([Response.json(CASE_BODY, { status: 201 })]);
    const events = [
      worldEvent("evt_1", 1, { sim_ms: 4_000 }),
      worldEvent("evt_9", 9, { sim_ms: 70_000 }),
    ];
    storeBatch(db, { events, nextCursor: 9 }, Date.now());
    outbox.enqueue(CREATE_CASE_INTENT);

    await outbox.dispatchDue();

    const outboxTraces = tracesFor(db, "evt_1").filter((trace) => trace.step.startsWith("outbox."));
    // No sim clock given: the send happens no earlier than the newest event we have stored.
    expect(outboxTraces.map((trace) => trace.simMs)).toEqual([4_000, 70_000, 70_000]);
  });

  it("uses the latest sim time seen for a row that no event caused", () => {
    const { db, outbox } = fakeOutbox([]);
    const events = [
      worldEvent("evt_1", 1, { sim_ms: 4_000 }),
      worldEvent("evt_9", 9, { sim_ms: 70_000 }),
    ];
    storeBatch(db, { events, nextCursor: 9 }, Date.now());

    outbox.enqueue({
      ...CREATE_CASE_INTENT,
      idempotencyKey: "seed:0",
      causedByEventId: undefined,
      caseId: "case_1",
    });

    expect(tracesFor(db, "case_1").map((trace) => trace.simMs)).toEqual([70_000]);
  });
});
