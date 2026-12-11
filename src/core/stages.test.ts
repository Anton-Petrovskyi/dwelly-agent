import { describe, expect, it } from "vitest";
import { isFinished, stagePath, transition } from "./stages";

describe("case state machine", () => {
  it("allows a listed transition", () => {
    expect(transition("selecting_contractor", "awaiting_acceptance")).toEqual({
      ok: true,
      stage: "awaiting_acceptance",
    });
  });

  it("refuses a transition the table does not list, saying which", () => {
    expect(transition("escalated_external", "selecting_contractor")).toEqual({
      ok: false,
      error: "no transition from escalated_external to selecting_contractor",
    });
  });

  it("routes a new report through triage to its outcome", () => {
    expect(stagePath("new", "selecting_contractor")).toEqual(["triage", "selecting_contractor"]);
    expect(stagePath("self_fix_guidance", "selecting_contractor")).toEqual([
      "triage",
      "selecting_contractor",
    ]);
  });

  it("has an empty path when the case stays where it is", () => {
    expect(stagePath("clarifying", "clarifying")).toEqual([]);
  });

  it("has no path out of a terminal side path", () => {
    expect(stagePath("deferred_cosmetic", "selecting_contractor")).toBeUndefined();
    expect(stagePath("escalated_external", "out_of_scope")).toBeUndefined();
  });

  it("lets a resolved case go back to scheduling for a callback, or to in progress for a person", () => {
    expect(transition("resolved", "scheduling").ok).toBe(true);
    expect(transition("resolved", "in_progress").ok).toBe(true);
    expect(transition("resolved", "closed").ok).toBe(true);
  });

  it("treats closed cases as finished, but keeps a resolved one open for the tenant's word", () => {
    expect(isFinished("closed")).toBe(true);
    expect(isFinished("resolved")).toBe(false);
    expect(isFinished("escalated_external")).toBe(false);
  });
});
