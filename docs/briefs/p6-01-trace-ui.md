# Brief P6-01: the trace web page (minimal)

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/code-style.md` and `docs/architecture.md`.

## Why
In the live interview the user must "show why the agent decided what it decided, from your own traces". A web page on screen narrates better than the CLI. The user approved a **minimal** page: server-rendered HTML from Hono (already installed), **no frontend framework, no client JS** except an optional `<meta http-equiv="refresh">` toggle.

## What
- `bun run ui [--db <path>] [--port 4020]`. Opens the db **read-only** (reuse `openDbReadOnly` and the CLI's db resolution from `src/trace/args.ts`). Prints the URL.
- `GET /`: the cases list, newest first. Columns: our id, world id, title, urgency, stage, needs-attention flag, reporter, contractor (if any), cost / approved (if present), last activity. Plus a small header: world key, dry run, session ended, event count, outbox counts by status.
- `GET /cases/:id`: one case's **timeline**, built from existing tables and traces, in sim-time order:
  - messages in (actor, role, text) and out (to whom, purpose, text);
  - decisions with **reason codes** (`policy.decided`, `route.decided`), LLM understanding (urgency, path, safety, model, latency, tokens);
  - outbox rows with status and reason;
  - work orders.

  Each row gets a sim time `mm:ss`, a type badge, a one-line summary, and an expandable `<details>` with the raw JSON. Reuse the CLI's summarisers (`src/trace/format.ts`): one source of truth for how a step reads.
- `GET /events/:id`: the same timeline view for a single event's trace (for events with no case).
- Styling: one small inline `<style>`, readable on a shared screen (large enough font, clear contrast, colour per type: in / out / decision / llm / outbox / error). Escape all text (messages are untrusted input).

## Structure
`src/trace/ui/` (server/routes, views as small pure functions that return HTML strings, a tiny `html` escape helper). Biome limits apply.

## Tests
Views render escaped text (`<script>` in a tenant message comes out inert); the timeline is ordered by sim time; routes return 200/404 using `app.request()` on a temp db seeded with a few rows.

## Scope
`src/trace/ui/**`, one `ui` script in `package.json`, tests. Another agent is working on contractors in `src/core`, `src/agent`, `src/world` and `scenarios` at the same time: don't touch those. If you need a new query, add it under `src/trace/`.

## Done when
- `bun run check` is green (if a failure is clearly from the other agent's in-progress files, say so).
- `bun run scenario gas-leak` → `bun run ui --db <printed path>` → curl `/` and `/cases/<id>` show the safety reply and the reason codes. Stop the server afterwards.
- Report the files and a short sample of the rendered timeline (text only).
