# Brief P1-08: fixes from the Phase 1 review

Read `docs/briefs/_shared.md` first, then `CLAUDE.md` and `.claude/rules/*.md`. Use the `clean-code` skill whenever a fix pushes code past a Biome limit.

## Why
Two independent reviewers (the project `reviewer` agent and the built-in `code-review` skill) read all of Phase 1. They found no blockers. The coordinator triaged their findings; this brief is the **fix-now** list. Items found by both reviewers are marked ⚑.

**Method for every behaviour fix:** first write the test that fails without the fix, then fix, then rerun. Say in your report which tests you saw fail first.

## A. One agent per database, and a clean stop
Two agents on one db break exactly-once processing and can duplicate a `POST /cases`. In the live session it only takes Ctrl-C followed by an immediate rerun, or a forgotten second terminal.
1. **Single-instance lock at startup.**
   - Before opening the db, create `<db>.lock` exclusively, containing the pid.
   - If the lock exists and its pid is alive, fail fast with a clear message. If the pid is dead, take over the lock and trace/log that.
   - Release the lock on clean exit.
   - The scenario runner uses the same mechanism; each run has its own temp db.
2. **Atomic claim.** A row moves to `in_flight` only through a conditional update (`WHERE id = ? AND status = 'pending'`). If no row changed, skip it.
3. **`dispatchDue` honours the abort signal:** it stops between rows once aborted.

## B. Outbox correctness
1. ⚑ **429s don't spend the retry budget.** Only ambiguous failures (no response, 5xx) count toward the 5-attempt cap for idempotent kinds. Keep `classifyOutcome` pure. Choose the simplest clear representation (e.g. a separate counter column via `db:generate`, or counting from the row's history) and explain why.
2. **Strict FIFO (head-of-line).**
   - `dispatchDue` takes the oldest `pending` row, whatever its `next_attempt_at`. If that row isn't due yet, the pass stops.
   - Order matters: an older patch must not overwrite a newer one, and a message must not overtake the `create_case` it depends on.
   - `unknown`, `failed` and blocked rows are not pending, so they never block the queue.
3. ⚑ **Crash recovery respects idempotency.** On startup an `in_flight` row of an idempotent kind (patches) goes back to `pending`, due now. Non-idempotent kinds still become `unknown`. Both are traced.
4. **A response is a response.** A 2xx (or any status) whose body fails to parse as JSON is classified by its **status**, with the body stored as text or null. Only a real network failure or timeout is `no_response`. Otherwise a created case would be marked `unknown`.
5. **Hint parsing.** Match the wait after `in`/`after` (`retry in 12 seconds`), not the first number (`10 per 60 seconds` must not give 60). Clamp the result to at least 1s.

## C. Loop
1. ⚑ **Dispatch even when polling fails.** `dispatchDue` runs on every loop turn, including after a failed poll, before the backoff sleep.
2. ⚑ **No busy loop on re-delivered pages.** Skip the sleep only when the poll **stored** new events or the cursor **moved**. Re-delivered duplicates alone mean sleep.
3. **Test the wiring.** Add a loop-level test: leave a `create_case` row `in_flight` in a file db, then start the loop. It must become `unknown` and be traced, and no request may reach the world. Deleting the `recoverInFlight()` call must make this test fail.

## D. World reset detection (local dev and safety)
The db is keyed by world URL + token. Restarting the local sim with the same defaults reuses the old db and its old cursor, so the new run's events are skipped or dropped as duplicates.
- When a poll returns a `next_cursor` lower than our stored cursor, the world was reset. **Stop with a clear message**: say what happened and what to run (`bun run db:reset`, or use a new token). Trace it first.
- Never continue silently.

## E. Lenient inbound actor
`actor` with a missing or null `name` (or `role`) currently rejects the whole envelope, and the message is lost. Accept it, fill a clear placeholder for display, and report it through `unexpectedShape`. `id` stays required when `actor` is not null. Add tests.

## F. One wiring helper
`src/agent/main.ts` and `src/scenario/harness.ts` each build the client, limiter and outbox, and `loop.ts` defaults `handlers` to `{}`. Phase 2 could wire real handlers into one and forget the other.
- Add one function in `src/agent/` that builds the agent's runtime deps from config, db, clock, logger and fetch.
- Make `handlers` a required input. Phase 1 passes the discovery registry explicitly.
- Both composition roots use it.

## G. Small cleanups
- Remove unused exports: `Contractor`, `Case`, `WorkOrder` in `src/world/client.ts`; `ErrorBody`, `TOKEN` in `src/testing/sim-app.ts`, if nothing imports them.
- Move `OutboxKind` and `OutboxIntent` into one place the store owns (e.g. `outbox-types.ts`), so the store doesn't import from the executors.
- One `WORLD_CALL_TIMEOUT_MS` constant for the poller and the executors.
- Fix test helpers that duplicate shared ones: `withDb` → `freshDb(path)`; reuse the processed-steps constant.
- Mark the 1–3 cursor gap in `src/sim/event-feed.ts` as `ASSUMED`.
- `outbox-store.ts` header: trim to at most 5 lines.
- Trace CLI: open the db **read-only without migrations**. A missing file is still an error. The header comment must be true.
- The `invalid` event outcome is never written. Remove it from the enum if that needs no migration; otherwise document why it stays.
- Move the scenario `expect` and `seed_outbox` schemas out of `src/sim/scenario-schema.ts` into `src/scenario/`, so the sim no longer imports `src/db/schema`. Extend `src/sim/boundaries.test.ts` so the sim importing `src/db` also fails.
- `.claude/rules/testing.md`: add `src/testing/sim-app.ts` to the list of shared doubles. That one line is the only `.claude/` edit allowed.
- `src/scenario/assertions.ts`: an empty feed must not falsely fail `events_processed_exactly_once` (compare with `lastCursor ?? 0`, or skip the cursor check when there are no events).

## Deferred (don't do)
- The handler's own traces are written twice after a crash re-run (harmless).
- An event-scoped `ctx.enqueue` (Phase 3).
- An attempt cap for rows that get 429 forever (Phase 6).

## Done when
`bun run check` is green, both scenarios PASS, there's no `biome-ignore`, and `CLAUDE.md` is still true; if a fix changes something it states, report that (don't edit CLAUDE.md). Report per item (A1…G) what changed, the test that proves it, and which tests failed first. Then follow "Before you report back" in `_shared.md`.
