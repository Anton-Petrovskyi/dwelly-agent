import { describe, expect, it } from "vitest";
import {
  onAccepted,
  onContractorSilent,
  onDeclined,
  onLandlordSilent,
  onNoCandidate,
  silenceWaitMs,
} from "./contractor-stage";

const messages = (step: ReturnType<typeof onAccepted>) =>
  step.messages.map((message) => `${message.purpose}→${message.to}`);

describe("contractor stage policy", () => {
  it("moves an accepted order to awaiting_quote and tells the tenant who is coming", () => {
    const step = onAccepted("awaiting_acceptance", "FlowFix Plumbing Ltd");

    expect(step.nextStage).toBe("awaiting_quote");
    expect(step.reasons).toEqual(["CONTRACTOR_ACCEPTED"]);
    expect(step.messages[0]?.facts.contractorName).toBe("FlowFix Plumbing Ltd");
  });

  it("sends a decline back to selection, telling the tenant only when the delay matters", () => {
    const routine = onDeclined("awaiting_acceptance", "medium");
    const urgent = onDeclined("awaiting_acceptance", "high");

    expect(routine.stagePath).toEqual(["selecting_contractor"]);
    expect(messages(routine)).toEqual([]);
    expect(urgent.reasons).toEqual(["CONTRACTOR_DECLINED", "TENANT_TOLD_OF_DELAY"]);
    expect(messages(urgent)).toEqual(["contractor_delay→reporter"]);
  });

  it("chases a silent contractor once, then lets them go politely", () => {
    const chase = onContractorSilent("awaiting_acceptance", "medium", 1);
    const letGo = onContractorSilent("awaiting_acceptance", "emergency", 2);

    expect(chase.nextStage).toBe("awaiting_acceptance");
    expect(messages(chase)).toEqual(["contractor_chase→contractor"]);
    expect(letGo.nextStage).toBe("selecting_contractor");
    expect(letGo.reasons).toEqual(["ABANDON_CONTRACTOR_SILENT", "TENANT_TOLD_OF_DELAY"]);
    expect(messages(letGo)).toEqual([
      "contractor_released→contractor",
      "contractor_delay→reporter",
    ]);
  });

  it("reminds a silent landlord once, then leaves it to a person", () => {
    expect(messages(onLandlordSilent("awaiting_landlord", 1))).toEqual([
      "landlord_reminder→landlord",
    ]);
    expect(onLandlordSilent("awaiting_landlord", 2)).toMatchObject({
      messages: [],
      reasons: ["LANDLORD_SILENT_NEEDS_ATTENTION"],
    });
  });

  it("holds the case honestly when nobody fits", () => {
    const step = onNoCandidate("selecting_contractor");

    expect(step.nextStage).toBe("selecting_contractor");
    expect(step.reasons).toEqual(["NO_SUITABLE_CONTRACTOR"]);
    expect(messages(step)).toEqual(["no_contractor_holding→reporter"]);
  });

  it("refuses a move the state machine forbids, keeping the stage and saying so", () => {
    const step = onAccepted("escalated_external", "FlowFix Plumbing Ltd");

    expect(step.nextStage).toBe("escalated_external");
    expect(step.reasons).toContain("STAGE_TRANSITION_REJECTED");
  });

  it("waits 15, 60 or 240 sim-minutes by urgency", () => {
    expect([silenceWaitMs("emergency"), silenceWaitMs("high"), silenceWaitMs("low")]).toEqual([
      900_000, 3_600_000, 14_400_000,
    ]);
  });
});
