import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { markSessionEnded } from "../db/agent-state";
import { cases, timers, workOrders } from "../db/schema";
import { CASE_ID, contractorStage } from "../testing/contractor-stage";
import { outboxRows } from "../testing/fakes";
import { tracesFor } from "../trace/store";
import { insertOrder, setOrderStatus } from "./work-order-store";

describe("raising work orders", () => {
  it("raises one order for the best fit, queues its POST and starts its silence timer", async () => {
    const stage = contractorStage();

    await stage.turn(60_000);

    expect(stage.db.select().from(workOrders).all()).toMatchObject([
      { id: "case_1/wo-1", contractorId: "c_A", status: "pending" },
    ]);
    expect(outboxRows(stage.db)).toMatchObject([
      {
        kind: "create_work_order",
        caseId: CASE_ID,
        idempotencyKey: "raise:case_1/wo-1:create_work_order",
        request: { workOrderId: "case_1/wo-1", body: { contractor_id: "c_A" } },
      },
    ]);
    // Medium urgency: 240 sim-minutes of silence before the chase.
    expect(stage.db.select().from(timers).all()).toMatchObject([
      { kind: "contractor_silent", round: 1, actorId: "c_A", dueSimMs: 60_000 + 14_400_000 },
    ]);
    expect(stage.db.select().from(cases).get()?.stage).toBe("awaiting_acceptance");
    const chosen = tracesFor(stage.db, CASE_ID).find((t) => t.step === "contractor.chosen");
    expect(chosen?.data).toMatchObject({ chosen: "c_A", reasons: ["CONTRACTOR_CHOSEN"] });
  });

  it("never raises a second order while one is pending", async () => {
    const stage = contractorStage();

    await stage.turn(60_000);
    stage.db.update(cases).set({ stage: "selecting_contractor" }).run();
    await stage.turn(120_000);

    expect(stage.db.select().from(workOrders).all()).toHaveLength(1);
  });

  it("flags the case and sends one holding message when nobody fits", async () => {
    const stage = contractorStage({ trade: "roofer", needsGasSafe: false, security: false });

    await stage.turn(60_000);
    await stage.turn(120_000);

    expect(stage.db.select().from(workOrders).all()).toEqual([]);
    expect(stage.db.select().from(cases).get()).toMatchObject({
      stage: "selecting_contractor",
      needsAttention: true,
    });
    expect(outboxRows(stage.db).map((row) => row.idempotencyKey)).toEqual([
      "raise:case_1/wo-1:message:reporter:no_contractor_holding",
    ]);
  });

  it("starts no new work after the session ended for a case that never reached the world", async () => {
    const stage = contractorStage();
    stage.db.update(cases).set({ worldCaseId: null }).run();
    markSessionEnded(stage.db);

    await stage.turn(60_000);
    await stage.turn(120_000);

    expect(stage.db.select().from(workOrders).all()).toEqual([]);
    expect(stage.db.select().from(timers).all()).toEqual([]);
    expect(outboxRows(stage.db)).toEqual([]);
    expect(stage.db.select().from(cases).get()?.needsAttention).toBe(true);
    const skipped = tracesFor(stage.db, CASE_ID).filter((t) => t.step === "raise.skipped");
    expect(skipped.map((t) => t.data)).toEqual([{ reasons: ["SESSION_ENDED_NO_NEW_WORK"] }]);
  });

  it("asks the contractor who fixed the earlier problem first when it came back (warranty)", async () => {
    const stage = contractorStage();
    const at = "2026-12-10T09:00:00.000Z";
    const earlier = {
      title: "Leak",
      urgency: "medium",
      status: "closed",
      stage: "closed",
    } as const;
    stage.db
      .insert(cases)
      .values({ id: "case_0", ...earlier, createdAt: at, updatedAt: at })
      .run();
    insertOrder(stage.db, { id: "case_0/wo-1", caseId: "case_0", contractorId: "c_E" }, 0);
    setOrderStatus(stage.db, "case_0/wo-1", "accepted", 0);
    stage.db.update(cases).set({ relatedCaseId: "case_0" }).where(eq(cases.id, CASE_ID)).run();

    await stage.turn(60_000);

    const order = stage.db.select().from(workOrders).where(eq(workOrders.caseId, CASE_ID)).get();
    expect(order?.contractorId).toBe("c_E");
    const chosen = tracesFor(stage.db, CASE_ID).find((t) => t.step === "contractor.chosen");
    expect(JSON.stringify(chosen?.data)).toContain("asked first (warranty)");
  });

  it("asks the contractor the tenant named first when they fit, traced REQUESTED_CONTRACTOR_FIRST", async () => {
    const job = { trade: "plumber", needsGasSafe: false, security: false };
    const stage = contractorStage({ ...job, requestedContractor: "Thames & Vale" });

    await stage.turn(60_000);

    expect(stage.db.select().from(workOrders).get()?.contractorId).toBe("c_B");
    const chosen = tracesFor(stage.db, CASE_ID).find((t) => t.step === "contractor.chosen");
    expect(chosen?.data).toMatchObject({
      reasons: ["CONTRACTOR_CHOSEN", "REQUESTED_CONTRACTOR_FIRST"],
    });
  });

  it("ignores a named contractor who doesn't fit the job and picks by policy", async () => {
    const job = { trade: "plumber", needsGasSafe: false, security: false };
    const stage = contractorStage({ ...job, requestedContractor: "Bright Spark" });

    await stage.turn(60_000);

    expect(stage.db.select().from(workOrders).get()?.contractorId).toBe("c_A");
  });
});
