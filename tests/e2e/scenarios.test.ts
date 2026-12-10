import { describe, expect, it } from "vitest";
import { checkExpectations } from "../../src/scenario/assertions";
import { observe, runScenario } from "../../src/scenario/harness";
import { freshDb } from "../../src/testing/fakes";
import { startScenario } from "./setup";

describe("end to end: scenario files", () => {
  it.each(["smoke-feed", "rate-limit-storm"])(
    "%s passes every check in its expect block",
    async (name) => {
      const { sim, agent } = await startScenario(name);
      if (sim.scenario.expect === undefined) throw new Error(`${name} has no expect block`);

      const run = await runScenario(sim, agent);

      const db = freshDb(run.dbPath);
      const results = checkExpectations(sim.scenario.expect, observe(sim, db, run));
      expect(results.filter((check) => !check.pass)).toEqual([]);
    },
  );
});
