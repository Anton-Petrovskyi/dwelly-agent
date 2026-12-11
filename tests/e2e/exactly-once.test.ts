import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { pendingEvents } from "../../src/agent/event-store";
import type { HandlerRegistry } from "../../src/agent/handlers";
import { readCursor } from "../../src/db/agent-state";
import { events } from "../../src/db/schema";
import { worldDbPath } from "../../src/db/world-db-path";
import { eventsProcessedExactlyOnce } from "../../src/scenario/assertions";
import type { Clock } from "../../src/scenario/clock";
import { observe, runAgent, runScenario } from "../../src/scenario/harness";
import { freshDb } from "../../src/testing/fakes";
import { tracesFor } from "../../src/trace/store";
import { processedCount, SCENARIO_TIMEOUT_MS, startScenario } from "./setup";

/**
 * A clock that dies on its next reading once `crash()` is called, like a killed process.
 * Called from a handler, the next reading is `saveOutcome` in src/agent/process.ts, so the
 * crash lands after the handler ran and before its outcome committed. The test checks that
 * the event was left unprocessed, so a change in that order fails loudly.
 */
function crashableClock(clock: Clock) {
  let dying = false;
  const now = () => {
    if (dying) throw new Error("simulated crash");
    return clock.now();
  };
  return { clock: { ...clock, now }, crash: () => (dying = true) };
}

describe("end to end: every event is processed exactly once (smoke-feed)", {
  timeout: SCENARIO_TIMEOUT_MS,
}, () => {
  it("processes each event once when the agent is stopped halfway and restarted on the same db", async () => {
    const { sim, agent } = await startScenario("smoke-feed");
    const total = sim.scenario.timeline.length;
    const half = Math.ceil(total / 2);

    const dbPath = await runAgent(agent, ({ db }) => processedCount(db) >= half);
    const db = freshDb(dbPath);
    expect(processedCount(db)).toBeGreaterThanOrEqual(half);
    expect(processedCount(db)).toBeLessThan(total);

    const run = await runScenario(sim, agent);

    const observation = observe(sim, db, run);
    const check = eventsProcessedExactlyOnce(observation);
    expect(check.pass, check.detail).toBe(true);
    const cursors = observation.simEvents.map((event) => event.cursor);
    // The world's reactions to what the agent did (the landlord's note, replies) come on top.
    expect(cursors.length).toBeGreaterThanOrEqual(total);
    expect(hasGap(cursors)).toBe(true);
    expect(readCursor(db)).toBe(cursors.at(-1));
  });

  it("processes an event once after the agent died between handling it and recording the outcome", async () => {
    const { sim, clock, agent } = await startScenario("smoke-feed");
    const crashing = crashableClock(clock);
    const handlers: HandlerRegistry = {
      "message.received": async () => {
        crashing.crash();
        return { outcome: "handled" };
      },
    };

    const crashed = runAgent({ ...agent, clock: crashing.clock, handlers }, () => false);
    await expect(crashed).rejects.toThrow("simulated crash");
    const db = freshDb(worldDbPath(agent.config));
    const [leftBehind] = pendingEvents(db);
    if (leftBehind === undefined) throw new Error("expected an event stored but not processed");

    const run = await runScenario(sim, agent);

    const check = eventsProcessedExactlyOnce(observe(sim, db, run));
    expect(check.pass, check.detail).toBe(true);
    const row = db.select().from(events).where(eq(events.id, leftBehind.id)).get();
    expect(row?.outcome).toBe("handled"); // the restart ran the agent's handler, not the crashing one
  });

  it("records an unknown event type as unrecognised, traces it, and keeps processing", async () => {
    const { sim, agent } = await startScenario("smoke-feed");

    const run = await runScenario(sim, agent);

    const db = freshDb(run.dbPath);
    const stored = db.select().from(events).orderBy(events.cursor).all();
    const unknownIndex = stored.findIndex((event) => event.type === "tenant.moved_out");
    const unknown = stored[unknownIndex];
    if (unknown === undefined) throw new Error("smoke-feed should contain tenant.moved_out");
    expect(unknown.outcome).toBe("unrecognised");
    const discovered = tracesFor(db, unknown.id).find((t) => t.step === "event.discovered");
    expect(discovered?.data).toMatchObject({ type: "tenant.moved_out" });
    const later = stored.slice(unknownIndex + 1);
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((event) => event.processedAt !== null)).toBe(true);
  });
});

function hasGap(cursors: number[]): boolean {
  return cursors.some((cursor, index) => index > 0 && cursor - (cursors[index - 1] ?? 0) > 1);
}
