import { describe, expect, it } from "vitest";
import { cases, timers, workOrders } from "../db/schema";
import { CASE_ID, contractorStage, understoodAs } from "../testing/contractor-stage";
import { outboxRows, worldEvent } from "../testing/fakes";
import type { Understander } from "./message-handler";

const HOUR_MS = 3_600_000;
// The reporter hears once that a person is looking, whenever a case is flagged.
const HUMAN_REVIEW_KEY = "attention:case_1:message:reporter:human_review";

function silentFlowFix() {
  const stage = contractorStage();
  stage.seedOrder("case_1/wo-1", "c_A");
  stage.startTimer({
    caseId: CASE_ID,
    kind: "contractor_silent",
    actorId: "c_A",
    workOrderId: "case_1/wo-1",
    round: 1,
    waitMs: HOUR_MS,
    fromSimMs: 0,
  });
  return stage;
}

const keys = (stage: ReturnType<typeof contractorStage>) =>
  outboxRows(stage.db).map((row) => row.idempotencyKey);

describe("timers: a silent contractor", () => {
  it("does nothing before the wait is over", async () => {
    const stage = silentFlowFix();

    await stage.turn(HOUR_MS - 1);

    expect(keys(stage)).toEqual([]);
  });

  it("chases once when the wait is over, then lets them go and asks the next plumber", async () => {
    const stage = silentFlowFix();

    await stage.turn(HOUR_MS);
    await stage.turn(HOUR_MS + 1); // not due again yet: still exactly one chase
    await stage.turn(2 * HOUR_MS);

    expect(keys(stage)).toEqual([
      "timer:contractor_silent:case_1/wo-1:1:message:contractor:contractor_chase",
      "timer:contractor_silent:case_1/wo-1:2:message:contractor:contractor_released",
      "raise:case_1/wo-2:create_work_order",
    ]);
    expect(stage.db.select().from(workOrders).all()).toMatchObject([
      { contractorId: "c_A", status: "abandoned" },
      { contractorId: "c_B", status: "pending" },
    ]);
    expect(stage.db.select().from(cases).get()?.stage).toBe("awaiting_acceptance");
  });

  it("cancels a timer whose order was already answered, sending nothing", async () => {
    const stage = silentFlowFix();
    stage.db.update(workOrders).set({ status: "accepted" }).run();
    stage.db.update(cases).set({ stage: "awaiting_quote" }).run();

    await stage.turn(HOUR_MS);

    expect(keys(stage)).toEqual([]);
    expect(stage.db.select().from(timers).get()?.status).toBe("cancelled");
  });
});

const LANDLORD = { id: "landlord_1", role: "landlord", name: "Mr Hughes" };
const fromLandlord = (body: string) =>
  worldEvent("evt_2", 2, { actor: LANDLORD, payload: { body } });

describe("timers: a silent landlord", () => {
  function waitingOnLandlord(understand?: Understander) {
    const stage = contractorStage(undefined, understand);
    stage.db.update(cases).set({ stage: "awaiting_landlord" }).run();
    stage.startTimer({
      caseId: CASE_ID,
      kind: "landlord_silent",
      actorId: "landlord_1",
      round: 1,
      waitMs: HOUR_MS,
      fromSimMs: 0,
    });
    return stage;
  }

  it("reminds once, then flags the case for a person and tells the tenant", async () => {
    const stage = waitingOnLandlord();

    await stage.turn(HOUR_MS);
    await stage.turn(2 * HOUR_MS);

    expect(keys(stage)).toEqual([
      "timer:landlord_silent:case_1:1:message:landlord:landlord_reminder",
      HUMAN_REVIEW_KEY,
    ]);
    expect(stage.db.select().from(cases).get()?.needsAttention).toBe(true);
  });

  it("is cancelled when the landlord answers the spend question", async () => {
    const stage = waitingOnLandlord(
      understoodAs({ is_maintenance_report: false, mentions: { approval: "approve" } }),
    );

    await stage.deliver(fromLandlord("Go ahead."));
    await stage.turn(HOUR_MS);

    expect(stage.db.select().from(timers).get()?.status).toBe("cancelled");
    expect(keys(stage).filter((key) => key.includes("landlord_reminder"))).toEqual([]);
  });

  it("keeps waiting when the landlord's reply answers nothing ('noted')", async () => {
    const stage = waitingOnLandlord();

    await stage.deliver(fromLandlord("Noted, thanks."));
    await stage.turn(HOUR_MS);

    expect(keys(stage)).toEqual([
      "timer:landlord_silent:case_1:1:message:landlord:landlord_reminder",
    ]);
  });

  it("is cancelled when the order it waited on is called off (the tenant corrected the trade)", async () => {
    const correction = understoodAs({
      trade: "electrician",
      mentions: { correction: true },
      related_case_id: CASE_ID,
    });
    const stage = waitingOnLandlord(correction);
    stage.seedOrder("case_1/wo-1", "c_A");
    stage.db.update(cases).set({ stage: "awaiting_landlord" }).run();

    await stage.deliver(worldEvent("evt_2", 2));
    expect(stage.db.select().from(cases).get()?.stage).toBe("selecting_contractor");
    // The new contractor quotes and the landlord is asked afresh: the old wait must not fire.
    stage.db.update(cases).set({ stage: "awaiting_landlord" }).run();
    await stage.turn(HOUR_MS);

    expect(keys(stage).filter((key) => key.includes("landlord_reminder"))).toEqual([]);
  });

  it("does nothing once the case no longer waits on the landlord", async () => {
    const stage = waitingOnLandlord();
    stage.db.update(cases).set({ stage: "scheduling" }).run();

    await stage.turn(HOUR_MS);

    expect(stage.db.select().from(timers).get()?.status).toBe("cancelled");
    expect(keys(stage)).toEqual([]);
  });
});

describe("timers: waiting on a reply the job needs", () => {
  const FLOWFIX = { id: "c_A", role: "contractor", name: "FlowFix Plumbing Ltd" };

  function acceptedFlowFix() {
    const stage = contractorStage();
    stage.seedOrder("case_1/wo-1", "c_A");
    const accepted = { work_order_id: "world-case_1/wo-1" };
    const event = worldEvent("evt_2", 2, {
      type: "work_order.accepted",
      channel: "system",
      actor: FLOWFIX,
      payload: accepted,
      sim_ms: 0,
    });
    return { stage, accept: () => stage.deliver(event) };
  }

  it("after an accept, chases a missing quote once, then flags the case for a person", async () => {
    const { stage, accept } = acceptedFlowFix();
    await accept();

    await stage.turn(4 * HOUR_MS);
    await stage.turn(8 * HOUR_MS);

    expect(keys(stage).filter((key) => key.startsWith("timer:"))).toEqual([
      "timer:quote_silent:case_1/wo-1:1:message:contractor:quote_chase",
    ]);
    const flagged = stage.db.select().from(cases).get();
    expect(flagged).toMatchObject({ stage: "awaiting_quote", needsAttention: true });
  });

  it("drops the quote wait once the quote has moved the case on", async () => {
    const { stage, accept } = acceptedFlowFix();
    await accept();
    stage.db.update(cases).set({ stage: "awaiting_landlord" }).run();

    await stage.turn(4 * HOUR_MS);

    expect(keys(stage).filter((key) => key.startsWith("timer:"))).toEqual([]);
    expect(stage.db.select().from(cases).get()?.needsAttention).toBe(false);
  });

  it("reminds a tenant who never answered our proposed time once, then flags the case and tells them", async () => {
    const stage = contractorStage();
    stage.seedOrder("case_1/wo-1", "c_A");
    stage.db.update(cases).set({ stage: "scheduling" }).run();
    stage.startTimer({
      caseId: CASE_ID,
      kind: "tenant_slot_silent",
      actorId: "tenant-1",
      subject: "evt_7",
      round: 1,
      waitMs: HOUR_MS,
      fromSimMs: 0,
    });

    await stage.turn(HOUR_MS);
    await stage.turn(2 * HOUR_MS);

    expect(keys(stage)).toEqual([
      "timer:tenant_slot_silent:evt_7:1:message:reporter:slot_reminder",
      HUMAN_REVIEW_KEY,
    ]);
    expect(stage.db.select().from(cases).get()?.needsAttention).toBe(true);
  });

  it("chases a contractor who never sent a visit time after approval once, then flags the case", async () => {
    const stage = contractorStage();
    stage.seedOrder("case_1/wo-1", "c_A");
    stage.db.update(workOrders).set({ status: "accepted", landlordApproved: true }).run();
    stage.db.update(cases).set({ stage: "scheduling" }).run();
    stage.startTimer({
      caseId: CASE_ID,
      kind: "slot_request_silent",
      actorId: "c_A",
      subject: "evt_6",
      round: 1,
      waitMs: HOUR_MS,
      fromSimMs: 0,
    });

    await stage.turn(HOUR_MS);
    await stage.turn(2 * HOUR_MS);

    expect(keys(stage)).toEqual([
      "timer:slot_request_silent:evt_6:1:message:contractor:slot_request_chase",
      HUMAN_REVIEW_KEY,
    ]);
    expect(stage.db.select().from(cases).get()?.needsAttention).toBe(true);
  });

  it("chases a contractor who never confirmed the booked visit once, then flags the case and tells the tenant", async () => {
    const stage = contractorStage();
    stage.seedOrder("case_1/wo-1", "c_A");
    stage.db.update(workOrders).set({ status: "accepted", slot: "Thursday 9-11am" }).run();
    stage.db.update(cases).set({ stage: "scheduled" }).run();
    stage.startTimer({
      caseId: CASE_ID,
      kind: "visit_unconfirmed",
      actorId: "c_A",
      subject: "evt_8",
      round: 1,
      waitMs: HOUR_MS,
      fromSimMs: 0,
    });

    await stage.turn(HOUR_MS);
    await stage.turn(2 * HOUR_MS);

    expect(keys(stage)).toEqual([
      "timer:visit_unconfirmed:evt_8:1:message:contractor:visit_confirm_chase",
      HUMAN_REVIEW_KEY,
    ]);
    expect(stage.db.select().from(cases).get()?.needsAttention).toBe(true);
  });
});

describe("timers: a tenant silent after the work is done", () => {
  const DAY_MS = 24 * HOUR_MS;

  function resolvedAndWaiting() {
    const stage = contractorStage();
    stage.seedOrder("case_1/wo-1", "c_A");
    stage.db.update(workOrders).set({ status: "accepted", slot: "Thursday 9-11am" }).run();
    stage.db.update(cases).set({ stage: "resolved", status: "resolved" }).run();
    stage.startTimer({
      caseId: CASE_ID,
      kind: "resolved_check",
      actorId: "tenant-1",
      subject: "evt_9",
      round: 1,
      waitMs: 3 * DAY_MS,
      fromSimMs: 0,
    });
    return stage;
  }

  it("asks once after 3 sim-days, then closes the case in the world after 3 more", async () => {
    const stage = resolvedAndWaiting();

    await stage.turn(3 * DAY_MS - 1);
    expect(keys(stage)).toEqual([]);
    await stage.turn(3 * DAY_MS);
    await stage.turn(6 * DAY_MS);

    expect(keys(stage)).toEqual([
      "timer:resolved_check:evt_9:1:message:reporter:resolved_check",
      "timer:resolved_check:evt_9:2:patch_case:status",
    ]);
    const closing = outboxRows(stage.db).at(-1);
    expect(closing?.request).toMatchObject({ body: { status: "closed" } });
    const closed = stage.db.select().from(cases).get();
    expect(closed).toMatchObject({ stage: "closed", status: "closed", needsAttention: false });
    expect(
      stage.db
        .select()
        .from(timers)
        .all()
        .every((timer) => timer.status !== "pending"),
    ).toBe(true);
  });

  it("does nothing once the tenant's reply has moved the case on", async () => {
    const stage = resolvedAndWaiting();
    stage.db.update(cases).set({ stage: "scheduling" }).run();

    await stage.turn(3 * DAY_MS);

    expect(keys(stage)).toEqual([]);
  });
});
