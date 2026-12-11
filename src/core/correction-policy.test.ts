import { describe, expect, it } from "vitest";
import { described, type JobSetup, jobInput } from "../testing/job-input";
import type { Action } from "./decision";
import { decide } from "./policy";
import type { Stage } from "./stages";

const TAP = {
  issue_summary: "The kitchen tap won't turn off fully.",
  urgency_rationale: "A tap that runs on: a plumber on a routine slot.",
  is_maintenance_report: true,
  trade: "plumber",
};

/** Ruth reported a kitchen light (an electrician's job); her case is at `stage`. */
function electricalCase(stage: Stage, extra: Partial<JobSetup> = {}): JobSetup {
  return { role: "tenant", stage, trade: "electrician", ...extra };
}

function casePatches(actions: Action[]) {
  return actions.flatMap((action) => (action.type === "patch_case" ? [action.changes] : []));
}

describe("correction policy: the tenant corrects the fault they reported", () => {
  it("withdraws the wrong contractor's job, rewrites the case and selects for the new trade", () => {
    const setup = electricalCase("awaiting_landlord", { job: { sent: ["approval_request"] } });
    const decision = decide(jobInput({ correction: true }, setup, TAP));

    expect(described(decision.actions)).toEqual([
      "patch_case",
      "message:sender:report_corrected",
      "message:contractor:job_cancelled",
      "cancel_order",
      "message:landlord:job_cancelled",
    ]);
    expect(casePatches(decision.actions)).toEqual([
      {
        title: "The kitchen tap won't turn off fully.",
        description:
          "The kitchen tap won't turn off fully.\n\nWhy medium: A tap that runs on: a plumber on a routine slot.",
        urgency: "medium",
      },
    ]);
    expect(decision.nextStage).toBe("selecting_contractor");
    expect(decision.reasons).toEqual(["TENANT_CORRECTED_FAULT"]);
  });

  it("reads a cancel that names a new fault for another trade as a correction, not a cancel", () => {
    const decision = decide(
      jobInput({ cancellation: true }, electricalCase("awaiting_landlord"), TAP),
    );

    expect(decision.reasons).toEqual(["TENANT_CORRECTED_FAULT"]);
    expect(decision.nextStage).toBe("selecting_contractor");
    expect(casePatches(decision.actions).some((changes) => changes.status === "closed")).toBe(
      false,
    );
  });

  it("only tells the landlord the job changed when we had asked them about it", () => {
    const decision = decide(jobInput({ correction: true }, electricalCase("awaiting_quote"), TAP));

    expect(described(decision.actions)).not.toContain("message:landlord:job_cancelled");
  });

  it("keeps the contractor when the trade is the same: the case is rewritten and the tenant told", () => {
    const setup = electricalCase("awaiting_quote", { trade: "plumber" });
    const decision = decide(jobInput({ correction: true }, setup, TAP));

    expect(described(decision.actions)).toEqual(["patch_case", "message:sender:report_corrected"]);
    expect(decision.nextStage).toBe("awaiting_quote");
  });

  it("takes a booked visit back to contractor selection when the trade changes", () => {
    const setup = electricalCase("scheduled", { order: { slot: "Thursday 10am" } });
    const decision = decide(jobInput({ correction: true }, setup, TAP));

    expect(decision.nextStage).toBe("selecting_contractor");
    expect(decision.stagePath).toEqual(["selecting_contractor"]);
  });

  it("judges a correction before any world case afresh, and says why", () => {
    const setup = electricalCase("clarifying", { order: null });
    const decision = decide(jobInput({ correction: true }, setup, TAP));

    expect(decision.actions.map((action) => action.type)).toContain("create_case");
    expect(decision.reasons[0]).toBe("TENANT_CORRECTED_FAULT");
  });
});
