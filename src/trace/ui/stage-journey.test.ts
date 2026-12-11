import { describe, expect, it } from "vitest";
import { stageJourney } from "./stage-journey";

const AFTER_QUOTE = ["awaiting_landlord", "scheduling", "scheduled", "resolved", "closed"];

describe("stageJourney", () => {
  it("splits a case mid-way into the stages behind it, where it is, and the road ahead", () => {
    const passed = ["triage", "selecting_contractor", "awaiting_acceptance", "awaiting_quote"];

    expect(stageJourney(passed, "awaiting_quote")).toEqual({
      previous: ["triage", "selecting_contractor", "awaiting_acceptance"],
      current: "awaiting_quote",
      next: AFTER_QUOTE,
      ended: false,
    });
  });

  it("shows only the stages a case went through when it skipped some", () => {
    const passed = ["triage", "selecting_contractor", "awaiting_acceptance", "scheduling"];

    const journey = stageJourney(passed, "scheduling");

    expect(journey.previous).toEqual(["triage", "selecting_contractor", "awaiting_acceptance"]);
    expect(journey.next).toEqual(["scheduled", "resolved", "closed"]);
  });

  it("ends the journey on a terminal or side path", () => {
    for (const stage of [
      "closed",
      "escalated_external",
      "self_fix_guidance",
      "improvement_request",
    ]) {
      const journey = stageJourney(["triage", stage], stage);

      expect(journey).toEqual({ previous: ["triage"], current: stage, next: [], ended: true });
    }
  });

  it("gives the whole normal road to a case with no stage traces", () => {
    expect(stageJourney([], "new")).toEqual({
      previous: [],
      current: "new",
      next: [
        "triage",
        "selecting_contractor",
        "awaiting_acceptance",
        "awaiting_quote",
        ...AFTER_QUOTE,
      ],
      ended: false,
    });
  });

  it("finds the way back to the normal path from a side stage", () => {
    expect(stageJourney(["triage", "clarifying"], "clarifying").next[0]).toBe("triage");
  });
});
