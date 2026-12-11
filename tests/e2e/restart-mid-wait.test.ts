import { describe, expect, it } from "vitest";
import { pendingTimers } from "../../src/agent/timer-store";
import { timers } from "../../src/db/schema";
import { checkExpectations } from "../../src/scenario/assertions";
import { observe, runAgent, runScenario } from "../../src/scenario/harness";
import { freshDb } from "../../src/testing/fakes";
import { startScenario } from "./setup";

describe("end to end: a wait survives a restart (restart-mid-wait)", () => {
  it("fires a chase timer exactly once when the agent restarts while it is pending", async () => {
    const { sim, agent } = await startScenario("restart-mid-wait");
    if (sim.scenario.expect === undefined) throw new Error("restart-mid-wait has no expect block");

    const dbPath = await runAgent(agent, ({ db }) =>
      pendingTimers(db).some((timer) => timer.round === 1),
    );
    const db = freshDb(dbPath);
    expect(pendingTimers(db).map((timer) => timer.round)).toEqual([1]);
    expect(sim.world.snapshot().sent_messages.filter((m) => m.actor_id === "c_A")).toEqual([]);

    const run = await runScenario(sim, agent);

    const results = checkExpectations(sim.scenario.expect, observe(sim, db, run));
    expect(results.filter((check) => !check.pass)).toEqual([]);
    const rows = db.select().from(timers).orderBy(timers.id).all();
    expect(rows.map((row) => [row.kind, row.round, row.status])).toEqual([
      ["contractor_silent", 1, "fired"],
      ["contractor_silent", 2, "fired"],
      ["contractor_silent", 1, "cancelled"],
      // The second plumber accepted; their quote reply has no fixture, so the quote wait runs.
      ["quote_silent", 1, "fired"],
      ["quote_silent", 2, "fired"],
    ]);
  });
});
