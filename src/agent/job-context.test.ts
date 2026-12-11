import { describe, expect, it } from "vitest";
import { cases, events, workOrders } from "../db/schema";
import { DEFAULT_CONTRACTORS } from "../sim/default-contractors";
import { CASE_ID, contractorStage } from "../testing/contractor-stage";
import { recordSentMessage } from "./case-store";
import { jobContextFor } from "./job-context";

const KNOWN = { contractors: DEFAULT_CONTRACTORS, costNorms: new Map() };

function sent(stage: ReturnType<typeof contractorStage>, purpose: string, key = `k:${purpose}`) {
  const message = { caseId: CASE_ID, actorId: "landlord_1", stage: "awaiting_landlord" as const };
  const row = { key, ...message, purpose, proactive: true, simMs: 0 };
  recordSentMessage(stage.db, row, stage.clock.now());
}

function contextNow(stage: ReturnType<typeof contractorStage>) {
  const caseRow = stage.db.select().from(cases).get();
  const event = stage.db.select().from(events).get();
  if (event === undefined) throw new Error("no event");
  return jobContextFor(stage.db, { caseRow, event }, KNOWN);
}

describe("job context", () => {
  it("lists what we said about the live order only, so a new contractor's quote starts afresh", () => {
    const stage = contractorStage();
    stage.seedOrder("case_1/wo-1", "c_A");
    sent(stage, "quote_pushback");
    sent(stage, "quote_options");
    stage.db.update(workOrders).set({ status: "cancelled" }).run();
    stage.clock.advance(1_000);
    stage.seedOrder("case_1/wo-2", "c_B");
    stage.clock.advance(1_000);
    sent(stage, "approval_request");

    expect(contextNow(stage).snapshot.sent).toEqual(["approval_request"]);
  });

  it("lists everything said on the case while no order is live", () => {
    const stage = contractorStage();
    sent(stage, "case_opened");

    expect(contextNow(stage).snapshot.sent).toEqual(["case_opened"]);
  });

  it("counts only what was said since the warranty callback started, so its slot flow starts afresh", () => {
    const stage = contractorStage();
    stage.seedOrder("case_1/wo-1", "c_A");
    sent(stage, "slot_request");
    sent(stage, "slot_counter");
    sent(stage, "work_done");
    stage.clock.advance(1_000);
    sent(stage, "work_callback");
    stage.clock.advance(1_000);
    sent(stage, "slot_pin_down");

    expect(contextNow(stage).snapshot.sent).toEqual(["work_callback", "slot_pin_down"]);
  });
});
