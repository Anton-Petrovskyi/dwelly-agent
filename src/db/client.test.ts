import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { describe, expect, it, onTestFinished } from "vitest";
import { tempDbPath } from "../testing/fakes";
import { openDb, openDbReadOnly } from "./client";
import { agentState, workOrders } from "./schema";

const EXPECTED_TABLES = [
  "agent_state",
  "cases",
  "conversations",
  "events",
  "outbox",
  "traces",
  "work_orders",
];

describe("openDb", () => {
  it("applies the migrations to an in-memory database so every table exists", () => {
    const { db, close } = openDb(":memory:");

    const rows = db.all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table'`);
    close();

    const tableNames = rows.map((row) => row.name);
    expect(tableNames).toEqual(expect.arrayContaining(EXPECTED_TABLES));
  });

  it("enforces foreign keys, so a work order cannot point at a missing case", () => {
    const { db, close } = openDb(":memory:");
    const now = new Date().toISOString();

    const insertOrphanWorkOrder = () =>
      db
        .insert(workOrders)
        .values({
          id: "wo-1",
          caseId: "no-such-case",
          contractorId: "contractor-1",
          status: "pending",
          createdAt: now,
          updatedAt: now,
        })
        .run();

    expect(insertOrphanWorkOrder).toThrow("FOREIGN KEY constraint failed");
    close();
  });
});

describe("openDbReadOnly", () => {
  it("reads an existing database and refuses to write to it", () => {
    const path = tempDbPath();
    openDb(path).close();
    const { db, close } = openDbReadOnly(path);
    onTestFinished(close);

    expect(db.select().from(agentState).all()).toEqual([]);
    expect(() => db.insert(agentState).values({ key: "k", value: "v" }).run()).toThrow(/readonly/);
  });

  it("runs no migrations, so an empty file stays empty", () => {
    const path = tempDbPath();
    writeFileSync(path, "");
    const { db, close } = openDbReadOnly(path);
    onTestFinished(close);

    const tables = db.all<{ name: string }>(
      sql`SELECT name FROM sqlite_master WHERE type = 'table'`,
    );
    expect(tables).toEqual([]);
  });

  it("fails on a missing file instead of creating one", () => {
    expect(() => openDbReadOnly(join(tmpdir(), "dwelly-no-such-dir", "world.db"))).toThrow();
  });
});
