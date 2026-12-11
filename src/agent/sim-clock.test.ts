import { describe, expect, it } from "vitest";
import { markCaughtUp } from "../db/agent-state";
import type { Db } from "../db/client";
import { freshDb, worldEvent } from "../testing/fakes";
import { storeBatch } from "./event-store";
import { currentSimMs } from "./sim-clock";

const T0 = Date.parse("2026-12-10T09:00:00.000Z");
const MINUTE = 60_000;

function storeAt(db: Db, atMs: number, simTimes: number[], firstCursor: number): void {
  const batch = simTimes.map((simMs, index) =>
    worldEvent(`evt_${firstCursor + index}`, firstCursor + index, { sim_ms: simMs }),
  );
  storeBatch(db, { events: batch, nextCursor: firstCursor + simTimes.length - 1 }, atMs);
}

describe("the world's sim time", () => {
  it("leaves the startup catch-up out of the speed: only polls after the feed caught up count", () => {
    const db = freshDb();
    // Two pages of backlog read 50 ms apart: half an hour of sim time each.
    storeAt(db, T0, [0, 30 * MINUTE], 1);
    storeAt(db, T0 + 50, [45 * MINUTE, 60 * MINUTE], 3);
    markCaughtUp(db, T0 + 100);
    // Then the world at real time: 10 s of sim time per 10 s of wall time.
    storeAt(db, T0 + 10_000, [60 * MINUTE + 10_000], 5);
    storeAt(db, T0 + 20_000, [60 * MINUTE + 20_000], 6);

    expect(currentSimMs(db, T0 + 30_000)).toBe(60 * MINUTE + 30_000);
  });

  it("assumes real time while still catching up", () => {
    const db = freshDb();
    storeAt(db, T0, [0, 30 * MINUTE], 1);
    storeAt(db, T0 + 50, [60 * MINUTE], 3);

    expect(currentSimMs(db, T0 + 1_050)).toBe(60 * MINUTE + 1_000);
  });
});
