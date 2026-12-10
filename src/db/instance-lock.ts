// One agent per database. Two agents on one db break exactly-once processing and could send
// the same POST /cases twice, and that takes only a forgotten second terminal or a rerun
// straight after Ctrl-C. So `<db>.lock` is created exclusively and holds the owner's pid; a lock
// whose owner has died is taken over (the caller traces that), a live owner stops us.

import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";

const LOCK_SUFFIX = ".lock";

export type InstanceLock = {
  /** The lock file: `<db>.lock`. */
  path: string;
  /** Set when we replaced a lock left by a process that is no longer running. */
  takeover?: { stalePid: number | undefined };
  release: () => void;
};

export function acquireInstanceLock(dbPath: string): InstanceLock {
  const path = `${dbPath}${LOCK_SUFFIX}`;
  mkdirSync(dirname(path), { recursive: true });
  if (tryCreate(path)) {
    return { path, release: () => releaseOwn(path) };
  }
  const owner = readOwner(path);
  if (owner !== undefined && isAlive(owner)) {
    throw new Error(alreadyRunning(dbPath, path, owner));
  }
  rmSync(path, { force: true });
  if (!tryCreate(path)) {
    throw new Error(alreadyRunning(dbPath, path, readOwner(path))); // another agent won the race
  }
  return { path, takeover: { stalePid: owner }, release: () => releaseOwn(path) };
}

/** Creates the lock file only if none exists; false when one already does. */
function tryCreate(path: string): boolean {
  try {
    const fd = openSync(path, "wx");
    writeSync(fd, String(process.pid));
    closeSync(fd);
    return true;
  } catch (error) {
    if (isErrorCode(error, "EEXIST")) {
      return false;
    }
    throw error;
  }
}

/** Removes the lock only while it is still ours. */
function releaseOwn(path: string): void {
  if (readOwner(path) === process.pid) {
    rmSync(path, { force: true });
  }
}

function readOwner(path: string): number | undefined {
  try {
    const pid = Number.parseInt(readFileSync(path, "utf8"), 10);
    return Number.isInteger(pid) ? pid : undefined;
  } catch {
    return undefined;
  }
}

/** Signal 0 checks that a process exists without touching it; EPERM means it exists. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return isErrorCode(error, "EPERM");
  }
}

function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

function alreadyRunning(dbPath: string, lockPath: string, pid: number | undefined): string {
  return [
    `Another agent (pid ${pid ?? "?"}) is already running on ${dbPath}.`,
    "Stop it first. If no agent is running (the pid now belongs to something else),",
    `delete ${lockPath} and start again.`,
  ].join(" ");
}
