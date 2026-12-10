// Opens the agent's SQLite database and brings its schema up to date before anyone uses it,
// so the agent, the scripts and the tests always see the same tables. WAL lets the trace
// viewer read while the agent writes; foreign keys are off in SQLite unless asked for.
// Readers that must not change anything (the trace CLI) open it read-only, without migrating.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { RunResult } from "better-sqlite3";
import Database from "better-sqlite3";
import { type BetterSQLite3Database, drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import * as schema from "./schema";

const MIGRATIONS_DIR = fileURLToPath(new URL("./migrations", import.meta.url));

export type Db = BetterSQLite3Database<typeof schema>;
/** The database or an open transaction on it, so helpers can run inside either. */
export type Queryable = BaseSQLiteDatabase<"sync", RunResult, typeof schema>;

export function openDb(path: string): { db: Db; close: () => void } {
  mkdirSync(dirname(path), { recursive: true }); // a no-op for ":memory:" (dirname is ".")
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db, close: () => sqlite.close() };
}

/** An existing database, read-only and as it is on disk: no migrations, no file created. */
export function openDbReadOnly(path: string): { db: Db; close: () => void } {
  const sqlite = new Database(path, { readonly: true, fileMustExist: true });
  const db = drizzle(sqlite, { schema });
  return { db, close: () => sqlite.close() };
}
