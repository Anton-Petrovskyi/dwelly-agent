# Brief P1-05: scenario runner and end-to-end tests

Read `docs/briefs/_shared.md` first.

## Goal

Prove the Phase 1 acceptance criterion against the fake world, end to end: **"the agent consumes the sim's events exactly once across restarts, and traces show every step"**. Also prove the outbox survives a 429 storm and a session end. P1-01..03 are done: read `src/sim`, `src/agent`, `src/world`, `src/trace` before you start. Don't redesign them. If you find a bug, fix it minimally, add a test that would have caught it, and list it in your report.

## 1. Scenario `expect` block

Replace the placeholder `expect: z.unknown()` in the scenario schema with a small, explicit schema of what Phase 1 can assert:

- `events_processed_exactly_once: true`: every event the sim released is in our `events` table once, with `processed_at` set.
- `outcomes?: { [outcome]: count }`, e.g. `{ "unrecognised": 5 }`.
- `traces_include?: string[]`: trace steps that must appear (e.g. `event.discovered`).
- `outbox?: { [status]: count }` and `sim_mutations?: { [kind]: count }`: for scenarios that send mutations.

Keep it extendable: later phases will add assertions such as "no work order for case X" or "landlord approval recorded". Each assertion is a small named function that returns `{ name, pass, detail }`.

## 2. `src/sim/run-scenario.ts` (`bun run scenario <name> [--speed N]`)

1. Load the scenario and start the sim in-process on a free port with a fake or fast clock where possible.
2. Run the real agent loop against it with a **temporary `DATA_DIR`**, so it never touches `data/`.
3. Stop when every timeline event is released, no events are pending, the outbox has nothing due, and the loop has been idle for N ms. Hard timeout as a safety net.
4. Evaluate `expect` and print a pass/fail table.
5. Exit non-zero on failure. Print where the db is, so `bun run trace` can be pointed at it; document how in the output line.

- Phase 1 has no business handlers, so no mutations come from events. For the storm scenario, the runner may enqueue a fixed list of outbox intents from an optional scenario field `seed_outbox: [...]`, marked in the schema as **test-only seeding**, so the outbox is exercised end to end. Keep it explicit and small.

## 3. `tests/e2e/*.test.ts` (sim in-process, real loop, real outbox, temp db)

- **Restart:** run the loop until about half the feed is consumed, abort, start a new loop on the same db file, and run to completion. Every sim event id is processed exactly once. The stored cursor equals the sim's last cursor. No event is missed despite cursor gaps.
- **Crash mid-processing:** an event is stored but not processed when the loop dies. After restart it is processed once.
- **429 storm:** seeded intents during a storm window all end `succeeded`. The sim's mutation log shows **no duplicates** (each idempotency key executed once). Traces show the 429 attempts and the backoff.
- **Session end (403):** after the session ends, later intents become `blocked_session_ended` without reaching the sim. The loop keeps polling and processing events.
- **Unknown event type:** processed with outcome `unrecognised`, traced, and the loop continues.
- **Dry run:** with `DRY_RUN=true`, seeded intents end `skipped_dry_run` and the sim records zero mutations.

## 4. Run both scenarios

`bun run scenario smoke-feed` and `bun run scenario rate-limit-storm` both pass. Then run `bun run trace <some event id>` against the smoke-feed db and paste the output (trimmed) into your report.

## Done when

`bun run check` passes (the full suite, including e2e) and both scenarios pass. Then follow "Before you report back" in `_shared.md`.

## Amendments after reviewing P1-02 and P1-03 (coordinator)
- The `.env.example` comment says "any non-empty token works against the local sim". That's wrong: the sim accepts only `SIM_TOKEN` (default `local-sim-token`). Fix the comment.
- The trace CLI finds its db through env (`DATA_DIR`, `WORLD_URL`, `WORLD_TOKEN`). The runner's final output must print the exact command to inspect the run, e.g. `DATA_DIR=<tmp> WORLD_URL=<url> WORLD_TOKEN=<token> bun run trace <id>`. Better still, add a small, explicit `--db <path>` option to the trace CLI and print that. Pick one and say why.
- Use `src/testing/fakes.ts` where it fits. Don't duplicate it.
