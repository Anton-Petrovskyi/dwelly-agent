// Test doubles shared by the runtime's unit tests: a world client whose `fetch` answers from
// code (so the real openapi-fetch path runs without a network), a fake event feed with
// gapped cursors, a hand-driven clock, a silent logger, a db closed after each test and an
// outbox wired to all of them.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { onTestFinished } from "vitest";
import type { Directory } from "../agent/directory";
import { loadConfig } from "../config/env";
import type { Contractor } from "../core/contractor-choice";
import { type Db, openDb } from "../db/client";
import { cases, outbox as outboxTable } from "../db/schema";
import { createWorldClient } from "../world/client";
import { createLimiter } from "../world/limiter";
import { createOutbox } from "../world/outbox";
import type { OutboxIntent } from "../world/outbox-types";

const TEST_WORLD_URL = "http://world.test";
const TEST_TOKEN = "test-token";
const PAGE_LIMIT_DEFAULT = 100;

export type Answer = (request: Request) => Response | Promise<Response>;

/**
 * A world client whose every request goes to `answer`; `requests` records them in order.
 * `fetch` is the same double, for code that builds its own client from `testConfig()`.
 */
export function fakeWorld(answer: Answer) {
  const requests: Request[] = [];
  const fetch = async (request: Request) => {
    requests.push(request.clone());
    return answer(request);
  };
  const client = createWorldClient({ baseUrl: TEST_WORLD_URL, token: TEST_TOKEN, fetch });
  return { client, fetch, requests };
}

/** Serves GET /events like the spec: events after `after`, up to `limit`, next_cursor echoes. */
export function answerFromFeed(feed: readonly { cursor: number }[]): Answer {
  return (request) => {
    const url = new URL(request.url);
    const after = Number(url.searchParams.get("after") ?? -1);
    const limit = Number(url.searchParams.get("limit") ?? PAGE_LIMIT_DEFAULT);
    const page = feed.filter((event) => event.cursor > after).slice(0, limit);
    const nextCursor = page.at(-1)?.cursor ?? Math.max(after, 0);
    return Response.json({ events: page, next_cursor: nextCursor });
  };
}

export function worldEvent(id: string, cursor: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    cursor,
    type: "message.received",
    channel: "email",
    actor: { id: "tenant-1", role: "tenant", name: "Priya Shah" },
    sim_ms: cursor * 1000,
    occurred_at: "2026-12-10T09:00:00.000Z",
    payload: { subject: "Leak", body: "Water under the sink" },
    ...overrides,
  };
}

export function fakeClock(startMs = Date.parse("2026-12-10T09:00:00.000Z")) {
  let current = startMs;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

export const silentLogger = pino({ level: "silent" });

/** No fragment hold: each message is handled as it comes (tests that are not about merging). */
export const NO_HOLD = { quietSimMs: 0, maxHoldSimMs: 0 };

/** A contractor directory that never changes: what most tests need. */
export function fixedDirectory(contractors: readonly Contractor[] = []): Directory {
  return { list: () => contractors, refresh: async () => {} };
}

export function testConfig(overrides: Record<string, string> = {}) {
  return loadConfig({ WORLD_URL: TEST_WORLD_URL, WORLD_TOKEN: TEST_TOKEN, ...overrides });
}

/** A migrated database (in memory unless a file path is given), closed when the test finishes. */
export function freshDb(path = ":memory:"): Db {
  const { db, close } = openDb(path);
  onTestFinished(close);
  return db;
}

/** A db file path in a fresh temp folder, removed when the test finishes. */
export function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "dwelly-test-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "world.db");
}

/** The pid of a process that has already exited. */
export function deadPid(): number {
  return spawnSync(process.execPath, ["-e", ""]).pid;
}

/** One scripted world reply: a response, or an error the fake `fetch` throws. */
type Reply = Response | Error;

/** Answers each request with the next reply; a request past the script fails the test. */
export function answerInOrder(replies: Reply[]): Answer {
  return () => {
    const reply = replies.shift();
    if (reply === undefined) throw new Error("unexpected call to the world");
    if (reply instanceof Error) throw reply;
    return reply;
  };
}

/**
 * `emptyDb`: leave out the seeded case, for tests that open cases themselves. `simNow`: the
 * sending turn's sim time; without it sends are traced at the newest stored event's.
 */
type FakeOutboxOptions = {
  dryRun?: boolean;
  perMinute?: number;
  emptyDb?: boolean;
  simNow?: () => number;
};

/**
 * An outbox on a fresh in-memory db whose world answers with `replies` in order (or `answer`).
 * Unless `emptyDb`, the db holds our case "case_1", already in the world as "world-case-1".
 */
export function fakeOutbox(replies: Reply[] | Answer, options: FakeOutboxOptions = {}) {
  const db = freshDb();
  const clock = fakeClock();
  if (options.emptyDb !== true) {
    seedWorldCase(db, "case_1", "world-case-1");
  }
  const world = fakeWorld(Array.isArray(replies) ? answerInOrder(replies) : replies);
  const limiter = createLimiter({ perMinute: options.perMinute ?? 100, now: clock.now });
  const outbox = createOutbox({
    db,
    client: world.client,
    limiter,
    dryRun: options.dryRun ?? false,
    now: clock.now,
    simNow: options.simNow,
    logger: silentLogger,
  });
  return { db, clock, world, outbox };
}

export const CREATE_CASE_INTENT: OutboxIntent = {
  kind: "create_case",
  idempotencyKey: "evt_1:create_case",
  request: { body: { title: "Leak under sink", urgency: "high" } },
  causedByEventId: "evt_1",
};

/** Patches our case SEEDED_CASE_ID, which the world knows as "world-case-1". */
export const PATCH_CASE_INTENT: OutboxIntent = {
  kind: "patch_case",
  idempotencyKey: "evt_2:patch_case",
  request: { body: { status: "in_progress" } },
  caseId: "case_1",
  causedByEventId: "evt_2",
};

/** The world's 201 body for CREATE_CASE_INTENT. */
export const CASE_BODY = {
  id: "world-case-1",
  title: "Leak under sink",
  description: null,
  urgency: "high",
  property_id: null,
  status: "open",
  created_at: "2026-12-10T09:00:00.000Z",
  updated_at: "2026-12-10T09:00:00.000Z",
};

/** One of our cases, open and already known to the world as `worldCaseId`. */
export function seedWorldCase(db: Db, caseId: string, worldCaseId: string | null): void {
  const at = new Date(0).toISOString();
  db.insert(cases)
    .values({
      id: caseId,
      worldCaseId,
      title: "Leak under sink",
      urgency: "medium",
      status: "open",
      stage: "selecting_contractor",
      createdAt: at,
      updatedAt: at,
    })
    .run();
}

/** Every outbox row, oldest first. */
export function outboxRows(db: Db) {
  return db.select().from(outboxTable).all();
}
