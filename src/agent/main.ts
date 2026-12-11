// `bun run agent`, the composition root: the only place the real clock, network and logger are
// chosen; runtime.ts builds the rest. It refuses to start while another agent runs on the same
// db, and stops cleanly on Ctrl-C or SIGTERM: a call already in flight may finish, the waits
// between polls are cut short, and the lock is released on the way out.

import type { Logger } from "pino";
import { loadConfig } from "../config/env";
import { isSessionEnded, readCursor } from "../db/agent-state";
import { worldDbPath, worldKey } from "../db/world-db-path";
import { describeError } from "../lib/describe-error";
import { sleepUnlessAborted } from "../lib/sleep";
import { createLogger } from "../logger";
import { agentHandlers } from "./handlers";
import { llmServices } from "./llm-services";
import { runLoop } from "./loop";
import { createAgentRuntime, openAgentDb } from "./runtime";
import { agentTurnWork } from "./turn-work";

const STOP_SIGNALS = ["SIGINT", "SIGTERM"] as const;

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  const now = () => Date.now();
  const dbPath = worldDbPath(config);
  const { db, close } = openAgentDb(dbPath, { logger, now });
  try {
    const runtime = createAgentRuntime({ config, db, now, logger });
    const services = await llmServices({
      llm: config.llm,
      client: runtime.client,
      logger,
      now,
    });
    const starting = { worldKey: worldKey(config.worldUrl, config.worldToken), dbPath };
    const state = { cursor: readCursor(db) ?? null, sessionEnded: isSessionEnded(db) };
    logger.info({ ...starting, ...state, dryRun: config.dryRun }, "agent starting");
    const behaviour = { handlers: agentHandlers(services), turnWork: agentTurnWork(services) };
    await runLoop({ ...runtime, ...behaviour, sleep: sleepUnlessAborted }, stopOnSignal(logger));
    logger.info("agent stopped");
  } finally {
    close();
  }
}

function stopOnSignal(logger: Logger): AbortSignal {
  const stop = new AbortController();
  for (const name of STOP_SIGNALS) {
    process.once(name, () => {
      logger.info({ signal: name }, "stopping after the current step");
      stop.abort();
    });
  }
  return stop.signal;
}

main().catch((error: unknown) => {
  console.error(describeError(error));
  process.exitCode = 1;
});
