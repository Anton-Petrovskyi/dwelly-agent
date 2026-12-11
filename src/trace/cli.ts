// `bun run trace [eventId|caseId] [--surprises] [--json] [--db <path>]`: prints why the agent did
// what it did. With an id: that event's or case's timeline. Without: the last 50 steps of the
// run. With --surprises: what the model has cost so far, then everything that went other than
// we assumed, grouped and counted.
// It reads the current world's database (from the env config), or the file `--db` names
// (such as a scenario run's temporary db). It opens it read-only and never migrates it.

import { existsSync } from "node:fs";
import { loadConfig } from "../config/env";
import type { Db } from "../db/client";
import { openDbReadOnly } from "../db/client";
import { worldDbPath } from "../db/world-db-path";
import { RECENT_COUNT, readTraceArgs } from "./args";
import { formatTimeline } from "./format";
import { formatUsd, modelSpendUsd } from "./spend";
import { recentTraces, tracesFor } from "./store";
import { collectSurprises } from "./surprises";
import { formatSurprises } from "./surprises-format";

const args = readTraceArgs(process.argv.slice(2));
const dbPath = args.db ?? worldDbPath(loadConfig());
if (!existsSync(dbPath)) {
  throw new Error(`No database at ${dbPath}`);
}

const { db, close } = openDbReadOnly(dbPath);
try {
  console.log(args.surprises ? surprisesReport(db) : timelineReport(db));
} finally {
  close();
}

function surprisesReport(db: Db): string {
  const found = collectSurprises(db);
  if (args.json) {
    return JSON.stringify(found, null, 2);
  }
  const spend = `Model spend: ${formatUsd(modelSpendUsd(db))}`;
  return `${dbPath}\n${spend}\n\n${formatSurprises(found)}`;
}

function timelineReport(db: Db): string {
  const rows = args.id === undefined ? recentTraces(db, RECENT_COUNT) : tracesFor(db, args.id);
  return args.json ? JSON.stringify(rows, null, 2) : formatTimeline(rows);
}
