import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { readCursor, writeCursor } from "../db/agent-state";
import { type Db, openDb } from "../db/client";
import { events, outbox as outboxTable } from "../db/schema";
import {
  type Answer,
  answerFromFeed,
  CASE_BODY,
  CREATE_CASE_INTENT,
  fakeClock,
  fakeWorld,
  freshDb,
  outboxRows,
  silentLogger,
  tempDbPath,
  testConfig,
  worldEvent,
} from "../testing/fakes";
import { recentTraces, tracesFor } from "../trace/store";
import type { OutboxIntent } from "../world/outbox-types";
import { storeBatch } from "./event-store";
import { AGENT_HANDLERS, type HandlerRegistry } from "./handlers";
import { runLoop } from "./loop";
import { OUTCOME_STEPS } from "./process";
import { createAgentRuntime } from "./runtime";

// Distinct from every backoff step, so a sleep of this length means "the loop is idle".
const IDLE_POLL_MS = 250;
const config = testConfig({ POLL_INTERVAL_MS: String(IDLE_POLL_MS) });

type RunOptions = {
  handlers?: HandlerRegistry;
  /** Stops the loop at its first sleep for which this returns true; default: the first idle one. */
  stopAt?: (ms: number, sleeps: number[]) => boolean;
};

/**
 * Runs the real loop on the db at `path` until `stopAt` says so, then closes the db, like a
 * process that is stopped. Returns every sleep it asked for and every request it made.
 */
async function runLoopOn(path: string, answer: Answer, options: RunOptions = {}) {
  const { db, close } = openDb(path);
  const clock = fakeClock();
  const world = fakeWorld(answer);
  const handlers = options.handlers ?? AGENT_HANDLERS;
  const logger = silentLogger;
  const runtime = createAgentRuntime({
    config,
    db,
    now: clock.now,
    logger,
    handlers,
    fetch: world.fetch,
  });
  const stop = new AbortController();
  const stopAt = options.stopAt ?? ((ms: number) => ms === IDLE_POLL_MS);
  const sleeps: number[] = [];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
    if (stopAt(ms, sleeps)) stop.abort();
  };
  try {
    await runLoop({ ...runtime, sleep }, stop.signal);
  } finally {
    close();
  }
  return { sleeps, requests: world.requests };
}

function processedOutcomes(db: Db) {
  return db
    .select({ id: events.id, outcome: events.outcome, processedAt: events.processedAt })
    .from(events)
    .all();
}

function processedTraceCount(db: Db, eventId: string): number {
  const steps: string[] = tracesFor(db, eventId).map((trace) => trace.step);
  return steps.filter((step) => OUTCOME_STEPS.includes(step)).length;
}

describe("runLoop", () => {
  it("processes every event exactly once across two runs on the same db", async () => {
    const path = tempDbPath();
    const feed = [worldEvent("evt_1", 4), worldEvent("evt_2", 9), worldEvent("evt_3", 31)];

    await runLoopOn(path, answerFromFeed(feed));
    feed.push(worldEvent("evt_4", 40), worldEvent("evt_5", 77));
    await runLoopOn(path, answerFromFeed(feed));

    const db = freshDb(path);
    const rows = processedOutcomes(db);
    expect(rows.map((row) => row.id)).toEqual(["evt_1", "evt_2", "evt_3", "evt_4", "evt_5"]);
    expect(rows.every((row) => row.processedAt !== null)).toBe(true);
    for (const row of rows) {
      expect(processedTraceCount(db, row.id)).toBe(1);
    }
    expect(readCursor(db)).toBe(77);
  });

  it("on start, processes an event that was stored but not processed before a crash", async () => {
    const path = tempDbPath();
    const db = freshDb(path);
    storeBatch(db, { events: [worldEvent("evt_left", 3)], nextCursor: 3 }, Date.now());

    await runLoopOn(path, answerFromFeed([worldEvent("evt_left", 3)]));

    expect(processedOutcomes(db)).toMatchObject([{ id: "evt_left", outcome: "unrecognised" }]);
    expect(processedTraceCount(db, "evt_left")).toBe(1);
  });

  it("sends an unknown event type to discovery and records it as unrecognised", async () => {
    const path = tempDbPath();
    const feed = [worldEvent("evt_new", 1, { type: "something.brand_new", payload: { a: 1 } })];

    await runLoopOn(path, answerFromFeed(feed));

    const db = freshDb(path);
    expect(processedOutcomes(db)).toMatchObject([{ id: "evt_new", outcome: "unrecognised" }]);
    const discovered = tracesFor(db, "evt_new").find((t) => t.step === "event.discovered");
    expect(discovered?.data).toEqual({
      type: "something.brand_new",
      channel: "email",
      actorRole: "tenant",
      payloadKeys: ["a"],
    });
  });

  it("marks an event whose handler throws as failed and still processes the next one", async () => {
    const path = tempDbPath();
    const feed = [worldEvent("evt_bad", 1, { type: "boom" }), worldEvent("evt_ok", 2)];
    const handlers: HandlerRegistry = {
      boom: async () => {
        throw new Error("kaput");
      },
    };

    await runLoopOn(path, answerFromFeed(feed), { handlers });

    const db = freshDb(path);
    expect(processedOutcomes(db)).toMatchObject([
      { id: "evt_bad", outcome: "failed" },
      { id: "evt_ok", outcome: "unrecognised" },
    ]);
    const failed = tracesFor(db, "evt_bad").find((t) => t.step === "event.failed");
    expect(failed?.data).toEqual({ outcome: "failed", error: "Error: kaput" });
  });

  it("backs off 1s, 2s, 4s while reads fail, then carries on", async () => {
    const path = tempDbPath();
    let failuresLeft = 3;
    const flaky: Answer = (request) => {
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        return new Response("unavailable", { status: 503 });
      }
      return answerFromFeed([worldEvent("evt_1", 1)])(request);
    };

    const { sleeps } = await runLoopOn(path, flaky);

    expect(sleeps).toEqual([1_000, 2_000, 4_000, IDLE_POLL_MS]);
    const db = freshDb(path);
    expect(processedOutcomes(db)).toMatchObject([{ id: "evt_1", outcome: "unrecognised" }]);
  });

  it("still sends due outbox rows while the feed cannot be read", async () => {
    const path = tempDbPath();
    const created = Response.json(CASE_BODY, { status: 201 });
    const feedDown: Answer = (request) =>
      request.method === "GET" ? new Response("unavailable", { status: 503 }) : created;
    enqueueOn(path, CREATE_CASE_INTENT);

    const { requests } = await runLoopOn(path, feedDown, { stopAt: () => true });

    expect(requests.map((request) => request.method)).toEqual(["GET", "POST"]);
    expect(outboxRows(freshDb(path))).toMatchObject([{ status: "succeeded" }]);
  });

  it("rests between polls when the world only re-delivers events it already sent", async () => {
    const path = tempDbPath();
    const event = worldEvent("evt_1", 7);
    const redelivered = () => Response.json({ events: [event], next_cursor: 7 });

    const { sleeps } = await runLoopOn(path, redelivered, {
      stopAt: (_ms, sleeps) => sleeps.length === 2,
    });

    expect(sleeps).toEqual([IDLE_POLL_MS, IDLE_POLL_MS]);
  });

  it("on start, marks a create left in flight by a crash as unknown and never sends it", async () => {
    const path = tempDbPath();
    const db = freshDb(path);
    const row = enqueueOn(path, CREATE_CASE_INTENT);
    db.update(outboxTable).set({ status: "in_flight" }).where(eq(outboxTable.id, row.id)).run();

    const { requests } = await runLoopOn(path, answerFromFeed([]));

    expect(requests.filter((request) => request.method !== "GET")).toEqual([]);
    expect(outboxRows(db)).toMatchObject([{ status: "unknown" }]);
    expect(tracesFor(db, "evt_1").map((trace) => trace.step)).toContain("outbox.recovered");
  });

  it("stops with a clear message, after tracing it, when the world's cursor goes back", async () => {
    const path = tempDbPath();
    const db = freshDb(path);
    writeCursor(db, 77);
    const resetWorld = () => Response.json({ events: [worldEvent("evt_1", 2)], next_cursor: 2 });

    const run = runLoopOn(path, resetWorld);

    await expect(run).rejects.toThrow(/world was reset[\s\S]*bun run db:reset/);
    expect(readCursor(db)).toBe(77);
    expect(db.select().from(events).all()).toEqual([]);
    const [lastStep] = recentTraces(db, 1);
    expect(lastStep?.step).toBe("poll.world_reset");
    expect(lastStep?.data).toEqual({ storedCursor: 77, nextCursor: 2 });
  });
});

/** Enqueues `intent` on the db at `path` the way a handler would, before the loop starts. */
function enqueueOn(path: string, intent: OutboxIntent) {
  const db = freshDb(path);
  const deps = { config, db, now: fakeClock().now, logger: silentLogger };
  return createAgentRuntime({ ...deps, handlers: AGENT_HANDLERS }).outbox.enqueue(intent);
}
