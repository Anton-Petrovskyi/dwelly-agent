import { describe, expect, it } from "vitest";
import { described, jobInput } from "../testing/job-input";
import type { Action } from "./decision";
import { decide } from "./policy";
import type { Stage } from "./stages";

const APPROVED = { landlordApproved: true };

function landlordAt(stage: Stage, order: object = APPROVED, sent: string[] = []) {
  return { role: "landlord", stage, order, job: { sent } };
}

function patches(actions: Action[]) {
  return actions.flatMap((action) => (action.type === "patch_work_order" ? [action.changes] : []));
}

describe("withdraw policy: the landlord takes back an approval", () => {
  it("cancels the job outright: approval withdrawn, contractor and tenant told, case closed, landlord answered", () => {
    const decision = decide(
      jobInput({ cancellation: true }, landlordAt("scheduling"), { requires_response: true }),
    );

    expect(described(decision.actions)).toEqual([
      "patch_work_order",
      "message:sender:withdrawal_noted",
      "message:reporter:landlord_declined",
      "message:contractor:job_cancelled",
      "cancel_order",
      "patch_case",
    ]);
    expect(patches(decision.actions)).toEqual([{ landlord_approved: false }]);
    expect(decision.nextStage).toBe("closed");
    expect(decision.reasons).toEqual(["LANDLORD_WITHDREW", "LANDLORD_DECLINED"]);
  });

  it("puts the job on hold on a plain no: contractor told to hold, back to waiting on the landlord", () => {
    const decision = decide(jobInput({ approval: "reject" }, landlordAt("scheduling")));

    expect(described(decision.actions)).toEqual([
      "patch_work_order",
      "message:sender:withdrawal_noted",
      "message:contractor:job_on_hold",
      "wait_for_landlord",
    ]);
    expect(patches(decision.actions)).toEqual([{ landlord_approved: false }]);
    expect(decision.nextStage).toBe("awaiting_landlord");
    expect(decision.stagePath).toEqual(["awaiting_landlord"]);
    expect(decision.reasons).toEqual(["LANDLORD_WITHDREW"]);
  });

  it("tells the tenant about the hold only once a visit was arranged", () => {
    const booked = landlordAt("scheduled", { ...APPROVED, slot: "Thursday 10am" });
    const asked = landlordAt("scheduling", APPROVED, ["slot_request", "slot_check"]);

    for (const setup of [booked, asked]) {
      const decision = decide(jobInput({ approval: "reject" }, setup));
      expect(described(decision.actions)).toContain("message:reporter:visit_on_hold");
    }
  });

  it("leaves a no alone when nothing was approved: it is an answer to our request, not a withdrawal", () => {
    const decision = decide(jobInput({ approval: "reject" }, landlordAt("scheduling", {})));

    expect(decision.reasons).not.toContain("LANDLORD_WITHDREW");
    expect(decision.actions).toEqual([]);
  });

  it("calls the job off when the landlord cancels while we wait on their approval", () => {
    const decision = decide(jobInput({ cancellation: true }, landlordAt("awaiting_landlord", {})));

    expect(described(decision.actions)).toContain("message:contractor:job_cancelled");
    expect(patches(decision.actions)).toEqual([]);
    expect(decision.nextStage).toBe("closed");
    expect(decision.reasons).toEqual(["LANDLORD_DECLINED"]);
  });
});
