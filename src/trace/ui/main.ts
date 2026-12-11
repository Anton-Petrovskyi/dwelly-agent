// `bun run ui [--db <path>] [--port 4020]`: serves the trace pages for one database.
// It opens the file read-only (like `bun run trace`), so it is safe beside a running agent, and
// listens on loopback only: traces hold tenants' messages, so they never leave this machine.

import { existsSync } from "node:fs";
import { basename } from "node:path";
import { serve } from "@hono/node-server";
import { loadConfig } from "../../config/env";
import { openDbReadOnly } from "../../db/client";
import { worldDbPath } from "../../db/world-db-path";
import { createUiApp } from "./app";
import { readUiArgs } from "./args";

const LOOPBACK = "127.0.0.1";

const { db: dbOption, port } = readUiArgs(process.argv.slice(2));
const dbPath = dbOption ?? worldDbPath(loadConfig());
if (!existsSync(dbPath)) {
  throw new Error(`No database at ${dbPath}`);
}

const { db } = openDbReadOnly(dbPath);
const worldKey = basename(dbPath, ".db").replace(/^world-/, "");
serve({ fetch: createUiApp({ db, worldKey }).fetch, port, hostname: LOOPBACK }, () => {
  console.log(`Trace UI for ${dbPath}: http://${LOOPBACK}:${port}`);
});
