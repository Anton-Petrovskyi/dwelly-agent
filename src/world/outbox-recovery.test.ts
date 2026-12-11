import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { cases, outbox as outboxTable } from "../db/schema";
import {
  answerInOrder,
  CASE_BODY,
  CREATE_CASE_INTENT,
  fakeClock,
  fakeOutbox,
  fakeWorld,
  freshDb,
  outboxRows,
  PATCH_CASE_INTENT,
  seedWorldCase,
  silentLogger,
} from "../testing/fakes";
import { tracesFor } from "../trace/store";
import { createLimiter, type Limiter } from "./limiter";
import { createOutbox } from "./outbox";

function markInFlight(db: Db, id: string): void {
  db.update(outboxTable).set({ status: "in_flight" }).where(eq(outboxTable.id, id)).run();
}

function recoveredTrace(db: Db, eventId: string) {
  return tracesFor(db, eventId).find((trace) => trace.step === "outbox.recovered");
}

describe("outbox crash recovery", () => {
  it("turns a create caught in flight into unknown and never resends it", async () => {
    const { db, world, outbox } = fakeOutbox([]);
    markInFlight(db, outbox.enqueue(CREATE_CASE_INTENT).id);

    outbox.recoverInFlight();
    await outbox.dispatchDue();

    expect(world.requests).toHaveLength(0);
    expect(outboxRows(db)).toMatchObject([{ status: "unknown" }]);
    expect(recoveredTrace(db, "evt_1")?.data).toMatchObject({ from: "in_flight", to: "unknown" });
  });

  it("flags our case CREATE_CASE_UNKNOWN when its create was caught in flight", () => {
    const { db, outbox } = fakeOutbox([]);
    seedWorldCase(db, "case_2", null);
    const row = outbox.enqueue({ ...CREATE_CASE_INTENT, caseId: "case_2" });
    markInFlight(db, row.id);

    outbox.recoverInFlight();

    const caseRow = db.select().from(cases).where(eq(cases.id, "case_2")).get();
    expect(caseRow?.needsAttention).toBe(true);
    const flagged = tracesFor(db, "case_2").find((trace) => trace.step === "case.needs_attention");
    expect(flagged?.data).toMatchObject({ reasons: ["CREATE_CASE_UNKNOWN"] });
  });

  it("puts a patch caught in flight back to pending, due now, and sends it again", async () => {
    const { db, world, outbox } = fakeOutbox([Response.json(CASE_BODY)]);
    markInFlight(db, outbox.enqueue(PATCH_CASE_INTENT).id);

    outbox.recoverInFlight();
    await outbox.dispatchDue();

    expect(world.requests).toHaveLength(1);
    expect(outboxRows(db)).toMatchObject([{ status: "succeeded" }]);
    expect(recoveredTrace(db, "evt_2")?.data).toMatchObject({ from: "in_flight", to: "pending" });
  });
});

describe("outbox claim and stop", () => {
  it("skips a row another agent claimed between reading it and sending it", async () => {
    const db = freshDb();
    const clock = fakeClock();
    const world = fakeWorld(answerInOrder([Response.json(CASE_BODY, { status: 201 })]));
    const limiter = createLimiter({ perMinute: 100, now: clock.now });
    let claimedId: string | undefined;
    const racingLimiter: Limiter = {
      ...limiter,
      tryTake: () => {
        if (claimedId !== undefined) markInFlight(db, claimedId); // the other agent wins
        return limiter.tryTake();
      },
    };
    const deps = { db, client: world.client, dryRun: false, now: clock.now, logger: silentLogger };
    const outbox = createOutbox({ ...deps, limiter: racingLimiter });
    claimedId = outbox.enqueue(CREATE_CASE_INTENT).id;

    await outbox.dispatchDue();

    expect(world.requests).toHaveLength(0);
    const steps = tracesFor(db, "evt_1").map((trace) => trace.step);
    expect(steps).not.toContain("outbox.attempt");
  });

  it("stops between rows once the run is asked to stop", async () => {
    const stop = new AbortController();
    const { db, world, outbox } = fakeOutbox(() => {
      stop.abort(); // Ctrl-C arrives while the first call is in flight
      return Response.json(CASE_BODY, { status: 201 });
    });
    outbox.enqueue(CREATE_CASE_INTENT);
    outbox.enqueue(PATCH_CASE_INTENT);

    await outbox.dispatchDue(stop.signal);

    expect(world.requests).toHaveLength(1);
    expect(outboxRows(db).map((row) => row.status)).toEqual(["succeeded", "pending"]);
  });
});
