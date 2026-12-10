// `bun run trace [eventId|caseId] [--json] [--db <path>]`: prints why the agent did what it did.
// With an id: that event's or case's timeline. Without: the last 50 steps of the run.
// It reads the current world's database (from the env config), or the file `--db` names
// (such as a scenario run's temporary db). It opens it read-only and never migrates it.

import { existsSync } from "node:fs";
import { loadConfig } from "../config/env";
import { openDbReadOnly } from "../db/client";
import { worldDbPath } from "../db/world-db-path";
import { RECENT_COUNT, readTraceArgs } from "./args";
import { formatTimeline } from "./format";
import { recentTraces, tracesFor } from "./store";

const { id, json, db: dbOption } = readTraceArgs(process.argv.slice(2));
const dbPath = dbOption ?? worldDbPath(loadConfig());
if (!existsSync(dbPath)) {
  throw new Error(`No database at ${dbPath}`);
}

const { db, close } = openDbReadOnly(dbPath);
try {
  const rows = id === undefined ? recentTraces(db, RECENT_COUNT) : tracesFor(db, id);
  console.log(json ? JSON.stringify(rows, null, 2) : formatTimeline(rows));
} finally {
  close();
}
