# Demo script: the 60-minute session

Everything here is against the live world, which we have not seen yet. Treat each step as "check what is really there".

## Before the call
- `bun run check` is green; `.env` has `GEMINI_API_KEY`; `bun run llm:check` passed once earlier (it spends tokens, so do not repeat it live). The model cascade is on by default (`LLM_CASCADE=true`).
- Nothing else is running on the same world: only one agent per world database (`<db>.lock`).

## First 5 minutes
1. Dry run: `DRY_RUN=true`, `bun run agent` and `bun run ui`. Nothing is sent; the outbox shows what would be.
2. `bun run trace --surprises`: what differs from what the code assumed (unknown event types, odd payloads, odd world answers, flagged cases).
3. Decide: if a payload or answer broke an assumption, fix it with a scenario first; if not, carry on.
4. Go live: stop the agent, `DRY_RUN=false`, start it again (no reset step; the live run has its own database file).

## When something odd happens
- The UI's "Needs a human" panel (port 4020): every flagged case, with its reasons and how long it has waited in sim time.
- `bun run trace <eventId|caseId>`: the step-by-step timeline of why the agent acted.
- The `explain-case` skill narrates that trace in plain words.

## Live change
One brief, **one** coding agent, a scenario that reproduces it (`add-scenario`), `bun run check`, then show the trace of the fixed run (`bun run scenario <name>` prints the trace command).

## Run order
1. **Point at the live world, dry.** In `.env` set `WORLD_URL`, `WORLD_TOKEN`, `DRY_RUN=true`. Run `bun run agent` in one terminal and `bun run ui` in another (port 4020, add `?refresh` for a 5 s reload). A dry run writes to its own database, `data/world-<hash>-dry.db`.
   Optional: `bun run api:docs` opens Swagger UI with a working "Try it out" (port 8088, the token comes from `.env`). Use GET only against the live world so you don't get in the agent's way.
   A case page opens on its **conversation**: a header card (urgency, stage, contractor, slot, cost, approval, and a red "Needs a person" line with the reasons in plain words), the stages it went through and the ones still expected, then the dialogue as a chat (others on the left; ours on the right with delivery state and template or model) with short status lines between (stage moves, contractor chosen, cost, approval, slot, chases, flags), each linking to its step. Each person has their own colour; see the legend. `?view=trace` gives the full timeline, where message text stands out in tinted blocks, and `?view=trace&only=dialogue` keeps only the messages. On the cases list, hover or tab to a stage to see that case's journey.
2. **Narrate the first events, then check the guesses.** Open a case in the UI and read the steps: understanding, `policy.decided` with its reason codes, the contractor choice, the outbox rows. In dry run the outbox shows what it would send. Then run `bun run trace --surprises`: unknown event types, payloads read leniently, `ASSUMED` fields that were missing or of another type, envelopes unlike the spec, world answers we did not expect, `unknown` outbox rows, failed events and flagged cases, each counted with an example id for `bun run trace <id>`. The UI's "Needs a human" panel lists every flagged case with its reasons in plain words and how long it has waited in sim time.
3. **Go live.** Stop the agent, set `DRY_RUN=false`, start it again. No reset step: the live run uses `data/world-<hash>.db`, a different file from the dry run's, so it starts clean, re-reads the feed from the start and acts on it for real. That is the point: dry-run rows are final (`skipped_dry_run`) and a skipped `create_case` means no world case exists, so the live run must not inherit them. The dry-run file stays for `bun run trace --db data/world-<hash>-dry.db`. Restart `bun run ui` too, so it opens the live file. Not proven live: that the world's feed replays from cursor 0 for the same token; ask if unsure.
4. **When something breaks:**
   - find the step: `bun run trace <eventId|caseId>` (the `explain-case` skill narrates it);
   - state the hypothesis out loud: model read it wrong, or code decided wrongly? (The red-team found nearly all errors were the second kind.)
   - brief the coding agent with the trace excerpt and the hypothesis (`write-brief` skill, `docs/briefs/_shared.md`);
   - write the failing scenario first (`add-scenario` skill: `scenarios/<name>.json` with `expect`);
   - fix, then run `bun run scenario <name>`, then `bun run check`.
5. **Likely new requirements, and where each one lands:**
   - a new urgency rule or a case type: `src/core/triage.ts` (path registry) or `retriage.ts`; reason code in `src/core/decision.ts`;
   - a new fact the model must extract: `src/llm/understanding.ts` (Zod) and `src/llm/prompts/triage.ts`;
   - a new safety line: `src/core/safety-advice.ts`;
   - a changed approval or quote rule (a different cap, a different outlier threshold): `src/core/quote-policy.ts`, `src/core/cost-norms.ts`;
   - a changed chase or wait time: `SILENCE_WAIT_MINUTES` in `src/core/contractor-stage.ts`, and `src/core/reply-waits.ts`;
   - a new timer kind: one entry in `src/agent/timers.ts`;
   - a new stage or transition: `src/core/stages.ts`;
   - a different contractor preference: `src/core/contractor-choice.ts`;
   - a new event type: one handler in `src/agent/handlers.ts`;
   - a new world call: an executor in `src/world/outbox-executors.ts` and an `IDEMPOTENT` entry in `src/world/outbox-outcome.ts`;
   - tone or wording: the templates in `src/llm/draft-templates*.ts` and `src/llm/prompts/draft.ts`; the greeting in `src/llm/draft-lines.ts`.
6. **Reset the world.** Ask them for a reset. The new token gives a new database file (`data/world-<hash>.db`) on its own, so put the new `WORLD_TOKEN` in `.env` and start the agent. The old file stays for inspection (`bun run trace --db <path>`). Do not run `bun run db:reset` for this, it is only for the local sim.

## If asked
- Why did it do that? `bun run trace`, then the UI page of the case.
- Is it safe to restart? Yes: pending outbox rows resume; a row caught `in_flight` goes back to pending if it is an idempotent call (a patch) and becomes `unknown`, never resent, if it is a create (`src/world/outbox-recovery.test.ts`).
- What happens on 429, 403, 5xx? 429: backoff and retry for idempotent calls, Retry-After honoured; 403 (session ended): rows become `blocked_session_ended` with no further attempts; a timeout or 5xx on a POST becomes `unknown`.
- A case flagged `CREATE_CASE_UNKNOWN`? Its `POST /cases` got no clear answer (a timeout, a 5xx, or a restart mid-call), so the case may or may not exist in the world. It is never re-sent: the API has no lookup and no documented feed echo of a create. A person checks with the world.
- Local rehearsal: `bun run sim` + `bun run db:reset` (the local sim restarts from cursor 0 with the same token) + `bun run agent`, or `bun run scenario <name>`.
- Many kinds of case on one page: `bun run scenario showcase`, then `bun run ui --db <printed path>` (ten tenants in one world: closed jobs, flagged ones, gas, out of scope, an improvement).
- All prepared scenarios side by side: `bun run ui:demo` serves every database in `data/demo/` at once, `showcase` on port 4040 and the others alphabetically on 4041 and up (`--dir`, `--port`). Ctrl+C stops all.
