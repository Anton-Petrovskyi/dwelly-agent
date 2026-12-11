// `bun run scenario <name> [--speed N] [--llm real]`: plays one scenario against the real agent,
// checks its `expect` block and exits non-zero on any failure. The clock is virtual by default
// (a run takes about a second and repeats exactly); `--speed N` runs in real time to watch it.
// Messages are understood from the scenario's fixtures and replies written from plain templates,
// unless `--llm real` asks for Gemini for both. The env is read only for the LLM settings: with
// LLM_CASCADE=true the fixtures go through the cascade too. The db goes to a temp folder and the
// output says how to trace it.
// A composition root that wires sim + agent, so it lives here: src/sim never imports agent code.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { Logger } from "pino";
import { type AgentServices, agentHandlers } from "../agent/handlers";
import { llmServices } from "../agent/llm-services";
import { agentTurnWork } from "../agent/turn-work";
import { type Config, loadLlmConfig } from "../config/env";
import { openDb } from "../db/client";
import { describeError } from "../lib/describe-error";
import { positiveNumber } from "../lib/positive-number";
import { createLogger } from "../logger";
import { RECENT_COUNT, traceCommand } from "../trace/args";
import { createWorldClient } from "../world/client";
import { type AssertionResult, checkExpectations } from "./assertions";
import { type Clock, realClock, virtualClock } from "./clock";
import { observe, type RunningSim, runScenario, scenarioConfig, startSim } from "./harness";
import { offlineServices } from "./offline-services";
import { loadRunnerScenario, type RunnerScenario, type ScenarioExpect } from "./scenario-file";

const NAME_COLUMN_WIDTH = 30;
const RUNNER_LOG_LEVEL = "warn";

const LLM_MODES = ["fixture", "real"] as const;
type LlmMode = (typeof LLM_MODES)[number];
/** `speed` undefined: the scenario's own speed. */
type RunnerOptions = { name: string; clock: Clock; speed?: number; llm: LlmMode };
type ServiceOptions = {
  llm: LlmMode;
  scenario: RunnerScenario;
  config: Config;
  logger: Logger;
  /** The run's clock, for the offline directory's re-reads. */
  now: () => number;
};

async function main(): Promise<void> {
  const options = readOptions();
  const scenario = await loadRunnerScenario(options.name);
  if (scenario.expect === undefined) {
    throw new Error(`Scenario ${scenario.name} has no expect block, so there is nothing to check`);
  }
  const sim = await startSim(scenario, options.clock, options.speed);
  try {
    const results = await runAndCheck(sim, scenario.expect, options);
    const passed = results.filter((check) => check.pass).length;
    const allPassed = passed === results.length;
    console.log(`\nResult: ${allPassed ? "PASS" : "FAIL"} (${passed}/${results.length} checks)`);
    process.exitCode = allPassed ? 0 : 1;
  } finally {
    await sim.close();
  }
}

async function runAndCheck(
  sim: RunningSim,
  expect: ScenarioExpect,
  options: RunnerOptions,
): Promise<AssertionResult[]> {
  const { clock } = options;
  const dataDir = mkdtempSync(join(tmpdir(), `dwelly-${sim.scenario.name}-`));
  const config = { ...scenarioConfig(sim, dataDir), llm: loadLlmConfig() };
  const logger = createLogger(RUNNER_LOG_LEVEL);
  const serviceOptions = { llm: options.llm, scenario: sim.scenario, config, logger };
  const services = await servicesFor({ ...serviceOptions, now: clock.now });
  const behaviour = { handlers: agentHandlers(services), turnWork: agentTurnWork(services) };
  const run = await runScenario(sim, { config, clock, logger, ...behaviour });
  const { db, close } = openDb(run.dbPath);
  try {
    const results = checkExpectations(expect, observe(sim, db, run));
    printTable(sim.scenario.name, results);
    printTraceHint(run.dbPath, sim.world.eventsAfter(undefined, 1).events[0]?.id);
    return results;
  } finally {
    close();
  }
}

/** Fixtures by default; `real` reads the archive and directory from the sim, as the agent does. */
async function servicesFor(options: ServiceOptions): Promise<AgentServices> {
  const { llm, scenario, config, logger } = options;
  if (llm === "fixture") {
    return offlineServices(scenario, { config, logger, now: options.now });
  }
  const client = createWorldClient({ baseUrl: config.worldUrl, token: config.worldToken });
  // Real time, not the scenario clock: LLM latency is wall-clock time.
  const now = () => Date.now();
  return llmServices({ llm: config.llm, client, logger, now });
}

function printTable(name: string, results: AssertionResult[]): void {
  console.log(`\nScenario ${name}`);
  for (const check of results) {
    const mark = check.pass ? "PASS" : "FAIL";
    console.log(`  ${mark}  ${check.name.padEnd(NAME_COLUMN_WIDTH)} ${check.detail}`);
  }
}

function printTraceHint(dbPath: string, exampleId: string | undefined): void {
  console.log(`\nDatabase: ${dbPath}`);
  console.log(`Trace it: ${traceCommand(dbPath, exampleId ?? "<eventId|caseId>")}`);
  console.log(`          (leave out the id to see the last ${RECENT_COUNT} steps)`);
}

function readOptions(): RunnerOptions {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { speed: { type: "string" }, llm: { type: "string", default: "fixture" } },
  });
  const name = positionals[0];
  if (name === undefined) {
    throw new Error("Usage: bun run scenario <name> [--speed N] [--llm real]");
  }
  const llm = llmMode(values.llm);
  if (values.speed === undefined) {
    return { name, clock: virtualClock(), llm };
  }
  return { name, clock: realClock(), speed: positiveNumber("--speed", values.speed), llm };
}

function llmMode(raw: string): LlmMode {
  const mode = LLM_MODES.find((candidate) => candidate === raw);
  if (mode === undefined) {
    throw new Error(`--llm must be one of ${LLM_MODES.join(", ")}, got "${raw}"`);
  }
  return mode;
}

main().catch((error: unknown) => {
  console.error(describeError(error));
  process.exitCode = 1;
});
