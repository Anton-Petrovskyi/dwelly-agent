import { describe, expect, it } from "vitest";
import { cases, timers, workOrders } from "../db/schema";
import { CASE_ID, contractorStage, understoodAs } from "../testing/contractor-stage";
import { outboxRows, worldEvent } from "../testing/fakes";
import { tracesFor } from "../trace/store";

const FLOWFIX = { id: "c_A", role: "contractor", name: "FlowFix Plumbing Ltd" };

function answer(cursor: number, type: string, payload: Record<string, unknown>) {
  return worldEvent(`evt_${cursor}`, cursor, { type, channel: "system", actor: FLOWFIX, payload });
}

function waitingOnFlowFix() {
  const stage = contractorStage();
  stage.seedOrder("case_1/wo-1", "c_A");
  stage.startTimer({
    caseId: CASE_ID,
    kind: "contractor_silent",
    actorId: "c_A",
    workOrderId: "case_1/wo-1",
    round: 1,
    waitMs: 60_000,
    fromSimMs: 0,
  });
  return stage;
}

const orderStatus = (stage: ReturnType<typeof contractorStage>) =>
  stage.db.select().from(workOrders).get()?.status;

describe("work order answers", () => {
  it("on an accept, moves the case to awaiting_quote, tells the tenant who and cancels the timer", async () => {
    const stage = waitingOnFlowFix();

    await stage.deliver(answer(2, "work_order.accepted", { work_order_id: "world-case_1/wo-1" }));

    expect(orderStatus(stage)).toBe("accepted");
    expect(stage.db.select().from(cases).get()?.stage).toBe("awaiting_quote");
    expect(stage.db.select().from(timers).get()?.status).toBe("cancelled");
    const [told] = outboxRows(stage.db);
    expect(told?.idempotencyKey).toBe("evt_2:message:reporter:contractor_assigned");
    expect(JSON.stringify(told?.request)).toContain("FlowFix Plumbing Ltd");
  });

  it("matches a decline by contractor and case when the world's order id is unknown to us", async () => {
    const stage = waitingOnFlowFix();

    await stage.deliver(
      answer(2, "work_order.declined", { case_id: "world-case-1", reason: "Fully booked" }),
    );

    expect(orderStatus(stage)).toBe("declined");
    expect(stage.db.select().from(cases).get()?.stage).toBe("selecting_contractor");
    const decided = tracesFor(stage.db, "evt_2").find((t) => t.step === "work_order.decided");
    expect(decided?.data).toMatchObject({ why: "Fully booked", reasons: ["CONTRACTOR_DECLINED"] });
    expect(outboxRows(stage.db)).toEqual([]); // medium urgency: the delay isn't worth a message
  });

  it("traces an answer it can't place and changes nothing", async () => {
    const stage = waitingOnFlowFix();

    await stage.deliver(answer(2, "work_order.accepted", { work_order_id: "someone-elses" }));

    expect(orderStatus(stage)).toBe("pending");
    const decided = tracesFor(stage.db, "evt_2").find((t) => t.step === "work_order.decided");
    expect(decided?.data).toMatchObject({ reasons: ["WORK_ORDER_EVENT_UNMATCHED"] });
  });

  it("ignores a late accept from a contractor we already let go, telling nobody", async () => {
    const stage = waitingOnFlowFix();
    stage.db.update(workOrders).set({ status: "abandoned" }).run();

    await stage.deliver(answer(2, "work_order.accepted", { work_order_id: "world-case_1/wo-1" }));

    expect(orderStatus(stage)).toBe("abandoned");
    expect(outboxRows(stage.db)).toEqual([]);
    const decided = tracesFor(stage.db, "evt_2").find((t) => t.step === "work_order.decided");
    expect(decided?.data).toMatchObject({ reasons: ["WORK_ORDER_ALREADY_SETTLED"] });
  });

  it("takes a quote that arrives before the accept event as the accept, and ignores the late event", async () => {
    const quoting = contractorStage(undefined, understoodAs({ mentions: { cost_gbp: 120 } }));
    quoting.seedOrder("case_1/wo-1", "c_A");
    quoting.startTimer({
      caseId: CASE_ID,
      kind: "contractor_silent",
      actorId: "c_A",
      workOrderId: "case_1/wo-1",
      round: 1,
      waitMs: 60_000,
      fromSimMs: 0,
    });
    const quote = worldEvent("evt_2", 2, { actor: FLOWFIX, payload: { body: "£120 all in." } });

    await quoting.deliver(quote);
    await quoting.deliver(answer(3, "work_order.accepted", { work_order_id: "world-case_1/wo-1" }));

    expect(orderStatus(quoting)).toBe("accepted");
    expect(quoting.db.select().from(timers).get()?.status).toBe("cancelled");
    expect(quoting.db.select().from(cases).get()?.stage).toBe("awaiting_landlord");
    const policy = tracesFor(quoting.db, "evt_2").find((t) => t.step === "policy.decided");
    expect(policy?.data).toMatchObject({
      // No landlord has written in this small world, so the request is flagged too.
      reasons: ["QUOTE_BEFORE_ACCEPT", "QUOTE_NEEDS_APPROVAL", "NO_LANDLORD_KNOWN"],
    });
    const told = outboxRows(quoting.db).map((row) => row.idempotencyKey);
    expect(told).toContain("evt_2:message:reporter:contractor_assigned"); // told once
    expect(told.filter((key) => key.startsWith("evt_3"))).toEqual([]);
  });
});
