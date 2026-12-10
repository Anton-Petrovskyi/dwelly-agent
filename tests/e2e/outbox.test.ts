import { describe, expect, it } from "vitest";
import { isSessionEnded } from "../../src/db/agent-state";
import type { Db } from "../../src/db/client";
import { events, outbox, traces } from "../../src/db/schema";
import { runScenario } from "../../src/scenario/harness";
import type { RunnerScenario } from "../../src/scenario/scenario-file";
import { seedKey } from "../../src/scenario/settle";
import { freshDb } from "../../src/testing/fakes";
import { startScenario } from "./setup";

/** The fields of an outbox trace these tests read (test-only cast: the outbox writes them). */
type OutboxTraceData = {
  outboxId: string;
  result?: { status?: number };
  outcome?: { status: string; retryInMs?: number };
};

/** Every outbox attempt and result, oldest first, with the time it was traced. */
function outboxTrail(db: Db) {
  const rows = db.select().from(traces).orderBy(traces.id).all();
  return rows
    .filter((row) => row.step === "outbox.attempt" || row.step === "outbox.result")
    .map((row) => {
      const data = row.data as OutboxTraceData;
      const at = Date.parse(row.createdAt);
      return {
        step: row.step,
        at,
        outboxId: data.outboxId,
        status: data.result?.status,
        outcome: data.outcome,
      };
    });
}

/** Outbox statuses of the seeds whose `at_ms` passes `include`, by idempotency key. */
function seedStatuses(db: Db, scenario: RunnerScenario, include: (atMs: number) => boolean) {
  const keys = (scenario.seed_outbox ?? []).flatMap((seed, index) =>
    include(seed.at_ms) ? [seedKey(index)] : [],
  );
  const rows = db.select().from(outbox).all();
  return keys.map((key) => rows.find((row) => row.idempotencyKey === key)?.status);
}

function faults(scenario: RunnerScenario) {
  const storm = scenario.faults?.rate_limit_storm;
  const sessionEndsAt = scenario.faults?.session_ends_at_ms;
  if (storm === undefined || sessionEndsAt === undefined) {
    throw new Error("rate-limit-storm should script a storm and a session end");
  }
  return { storm, sessionEndsAt };
}

describe("end to end: the outbox under world faults (rate-limit-storm)", () => {
  it("delivers every intent seeded during a 429 storm once, after waiting as the hint says", async () => {
    const { sim, agent } = await startScenario("rate-limit-storm");
    const { storm } = faults(sim.scenario);

    const run = await runScenario(sim, agent);

    const db = freshDb(run.dbPath);
    const duringStorm = (atMs: number) => atMs >= storm.from_ms && atMs < storm.to_ms;
    const statuses = seedStatuses(db, sim.scenario, duringStorm);
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.every((status) => status === "succeeded")).toBe(true);

    const executed = sim.world
      .snapshot()
      .mutations.filter((m) => m.status >= 200 && m.status < 300);
    const bodies = executed.map((mutation) => JSON.stringify([mutation.path, mutation.body]));
    expect(new Set(bodies).size).toBe(bodies.length); // no request carried out twice

    const trail = outboxTrail(db);
    const rateLimited = trail.find((t) => t.step === "outbox.result" && t.status === 429);
    if (rateLimited === undefined) throw new Error("expected a traced 429");
    expect(rateLimited.outcome).toMatchObject({ status: "pending", rateLimited: true });
    const retry = trail.find(
      (t) =>
        t.step === "outbox.attempt" && t.outboxId === rateLimited.outboxId && t.at > rateLimited.at,
    );
    if (retry === undefined) throw new Error("expected a traced retry");
    expect(retry.at - rateLimited.at).toBeGreaterThanOrEqual(rateLimited.outcome?.retryInMs ?? 0);
  });

  it("blocks intents after the session ends without sending them, and keeps reading the feed", async () => {
    const { sim, agent } = await startScenario("rate-limit-storm");
    const { sessionEndsAt } = faults(sim.scenario);

    const run = await runScenario(sim, agent);

    const db = freshDb(run.dbPath);
    const afterEnd = (atMs: number) => atMs >= sessionEndsAt;
    const statuses = seedStatuses(db, sim.scenario, afterEnd);
    expect(statuses.length).toBeGreaterThan(1);
    expect(statuses.every((status) => status === "blocked_session_ended")).toBe(true);
    expect(isSessionEnded(db)).toBe(true);

    const reachedSim = sim.world.snapshot().mutations.filter((m) => m.sim_ms >= sessionEndsAt);
    expect(reachedSim.map((m) => m.status)).toEqual([403]); // only the call that told us

    const lateEvents = db
      .select()
      .from(events)
      .all()
      .filter((e) => e.simMs >= sessionEndsAt);
    expect(lateEvents.length).toBeGreaterThan(0);
    expect(lateEvents.every((event) => event.outcome === "unrecognised")).toBe(true);
  });

  it("with DRY_RUN=true, skips every seeded intent and the world records no mutation", async () => {
    const { sim, agent } = await startScenario("rate-limit-storm", { DRY_RUN: "true" });

    const run = await runScenario(sim, agent);

    const db = freshDb(run.dbPath);
    const statuses = db.select({ status: outbox.status }).from(outbox).all();
    expect(statuses).toHaveLength(sim.scenario.seed_outbox?.length ?? 0);
    expect(statuses.every((row) => row.status === "skipped_dry_run")).toBe(true);
    expect(sim.world.snapshot().mutations).toEqual([]);
  });
});
