// `bun run db:reset`: deletes the current world's database (with its WAL side files) so the
// next run starts from scratch. Databases of other worlds are left alone on purpose.

import { rmSync } from "node:fs";
import { loadConfig } from "../config/env";
import { createLogger } from "../logger";
import { worldDbPath } from "./world-db-path";

const SQLITE_SIDE_FILE_SUFFIXES = ["", "-wal", "-shm"];

const config = loadConfig();
const logger = createLogger(config.logLevel);
const path = worldDbPath(config);

for (const suffix of SQLITE_SIDE_FILE_SUFFIXES) {
  rmSync(`${path}${suffix}`, { force: true });
}
logger.info({ path }, "database deleted");
