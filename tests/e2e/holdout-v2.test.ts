// Offline guard for the blind holdout-v2 set: the file must parse, hold 24 cases with unique
// ids, and cover the categories the brief asked for. It never calls a model.

import { describe, expect, it } from "vitest";
import { holdoutV2EvalCases } from "../evals/eval-cases";

const EXPECTED_CASES = 24;
const MIN_SAFETY_CASES = 4;

describe("holdout-v2 eval set", () => {
  it("parses with every required field on all cases", async () => {
    const cases = await holdoutV2EvalCases();
    expect(cases).toHaveLength(EXPECTED_CASES);
    expect(new Set(cases.map((evalCase) => evalCase.id)).size).toBe(EXPECTED_CASES);
    for (const evalCase of cases) {
      expect(evalCase.reports.length).toBeGreaterThan(0);
      expect(evalCase.reports.every((report) => report.body.trim() !== "")).toBe(true);
    }
  });

  it("covers every urgency level and enough safety cases", async () => {
    const cases = await holdoutV2EvalCases();
    const urgencies = new Set(cases.map((evalCase) => evalCase.expected.urgency));
    expect(urgencies).toEqual(new Set(["low", "medium", "high", "emergency"]));
    const safety = cases.filter((evalCase) => evalCase.expected.safetyRisk);
    expect(safety.length).toBeGreaterThanOrEqual(MIN_SAFETY_CASES);
  });
});
