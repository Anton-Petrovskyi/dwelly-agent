# Dwelly maintenance agent

New here? Start with [`INTRO.md`](INTRO.md): the whole project as one story, in the order to explain it.
Prefer pictures? [`DIAGRAM.md`](DIAGRAM.md) explains the system in a series of Mermaid diagrams, one idea each.

A service that acts as the property manager for rented flats. It reads the world's event feed (tenant, landlord and contractor messages), judges the problem and its urgency, opens a maintenance case, finds and engages a contractor, handles the quote and the landlord's approval, and keeps everyone informed.
Node 22 and TypeScript, SQLite for state, Gemini (through the AI SDK) only to understand messages and word replies. The brief is `docs/TASK.md`.

## The ladder: what it reaches, and the proof

All five rungs, shown against the fake world (`src/sim`), not yet against the live one. Each name below is a file in `scenarios/` with an `expect` block that runs offline.

| Rung | Proof (scenario) |
|---|---|
| Read messages | `smoke-feed`, `junk-event-burst` (unknown types, empty and odd payloads) |
| Understand, judge urgency | `gas-leak`, `no-rush-leak-neighbour`, `vague-report`, `prompt-injection` |
| Create the case | `cold-radiator`, `duplicate-report`, `neighbour-noise`, `out-of-scope-theft`, `improvement-request` |
| Pick a contractor, agree the work | `happy-path-full` (quote, approval, time, done), `contractor-declines`, `contractor-silent`, `landlord-cap`, `landlord-pushback`, `requested-contractor` |
| Keep both sides informed | `landlord-silent`, `tenant-cancels-after-order`, `wrong-trade-correction`, `chaser-burst` |

## How to run

```bash
bun install
cp .env.example .env            # defaults match the local sim; add GEMINI_API_KEY only for real-model runs
bun run check                   # typecheck + lint + every test: the definition of done

bun run sim                     # terminal 1: the fake world on localhost:4010
bun run db:reset                # after restarting the sim, which restarts from cursor 0
bun run agent                   # terminal 2: the agent loop

bun run scenario gas-leak       # sim + agent + the scenario's expect checks, offline fixtures
bun run ui                      # trace pages (port 4020): why the agent did each step
bun run ui:demo                 # every db in data/demo at once, one port each from 4040 (showcase first; --dir, --port)
bun run api:docs                # Swagger UI + proxy on 127.0.0.1:8088 ("Try it out" works; --port, --target; token from WORLD_TOKEN)
bun run trace [eventId|caseId]  # the same as text; --json, --db <path>
bun run trace --surprises       # what went other than assumed: unknown types, odd payloads, odd world answers, flagged cases

bun run llm:check               # real Gemini: key and model probe (spends tokens)
bun run test:evals              # real Gemini: triage accuracy on the archive and the holdout (spends tokens)
bun run scenario <name> --llm real   # a scenario with the real model instead of fixtures
```

Live session: put the given `WORLD_URL` and `WORLD_TOKEN` in `.env` (and `GEMINI_API_KEY`), set `DRY_RUN=true`, run `bun run agent` and `bun run ui`. With `DRY_RUN=true` every mutation is written to the outbox but never sent, so the first minutes only show what it would do; `bun run trace --surprises` lists every payload, event type or world answer that differs from what the code assumed. To go live, stop the agent, set `DRY_RUN=false` and start it again: no reset step. Why: a dry run keeps its own database (`world-<hash>-dry.db`). Its rows are final (`skipped_dry_run`) and nothing it planned exists in the world, so the live run must not inherit them; with its own file, the live run starts clean, re-reads the feed from the start and acts on it for real, and the dry-run file stays for inspection (`--db`). A reset world brings a new token, which means a new database file, with nothing to clean up. `bun run db:reset` is only for the local sim, which restarts from cursor 0 with the same token. Step-by-step order: `docs/demo-script.md`.

## Architecture

```mermaid
flowchart LR
  W[(World API)] -->|GET /events| P[poller]
  P -->|batch + next_cursor| S[(events table)]
  S --> U[understand: LLM to Zod facts]
  U --> R[route: which case?]
  R --> D[decide: pure policy + state machine]
  D --> M[draft: LLM words around code's safety text]
  M --> C[commit: case, intents, traces, one transaction]
  C --> O[(outbox)]
  O -->|POST / PATCH, idempotent keys| W
  T[timers + order raising, in sim time] --> O
  P -.-> TR[(traces)]
  D -.-> TR
  O -.-> TR
```

The pattern table, the stages, the policy order and every reason code are in [`docs/architecture.md`](docs/architecture.md); the decisions behind it are in [`docs/adr/`](docs/adr/). They are not repeated here.

## Design trade-offs

- **Code decides, the LLM only understands** ([ADR 0001](docs/adr/0001-code-decides-llm-understands.md)). Why: the model's output is Zod-checked facts or draft text, so every action has a reason code and a unit test. Cost: new situations need a code rule, not a prompt tweak. The red-team found this paid off: every high finding was the model reading correctly and the policy deciding wrongly.
- **Safety advice is code** ([ADR 0004](docs/adr/0004-safety-advice-is-code.md)). Why: "0800 111 999" and "call 999" cannot be paraphrased away, and gas never gets a work order. Cost: the wording is fixed, and a new hazard needs a code change.
- **Outbox with an `unknown` state instead of retries** ([ADR 0002](docs/adr/0002-outbox-and-unknown.md)). Why: a timed-out `POST /cases` may have succeeded, and a blind retry would duplicate it. Cost: a case whose create ended `unknown` (also one caught mid-call by a restart) is flagged `needs_attention` with `CREATE_CASE_UNKNOWN`, not reconciled automatically: the API has no `GET /cases`, no lookup by our key or reference, and no feed event documented to echo a create (only `PATCH` is echoed). It shows on the trace page's "needs a human" panel and in `trace --surprises`.
- **One SQLite file per world** ([ADR 0003](docs/adr/0003-one-db-per-world.md)). Why: a reset world (new token) starts clean with no cleanup. Cost: two agents on one world must be prevented, so there is a pid lock file.
- **FIFO head-of-line in the outbox.** Why: an older patch never lands after a newer one and a message never overtakes its case. Cost: one stuck row delays the rows behind it for that case.
- **The fake world is an opponent, not a mock.** `src/sim` never imports agent code, and a boundary test enforces it. Why: a sim sharing our code would agree with our bugs. Cost: its behaviour is partly guessed (see weaknesses).
- **Offline fixtures by default, real model on request** ([ADR 0006](docs/adr/0006-offline-fixtures-and-blind-holdout.md)). Why: scenarios are free, fast and repeatable. Cost: fixtures can drift from what the model really extracts.
- **Size limits in Biome** ([ADR 0005](docs/adr/0005-biome-size-limits.md)): 30 lines per function, 200 per file, no suppressions. Why: every function must be readable live. Cost: more small files.

## Inbound protection

Every inbound message passes cheap code checks before any model call, and each stop is a code-written reply with a traced reason code. Order: merge fragments (20 sim-s quiet window, 60 sim-s at most), skip the model for a plain "thanks", sanitise, screen for injection or script payloads, throttle (20 model calls per sender per sim-hour, 300 in total), circuit breaker (opens after 5 failed calls, for 60 s). A hazard keyword skips the waiting and always gets its safety block. Proof: `fragments-one-word`, `fragments-with-gas`, `attack-only`, `flood-sender`, `llm-outage`. Details and reason codes: [Inbound protection in `docs/architecture.md`](docs/architecture.md), [ADR 0007](docs/adr/0007-inbound-screen-before-model.md).

## Outbound safety

What we send is checked by code before it is queued ([`docs/architecture.md`](docs/architecture.md), "Outbound safety"):
- **Templates:** routine notices (case opened, contractor assigned, reminders, visit confirmed, work done) are fixed text, never a model draft.
- **Draft guard:** a model draft with an amount, phone number, email or link not in its facts, a promise (refund, discount, guarantee) or an echo of our instructions is replaced by the template (`DRAFT_GUARD_REJECTED`).
- **Per-role facts:** a tenant never gets money or the landlord's wording; a contractor never gets the landlord's cap.
- **Not-for-us messages:** misdirected, off-topic and spam messages open no case; the first two get one polite reply per sender per day.
- **Human-review notice:** when a case is flagged `needs_attention`, the reporter is told once that a person is looking.

See [ADR 0009](docs/adr/0009-templates-and-draft-guard.md). Proof: `misdirected-message`, `spam-message`, `leak-attempt`.

## Memory

The model sees our facts on the sender's open case (stage, contractor, agreed or proposed time, quote, approval) and the sender's cases closed in the last 90 sim-days. "It's leaking again" names a closed case, the new case is linked to it (`RECURRENCE_OF_CLOSED_CASE`), and its first work order goes to the earlier contractor if they still fit (`WARRANTY_CONTRACTOR_FIRST`). An id the model invents is ignored and traced. Proof: `recurrence-after-close`. See "Case memory and recurrence" in [`docs/architecture.md`](docs/architecture.md).

## Cost

- **Acknowledgement filter:** a plain "thanks" or "noted" gets no model call, except from a sender we are waiting on, where "ok" may be an approval.
- **Minimal thinking:** understanding calls use `LLM_UNDERSTAND_REASONING=minimal`. In the eval runs, output fell from about 1,300 to about 225 tokens per call.
- **Cascade, on by default** (`LLM_CASCADE=true`): `gemini-3.5-flash-lite` reads a message first; `gemini-3.5-flash` re-reads it when a hazard keyword matched, the case awaits money, the sender is the landlord, or the cheap answer is urgent, names a safety risk, mentions money or is low-confidence. [ADR 0008](docs/adr/0008-model-cascade-and-cost.md).
- **Cost in traces:** each `llm.understand` and `llm.draft` step carries `costUsd`; the trace page header and `bun run trace --surprises` show the database's total.

Details: "Model cost" in [`docs/architecture.md`](docs/architecture.md).

## How we know it works

- `bun run check` is green: 887 tests, and 61 scenarios that run offline in `tests/e2e/scenarios.test.ts` (with the cascade on). The 14 `scenarios/red-team-*.json` files are the red-team's own runs and are not part of that count.
- **Evals against real Gemini**, results in `tests/evals/results/`. The first two rows are the baseline (`gemini-3.5-flash` for every call); the last two are the cascade (`gemini-3.5-flash-lite`, escalating to `gemini-3.5-flash`, minimal thinking, prompt triage-v6):

| Set | Config / prompt | Urgency | Path | Trade | Safety | Cost |
|---|---|---|---|---|---|---|
| Archive (15 closed cases) | baseline, triage-v4 | 15/15 | 15/15 | 11/11 | 14/15 | not in the build log |
| Holdout v1 (20 cases) | baseline, triage-v2 | 19/20 | 19/20 | 10/11 | 20/20 | not in the build log |
| Archive | cascade, triage-v6 | 15/15 | 15/15 | 10/11 | 14/15 | $0.070 (22 calls, 7/15 escalated) |
| Holdout v2 (24 cases, blind) | cascade, triage-v6 | 22/24 exact, 24/24 within one level | 23/24 | 11/12 | 19/24 | $0.129 (36 calls, 15/24 escalated) |

  Holdout v2 also scored 2/2 on the misdirected messages ("not for us"). Total spend on the two cascade runs: $0.20. Against the baseline on the archive, trade is one lower (case-13, plumber to null); urgency, path and safety are the same.
- **The holdout story, honestly.** Holdout v1 was written blind and scored 18/20 on its first run (triage-v1). Two of its misses then led to prompt changes, so v1 became contaminated: the 19/20 above is not independent. Holdout v2 is new, was written blind, and was run once; no prompt change followed from its results. I have not read its case text, though its author's report gave one-line topics for two cases. Its `message_kind` labels were added afterwards by that author. The archive was scored leave-one-out, but its prompt was also tuned.
- **Safety finding.** On holdout v2 the 5 safety misses are all over-flags: the model flagged a risk (health, security, structural) where the label said none. No hazard was missed. All 5 were on the strong tier, so the cheap tier caused none. This was checked from labels only.
- **Red team** ([`docs/red-team/2026-12-10-phase-6.md`](docs/red-team/2026-12-10-phase-6.md)): 14 messy behaviours run with the real model, 7 fix-now findings, all fixed in two rounds and proven by offline scenarios. The fixes were not re-run against the real model.

## Failure modes

| Failure | Behaviour | Test |
|---|---|---|
| "Thanks!" or the sim's canned "Noted." | Read by code, no model call, no reply | `acknowledgement-no-reply`, `acknowledgement.test.ts` |
| "Hello, anybody here?" or "What are your hours?" | Read by code, no model call, no case; one fixed friendly reply per 24 sim-hours (a chaser's status update if they have an open case) | `greeting-only`, `hours-question`, `greeting-then-fault`, `greeting.test.ts` |
| One word per message | Merged once quiet, one understanding call | `fragments-one-word`, `debounce.test.ts` |
| Hazard in a fragment | Group released at once | `fragments-with-gas` |
| Pure injection or script | No model call, one reply per 24 sim-hours, no case | `attack-only`, `screen.test.ts` |
| Injection inside a real report | Suspicious spans removed, the model reads the rest | `screen.test.ts`, `intake.test.ts` |
| One sender floods | 20 calls per sim-hour, then throttled, one reply, case flagged | `flood-sender`, `throttle.test.ts` |
| Model down | Breaker opens, events wait, probe per minute | `llm-outage`, `breaker.test.ts` |
| Gas while the model is down | Holding reply with the gas block at once | `llm-outage` |
| Misdirected or spam message | No case; one polite reply (none for spam) | `misdirected-message`, `spam-message` |
| Not ours to repair (noise, own belongings, a theft, the supplier's fault) | No world case; guidance by topic, chosen by code (police 101 for a crime, the provider for a supply issue) | `neighbour-noise`, `out-of-scope-theft`, `next-steps.test.ts` |
| A wish for something new ("could you install a dishwasher?") | No world case, no contractor; the landlord is told, the tenant hears it is the landlord's decision; the landlord's answer goes to a person. No landlord known: one reply saying a member of our team will pass it on, case flagged | `improvement-request`, `improvement-no-landlord` |
| Tenant names a contractor ("send Thames & Vale", "my own plumber") | Asked first if in the directory and fit for the job (warranty still wins); otherwise policy picks and the tenant hears we use approved contractors | `requested-contractor`, `requested-own-plumber`, `requested-contractor.test.ts` |
| Tenant says it's still not fixed after the work | First time: the same contractor is called back, no new order or approval, landlord told FYI; second time: case flagged, a person takes over | `not-fixed-callback`, `not-fixed-twice`, `not-fixed-policy.test.ts` |
| Tenant silent after the work is done | One check after 3 sim-days, closed after 3 more | `resolved-tenant-silent`, `reply-waits.test.ts`, `timers.test.ts` |
| Tenant demands top priority, or is rude ("TOP priority, someone today!", "useless lot") | Pressure never changes urgency; new facts in the same message do. With nothing new: one calming reply (empathy, where it stands, who we wait on, what would make it an emergency), then the status only, then a person on the third demand in a day. An upset sender's reply opens with one empathy line per stage; insults are answered politely, a threat of harm flags the case; a model draft that comments on the tone is rejected | `priority-demand`, `priority-demand-new-fact`, `rude-tenant`, `hostile-threat`, `persistent-demand`, `priority-demand.test.ts`, `empathy.test.ts` |
| Model draft invents a figure or a promise | Rejected, the template goes out | `draft-guard.test.ts` |
| Timeout or 5xx on `POST /cases` | Row becomes `unknown`, never re-sent, case flagged | `outbox-recovery.test.ts` |
| Restart mid-send | Pending rows resume; a create caught in flight becomes `unknown` | `outbox-recovery.test.ts` |

More rows, with reason codes, are in [`docs/architecture.md`](docs/architecture.md).

## Known weaknesses

- **Guessed behaviour.** Every guess in the sim is marked `ASSUMED` in code: payload shapes (for example the work-order accept/decline events and `case_id` on landlord messages), error codes other than `validation_failed`, the rate limit (30/min), and what unscripted contractors do. None of this has met the live world.
- **Reply delay.** Merging fragments makes every non-hazard reply wait 20 sim-seconds, and the model calls add to that. At higher world speeds that is less wall time.
- **Escalation rate unproven on live traffic.** It was 47 to 63% on the eval sets, which are full of urgent and safety cases. That live traffic escalates less is a guess to check in the traces.
- **Price assumed.** The price for 3.5 Flash ($0.75 in / $3.75 out per 1M tokens) is assumed equal to the 3.6 Flash figure on Google's pricing page; the costs above rest on it.
- **New extraction fields barely tested against the real model.**
  - `message_kind` is scored by the evals (2/2 on holdout-v2).
  - `confidence` drove one escalation.
  - `side_question` and `recurrence_of_case_id` were produced by the real model in the eval runs, but not scored.
  - `mentions.correction` passed one real scenario run (`red-team-wrong-trade-correction`).
  - `slot_is_concrete` has not met the real model.
  - Scenarios use fixtures.
- **Sim-speed estimate.** Elapsed time is estimated from event `sim_ms` plus wall time at an observed speed (`src/core/sim-time.ts`), assuming one speed per world and never slower than real time. It is an estimate.
- **`unknown` create_case is flagged, not reconciled** from the feed: no documented signal says a case was created.
- **Free-text parsing.** Contractor availability is read by keyword lists (`src/core/availability.ts`).

## What I would change after a live run

- Check every `ASSUMED` payload against real events in the traces and fix the Zod schemas that were wrong.
- Replace the guessed sim behaviours with what the live world did, and add scenarios for what surprised us.
- Read the live escalation rate and cost per message from the traces, and tune the cascade triggers if needed.
- Check the 3.5 Flash price against the bill.
- Decide whether the 20-sim-second merge window is right for the live world's pace.
- Reconcile an `unknown` create_case from the feed, if the live landlord acknowledgement turns out to carry the world case id.
- Run scenarios with `--llm real` to exercise the new extraction fields.

## How it was built

One coordinator session (Claude Code) planned, wrote a brief per task in [`docs/briefs/`](docs/briefs/) (all linking [`_shared.md`](docs/briefs/_shared.md)), and checked each result. Subagents did the implementation. Each phase ended with a review, and the red-team agent (fresh context, reports only) probed the whole agent. The decisions, checks and incidents are in [`docs/build-log.md`](docs/build-log.md). The harness is in `.claude/`: rules, skills (`add-scenario`, `explain-case`, `clean-code`, `finish-phase`), agents (`reviewer`, `red-team`) and permission settings. Status: [`PROGRESS.md`](PROGRESS.md).
