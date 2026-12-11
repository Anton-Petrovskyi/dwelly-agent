import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { described, type JobSetup, jobInput } from "../testing/job-input";
import { decide } from "./policy";

const THURSDAY = "Thursday 9-11am";

/** As jobInput, with the landlord's approval already recorded and `sent` as a shorthand. */
function input(
  mentions: Understanding["mentions"],
  setup: JobSetup & { sent?: string[] },
  extra: Partial<Understanding> = {},
) {
  const order = setup.order === null ? null : { landlordApproved: true, ...setup.order };
  return jobInput(mentions, { ...setup, order, job: { sent: setup.sent ?? [] } }, extra);
}

describe("visit policy: agreeing a time", () => {
  it("waits on the tenant after asking them about a time, and on the contractor once it is booked", () => {
    const proposed = decide(
      input(
        { slot_text: THURSDAY, slot_is_concrete: true },
        { role: "contractor", stage: "scheduling" },
      ),
    );
    const order = { proposedSlot: THURSDAY };
    const agreed = decide(
      input({ confirms_slot: true }, { role: "tenant", stage: "scheduling", order }),
    );

    expect(proposed.actions).toContainEqual({ type: "wait_for_reply", wait: "tenant_slot_silent" });
    expect(agreed.actions).toContainEqual({ type: "wait_for_reply", wait: "visit_unconfirmed" });
  });

  it("passes the contractor's proposed time to the tenant to check access", () => {
    const setup = { role: "contractor", stage: "scheduling" as const };
    const decision = decide(input({ slot_text: THURSDAY, slot_is_concrete: true }, setup));

    expect(decision.actions[0]).toEqual({ type: "propose_slot", slot: THURSDAY });
    expect(described(decision.actions)).toEqual([
      "propose_slot",
      "message:reporter:slot_check",
      "wait_for_reply",
    ]);
    expect(decision.reasons).toEqual(["SLOT_PROPOSED_TO_TENANT"]);
  });

  it("writes the slot to the order once the tenant agrees, and the visit is scheduled", () => {
    const setup = {
      role: "tenant",
      stage: "scheduling" as const,
      order: { proposedSlot: THURSDAY },
    };
    const decision = decide(input({ confirms_slot: true }, setup));

    expect(decision.actions).toEqual([
      { type: "patch_work_order", changes: { slot: THURSDAY } },
      { type: "wait_for_reply", wait: "visit_unconfirmed" },
    ]);
    expect(decision.nextStage).toBe("scheduled");
    expect(decision.reasons).toEqual(["SLOT_AGREED"]);
  });

  it("relays the tenant's other time to the contractor once", () => {
    const setup = {
      role: "tenant",
      stage: "scheduling" as const,
      order: { proposedSlot: THURSDAY },
    };
    const decision = decide(input({ slot_text: "Friday 2pm", slot_is_concrete: true }, setup));

    expect(described(decision.actions)).toEqual([
      "propose_slot",
      "message:contractor:slot_counter",
    ]);
    expect(decision.reasons).toEqual(["SLOT_COUNTER_RELAYED"]);
  });

  it("does not relay a second counter-proposal", () => {
    const setup = {
      role: "tenant",
      stage: "scheduling" as const,
      order: { proposedSlot: "Friday 2pm" },
      sent: ["slot_check", "slot_counter"],
    };
    const decision = decide(input({ slot_text: "Saturday" }, setup));

    expect(described(decision.actions)).toEqual(["message:sender:case_update"]);
    expect(decision.reasons).toEqual(["SLOT_ALREADY_RELAYED", "CASE_UPDATE_REPLY"]);
  });

  it("agrees the tenant's time when the contractor accepts it", () => {
    const setup = {
      role: "contractor",
      stage: "scheduling" as const,
      order: { proposedSlot: "Friday 2pm" },
      sent: ["slot_check", "slot_counter"],
    };
    const decision = decide(input({ confirms_slot: true }, setup));

    expect(decision.actions).toEqual([
      { type: "patch_work_order", changes: { slot: "Friday 2pm" } },
      { type: "wait_for_reply", wait: "visit_unconfirmed" },
    ]);
    expect(decision.reasons).toEqual(["SLOT_AGREED"]);
  });

  it("never invents a time: a tenant's yes with nothing proposed is a normal message", () => {
    const setup = { role: "tenant", stage: "scheduling" as const };
    const decision = decide(input({ confirms_slot: true }, setup));

    expect(decision.actions.some((action) => action.type === "patch_work_order")).toBe(false);
    expect(decision.nextStage).toBe("scheduling");
  });
});

describe("visit policy: only a concrete time is written", () => {
  const WINDOW = "Any weekday evening after 6pm";
  const afterCounter = {
    role: "contractor",
    stage: "scheduling" as const,
    sent: ["slot_request", "slot_check", "slot_counter"],
  };

  it("asks the contractor to pin down a vague time instead of offering it to the tenant", () => {
    const setup = { role: "contractor", stage: "scheduling" as const };
    const decision = decide(input({ slot_text: "sometime next week" }, setup));

    expect(described(decision.actions)).toEqual(["message:contractor:slot_pin_down"]);
    expect(decision.reasons).toEqual(["SLOT_NOT_CONCRETE"]);
  });

  it("relays a tenant's window to the contractor and keeps no proposed time", () => {
    const setup = {
      role: "tenant",
      stage: "scheduling" as const,
      order: { proposedSlot: "Sunday 3am" },
    };
    const decision = decide(input({ slot_text: WINDOW, slot_is_concrete: false }, setup));

    expect(decision.actions[0]).toEqual({ type: "propose_slot", slot: null });
    expect(described(decision.actions)).toEqual([
      "propose_slot",
      "message:contractor:slot_counter",
    ]);
    expect(decision.reasons).toEqual(["SLOT_COUNTER_RELAYED"]);
  });

  it("writes the contractor's concrete time within the tenant's window, tells the tenant and waits for confirmation", () => {
    const mentions = { slot_text: "Tuesday 6:30pm", slot_is_concrete: true, confirms_slot: true };
    const decision = decide(input(mentions, afterCounter));

    expect(decision.actions[0]).toEqual({
      type: "patch_work_order",
      changes: { slot: "Tuesday 6:30pm" },
    });
    expect(described(decision.actions)).toEqual([
      "patch_work_order",
      "wait_for_reply",
      "message:reporter:visit_confirmed",
    ]);
    expect(decision.nextStage).toBe("scheduled");
    expect(decision.reasons).toEqual(["SLOT_AGREED"]);
  });

  it("never writes a window: a contractor's yes to it is pinned down to a time", () => {
    const decision = decide(input({ confirms_slot: true }, afterCounter));

    expect(described(decision.actions)).toEqual(["message:contractor:slot_pin_down"]);
    expect(decision.nextStage).toBe("scheduling");
  });

  it("keeps a vague time sent with a quote out of the proposal", () => {
    const setup = { role: "contractor", stage: "awaiting_quote" as const, order: {} };
    const decision = decide(input({ cost_gbp: 180, slot_text: "next week" }, setup));

    expect(described(decision.actions)).not.toContain("propose_slot");
  });
});

describe("visit policy: on the job", () => {
  const booked = { slot: THURSDAY };

  it("tells the tenant the confirmed time once", () => {
    const setup = { role: "contractor", stage: "scheduled" as const, order: booked };
    const first = decide(input({ confirms_slot: true }, setup));
    const again = decide(input({ confirms_slot: true }, { ...setup, sent: ["visit_confirmed"] }));

    expect(described(first.actions)).toEqual(["message:reporter:visit_confirmed"]);
    expect(first.reasons).toEqual(["VISIT_CONFIRMED"]);
    expect(again.actions).toEqual([]);
    expect(again.reasons).toEqual(["VISIT_CONFIRMED"]); // it still ends our wait on them
  });

  it("moves the case in progress when the contractor is on site", () => {
    const setup = { role: "contractor", stage: "scheduled" as const, order: booked };
    const decision = decide(input({ work_status: "on_site" }, setup));

    expect(decision.actions).toEqual([{ type: "patch_case", changes: { status: "in_progress" } }]);
    expect(decision.reasons).toEqual(["CONTRACTOR_ON_SITE"]);
  });

  it("resolves the case on completion: the tenant hears what was done (and we wait for their word), the landlord the cost", () => {
    const setup = { role: "contractor", stage: "in_progress" as const, order: booked };
    const decision = decide(input({ work_status: "done", cost_gbp: 180 }, setup));

    expect(described(decision.actions)).toEqual([
      "patch_case",
      "message:reporter:work_done",
      "wait_for_reply",
      "message:landlord:work_done_landlord",
    ]);
    expect(decision.actions).toContainEqual({ type: "wait_for_reply", wait: "resolved_check" });
    expect(decision.nextStage).toBe("resolved");
    expect(decision.reasons).toEqual(["WORK_COMPLETED"]);
  });

  it("records and flags a final cost that differs from the quote", () => {
    const setup = { role: "contractor", stage: "scheduled" as const, order: booked };
    const decision = decide(input({ work_status: "done", cost_gbp: 210 }, setup));

    expect(decision.actions).toContainEqual({
      type: "patch_work_order",
      changes: { cost_estimate_gbp: 210 },
    });
    const landlord = decision.actions.at(-1);
    expect(landlord?.type === "message" && landlord.facts).toMatchObject({
      costGbp: 210,
      quoteGbp: 180,
    });
    expect(decision.reasons).toEqual(["WORK_COMPLETED", "FINAL_COST_DIFFERS"]);
  });

  it("closes a resolved case quietly when the tenant says thanks", () => {
    const setup = { role: "tenant", stage: "resolved" as const };
    const decision = decide(input({}, setup, { requires_response: false }));

    expect(decision.actions).toEqual([{ type: "patch_case", changes: { status: "closed" } }]);
    expect(decision.nextStage).toBe("closed");
    expect(decision.reasons).toEqual(["CASE_CLOSED_TENANT_CONFIRMED", "NO_REPLY_ACKNOWLEDGEMENT"]);
  });

  it("keeps a resolved case open when the tenant says the problem is back", () => {
    const setup = { role: "tenant", stage: "resolved" as const };
    const decision = decide(input({}, setup, { is_maintenance_report: true }));

    expect(decision.nextStage).toBe("resolved");
  });
});

describe("cancel policy", () => {
  it("after an order: tells the tenant, the contractor and the landlord, then closes", () => {
    const setup = { role: "tenant", stage: "awaiting_landlord" as const };
    const decision = decide(input({ cancellation: true }, setup));

    expect(described(decision.actions)).toEqual([
      "message:sender:cancel_confirmed",
      "message:contractor:job_cancelled",
      "message:landlord:job_cancelled",
      "cancel_order",
      "patch_case",
    ]);
    expect(decision.nextStage).toBe("closed");
    expect(decision.reasons).toEqual(["TENANT_CANCELLED"]);
  });

  it("before an order: closes politely, telling only the tenant", () => {
    const setup = { role: "tenant", stage: "selecting_contractor" as const, order: null };
    const decision = decide(input({ cancellation: true }, setup));

    expect(described(decision.actions)).toEqual(["message:sender:cancel_confirmed", "patch_case"]);
    expect(decision.nextStage).toBe("closed");
  });

  it("ignores a cancellation from someone who did not report the problem", () => {
    const base = input({ cancellation: true }, { role: "tenant", stage: "scheduled" });
    const facts = { senderIsReporter: false };
    const decision = decide({ ...base, facts });

    expect(decision.reasons).not.toContain("TENANT_CANCELLED");
    expect(decision.nextStage).toBe("scheduled");
  });
});
