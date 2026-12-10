# Brief P1-03: agent runtime (poll loop, event store, outbox, limiter, traces)

Read `docs/briefs/_shared.md` first.

## Goal

The plumbing of the agent, with no LLM and no business decisions yet:

- consume the world's event feed **exactly once, across restarts**;
- send every world-changing request through a **crash-safe outbox**;
- record a **trace** of every step that a human can read with `bun run trace <id>`.

Another agent is building the fake world in `src/sim` and `scenarios/` at the same time. Do not touch those. Build on P1-01: `src/config/env.ts`, `src/db/*`, `src/world/client.ts`, `src/world/event-schema.ts`, `src/logger.ts`. For tests, inject a `fetch` into `createWorldClient` that returns canned `Response`s, so the real client code path is exercised without a network.

## Amendment after reviewing P1-01 (coordinator)
`src/world/event-schema.ts` currently rejects any `channel` other than `email|system` and any `occurred_at` that isn't a strict ISO datetime. Because invalid envelopes are skipped, one surprise value from the live world would make us **silently drop a real tenant message**. Be lenient with inbound data:
- Accept any string for `channel` and `occurred_at`. Keep the hard requirements on `id`, `cursor`, `type`, `sim_ms`, `actor` (object or null) and `payload` (object).
- When a channel is outside the spec's enum, still store and process the event, and trace `event.unexpected_shape` with what was unusual.
- Keep the typecheck tie to the generated `Event` type: widen the type explicitly. Update the tests for both new cases.

## Design (decided; ask in your report if something looks wrong)

### Event intake: `src/agent/event-store.ts`, `src/agent/poller.ts`

- `pollOnce` calls `GET /events?after=<cursor>&limit=100`. With no stored cursor, omit `after`.
- In **one db transaction**: insert every valid event (ignore duplicates by event id) **and** store `next_cursor`. This makes "saved but cursor not moved" or the reverse impossible.
- Never compute cursors (they are not contiguous); always store `next_cursor` from the response.
- An envelope that fails `parseEvent` → a trace `event.invalid` with the raw JSON. The batch still commits and the loop does not stop.
- A read error (network, 5xx, 401) → return a typed failure. The loop backs off (1s, 2s, 4s… cap 30s) and keeps going. Reads are never rate-limited, but the network can still fail.

### Processing: `src/agent/handlers.ts`, `src/agent/process.ts`

- `processPending` handles stored events where `processed_at IS NULL`, in cursor order. Each one goes through a handler chosen by `type`, and in the same transaction we store `processed_at` + `outcome`.
- Handler signature: `(event, ctx) => Promise<HandlerResult>`. `ctx` holds db, outbox, trace, logger, config and `now`.
- Phase 1 has **no business handlers**. Every event goes to a **discovery** handler: it traces `event.discovered` with `{ type, channel, actor role, payload keys }`, and the outcome is `unrecognised`. Phase 2+ registers real handlers in the registry without touching the loop.
- A handler that throws → outcome `failed`, a trace with the error, and the loop continues with the next event.
- Restart safety: handlers make side effects only through the outbox, and outbox keys are derived from the event id. Re-running an event whose processing crashed half way therefore can't double-send.

### Outbox: `src/world/outbox.ts` (+ `src/world/limiter.ts`)

- `enqueue(intent)`: `{ kind, idempotencyKey, request, caseId?, causedByEventId? }`. Idempotent: an existing key returns the existing row and does nothing else.
- `dispatchDue()`: sends `pending` rows whose `next_attempt_at` ≤ now, oldest first, one at a time, each through the limiter. Executors are a map `kind → (client, request) => Promise<response>`, injectable for tests. Each call has a 15s timeout.
- Before calling, set `in_flight` and `attempts+1`. **On startup, any `in_flight` row → `unknown`** (we crashed mid-call and can't know whether it happened) and is traced.
- Map each result with a **pure** `classifyOutcome(kind, result)`:
  | Result                                                                                               | Row becomes                                                                                                                                                                                                   |
  | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | 2xx                                                                                                  | `succeeded`, store the response body                                                                                                                                                                          |
  | 429                                                                                                  | `pending` again; `next_attempt_at` = now + `hintSeconds(hint)` ?? `Retry-After` ?? exponential backoff (1s→60s); also `limiter.pauseUntil(...)`. 429 means "not executed", so a retry is safe for every kind. |
  | 403                                                                                                  | `blocked_session_ended`; set `agent_state.session_ended = true`; every later row is blocked **without calling**. Reads continue.                                                                              |
  | 400 / 404                                                                                            | `failed`; trace the `error`, `details` and `hint`                                                                                                                                                             |
  | timeout / network error / 5xx on `create_case`, `create_work_order`, `send_message` (not idempotent) | `unknown`, **never retried automatically**. Later phases reconcile from the feed. Never blind-retry `POST /cases`.                                                                                            |
  | same on `patch_case`, `patch_work_order` (idempotent)                                                | `pending` with backoff, up to 5 attempts, then `failed`                                                                                                                                                       |
- `DRY_RUN=true` → `skipped_dry_run`, no call made, the full request traced.
- Every transition is traced (`outbox.enqueued`, `outbox.attempt`, `outbox.result`) with the request and the response.
- `limiter.ts`: a token bucket with an injected `now()`. Capacity = `MUTATIONS_PER_MINUTE`, refilled evenly over 60s. `tryTake()` → `{ ok: true }` or `{ ok: false, waitMs }`. `pauseUntil(ms)` is for 429s.

### Loop and entry point: `src/agent/loop.ts`, `src/agent/main.ts`

- `runLoop(deps, signal)`: on start, recover `in_flight` rows, then `processPending()` (leftovers from a crash). Then repeat until aborted: `pollOnce` → `processPending` → `dispatchDue` → sleep `POLL_INTERVAL_MS` if nothing new. Inject `sleep` and `now`.
- `main.ts`: load the config, open the db for this world (`world-db-path`), create the client and logger, and log one startup line (world key, cursor, dry run, session ended). Run the loop; stop cleanly on SIGINT/SIGTERM. Pino child loggers carry `eventId` and `caseId`.

### Traces: `src/trace/store.ts`, `src/trace/cli.ts`

- `recordTrace(db, { step, data, eventId?, caseId?, simMs? })`; `tracesFor(db, id)` matches `event_id` or `case_id`; `recentTraces(db, n)`.
- `bun run trace <eventId|caseId>` prints a readable timeline: wall time, sim time `mm:ss`, step, and a one-line summary per step type, then indented compact data. `bun run trace` with no id prints the last 50. `--json` prints raw rows. The CLI opens the current world's db from the env config.

## Tests (colocated, fake clock and fetch, `openDb(":memory:")`)

- limiter: takes up to capacity, refills over time, `pauseUntil` blocks.
- `hintSeconds`: parses "retry in 12 seconds"-style hints and returns undefined for others.
- `classifyOutcome`: one case per row of the table above.
- outbox: an enqueue with the same key twice gives one row; dry run makes no call; 429 then 2xx → one succeeded row and two attempts; 403 blocks this row and the next without calling; a `create_case` timeout → `unknown`, and a second `dispatchDue` does not call again; a `patch_case` 5xx retries; startup turns `in_flight` into `unknown`.
- event store and poller: duplicates are ignored; the cursor is saved with the batch; gaps in cursors are handled; an empty poll keeps the cursor; an invalid envelope is traced and the rest of the batch is stored.
- loop: two runs on the same db over a fake feed process every event exactly once; an unknown type doesn't crash; a throwing handler → `failed`, and the next event is still processed.

## Done when

`bun run typecheck`, `bun run lint` and `bunx vitest run src/agent src/world src/trace` pass. Then follow "Before you report back" in `_shared.md`.
