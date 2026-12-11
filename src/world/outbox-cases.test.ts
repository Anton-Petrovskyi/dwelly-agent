import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import type { Db } from "../db/client";
import { cases } from "../db/schema";
import {
  CASE_BODY,
  CREATE_CASE_INTENT,
  fakeOutbox,
  outboxRows,
  PATCH_CASE_INTENT,
  seedWorldCase,
} from "../testing/fakes";
import { tracesFor } from "../trace/store";

const CREATE_FOR_CASE_2 = { ...CREATE_CASE_INTENT, caseId: "case_2" };
const PATCH_CASE_2 = { ...PATCH_CASE_INTENT, idempotencyKey: "evt_2:patch", caseId: "case_2" };

function caseRow(db: Db, id: string) {
  return db.select().from(cases).where(eq(cases.id, id)).get();
}

describe("outbox and our cases", () => {
  it("sends a case patch to the world id of our case, looked up at send time", async () => {
    const { world, outbox } = fakeOutbox([Response.json(CASE_BODY)]);
    outbox.enqueue(PATCH_CASE_INTENT);

    await outbox.dispatchDue();

    expect(world.requests[0]?.url).toBe("http://world.test/cases/world-case-1");
  });

  it("stores the world id once create_case succeeds, so the patch queued behind it can go", async () => {
    const created = { ...CASE_BODY, id: "world-case-2" };
    const { db, world, outbox } = fakeOutbox([
      Response.json(created, { status: 201 }),
      Response.json(created),
    ]);
    seedWorldCase(db, "case_2", null);
    outbox.enqueue(CREATE_FOR_CASE_2);
    outbox.enqueue(PATCH_CASE_2);

    await outbox.dispatchDue();

    expect(caseRow(db, "case_2")?.worldCaseId).toBe("world-case-2");
    expect(world.requests.map((request) => request.url)).toEqual([
      "http://world.test/cases",
      "http://world.test/cases/world-case-2",
    ]);
  });

  it("flags the case needs_attention, traced, when create_case ends unknown, and never re-POSTs", async () => {
    const { db, world, outbox } = fakeOutbox([new Error("socket hang up")]);
    seedWorldCase(db, "case_2", null);
    outbox.enqueue(CREATE_FOR_CASE_2);

    await outbox.dispatchDue();
    await outbox.dispatchDue();

    expect(caseRow(db, "case_2")?.needsAttention).toBe(true);
    const flagged = tracesFor(db, "case_2").find((trace) => trace.step === "case.needs_attention");
    expect(flagged?.data).toMatchObject({ reasons: ["CREATE_CASE_UNKNOWN"] });
    expect(world.requests).toHaveLength(1);
  });

  it("flags a refused create_case with CREATE_CASE_FAILED, not as unknown", async () => {
    const refused = Response.json({ error: "validation_failed" }, { status: 400 });
    const { db, outbox } = fakeOutbox([refused]);
    seedWorldCase(db, "case_2", null);
    outbox.enqueue(CREATE_FOR_CASE_2);

    await outbox.dispatchDue();

    const flagged = tracesFor(db, "case_2").find((trace) => trace.step === "case.needs_attention");
    expect(flagged?.data).toMatchObject({ reasons: ["CREATE_CASE_FAILED"] });
  });

  it("fails a patch without calling the world when its case never reached the world", async () => {
    const { db, world, outbox } = fakeOutbox([]);
    seedWorldCase(db, "case_2", null);
    outbox.enqueue(PATCH_CASE_2);

    await outbox.dispatchDue();

    expect(world.requests).toHaveLength(0);
    expect(outboxRows(db)).toMatchObject([
      { status: "failed", error: expect.stringContaining("no world id") },
    ]);
  });
});
