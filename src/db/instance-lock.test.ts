import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it, onTestFinished } from "vitest";
import { deadPid, tempDbPath } from "../testing/fakes";
import { acquireInstanceLock } from "./instance-lock";

describe("acquireInstanceLock", () => {
  it("creates <db>.lock holding our pid, and removes it on release", () => {
    const dbPath = tempDbPath();

    const lock = acquireInstanceLock(dbPath);

    expect(readFileSync(`${dbPath}.lock`, "utf8")).toBe(String(process.pid));
    expect(lock.takeover).toBeUndefined();
    lock.release();
    expect(existsSync(`${dbPath}.lock`)).toBe(false);
  });

  it("refuses to start while the process that holds the lock is alive, and says what to do", () => {
    const dbPath = tempDbPath();
    const first = acquireInstanceLock(dbPath);
    onTestFinished(first.release);

    expect(() => acquireInstanceLock(dbPath)).toThrow(
      `Another agent (pid ${process.pid}) is already running on ${dbPath}`,
    );
  });

  it("takes over a lock left by a process that died, and names that process", () => {
    const dbPath = tempDbPath();
    const stalePid = deadPid();
    writeFileSync(`${dbPath}.lock`, String(stalePid));

    const lock = acquireInstanceLock(dbPath);
    onTestFinished(lock.release);

    expect(lock.takeover).toEqual({ stalePid });
    expect(readFileSync(`${dbPath}.lock`, "utf8")).toBe(String(process.pid));
  });
});
