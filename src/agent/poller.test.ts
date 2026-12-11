import { describe, expect, it } from "vitest";
import { caughtUpAt, readCursor, writeCursor } from "../db/agent-state";
import type { Db } from "../db/client";
import { events } from "../db/schema";
import {
  type Answer,
  answerFromFeed,
  fakeClock,
  fakeWorld,
  freshDb,
  silentLogger,
  worldEvent,
} from "../testing/fakes";
import { recentTraces, tracesFor } from "../trace/store";
import { pollOnce } from "./poller";

function poll(db: Db, answer: Answer) {
  const world = fakeWorld(answer);
  const result = pollOnce({ db, client: world.client, now: fakeClock().now, logger: silentLogger });
  return { result, world };
}

function storedIds(db: Db): string[] {
  return db
    .select({ id: events.id })
    .from(events)
    .all()
    .map((row) => row.id);
}

describe("pollOnce and the event store", () => {
  it("omits `after` on the first poll and sends the stored cursor afterwards", async () => {
    const db = freshDb();
    const feed = [worldEvent("evt_1", 3)];

    const first = poll(db, answerFromFeed(feed));
    await first.result;
    const second = poll(db, answerFromFeed(feed));
    await second.result;

    expect(first.world.requests[0]?.url).toBe("http://world.test/events?limit=100");
    expect(second.world.requests[0]?.url).toBe("http://world.test/events?after=3&limit=100");
  });

  it("saves the batch and the world's next_cursor together, across cursor gaps", async () => {
    const db = freshDb();
    const feed = [worldEvent("evt_a", 5), worldEvent("evt_b", 17), worldEvent("evt_c", 240)];

    const { result } = poll(db, answerFromFeed(feed));

    expect(await result).toMatchObject({ ok: true, stored: 3, cursorMoved: true });
    expect(storedIds(db)).toEqual(["evt_a", "evt_b", "evt_c"]);
    expect(readCursor(db)).toBe(240);
  });

  it("ignores an event it already has", async () => {
    const db = freshDb();
    const event = worldEvent("evt_1", 7);
    const redelivered = () => Response.json({ events: [event], next_cursor: 7 });

    await poll(db, redelivered).result;
    const { result } = poll(db, redelivered);

    expect(await result).toMatchObject({ ok: true, stored: 0, duplicate: 1 });
    expect(storedIds(db)).toEqual(["evt_1"]);
    expect(tracesFor(db, "evt_1").filter((t) => t.step === "event.received")).toHaveLength(1);
  });

  it("keeps the cursor when a poll returns nothing new", async () => {
    const db = freshDb();
    writeCursor(db, 42);

    const { result } = poll(db, answerFromFeed([]));

    expect(await result).toMatchObject({ ok: true, stored: 0, cursorMoved: false });
    expect(readCursor(db)).toBe(42);
  });

  it("marks the feed caught up at the first poll that returns nothing, and keeps that time", async () => {
    const db = freshDb();
    expect(caughtUpAt(db)).toBeUndefined();

    await poll(db, answerFromFeed([worldEvent("evt_1", 1)])).result;
    expect(caughtUpAt(db)).toBeUndefined();
    await poll(db, answerFromFeed([])).result;
    const first = caughtUpAt(db);
    await pollOnce({
      db,
      client: fakeWorld(answerFromFeed([])).client,
      now: () => Date.parse("2030-01-01T00:00:00.000Z"),
      logger: silentLogger,
    });

    expect(first).toBe(fakeClock().now());
    expect(caughtUpAt(db)).toBe(first);
  });

  it("traces an invalid envelope with its raw JSON and still stores the rest", async () => {
    const db = freshDb();
    const broken = { id: "evt_broken", type: "message.received" };
    const page = {
      events: [worldEvent("evt_1", 1), broken, worldEvent("evt_2", 9)],
      next_cursor: 9,
    };

    const { result } = poll(db, () => Response.json(page));

    expect(await result).toMatchObject({ ok: true, stored: 2, invalid: 1 });
    expect(storedIds(db)).toEqual(["evt_1", "evt_2"]);
    expect(readCursor(db)).toBe(9);
    const [trace] = tracesFor(db, "evt_broken");
    expect(trace?.step).toBe("event.invalid");
    expect(trace?.data).toMatchObject({ raw: broken });
  });

  it("stores an event with an unknown channel and traces what was unusual", async () => {
    const db = freshDb();
    const page = { events: [worldEvent("evt_sms", 1, { channel: "sms" })], next_cursor: 1 };

    await poll(db, () => Response.json(page)).result;

    expect(storedIds(db)).toEqual(["evt_sms"]);
    const unusual = tracesFor(db, "evt_sms").find((t) => t.step === "event.unexpected_shape");
    expect(unusual?.data).toEqual({ issues: ['channel "sms" is not one of email, system'] });
  });

  it("stores an event whose actor has no name instead of dropping the message", async () => {
    const db = freshDb();
    const actor = { id: "tenant-1", role: "tenant", name: null };
    const page = { events: [worldEvent("evt_1", 1, { actor })], next_cursor: 1 };

    await poll(db, () => Response.json(page)).result;

    expect(storedIds(db)).toEqual(["evt_1"]);
    const unusual = tracesFor(db, "evt_1").find((t) => t.step === "event.unexpected_shape");
    expect(unusual?.data).toEqual({ issues: ["actor.name is missing"] });
  });

  it("returns a typed failure on a 401, 5xx or network error and leaves the cursor alone", async () => {
    const db = freshDb();
    writeCursor(db, 10);

    const unauthorised = poll(db, () => Response.json({ error: "bad_token" }, { status: 401 }));
    const serverError = poll(db, () => new Response("oops", { status: 502 }));
    const offline = poll(db, () => {
      throw new TypeError("fetch failed");
    });

    expect(await unauthorised.result).toEqual({
      ok: false,
      failure: { reason: "http_error", status: 401, body: { error: "bad_token" } },
    });
    expect(await serverError.result).toMatchObject({ ok: false, failure: { status: 502 } });
    expect(await offline.result).toEqual({
      ok: false,
      failure: { reason: "no_response", message: "TypeError: fetch failed" },
    });
    expect(readCursor(db)).toBe(10);
  });

  it("returns a typed failure when a 200 body is not an events page", async () => {
    const db = freshDb();

    const { result } = poll(db, () => Response.json({ items: [] }));

    expect(await result).toMatchObject({ ok: false, failure: { reason: "bad_body" } });
    expect(readCursor(db)).toBeUndefined();
  });

  it("stops on a world reset (next_cursor below ours), traces it and stores nothing", async () => {
    const db = freshDb();
    writeCursor(db, 77);

    const resetWorld = () => Response.json({ events: [worldEvent("evt_1", 2)], next_cursor: 2 });

    const { result } = poll(db, resetWorld);

    await expect(result).rejects.toThrow(/world was reset/);
    expect(recentTraces(db, 1)[0]).toMatchObject({
      step: "poll.world_reset",
      data: { storedCursor: 77, nextCursor: 2 },
    });
    expect(readCursor(db)).toBe(77);
    expect(storedIds(db)).toEqual([]);
  });
});
