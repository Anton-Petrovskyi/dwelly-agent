import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { described, type JobSetup, jobInput } from "../testing/job-input";
import { decide } from "./policy";

const BOOKED = { landlordApproved: true, slot: "Thursday 9-11am" };
const STILL_DRIPPING = { is_maintenance_report: true, issue_summary: "The sink still drips." };

/** The tenant writes after the work was reported done; `sent` lists what we already said. */
function tenantAfterWork(
  mentions: Understanding["mentions"],
  setup: Partial<JobSetup> & { sent?: string[] } = {},
) {
  const sent = setup.sent ?? ["work_done"];
  const job = { sent };
  const base = { role: "tenant", stage: "resolved" as const, order: BOOKED, job };
  return jobInput(mentions, { ...base, ...setup }, STILL_DRIPPING);
}

describe("not fixed: the tenant says the fault is still there after the work", () => {
  it("first time: calls the same contractor back, tells the landlord and the tenant, and books a time", () => {
    const decision = decide(tenantAfterWork({ not_fixed: true }));

    expect(described(decision.actions)).toEqual([
      "patch_case",
      "message:contractor:work_callback",
      "wait_for_reply",
      "message:landlord:callback_landlord",
      "message:sender:callback_tenant",
    ]);
    expect(decision.actions[0]).toEqual({
      type: "patch_case",
      changes: { status: "in_progress" },
    });
    expect(decision.actions).toContainEqual({
      type: "wait_for_reply",
      wait: "slot_request_silent",
    });
    expect(decision.nextStage).toBe("scheduling");
    expect(decision.reasons).toEqual(["WORK_NOT_FIXED_CALLBACK"]);
  });

  it("first time: raises no new work order and asks nobody for approval", () => {
    const decision = decide(tenantAfterWork({ not_fixed: true }));

    const types = decision.actions.map((action) => action.type);
    expect(types).not.toContain("patch_work_order");
    expect(types).not.toContain("wait_for_landlord");
    expect(described(decision.actions)).not.toContain("message:landlord:approval_request");
  });

  it("tells the contractor what the tenant says is still wrong", () => {
    const decision = decide(tenantAfterWork({ not_fixed: true }));

    const callback = decision.actions.find(
      (action) => action.type === "message" && action.purpose === "work_callback",
    );
    expect(callback?.type === "message" && callback.facts).toMatchObject({
      whatChanged: "The sink still drips.",
      contractorName: "FlowFix Plumbing Ltd",
    });
  });

  it("second time on the same case: no second callback; a person takes over", () => {
    const sent = ["work_done", "work_callback", "work_done"];
    const decision = decide(tenantAfterWork({ not_fixed: true }, { sent }));

    expect(decision.actions).toEqual([{ type: "patch_case", changes: { status: "in_progress" } }]);
    expect(decision.nextStage).toBe("in_progress");
    expect(decision.reasons).toEqual(["WORK_NOT_FIXED_AGAIN"]);
  });

  it("a third report while a person has it changes nothing more", () => {
    const sent = ["work_done", "work_callback", "work_done"];
    const decision = decide(tenantAfterWork({ not_fixed: true }, { sent, stage: "in_progress" }));

    expect(decision.actions).toEqual([]);
    expect(decision.nextStage).toBe("in_progress");
    expect(decision.reasons).toEqual(["WORK_NOT_FIXED_AGAIN"]);
  });

  it("a plain thanks while a person has it neither closes the case nor answers", () => {
    const sent = ["work_done", "work_callback", "work_done"];
    const thanks = jobInput(
      {},
      { role: "tenant", stage: "in_progress", order: BOOKED, job: { sent } },
      { requires_response: false },
    );
    const decision = decide(thanks);

    expect(decision.actions).toEqual([]);
    expect(decision.nextStage).toBe("in_progress");
  });

  it("a different, new problem keeps today's path: the resolved case is not called back", () => {
    const decision = decide(tenantAfterWork({}));

    expect(decision.reasons).not.toContain("WORK_NOT_FIXED_CALLBACK");
    expect(decision.nextStage).toBe("resolved");
  });

  it("ignores 'not fixed' from someone who did not report the problem", () => {
    const base = tenantAfterWork({ not_fixed: true });
    const decision = decide({ ...base, facts: { senderIsReporter: false } });

    expect(decision.reasons).not.toContain("WORK_NOT_FIXED_CALLBACK");
  });

  it("ignores 'not fixed' before the contractor has reported the work done", () => {
    const decision = decide(
      tenantAfterWork({ not_fixed: true }, { stage: "in_progress", sent: [] }),
    );

    expect(decision.reasons).not.toContain("WORK_NOT_FIXED_CALLBACK");
    expect(decision.reasons).not.toContain("WORK_NOT_FIXED_AGAIN");
  });
});

describe("not fixed: the contractor's answer to a callback", () => {
  const afterCallback = { sent: ["work_done", "work_callback"] };

  it("goes through the usual slot flow when they offer a time", () => {
    const setup = {
      role: "contractor",
      stage: "scheduling" as const,
      order: BOOKED,
      job: afterCallback,
    };
    const mentions = { slot_text: "Saturday 10am-12pm", slot_is_concrete: true };
    const decision = decide(jobInput(mentions, setup));

    expect(decision.reasons).toEqual(["SLOT_PROPOSED_TO_TENANT"]);
  });

  it("sends an extra charge to the landlord for approval, as any quote", () => {
    const setup = {
      role: "contractor",
      stage: "scheduling" as const,
      order: BOOKED,
      job: afterCallback,
    };
    const decision = decide(jobInput({ cost_gbp: 90 }, setup));

    expect(described(decision.actions)).toContain("message:landlord:approval_request");
    expect(decision.nextStage).toBe("awaiting_landlord");
    expect(decision.reasons).toContain("QUOTE_NEEDS_APPROVAL");
  });
});
