// `bun run scenario <name> [--speed N]`: plays one scenario against the real agent, checks its
// `expect` block and exits non-zero on any failure. The clock is virtual by default (a run takes
// about a second and repeats exactly); `--speed N` runs in real time to watch it live. The env
// is ignored, the db goes to a temp folder and the output says how to trace it. A composition
// root that wires sim + agent, so it lives here: src/sim never imports agent code.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { AGENT_HANDLERS } from "../agent/handlers";
import { openDb } from "../db/client";
import { describeError } from "../lib/describe-error";
import { positiveNumber } from "../lib/positive-number";
import { createLogger } from "../logger";
import { RECENT_COUNT, traceCommand } from "../trace/args";
import { type AssertionResult, checkExpectations } from "./assertions";
import { type Clock, realClock, virtualClock } from "./clock";
import { observe, type RunningSim, runScenario, scenarioConfig, startSim } from "./harness";
import { loadRunnerScenario, type ScenarioExpect } from "./scenario-file";

const NAME_COLUMN_WIDTH = 30;
const RUNNER_LOG_LEVEL = "warn";

type RunnerOptions = { name: string; clock: Clock; speed: number };

async function main(): Promise<void> {
  const options = readOptions();
  const scenario = await loadRunnerScenario(options.name);
  if (scenario.expect === undefined) {
    throw new Error(`Scenario ${scenario.name} has no expect block, so there is nothing to check`);
  }
  const sim = await startSim(scenario, options.clock, options.speed);
  try {
    const results = await runAndCheck(sim, scenario.expect, options.clock);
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
  clock: Clock,
): Promise<AssertionResult[]> {
  const dataDir = mkdtempSync(join(tmpdir(), `dwelly-${sim.scenario.name}-`));
  const config = scenarioConfig(sim, dataDir);
  const logger = createLogger(RUNNER_LOG_LEVEL);
  const run = await runScenario(sim, { config, clock, logger, handlers: AGENT_HANDLERS });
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
    options: { speed: { type: "string" } },
  });
  const name = positionals[0];
  if (name === undefined) {
    throw new Error("Usage: bun run scenario <name> [--speed N]");
  }
  if (values.speed === undefined) {
    return { name, clock: virtualClock(), speed: 1 };
  }
  return { name, clock: realClock(), speed: positiveNumber("--speed", values.speed) };
}

main().catch((error: unknown) => {
  console.error(describeError(error));
  process.exitCode = 1;
});
