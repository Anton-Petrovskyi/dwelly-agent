import { describe, expect, it } from "vitest";
import { loadScenario, parseScenario } from "./scenario-schema";

const BARE = { name: "bare", description: "no timeline", timeline: [] };

describe("loadScenario", () => {
  it.each(["smoke-feed", "rate-limit-storm"])(
    "loads and validates scenarios/%s.json",
    async (name) => {
      const scenario = await loadScenario(name);

      expect(scenario.name).toBe(name);
      expect(scenario.timeline.length).toBeGreaterThan(0);
    },
  );

  it("refuses a name that could escape the scenarios folder", async () => {
    await expect(loadScenario("../package")).rejects.toThrow(/Scenario name must match/);
  });
});

describe("parseScenario: the runner's keys", () => {
  it("lets `expect` and `seed_outbox` through for the runner to validate", () => {
    const runnerKeys = { expect: { anything: 1 }, seed_outbox: [{ at_ms: 0 }] };

    expect(parseScenario({ ...BARE, ...runnerKeys })).toMatchObject(runnerKeys);
  });

  it("still rejects a misspelt top-level key", () => {
    expect(() => parseScenario({ ...BARE, expects: {} })).toThrow(/Invalid scenario/);
  });
});
