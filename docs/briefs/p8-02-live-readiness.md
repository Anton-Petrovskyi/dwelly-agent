# Brief P8-02: live readiness (surprises, dry run, unknown cases, needs-human view)

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md`, `docs/architecture.md`, `README.md` and `docs/demo-script.md` first.

**Goal:** the first minutes against the live world should turn every surprise into something visible, and switching from dry run to live should need no manual step.

**Scope:** `src/trace` (CLI and UI), `src/world`, `src/config`, `src/db` (paths only), `.env.example`, `README.md`, `docs/demo-script.md`, `scenarios/red-team-wrong-trade-correction.json`, and the related tests. Another agent is changing `src/agent` intake and `src/core` (screening and throttling) at the same time, so keep out of those except for wiring you can't avoid; if you must touch them, say so in your report.

**Method:** test first. **No real Gemini calls and no evals.**

## Items
1. **`bun run trace --surprises`.** It lists, grouped and counted, with an example event id each:
   - unknown event types;
   - payloads that failed strict parsing and fell back to lenient parsing;
   - fields marked `ASSUMED` that were missing or a different type (if the parsers can report it; otherwise add that reporting at the parse edge);
   - world responses with a status or shape we didn't expect (4xx other than 429, 5xx, `no_response`);
   - outbox rows in `unknown`;
   - `failed` events;
   - `needs_attention` cases with their reasons.

   It must work with `--db`. Unit-test the grouping on a fixture db.
2. **A separate db for dry runs.** `DRY_RUN=true` uses `world-<hash>-dry.db`. Switching to `false` then starts clean on its own, with no `db:reset`. Update the README's live-session steps and `docs/demo-script.md` to drop the reset step, and say why.
3. **Reconcile an `unknown` create_case.**
   - Research `docs/api/openapi.json`, `docs/api/history.json` and `docs/HANDOFF.md` for anything that would tell us a case was created: a feed event that echoes it, or a lookup by our idempotency key or reference.
   - If such a signal exists, reconcile from it: attach the world id and mark the row `succeeded (reconciled)`.
   - If none exists, implement the safest documented policy: never re-POST automatically, flag the case `needs_attention` with `CREATE_CASE_UNKNOWN`, and show it in `--surprises` and the UI.
   - Report which way you went and the evidence.
4. **A "needs a human" panel in the trace UI:** every `needs_attention` case with its reason codes (plain words next to the code), how long it has waited in sim time, and a link to its trace. Escape all text, as the UI already does. It stays read-only and bound to 127.0.0.1.
5. **Small fixes:**
   - `.env.example`: drop the stale "not needed until Phase 2" comment on `GEMINI_API_KEY`.
   - `scenarios/red-team-wrong-trade-correction.json`: let its `expect` accept both valid paths. Either the correction arrives before the order is raised, or after it, in which case the first contractor is cancelled and the new trade is raised. Use the assertion kinds added in P6-03 (`count {min,max}`, `excludes`). Explain this in the description.

## Report
Use `_shared.md`'s format. Run `bun run check` and every non-red-team scenario before reporting.
