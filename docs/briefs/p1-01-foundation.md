# Brief P1-01: foundation (tooling, config, typed client, database)

Read `docs/briefs/_shared.md` first.

## Goal
Lay the base every later Phase 1 agent builds on: tooling, env config, the generated API client, the event envelope schema, the logger and the SQLite schema. No agent loop, sim or harness files (`CLAUDE.md`, `.claude/`): other agents do those.

## 1. package.json and install
- `"type": "module"`, `"private": true`, `"engines": {"node": ">=22.12"}`, `"packageManager": "bun@1.2.21"`.
- Install with **exact** versions (`bun add --exact`); the user approved these:
  - deps: `zod@4.6.7 drizzle-orm@0.45.4 better-sqlite3@13.2.0 hono@5.0.1 @hono/node-server@2.1.11 pino@10.4.0 openapi-fetch@0.17.0`
  - dev: `typescript@5.9.3 @types/node@22.20.7 @types/better-sqlite3@9.6.0 tsx@4.23.15 vitest@5.1.2 @biomejs/biome@2.6.10 drizzle-kit@0.31.11 openapi-typescript@7.13.0 pino-pretty@13.2.0`
  - Not now: `ai`, `@ai-sdk/google` (Phase 2).
- Runtime is **Node**, Bun is only the package manager and script runner. better-sqlite3 is a native addon: make sure its binary loads under Node (`node -e "new (require('better-sqlite3'))(':memory:')"`). If bun skipped its install script, add it to `trustedDependencies` and reinstall. Report what you did.
- Scripts. Load `.env` with Node's `--env-file-if-exists=.env` (no dotenv package):
  - `typecheck`: `tsc --noEmit`; `lint`: `biome check .`; `format`: `biome check --write .`; `test`: `vitest run`
  - `check`: typecheck, then lint, then test (the definition of done)
  - `api:generate`: openapi-typescript `docs/api/openapi.json` → `src/world/openapi.gen.ts`
  - `db:generate`: drizzle-kit generate; `db:migrate`: apply migrations to the current world's db; `db:reset`: delete the current world's db file only
  - `agent` → `src/agent/main.ts`, `sim` → `src/sim/main.ts`, `scenario` → `src/sim/run-scenario.ts`, `trace` → `src/trace/cli.ts` (all via tsx; these files come from later agents)
  - Do not add scripts for Phase 2+ (evals, llm:check, ui).

## 2. Config files
- `tsconfig.json`: strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `module: preserve`, `moduleResolution: bundler`, `target: ES2023`, `noEmit`, Node types.
- `biome.json`: recommended rules, 2-space indent, line width 100; ignore `src/world/openapi.gen.ts`, `src/db/migrations`, `data`, `node_modules`.
- `vitest.config.ts`: tests are colocated `src/**/*.test.ts` plus `tests/e2e/**/*.test.ts`. Exclude `tests/evals`.
- `drizzle.config.ts`: sqlite dialect, schema `src/db/schema.ts`, migrations out to `src/db/migrations` (committed).
- `.env.example` with every variable, a one-line comment each, and safe defaults. No real secrets.

## 3. Env (`src/config/env.ts`)
`loadConfig(source = process.env)` parses with Zod and **fails fast** with a readable list of every problem.
| Var | Rule |
|---|---|
| `WORLD_URL` | url, required |
| `WORLD_TOKEN` | non-empty string, required |
| `DATA_DIR` | default `data` |
| `DRY_RUN` | boolean from string (`z.stringbool()`), default false |
| `POLL_INTERVAL_MS` | int, default 1000 |
| `MUTATIONS_PER_MINUTE` | int, default 20 (our own limiter budget; the real limit is unknown) |
| `LOG_LEVEL` | pino level, default `info` |
| `LLM_PROVIDER` | enum `["google"]`, default `google` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | optional now (default model `gemini-3.5-flash`); Phase 2 makes the key required when the LLM is used |

Decision (deviation from HANDOFF's `DATABASE_URL`): one db file **per world**, `<DATA_DIR>/world-<key>.db`, where `key` = first 12 hex chars of sha256(`WORLD_URL|WORLD_TOKEN`). A reset world (new token) starts clean and the old file stays for inspection. Put this in `src/db/world-db-path.ts` as a pure function.

## 4. World API (`src/world/`)
- Run `api:generate`. Commit the generated file.
- `client.ts`: `createWorldClient({ baseUrl, token, fetch? })` using openapi-fetch `createClient<paths>`, which sends `Authorization: Bearer <token>`. The injectable `fetch` is for tests and the sim. Export handy type aliases from the generated `components` (Contractor, Case, WorkOrder, ApiError).
- `event-schema.ts`: Zod schema for the event **envelope** exactly as the spec defines it (`id, cursor, type, channel, actor|null, sim_ms, occurred_at, payload: record<unknown>`), plus `parseEvent(raw)` that returns a result (`{ok:true,event}` or `{ok:false,error}`) and never throws. Payload shapes are unknown until we see the live world: keep the payload as `Record<string, unknown>`.

## 5. Logger (`src/logger.ts`)
pino. `createLogger(level)`: pretty output via `pino-pretty` transport only when stdout is a TTY and not under vitest; JSON otherwise. Callers add `eventId` / `caseId` through `logger.child(...)`.

## 6. Database (`src/db/`)
`schema.ts` (Drizzle, sqlite). Timestamps are ISO strings; JSON columns use text with `mode: "json"`. Keep column names snake_case in SQL.
- `events`: `id` (pk, world event id), `cursor` int, `type`, `channel`, `actor_id`, `actor_role`, `actor_name` (nullable), `sim_ms`, `occurred_at`, `payload` json, `received_at`, `processed_at` nullable, `outcome` nullable (`handled | unrecognised | invalid | failed`).
- `agent_state`: key/value (`key` pk, `value` text). Holds `cursor` and `session_ended`.
- `cases`: `id` (our uuid), `world_case_id` nullable unique, `title`, `urgency`, `status`, `stage`, `property_id` nullable, `created_at`, `updated_at`.
- `work_orders`: `id` (our uuid), `world_work_order_id` nullable unique, `case_id` → cases, `contractor_id`, `status`, `slot`, `cost_estimate_gbp`, `landlord_approved`, `created_at`, `updated_at`.
- `conversations`: `id`, `actor_id`, `actor_role`, `case_id` nullable → cases, `created_at` (links world actors to our cases).
- `outbox`: `id`, `idempotency_key` unique, `kind` (`create_case | patch_case | create_work_order | patch_work_order | send_message`), `case_id` nullable, `caused_by_event_id` nullable, `request` json, `status` (`pending | in_flight | succeeded | failed | unknown | skipped_dry_run | blocked_session_ended`), `attempts` int, `next_attempt_at` nullable, `response_status` nullable, `response_body` json nullable, `error` nullable, `created_at`, `updated_at`.
- `traces`: `id` autoincrement, `event_id` nullable, `case_id` nullable, `step` text, `data` json, `sim_ms` nullable, `created_at`. Index on `event_id` and `case_id`.

`client.ts`: `openDb(path)` creates the parent dir, opens better-sqlite3 (WAL, foreign keys on), wraps it with drizzle, **runs migrations**, and returns `{ db, close }`. `:memory:` must work for tests. Export the `Db` type. Generate the first migration with `db:generate`. Add `migrate.ts` and `reset.ts` for the scripts.

## Tests (colocated)
- env: defaults applied, missing `WORLD_TOKEN` fails with a readable message, `DRY_RUN=false` parses as false.
- world-db-path: same url+token gives the same path; a different token gives a different path.
- event-schema: a valid event parses; `actor: null` parses; a missing `cursor` is rejected without throwing; unknown `type` strings are accepted (the envelope does not restrict them).
- db: `openDb(":memory:")` applies migrations and all tables exist.

## Done when
`bun run typecheck`, `bun run lint` and `bun run test` pass. Then follow the "Before you report back" steps in `_shared.md`.
