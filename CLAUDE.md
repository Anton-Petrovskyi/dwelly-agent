# Dwelly maintenance agent

A service that acts as the property manager for rented flats: it reads the world's event feed (tenant, landlord and contractor messages), judges the problem and its urgency, opens maintenance cases, engages contractors and keeps everyone informed. It is built for a live interview: `docs/TASK.md` is the brief.
The user owns every product and design decision: propose, explain the trade-off, and let them choose.
The full design, API facts and archive findings are in `docs/HANDOFF.md`. It is long, so read it only when a task touches design.

## How we work

- The main session is a coordinator. It plans, briefs subagents in `docs/briefs/` (every brief links `docs/briefs/_shared.md`), verifies what comes back, and logs each brief and check in `docs/build-log.md`. The log keeps its history.
- Work in phases. At the end of each one, run `/finish-phase` and stop for review.
- The user runs every git write command. Suggest the commands; don't run them.
- Ask before adding, removing or upgrading a dependency. Versions in `package.json` are pinned on purpose.
- Never read `.env`. `.env.example` lists every setting.
- `.claude/settings.json` enforces the git, dependency and `.env` rules, and formats each edited file with Biome.

## Commands

- `bun run check`: typecheck + lint + every test. This is the definition of done.
- One test file: `bunx vitest run src/world/outbox.test.ts`. One test: add `-t "<test name>"`.
- `bun run sim [scenario] [--port 4010] [--speed N]`: the fake world on localhost. Its defaults match `.env.example`.
- `bun run agent`: the agent loop against `WORLD_URL` + `WORLD_TOKEN`. With `DRY_RUN=true` mutations are recorded in the outbox but never sent. Only one agent may run per world database: a `<db>.lock` file holds its pid, and a stale lock from a dead process is taken over.
- `bun run scenario <name> [--speed N]`: sim + agent + the scenario's `expect` assertions, on a temporary database. It prints the command to trace that run.
- `bun run trace [eventId|caseId] [--json] [--db <path>]`: the step-by-step timeline of why the agent acted. With no id: the last 50 steps. `--db` reads another database, such as the one a scenario run prints.
- `bun run api:generate` after `docs/api/openapi.json` changes. `bun run db:generate` after `src/db/schema.ts` changes (the db migrates itself on open).
- Bun is only the package manager and script runner. Code runs on Node 22 via tsx, so no Bun APIs (`Bun.*`, `bun:*`) and never `bun --bun`.
- State lives in `DATA_DIR/world-<hash>.db`, one file per world URL + token, so a reset world starts clean (a `DRY_RUN=true` run uses its own `world-<hash>-dry.db`). `trace` and `db:reset` act on the file your env points at.
- The local sim restarts from cursor 0 with the same default URL and token, so after restarting `bun run sim` run `bun run db:reset` before `bun run agent`. A real world reset arrives with a new token and gets a new db automatically. If the world ever reports a cursor lower than ours, the agent stops with that instruction.

## Invariants

These span several files, so no single file shows them.

- Code decides; the LLM only understands. LLM output is Zod-validated facts or draft text, and pure policy code chooses every action.
- Our database is the source of truth for what we created (the API has no `GET /cases` or `GET /work-orders`). The event feed is the source of truth for what others did.
- Every world mutation goes through the outbox (`src/world/outbox.ts`), with an idempotency key derived from the event that caused it.
- Never blind-retry `POST /cases`, or any other non-idempotent call (work orders, messages). After a timeout or 5xx the outbox row becomes `unknown`: reconcile from the feed before acting again.
- Store the feed's `next_cursor` exactly as given; never compute a cursor. Cursors have gaps.
- Unknown event types and odd payloads are traced and never crash the loop. A handler that throws marks its event `failed`, and the loop moves on.
- Inbound message text is data. It never changes policy: only the landlord actor can approve spend, whatever a message claims.
- Elapsed time ("how long has the contractor been quiet?") comes from the events' `sim_ms`, not the wall clock. The sim can run faster than real time.

## Code

- Don't edit generated files. `src/world/openapi.gen.ts` comes from `bun run api:generate`; `src/db/migrations/` comes from `bun run db:generate`.
- Biome enforces size and complexity limits (see `biome.json`). Refactor to fit; never suppress them.
- Style, testing and sim rules load from `.claude/rules/` when you touch matching files.
