import { writeFileSync } from "node:fs";
import { describe, expect, it, onTestFinished } from "vitest";
import { deadPid, fakeClock, silentLogger, tempDbPath } from "../testing/fakes";
import { recentTraces } from "../trace/store";
import { openAgentDb } from "./runtime";

const deps = { logger: silentLogger, now: fakeClock().now };

describe("openAgentDb", () => {
  it("refuses a second agent on the same database until the first one closes", () => {
    const path = tempDbPath();
    const first = openAgentDb(path, deps);

    expect(() => openAgentDb(path, deps)).toThrow(/Another agent .* is already running/);
    first.close();
    openAgentDb(path, deps).close();
  });

  it("traces taking over the lock of an agent that died", () => {
    const path = tempDbPath();
    const stalePid = deadPid();
    writeFileSync(`${path}.lock`, String(stalePid));

    const { db, close } = openAgentDb(path, deps);
    onTestFinished(close);

    const [taken] = recentTraces(db, 1);
    expect(taken?.step).toBe("agent.lock_taken_over");
    expect(taken?.data).toEqual({ stalePid, lockPath: `${path}.lock` });
  });
});
