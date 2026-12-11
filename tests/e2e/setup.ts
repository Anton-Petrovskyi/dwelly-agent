// Shared setup for the end-to-end tests: a scenario's sim served in-process on a virtual clock,
// and the agent options for a run against it on a temporary DATA_DIR, understanding messages from
// the scenario's fixtures, drafting from templates and reading the sim's directory, so no test calls an LLM. Everything a test opens
// (server, temp folder, db handles) is closed when that test finishes.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { count, isNotNull } from "drizzle-orm";
import { onTestFinished } from "vitest";
import { agentHandlers } from "../../src/agent/handlers";
import { agentTurnWork } from "../../src/agent/turn-work";
import type { Db } from "../../src/db/client";
import { events } from "../../src/db/schema";
import { virtualClock } from "../../src/scenario/clock";
import { type AgentRunOptions, scenarioConfig, startSim } from "../../src/scenario/harness";
import { offlineServices } from "../../src/scenario/offline-services";
import { loadRunnerScenario } from "../../src/scenario/scenario-file";
import { silentLogger } from "../../src/testing/fakes";

/**
 * A scenario run plays out every wait in 250 ms loop turns, so a run whose last step is a
 * reply to us (a tenant answering the "a person is looking" notice) needs more than vitest's 5 s.
 */
export const SCENARIO_TIMEOUT_MS = 20_000;

export async function startScenario(name: string, env: Record<string, string> = {}) {
  const scenario = await loadRunnerScenario(name);
  const clock = virtualClock();
  const sim = await startSim(scenario, clock);
  onTestFinished(() => sim.close());
  const dataDir = mkdtempSync(join(tmpdir(), "dwelly-e2e-"));
  onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }));
  const config = scenarioConfig(sim, dataDir, env);
  const services = await offlineServices(scenario, {
    config,
    logger: silentLogger,
    now: clock.now,
  });
  const agent: AgentRunOptions = {
    config,
    clock,
    logger: silentLogger,
    handlers: agentHandlers(services),
    turnWork: agentTurnWork(services),
  };
  return { sim, clock, agent };
}

export function processedCount(db: Db): number {
  const row = db.select({ total: count() }).from(events).where(isNotNull(events.processedAt)).get();
  return row?.total ?? 0;
}
