import { describe, expect, it } from "vitest";
import { fakeModel, LEAK_UNDERSTANDING } from "../../src/testing/fake-model";
import type { EvalCase } from "./eval-cases";
import { type ModelChoice, runSet } from "./run-set";

const CHEAP = "gemini-3.5-flash-lite";
const STRONG = "gemini-3.5-flash";
const LEAK_CASE: EvalCase = {
  id: "t-01",
  reports: [{ role: "tenant", name: "Priya Shah", body: "Water under the kitchen sink." }],
  expected: { urgency: "medium", path: "contractor", trade: "plumber", safetyRisk: false },
};
const GAS_CASE: EvalCase = {
  id: "t-02",
  reports: [{ role: "tenant", name: "Noah Reed", body: "I can smell gas in the hall." }],
  expected: { urgency: "emergency", path: "external_emergency", trade: null, safetyRisk: true },
};
const GAS_UNDERSTANDING = {
  ...LEAK_UNDERSTANDING,
  urgency: "emergency",
  safety_risk: "gas",
  recommended_path: "external_emergency",
  trade: null,
};

function choice(config: ModelChoice["config"], cheap: object[], strong: object[]): ModelChoice {
  return {
    config,
    understand: fakeModel(cheap, CHEAP),
    escalate: fakeModel(strong, STRONG),
    reasoning: "minimal",
    sleep: async () => {},
  };
}

describe("runSet (offline, fake models)", () => {
  it("cascade: keeps the cheap answer for routine cases and escalates a hazard, with costs", async () => {
    const models = choice("cascade", [LEAK_UNDERSTANDING], [GAS_UNDERSTANDING]);

    const run = await runSet({
      set: "test",
      cases: [LEAK_CASE, GAS_CASE],
      archive: [],
      choice: models,
    });

    expect(run).toMatchObject({ config: "cascade", models: [CHEAP, STRONG], reasoning: "minimal" });
    expect(run.results.map((result) => result.tier)).toEqual(["cheap", "strong"]);
    expect(run.summary.accuracy.urgency).toEqual({ correct: 2, scored: 2 });
    expect(run.summary.modelCalls).toBe(2);
    expect(run.summary.escalation).toMatchObject({ escalated: 1, rate: 0.5 });
    expect(run.summary.escalation.reasons).toEqual({ SAFETY_KEYWORD: 1 });
    expect(run.summary.costUsd).toBeGreaterThan(0);
  });

  it("counts both calls, tokens and cost when the cheap answer is escalated", async () => {
    const urgentLeak = { ...LEAK_UNDERSTANDING, urgency: "high" };
    const models = choice("cascade", [urgentLeak], [LEAK_UNDERSTANDING]);

    const run = await runSet({ set: "test", cases: [LEAK_CASE], archive: [], choice: models });

    expect(run.results[0]).toMatchObject({
      tier: "strong",
      calls: 2,
      escalationReasons: ["URGENT"],
    });
    expect(run.summary.usage.inputTokens).toBe(240);
    expect(run.summary.escalation.reasons).toEqual({ URGENT: 1 });
  });

  it("baseline: reads every case on the strong model alone and asks for the configured reasoning", async () => {
    const models = choice("baseline", [], [LEAK_UNDERSTANDING]);

    const run = await runSet({ set: "test", cases: [LEAK_CASE], archive: [], choice: models });

    expect(run.models).toEqual([STRONG]);
    expect(run.summary.modelCalls).toBe(1);
    expect(run.summary.escalation.escalated).toBe(0);
    const strong = models.escalate as ReturnType<typeof fakeModel>;
    expect(strong.doGenerateCalls[0]?.reasoning).toBe("minimal");
  });
});
