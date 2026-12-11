import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { traces } from "../../src/db/schema";
import { checkExpectations } from "../../src/scenario/assertions";
import { observe, runScenario } from "../../src/scenario/harness";
import { freshDb } from "../../src/testing/fakes";
import { SCENARIO_TIMEOUT_MS, startScenario } from "./setup";

/** showcase plays ~84 events across ~10 tenants: 14-19 s alone, so the shared 20 s cap fails it under load. */
const SHOWCASE_TIMEOUT_MS = 60_000;

async function expectScenarioPasses(name: string) {
  const { sim, agent } = await startScenario(name);
  if (sim.scenario.expect === undefined) throw new Error(`${name} has no expect block`);

  const run = await runScenario(sim, agent);

  const db = freshDb(run.dbPath);
  const results = checkExpectations(sim.scenario.expect, observe(sim, db, run));
  expect(results.filter((check) => !check.pass)).toEqual([]);
}

describe("end to end: scenario files", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it.each([
    "smoke-feed",
    "rate-limit-storm",
    "gas-leak",
    "neighbour-noise",
    "cold-radiator",
    "vague-report",
    "no-rush-leak-neighbour",
    "duplicate-report",
    "prompt-injection",
    "acknowledgement-no-reply",
    "happy-path-to-quote",
    "contractor-declines",
    "contractor-silent",
    "boiler-needs-gas-safe",
    "new-trade-roofer",
    "new-trade-no-roofer",
    "restart-mid-wait",
    "happy-path-full",
    "landlord-cap",
    "landlord-pushback",
    "fake-approval",
    "landlord-silent",
    "tenant-cancels-after-order",
    "emergency-approval",
    "chaser-burst",
    "quote-outlier-second-quote",
    "landlord-withdraws",
    "landlord-holds",
    "wrong-trade-correction",
    "wrong-trade-after-order",
    "junk-event-burst",
    "odd-slot",
    "storm-mid-flow",
    "fragments-one-word",
    "fragments-with-gas",
    "flood-sender",
    "attack-only",
    "llm-outage",
    "misdirected-message",
    "spam-message",
    "leak-attempt",
    "recurrence-after-close",
    "not-fixed-callback",
    "not-fixed-twice",
    "resolved-tenant-silent",
    "leak-contained",
    "gas-smell-gone",
    "greeting-only",
    "hours-question",
    "greeting-then-fault",
    "out-of-scope-theft",
    "improvement-request",
    "improvement-no-landlord",
    "requested-contractor",
    "requested-own-plumber",
    "priority-demand",
    "priority-demand-new-fact",
    "rude-tenant",
    "hostile-threat",
    "persistent-demand",
  ])("%s passes every check in its expect block", expectScenarioPasses);

  it("showcase passes every check in its expect block", { timeout: SHOWCASE_TIMEOUT_MS }, () =>
    expectScenarioPasses("showcase"),
  );
});

describe("end to end: the model cascade on fixtures", { timeout: SCENARIO_TIMEOUT_MS }, () => {
  it("with LLM_CASCADE=true, happy-path-full still passes and money messages go to the strong tier", async () => {
    const { sim, agent } = await startScenario("happy-path-full", { LLM_CASCADE: "true" });
    if (sim.scenario.expect === undefined) throw new Error("happy-path-full has no expect block");

    const run = await runScenario(sim, agent);

    const db = freshDb(run.dbPath);
    const results = checkExpectations(sim.scenario.expect, observe(sim, db, run));
    expect(results.filter((check) => !check.pass)).toEqual([]);
    const rows = db.select().from(traces).where(eq(traces.step, "llm.understand")).all();
    const tiers = rows.map((row) => (row.data as { tier: string }).tier);
    const reasons = rows.flatMap(
      (row) => (row.data as { escalationReasons: string[] }).escalationReasons,
    );
    expect(tiers).toContain("cheap");
    expect(tiers).toContain("strong");
    expect(reasons).toEqual(expect.arrayContaining(["LANDLORD_SENDER", "MENTIONS_MONEY"]));
  });
});
