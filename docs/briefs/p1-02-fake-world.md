# Brief P1-02: the fake world (`src/sim`, `scenarios/`)

Read `docs/briefs/_shared.md` first.

## Goal

A local HTTP server that behaves like the real Dwelly world **from the agent's side of the contract**. It lets us develop and test end to end before we get a live token. It must follow `docs/api/openapi.json`: the same paths, status codes, bodies and error shape `{error, details?, hint?}`. Where the spec is silent, keep it simple and **mark every guess as `ASSUMED`** in the module header, so we can correct it after we see the live feed.

Another agent is building the agent runtime in `src/agent`, `src/world/outbox.ts`, `src/world/limiter.ts` and `src/trace` at the same time. Do not touch those paths. Use what P1-01 built: the generated types in `src/world/openapi.gen.ts` (type your responses with them so the sim can't drift from the spec), `src/world/event-schema.ts`, `src/logger.ts`.

## What to build

1. **`world.ts`**: an in-memory world state with an **injected clock** (`now()`), so tests never wait for real time.
   - `sim_ms` = (now − start) × `speed` (default 1).
   - Event log with **non-contiguous, strictly increasing cursors**. The gap between cursors is 1–3, from a seeded PRNG, so it is deterministic.
   - Contractors (default list below, a scenario can override), cases, work orders, a log of messages the agent sent, and a log of every mutation request.
   - Scheduled events: an event becomes visible in `GET /events` once its `at_ms` ≤ current `sim_ms`. Release them lazily when events are read.
2. **`app.ts`**: `createSimApp(world, { token })` returns a Hono app with all 8 operations in the spec: `GET /events`, `GET /contractors`, `GET /history/cases` (serve `docs/api/history.json`), `POST /cases`, `PATCH /cases/{id}`, `POST /work-orders`, `PATCH /work-orders/{id}`, `POST /actors/{id}/messages`.
   - Bearer check → 401. Validate query and bodies with Zod schemas that mirror the spec's constraints (min/max lengths, enums, `limit` 1..500) → 400 `validation_failed` with `details` and a `hint`. PATCH with an empty body → 400. Unknown case, work order or actor → 404.
   - `GET /events?after=&limit=`: events with cursor > after, ascending; `next_cursor` = the last returned cursor, or echoes `after` when there is nothing new (spec). No `after` = from the start.
   - Rate limit on **mutations only**: more than `rate_limit_per_minute` world-changing requests in a rolling minute → 429 `rate_limited`, with a `hint` that states the seconds to wait (e.g. `"retry in 12 seconds"`). Reads are never limited.
   - Session end: after `session_ends_at_ms`, every mutation → 403 `session_ended`; reads still work.
   - Test-only inspection: `GET /_sim/state` (same bearer) returns cases, work orders, sent messages and the mutation log, for scenario assertions.
3. **World reactions**, all ASSUMED, all scheduled as future events with a small delay (scenario-configurable, default 2000 sim-ms):
   - `POST /cases` → the landlord sends a `message.received` acknowledging the new case (the spec says the landlord is notified).
   - `PATCH /cases/{id}` → a `case.updated` event on the `system` channel (the spec says the world sees updates in the feed).
   - `POST /actors/{id}/messages` → that actor replies (the spec: "every message gets a reply"). Use the scenario's scripted reply for that actor if given, otherwise a short canned reply.
   - `POST /work-orders` → the contractor follows its scenario behaviour: `accept` (a `work_order.accepted` event, then a `message.received` with a quote), `decline` (`work_order.declined` with a reason), or `silent` (nothing).
   - `PATCH /work-orders/{id}` with a `slot` on an **accepted** order → the contractor sends a message confirming the visit (the spec says confirmation only comes after the slot is written).
   - Assumed payloads: `message.received` → `{ subject?, body, case_id? }`; `work_order.*` → `{ work_order_id, case_id, contractor_id, reason? }`; `case.updated` → `{ case_id, changes }`.
4. **Scenarios as data.** `scenario-schema.ts` holds the Zod schema and a `loadScenario(name)` that reads `scenarios/<name>.json`. Fields: `name`, `description`, `contractors?`, `timeline: [{ at_ms, type, channel, actor|null, payload }]`, `actors?: { [actorId]: { replies?: string[] } }`, `contractor_behaviour?: { [contractorId]: "accept"|"decline"|"silent", quote_gbp? }`, `faults?: { rate_limit_per_minute?, rate_limit_storm?: { from_ms, to_ms }, session_ends_at_ms? }`. During a storm every mutation gets 429. Leave room for an `expect` block (`z.unknown()` for now); P1-05 will define it.
   - `scenarios/smoke-feed.json`: a tenant reports a dripping tap, a second message from the same tenant, a landlord message, a `system` event with `actor: null`, and **one event with an unknown type** (e.g. `tenant.moved_out`). Spread over ~10 sim-seconds.
   - `scenarios/rate-limit-storm.json`: a few tenant messages; a storm window of 429s; `session_ends_at_ms` near the end.
5. **`main.ts`**: `bun run sim [scenario] [--port 4010] [--speed 1]`. Starts `@hono/node-server`, prints the `WORLD_URL` and token to use. The token comes from `SIM_TOKEN`, default `local-sim-token`, and the default port is 4010. Both match `.env.example`, so `bun run sim` + `bun run agent` work with no setup. (Coordinator amendment after P1-01.)

Default contractors, taken from the archive (`availability` is free text, as in the real API): FlowFix Plumbing Ltd (plumber, `c_A`), Thames & Vale Plumbing (plumber, Gas Safe, `c_B`), Bright Spark Electrical (electrician, `c_C`), SecureFit Locks (locksmith, `c_D`), plus one lower-rated plumber so there is a fallback on decline. Ratings and availability strings are made up; vary them.

## Tests (`app.request()` in Hono, no network, fake clock)

- Cursors increase but have gaps; `after` returns only newer events; an empty poll echoes `after`; `limit` is respected; `limit=0` → 400.
- Missing or wrong token → 401.
- Invalid `POST /cases` body → 400 with `error`, `details` and `hint`.
- The rate limit gives 429 with a seconds hint and recovers after the window; reads are never limited.
- After the session ends, mutations → 403, and `GET /events` still works.
- A message to an actor schedules their reply, which shows up only after the delay.
- Work order behaviours: accept → accepted event + quote message; decline → declined event; silent → nothing. A slot on an accepted order → confirmation message.
- Both scenario files load and validate.

## Done when

`bun run typecheck`, `bun run lint` and `bunx vitest run src/sim` pass, and `bun run sim smoke-feed` starts and serves `GET /events` (check it with curl, then stop the server you started). Then follow "Before you report back" in `_shared.md`.
