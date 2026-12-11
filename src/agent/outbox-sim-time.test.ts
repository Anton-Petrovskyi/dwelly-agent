import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { outbox as outboxTable } from "../db/schema";
import { CASE_ID, contractorStage, understoodAs } from "../testing/contractor-stage";
import { CASE_BODY, fakeOutbox, PATCH_CASE_INTENT } from "../testing/fakes";
import { type TraceRow, tracesFor } from "../trace/store";

const HOUR_MS = 3_600_000;

const CREATED_ORDER = {
  id: "world-wo-1",
  case_id: "world-case-1",
  contractor_id: "c_A",
  slot: null,
  status: "pending",
  cost_estimate_gbp: null,
  landlord_approved: null,
  created_at: "2026-12-10T09:00:00.000Z",
};

const SEND_STEPS = ["outbox.enqueued", "outbox.attempt", "outbox.result"];

function stepTimes(traces: TraceRow[], steps: string[]) {
  return traces
    .filter((trace) => steps.includes(trace.step))
    .map((trace) => ({ step: trace.step, simMs: trace.simMs }));
}

describe("outbox trace sim time", () => {
  it("traces a raised order at the raise's sim time, not its case's first event's", async () => {
    const created = () => Response.json(CREATED_ORDER, { status: 201 });
    const stage = contractorStage(undefined, understoodAs(), created);

    await stage.turn(21_000); // the case's evt_1 happened at sim 1 s
    await stage.send();

    const steps = [...SEND_STEPS, "work_order.created_in_world"];
    expect(stepTimes(tracesFor(stage.db, CASE_ID), steps)).toEqual([
      { step: "outbox.enqueued", simMs: 21_000 },
      { step: "outbox.attempt", simMs: 21_000 },
      { step: "outbox.result", simMs: 21_000 },
      { step: "work_order.created_in_world", simMs: 21_000 },
    ]);
  });

  it("traces a message queued by a timer at the sim time the timer fired", async () => {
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

    await stage.turn(HOUR_MS + 5_000);

    const enqueued = stepTimes(tracesFor(stage.db, CASE_ID), ["outbox.enqueued"]);
    expect(enqueued).toEqual([{ step: "outbox.enqueued", simMs: HOUR_MS + 5_000 }]);
  });

  it("traces a retry after a 429 at the sim time of the later turn that sends it", async () => {
    let simNowMs = 10_000;
    const rateLimited = Response.json({ error: "rate_limited" }, { status: 429 });
    const setup = fakeOutbox([rateLimited, Response.json(CASE_BODY)], {
      simNow: () => simNowMs,
    });
    setup.outbox.enqueue({ ...PATCH_CASE_INTENT, causeSimMs: 9_000 });

    await setup.outbox.dispatchDue();
    setup.clock.advance(60_000);
    simNowMs = 70_000;
    await setup.outbox.dispatchDue();

    expect(stepTimes(tracesFor(setup.db, CASE_ID), SEND_STEPS)).toEqual([
      { step: "outbox.enqueued", simMs: 9_000 },
      { step: "outbox.attempt", simMs: 10_000 },
      { step: "outbox.result", simMs: 10_000 },
      { step: "outbox.attempt", simMs: 70_000 },
      { step: "outbox.result", simMs: 70_000 },
    ]);
  });

  it("traces a call recovered after a restart at the restarted turn's sim time", () => {
    const setup = fakeOutbox([], { simNow: () => 50_000 });
    const row = setup.outbox.enqueue({ ...PATCH_CASE_INTENT, causeSimMs: 9_000 });
    setup.db
      .update(outboxTable)
      .set({ status: "in_flight" })
      .where(eq(outboxTable.id, row.id))
      .run();

    setup.outbox.recoverInFlight();

    const recovered = stepTimes(tracesFor(setup.db, CASE_ID), ["outbox.recovered"]);
    expect(recovered).toEqual([{ step: "outbox.recovered", simMs: 50_000 }]);
  });
});
