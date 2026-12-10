// Shared setup for the end-to-end tests: a scenario's sim served in-process on a virtual clock,
// and the agent options for a run against it on a temporary DATA_DIR. Everything a test opens
// (server, temp folder, db handles) is closed when that test finishes.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { count, isNotNull } from "drizzle-orm";
import { onTestFinished } from "vitest";
import { AGENT_HANDLERS } from "../../src/agent/handlers";
import type { Db } from "../../src/db/client";
import { events } from "../../src/db/schema";
import { virtualClock } from "../../src/scenario/clock";
import { type AgentRunOptions, scenarioConfig, startSim } from "../../src/scenario/harness";
import { loadRunnerScenario } from "../../src/scenario/scenario-file";
import { silentLogger } from "../../src/testing/fakes";

export async function startScenario(name: string, env: Record<string, string> = {}) {
  const scenario = await loadRunnerScenario(name);
  const clock = virtualClock();
  const sim = await startSim(scenario, clock);
  onTestFinished(() => sim.close());
  const dataDir = mkdtempSync(join(tmpdir(), "dwelly-e2e-"));
  onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }));
  const agent: AgentRunOptions = {
    config: scenarioConfig(sim, dataDir, env),
    clock,
    logger: silentLogger,
    handlers: AGENT_HANDLERS,
  };
  return { sim, clock, agent };
}

export function processedCount(db: Db): number {
  const row = db.select({ total: count() }).from(events).where(isNotNull(events.processedAt)).get();
  return row?.total ?? 0;
}
