// One read of the world's event feed, from our stored cursor. A failed read is a normal,
// typed Result (the loop backs off and tries again), never an exception: the network, a 5xx
// or a bad token must not stop the agent, and reads are never rate-limited by the world.
// The one exception: a `next_cursor` below ours means the world was reset. Carrying on would
// skip or drop the new world's events, so the poller traces it and throws, storing nothing.

import type { Logger } from "pino";
import { z } from "zod";
import { markCaughtUp, readCursor } from "../db/agent-state";
import type { Db } from "../db/client";
import { describeError } from "../lib/describe-error";
import { recordTrace } from "../trace/store";
import { WORLD_CALL_TIMEOUT_MS, type WorldClient } from "../world/client";
import { type Batch, storeBatch } from "./event-store";

const PAGE_SIZE = 100;

// Events stay `unknown` here: each envelope is validated on its own, so one bad event
// cannot reject the whole page.
const pageSchema = z.object({
  events: z.array(z.unknown()),
  next_cursor: z.number().int(),
});

export type PollFailure =
  | { reason: "no_response"; message: string }
  | { reason: "http_error"; status: number; body: unknown }
  | { reason: "bad_body"; message: string };

export type PollResult =
  | { ok: true; stored: number; duplicate: number; invalid: number; cursorMoved: boolean }
  | { ok: false; failure: PollFailure };

const NOTHING_NEW = { ok: true, stored: 0, duplicate: 0, invalid: 0, cursorMoved: false } as const;

type PollDeps = { db: Db; client: WorldClient; now: () => number; logger: Logger };

export async function pollOnce({ db, client, now, logger }: PollDeps): Promise<PollResult> {
  const after = readCursor(db);
  const fetched = await fetchPage(client, after);
  if (!fetched.ok) {
    return fetched;
  }
  const { page } = fetched;
  if (after !== undefined && page.nextCursor < after) {
    stopOnWorldReset(db, { storedCursor: after, nextCursor: page.nextCursor }, now());
  }
  if (page.events.length === 0 && page.nextCursor === after) {
    markCaughtUp(db, now()); // the backlog is read: sim-time estimates start from here
    return NOTHING_NEW;
  }
  const summary = storeBatch(db, page, now());
  logger.debug({ after, nextCursor: page.nextCursor, ...summary }, "polled events");
  return { ok: true, ...summary, cursorMoved: page.nextCursor !== after };
}

type CursorPair = { storedCursor: number; nextCursor: number };

function stopOnWorldReset(db: Db, cursors: CursorPair, nowMs: number): never {
  recordTrace(db, { step: "poll.world_reset", data: cursors }, nowMs);
  throw new Error(worldResetMessage(cursors));
}

function worldResetMessage({ storedCursor, nextCursor }: CursorPair): string {
  return [
    `The world's feed went back: it answered next_cursor ${nextCursor}, but we already read up to ${storedCursor}.`,
    "The world was reset (for example, the local sim restarted with the same URL and token),",
    "so this database belongs to an earlier run. Stopping instead of skipping its events.",
    "Run `bun run db:reset` to start this world's database afresh, or use a new WORLD_TOKEN.",
  ].join("\n");
}

type FetchResult = { ok: true; page: Batch } | { ok: false; failure: PollFailure };

async function fetchPage(client: WorldClient, after: number | undefined): Promise<FetchResult> {
  try {
    const { data, error, response } = await client.GET("/events", {
      // openapi-fetch drops `after: undefined`, so the first poll reads from the start.
      params: { query: { after, limit: PAGE_SIZE } },
      signal: AbortSignal.timeout(WORLD_CALL_TIMEOUT_MS),
    });
    if (!response.ok) {
      return { ok: false, failure: { reason: "http_error", status: response.status, body: error } };
    }
    return parsePage(data);
  } catch (error) {
    return { ok: false, failure: { reason: "no_response", message: describeError(error) } };
  }
}

function parsePage(data: unknown): FetchResult {
  const parsed = pageSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, failure: { reason: "bad_body", message: z.prettifyError(parsed.error) } };
  }
  return { ok: true, page: { events: parsed.data.events, nextCursor: parsed.data.next_cursor } };
}
