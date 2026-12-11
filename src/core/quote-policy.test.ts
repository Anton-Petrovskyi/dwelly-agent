import { describe, expect, it } from "vitest";
import { described, type JobSetup, jobInput } from "../testing/job-input";
import type { Action, Reason } from "./decision";
import type { JobSnapshot } from "./job-types";
import { decide } from "./policy";
import type { Stage } from "./stages";

function patches(actions: Action[]) {
  return actions.flatMap((action) => (action.type === "patch_work_order" ? [action.changes] : []));
}

/** The job facts a test sets: the order's fields, the cap, what we already sent. */
type JobFacts = Partial<Omit<JobSnapshot, "order">> & { order?: JobSetup["order"] };

function setupFor(role: string, stage: Stage, { order, ...job }: JobFacts = {}): JobSetup {
  return { role, stage, order, job };
}
const contractor = (stage: Stage, facts?: JobFacts) => setupFor("contractor", stage, facts);
const landlord = (stage: Stage, facts?: JobFacts) => setupFor("landlord", stage, facts);

describe("quote policy: a contractor's quote", () => {
  it("treats a price before the accept as an implicit accept: order accepted, tenant told, quote handled", () => {
    const decision = decide(
      jobInput({ cost_gbp: 180 }, { role: "contractor", stage: "awaiting_acceptance" }),
    );

    expect(described(decision.actions)).toEqual([
      "accept_order",
      "message:reporter:contractor_assigned",
      "patch_work_order",
      "message:landlord:approval_request",
      "wait_for_landlord",
    ]);
    expect(decision.nextStage).toBe("awaiting_landlord");
    expect(decision.reasons).toEqual(["QUOTE_BEFORE_ACCEPT", "QUOTE_NEEDS_APPROVAL"]);
  });

  it("records the cost and asks the landlord, starting the wait on them", () => {
    const decision = decide(jobInput({ cost_gbp: 180 }, contractor("awaiting_quote")));

    expect(described(decision.actions)).toEqual([
      "patch_work_order",
      "message:landlord:approval_request",
      "wait_for_landlord",
    ]);
    expect(patches(decision.actions)).toEqual([{ cost_estimate_gbp: 180 }]);
    expect(decision.nextStage).toBe("awaiting_landlord");
    expect(decision.reasons).toEqual(["QUOTE_NEEDS_APPROVAL"]);
  });

  it("marks an emergency's approval request urgent", () => {
    const setup = { ...contractor("awaiting_quote"), urgent: true };
    const decision = decide(jobInput({ cost_gbp: 310 }, setup));

    expect(decision.reasons).toEqual(["QUOTE_NEEDS_APPROVAL", "URGENT_APPROVAL_REQUESTED"]);
    const ask = decision.actions.find((action) => action.type === "message");
    expect(ask?.type === "message" && ask.facts).toMatchObject({
      urgency: "emergency",
      costGbp: 310,
    });
  });

  it("approves a quote the landlord's cap covers, tells the landlord, asks for a time and waits for it", () => {
    const decision = decide(
      jobInput({ cost_gbp: 120 }, contractor("awaiting_quote", { capGbp: 150 })),
    );

    expect(described(decision.actions)).toEqual([
      "patch_work_order",
      "message:landlord:approved_under_cap",
      "patch_work_order",
      "message:contractor:slot_request",
      "wait_for_reply",
    ]);
    expect(patches(decision.actions)).toEqual([
      { cost_estimate_gbp: 120 },
      { landlord_approved: true },
    ]);
    expect(decision.nextStage).toBe("scheduling");
    expect(decision.reasons).toEqual(["QUOTE_WITHIN_CAP", "SLOT_REQUESTED"]);
  });

  it("still asks when the quote is above the cap", () => {
    const decision = decide(
      jobInput({ cost_gbp: 220 }, contractor("awaiting_quote", { capGbp: 150 })),
    );

    expect(decision.reasons).toEqual(["QUOTE_NEEDS_APPROVAL"]);
    expect(patches(decision.actions)).toEqual([{ cost_estimate_gbp: 220 }]);
  });

  it("ignores a quote from a contractor who does not hold the case's order", () => {
    const setup = contractor("awaiting_quote", { fromOrderContractor: false });
    const decision = decide(jobInput({ cost_gbp: 90 }, setup));

    expect(decision.actions).toEqual([]);
    expect(decision.reasons).toEqual(["CONTRACTOR_MESSAGE_NOTED"]);
  });
});

describe("quote policy: the landlord's answer", () => {
  it("records an explicit yes and moves to scheduling", () => {
    const decision = decide(jobInput({ approval: "approve" }, landlord("awaiting_landlord")));

    expect(patches(decision.actions)).toEqual([{ landlord_approved: true }]);
    expect(decision.nextStage).toBe("scheduling");
    expect(decision.reasons).toEqual(["LANDLORD_APPROVED", "SLOT_REQUESTED"]);
  });

  it("checks a time sent with the quote with the tenant instead of asking the contractor", () => {
    const job = { order: { proposedSlot: "Thursday 9-11am" } };
    const decision = decide(jobInput({ approval: "approve" }, landlord("awaiting_landlord", job)));

    expect(described(decision.actions)).toEqual([
      "patch_work_order",
      "message:reporter:slot_check",
      "wait_for_reply",
    ]);
    expect(decision.reasons).toEqual(["LANDLORD_APPROVED", "SLOT_PROPOSED_TO_TENANT"]);
  });

  it("records the price the landlord chose when it is one of the options we sent", () => {
    const answer = { approval: "approve", cost_gbp: 140 } as const;
    const job = { sent: ["quote_options"], order: { optionCostsGbp: [140, 220] } };
    const decision = decide(jobInput(answer, landlord("awaiting_landlord", job)));

    expect(patches(decision.actions)).toEqual([
      { landlord_approved: true, cost_estimate_gbp: 140 },
    ]);
  });

  it("keeps the quote when an approval names a price we never offered, and traces it", () => {
    const answer = { approval: "approve", cost_gbp: 50 } as const;
    const decision = decide(jobInput(answer, landlord("awaiting_landlord")));

    expect(patches(decision.actions)).toEqual([{ landlord_approved: true }]);
    expect(decision.reasons).toEqual([
      "LANDLORD_APPROVED",
      "APPROVAL_COST_IGNORED",
      "SLOT_REQUESTED",
    ]);
  });

  it("stores a cap and approves the waiting quote when the cap covers it", () => {
    const decision = decide(
      jobInput({ approval: "cap", cap_gbp: 200 }, landlord("awaiting_landlord")),
    );

    expect(decision.actions[0]).toEqual({ type: "record_cap", capGbp: 200 });
    expect(decision.reasons).toEqual(["LANDLORD_CAP_STORED", "QUOTE_WITHIN_CAP", "SLOT_REQUESTED"]);
    expect(decision.nextStage).toBe("scheduling");
  });

  it("treats a cap below the quote as push-back on the price", () => {
    const decision = decide(
      jobInput({ approval: "cap", cap_gbp: 150 }, landlord("awaiting_landlord")),
    );

    const reasons: Reason[] = ["LANDLORD_CAP_STORED", "CAP_BELOW_QUOTE", "QUOTE_PUSHBACK"];
    expect(decision.reasons).toEqual(reasons);
    expect(patches(decision.actions)).toEqual([]);
  });

  it("stores a cap set while nothing waits on the landlord, and changes nothing else", () => {
    const decision = decide(jobInput({ approval: "cap", cap_gbp: 150 }, landlord("new")));

    expect(decision.actions).toEqual([{ type: "record_cap", capGbp: 150 }]);
    expect(decision.nextStage).toBe("new");
    expect(decision.reasons).toEqual(["LANDLORD_CAP_STORED"]);
  });

  it("answers push-back by asking the contractor for options, and tells the landlord if asked", () => {
    const decision = decide(jobInput({ approval: "reject" }, landlord("awaiting_landlord")));

    expect(described(decision.actions)).toEqual([
      "message:contractor:quote_pushback",
      "message:sender:pushback_noted",
    ]);
    expect(decision.nextStage).toBe("awaiting_landlord");
    expect(decision.reasons).toEqual(["QUOTE_PUSHBACK"]);
  });

  it("treats a no after the options as final: tenant told, contractor stood down, case closed", () => {
    const job = { sent: ["approval_request", "quote_pushback", "quote_options"] };
    const decision = decide(jobInput({ approval: "reject" }, landlord("awaiting_landlord", job)));

    expect(described(decision.actions)).toEqual([
      "message:reporter:landlord_declined",
      "message:contractor:job_cancelled",
      "cancel_order",
      "patch_case",
    ]);
    expect(decision.nextStage).toBe("closed");
    expect(decision.reasons).toEqual(["LANDLORD_DECLINED"]);
  });

  it("notes a message that answers nothing and keeps waiting", () => {
    const decision = decide(jobInput({}, landlord("awaiting_landlord")));

    expect(decision.actions).toEqual([]);
    expect(decision.reasons).toEqual(["LANDLORD_MESSAGE_NOTED"]);
  });

  it("never takes approval from a tenant, whatever the message claims", () => {
    const setup = { role: "tenant", stage: "awaiting_landlord" as const };
    const decision = decide(jobInput({ approval: "approve" }, setup, { injection_attempt: true }));

    expect(patches(decision.actions)).toEqual([]);
    expect(decision.nextStage).toBe("awaiting_landlord");
    expect(decision.reasons).toContain("IGNORED_APPROVAL_FROM_NON_LANDLORD");
  });
});

describe("quote policy: the contractor's options", () => {
  it("sends the landlord the options with one recommendation and waits on them again", () => {
    const options = [
      { summary: "Basic fan", cost_gbp: 140, fixes_for_good: false, pros: "cheap", cons: "weak" },
      { summary: "Sized fan", cost_gbp: 220, fixes_for_good: true, pros: "lasts", cons: "dearer" },
    ];
    const job = { sent: ["approval_request", "quote_pushback"] };
    const decision = decide(jobInput({ options }, contractor("awaiting_landlord", job)));

    expect(described(decision.actions)).toEqual([
      "message:landlord:quote_options",
      "record_options",
      "wait_for_landlord",
    ]);
    const told = decision.actions[0];
    expect(told?.type === "message" && told.facts.recommendation).toContain("Sized fan (£220)");
    expect(decision.reasons).toEqual(["QUOTE_OPTIONS_SENT"]);
  });

  it("notes a contractor message at awaiting_landlord when we asked them nothing", () => {
    const decision = decide(
      jobInput({}, contractor("awaiting_landlord", { sent: ["approval_request"] })),
    );

    expect(decision.reasons).toEqual(["CONTRACTOR_MESSAGE_NOTED"]);
  });
});

describe("quote policy: a quote far from the norm", () => {
  const PLUMBER_NORM = 120;

  it("flags a quote over three times the archive's norm for the trade, with the comparison", () => {
    const setup = contractor("awaiting_quote", { normGbp: PLUMBER_NORM });
    const decision = decide(jobInput({ cost_gbp: 1450 }, setup));

    expect(decision.reasons).toEqual(["QUOTE_NEEDS_APPROVAL", "QUOTE_OUTLIER_FLAGGED"]);
    const ask = decision.actions.find((action) => action.type === "message");
    expect(ask?.type === "message" && ask.facts).toMatchObject({ costGbp: 1450, normGbp: 120 });
  });

  it("asks plainly for a quote within the norm's range", () => {
    const setup = contractor("awaiting_quote", { normGbp: PLUMBER_NORM });
    const decision = decide(jobInput({ cost_gbp: 300 }, setup));

    expect(decision.reasons).toEqual(["QUOTE_NEEDS_APPROVAL"]);
  });

  it("flags a non-emergency quote over £1,000 even when the trade has no norm", () => {
    const routine = decide(jobInput({ cost_gbp: 1200 }, contractor("awaiting_quote")));
    const emergency = { ...contractor("awaiting_quote"), urgent: true };
    const urgent = decide(jobInput({ cost_gbp: 1200 }, emergency));

    expect(routine.reasons).toContain("QUOTE_OUTLIER_FLAGGED");
    expect(urgent.reasons).not.toContain("QUOTE_OUTLIER_FLAGGED");
  });

  it("gets a second quote when the contractor answers the push-back with no options", () => {
    const job = { sent: ["approval_request", "quote_pushback"] };
    const decision = decide(jobInput({}, contractor("awaiting_landlord", job)));

    expect(described(decision.actions)).toEqual([
      "message:contractor:job_cancelled",
      "cancel_order",
      "message:landlord:second_quote",
    ]);
    expect(decision.nextStage).toBe("selecting_contractor");
    expect(decision.reasons).toEqual(["SECOND_QUOTE_REQUESTED"]);
  });
});
