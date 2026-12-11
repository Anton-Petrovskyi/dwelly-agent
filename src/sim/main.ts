// `bun run sim [scenario] [--port 4010] [--speed N]` (default: the scenario's speed, else 1): serves the fake world on localhost so the
// agent can run end to end before we have a live token. The defaults match .env.example
// (WORLD_URL=http://localhost:4010, WORLD_TOKEN=local-sim-token), so it works with no setup.

import { parseArgs } from "node:util";
import { serve } from "@hono/node-server";
import { positiveNumber } from "../lib/positive-number";
import { createLogger } from "../logger";
import { createSimApp } from "./app";
import { loadScenario } from "./scenario-schema";
import { SimWorld } from "./world";

const DEFAULT_SCENARIO = "smoke-feed";
const DEFAULT_PORT = "4010";
const DEFAULT_SPEED = 1;
const DEFAULT_TOKEN = "local-sim-token";

const logger = createLogger("info");

async function main(): Promise<void> {
  const options = readOptions();
  const scenario = await loadScenario(options.scenarioName);
  const speed = options.speed ?? scenario.speed ?? DEFAULT_SPEED;
  const world = new SimWorld({ scenario, now: Date.now, speed });
  const app = createSimApp(world, { token: options.token });

  serve({ fetch: (request) => logged(request, app.fetch), port: options.port }, (info) => {
    logger.info(
      { scenario: scenario.name, speed },
      `Sim ready. Use WORLD_URL=http://localhost:${info.port} WORLD_TOKEN=${options.token}`,
    );
    logger.info("Restarted the sim? Run `bun run db:reset` before `bun run agent`.");
  });
}

function readOptions() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: "string", default: DEFAULT_PORT },
      speed: { type: "string" },
    },
  });
  return {
    scenarioName: positionals[0] ?? DEFAULT_SCENARIO,
    port: positiveNumber("--port", values.port),
    speed: values.speed === undefined ? undefined : positiveNumber("--speed", values.speed),
    token: process.env.SIM_TOKEN || DEFAULT_TOKEN,
  };
}

/** Logs every mutation (and reads at debug level, since the agent polls constantly). */
async function logged(
  request: Request,
  handle: (request: Request) => Response | Promise<Response>,
): Promise<Response> {
  const response = await handle(request);
  const line = {
    method: request.method,
    path: new URL(request.url).pathname,
    status: response.status,
  };
  if (request.method === "GET") {
    logger.debug(line, "read");
  } else {
    logger.info(line, "mutation");
  }
  return response;
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "sim failed to start");
  process.exitCode = 1;
});
