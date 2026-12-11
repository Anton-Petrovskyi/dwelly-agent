// Runs the real agent loop against an in-process sim, so `bun run scenario` and the end-to-end
// tests exercise exactly what the live agent runs: real HTTP, a real SQLite file under the same
// single-agent lock, built by the same src/agent/runtime.ts. Only the clock is injected, and
// the sim and the agent share it. A composition root, like src/agent/main.ts.

import { type ServerType, serve } from "@hono/node-server";
import type { Logger } from "pino";
import type { HandlerRegistry } from "../agent/handlers";
import { runLoop } from "../agent/loop";
import { createAgentRuntime, openAgentDb } from "../agent/runtime";
import type { TurnWork } from "../agent/turn-work";
import { type Config, loadConfig } from "../config/env";
import type { Db } from "../db/client";
import { worldDbPath } from "../db/world-db-path";
import { createSimApp } from "../sim/app";
import { SimWorld } from "../sim/world";
import type { Observation } from "./assertions";
import type { Clock } from "./clock";
import type { RunnerScenario } from "./scenario-file";
import { type PauseHook, type RestHook, settleWatch } from "./settle";

const HOST = "127.0.0.1";
const SIM_TOKEN = "scenario-token";
const POLL_INTERVAL_MS = 250;

export type RunningSim = {
  scenario: RunnerScenario;
  world: SimWorld;
  url: string;
  speed: number;
  close: () => Promise<void>;
};

/**
 * Serves the scenario's world on a free localhost port. `speed` is sim-ms per clock-ms: the
 * scenario's own (1 when it names none) unless the caller overrides it.
 */
export function startSim(
  scenario: RunnerScenario,
  clock: Clock,
  speed = scenario.speed ?? 1,
): Promise<RunningSim> {
  const world = new SimWorld({ scenario, now: clock.now, speed });
  const app = createSimApp(world, { token: SIM_TOKEN });
  return new Promise((resolve) => {
    const server = serve({ fetch: app.fetch, port: 0, hostname: HOST }, (info) => {
      const url = `http://${HOST}:${info.port}`;
      resolve({ scenario, world, url, speed, close: () => closeServer(server) });
    });
  });
}

/** The agent's config for a run against `sim`, with its database under `dataDir`. */
export function scenarioConfig(
  sim: RunningSim,
  dataDir: string,
  overrides: Record<string, string> = {},
): Config {
  return loadConfig({
    WORLD_URL: sim.url,
    WORLD_TOKEN: SIM_TOKEN,
    DATA_DIR: dataDir,
    POLL_INTERVAL_MS: String(POLL_INTERVAL_MS),
    ...overrides,
  });
}

export type AgentRunOptions = {
  config: Config;
  clock: Clock;
  logger: Logger;
  /** `agentHandlers(...)` for a real run; tests may pass their own. */
  handlers: HandlerRegistry;
  /** `agentTurnWork(...)`: due timers and orders to raise. */
  turnWork: TurnWork;
};

/**
 * Wires the agent the way `bun run agent` does and runs its loop on this world's db file
 * until `onPause` says stop; `restFor` may lengthen a rest. Resolves with the db path; rejects
 * if the loop itself crashes.
 */
export async function runAgent(
  options: AgentRunOptions,
  onPause: PauseHook,
  restFor?: RestHook,
): Promise<string> {
  const { config, clock, logger, handlers, turnWork } = options;
  const dbPath = worldDbPath(config);
  const { db, close } = openAgentDb(dbPath, { logger, now: clock.now });
  try {
    const runtime = createAgentRuntime({ config, db, now: clock.now, logger });
    const stop = new AbortController();
    const sleep = async (ms: number, signal: AbortSignal) => {
      const agent = { db, outbox: runtime.outbox };
      if (onPause(agent)) {
        stop.abort();
        return;
      }
      await clock.sleep(restFor?.(agent, ms) ?? ms, signal);
    };
    await runLoop({ ...runtime, handlers, turnWork, sleep }, stop.signal);
  } finally {
    close();
  }
  return dbPath;
}

export type ScenarioRun = { dbPath: string; settled: boolean };

/** Runs the agent until the scenario has played out and nothing is left to do. */
export async function runScenario(sim: RunningSim, options: AgentRunOptions): Promise<ScenarioRun> {
  const watch = settleWatch(sim, options.clock);
  const dbPath = await runAgent(options, watch.onPause, watch.restFor);
  return { dbPath, settled: !watch.timedOut() };
}

/** What the assertions look at: our database (open on `run.dbPath`) and what the sim saw. */
export function observe(sim: RunningSim, db: Db, run: ScenarioRun): Observation {
  const released = sim.world.eventsAfter(undefined, Number.MAX_SAFE_INTEGER).events;
  const { mutations, sent_messages, cases, work_orders } = sim.world.snapshot();
  return {
    db,
    settled: run.settled,
    simEvents: released,
    simMutations: mutations,
    simMessages: sent_messages,
    simCases: cases,
    simWorkOrders: work_orders,
  };
}

function closeServer(server: ServerType): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
