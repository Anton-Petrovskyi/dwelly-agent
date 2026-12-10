// `bun run db:migrate`: brings the current world's database up to date without starting
// the agent. openDb already migrates on open, so this only opens and closes it.

import { loadConfig } from "../config/env";
import { createLogger } from "../logger";
import { openDb } from "./client";
import { worldDbPath } from "./world-db-path";

const config = loadConfig();
const logger = createLogger(config.logLevel);
const path = worldDbPath(config);

const { close } = openDb(path);
close();
logger.info({ path }, "database migrated");
