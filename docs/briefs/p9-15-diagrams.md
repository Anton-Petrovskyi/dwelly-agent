# Brief P9-15: DIAGRAM.md, the system explained in a series of diagrams

Read `docs/briefs/_shared.md` and `CLAUDE.md`. Then read the sources of truth. The diagrams must match them, never invent:
- `docs/system-design.md` (the decision index D1–D24, and every decision's Problem → Decision → How → Why → Cost);
- `docs/architecture.md` (modules, reason codes, inbound protection, outbound safety);
- `docs/how-it-works.md` (the API tour, the 17-step pipeline, scenarios);
- `INTRO.md`;
- `docs/adr/*.md`;
- `src/core/stages.ts` (the stage machine);
- `src/db/schema.ts`.

Check anything unclear in `src/`.

**Audience:** the user, presenting the system to the interviewers (engineers) in a live 60-minute session. They scroll from one diagram to the next and explain each part. Plain words, a helicopter view, no jargon without a one-line gloss.

**Goal:** a new file at the repo root, `DIAGRAM.md` (exactly this name, upper-case `DIAGRAM`, lower-case `.md`). It holds **several focused Mermaid diagrams**, one idea each, not one giant chart. Under **every** diagram:
- **Blocks:** one line per box: what it is and what it is used for.
- **Arrows:** one line per arrow, numbered to match labels on the diagram (A1, A2, …): what flows along it and why.
- **Decisions here:** the design decisions this part embodies, each as one line, "what we chose: the problem it solves", with a link to its D-number in `docs/system-design.md` or its ADR.
- **Say:** one or two sentences the user can say out loud for this diagram.

Label arrows with their number on the diagram itself, so the comments can refer to them.

## Diagrams, in this order
1. **The big picture.** The world API (tenant, landlord and contractor actors behind it), our agent, SQLite (one db per world), Gemini, and the tools around it: `trace` CLI, trace UI, `api:docs`, the local sim, scenarios. Who talks to whom.
2. **One message's journey** (the pipeline). Feed poll → event store (events and cursor in one transaction) → intake gates → understand (model) → route → decide (policy) → outbox → world → trace. Mark clearly that the LLM box produces facts only and code decides.
3. **The loop's rhythm.** Poll, process, turn work (timers, raises, human-review notices), send the outbox, then rest: poll again at once, wait `POLL_INTERVAL_MS`, or back off. Also: wall time versus sim time.
4. **Intake gates in detail.** Debounce (merging fragments), acknowledgement filter, greeting/hours filter, sanitise, screen (attack / mixed), throttle (per sender and global), breaker. For each gate: what it stops or answers, and whether the model is called.
5. **Understanding and the model cascade.** Flash-Lite first, escalation reasons to 3.5 Flash, Zod validation, the "facts form", fixtures offline, cost per message, what happens when the model is down (retries, breaker, holding reply, safety keywords from code).
6. **Routing a message to a case.** Own case, named case, contractor's work order, landlord awaiting approval, new report, recurrence of a closed case, not-for-us (misdirected, off-topic, spam).
7. **The case stage machine** (`stateDiagram-v2`). Every stage and allowed move from `stages.ts`: the main path, the side endings, the backward moves (decline/silence back to selection, approval withdrawn, "still not fixed" callback), and the "needs a person" flag as a separate marker, not a stage.
8. **A full repair as a sequence** (`sequenceDiagram`). Tenant, agent, world, contractor, landlord: report → case → work order → accept → quote → approval → slot → visit → done → confirm → closed. Show where the money rule sits (only the landlord actor approves).
9. **Contractor choice and silence.** Ranking (trade, Gas Safe, availability for the urgency, rating, warranty, requested contractor), excluded contractors, timers in sim time, the chase, the hand-over, no suitable contractor → a person.
10. **The outbox and reliability.** Intent recorded before the call, idempotency key from the cause, statuses pending / succeeded / failed / unknown, never blind-retry a POST, reconcile from the feed, 429 handling, `DRY_RUN`, the single-instance lock, crash and restart.
11. **Safety.** Hazard keywords and safety blocks owned by code, gas → external emergency (never a contractor), urgency only up on facts, down only with guards, injection and fake approvals ignored, the draft guard on outbound text.
12. **Talking to people.** Templates versus model drafts, the message budget, empathy and priority-demand handling. P9-14 is being built in parallel: read `docs/briefs/p9-14-priority-pressure-and-tone.md`, describe it as built only if its code is in `src/` when you write (check `src/llm/draft-guard.ts` and `src/core/reasons.ts` for `PRIORITY_REQUEST_ACKNOWLEDGED`), otherwise mark it "(in progress)".
13. **Data model** (`erDiagram`). The 11 tables and their links: events, agent_state, cases, work_orders, conversations, case_messages, outbox, timers, landlord_caps, intake_log, traces. One line per table on what it is for.
14. **Observability.** Traces → `bun run trace` / `--surprises` / the trace UI (conversation view, dialogue only, stage journey, needs-a-human panel, person colours) → how a person finds and explains a decision.
15. **Cost.** Where money is spent and saved: the cascade, minimal thinking, templates, ack and greeting filters, throttle, offline fixtures. Use the real figures from `PROGRESS.md` and `docs/system-design.md`.
16. **How it was built and tested** (short). Briefs → subagents → verification → build log; unit tests, 50+ offline scenarios, red team, evals and the blind holdout.

## Format rules
- Start with a 5-line intro and a table of contents linking every diagram.
- Mermaid only (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`), and keep each diagram readable: about 15 boxes at most. Split rather than cram.
- Use short labels in boxes; detail goes in the comments under the diagram.
- **Every diagram must render.** Avoid characters that break Mermaid in labels (unquoted parentheses, `;`, `#`, `&`); wrap labels in quotes where needed. Validate them: if `npx -y @mermaid-js/mermaid-cli` would need a download, **don't install anything**. Instead, re-read each diagram against the Mermaid syntax rules carefully, and keep the syntax conservative.
- Add one line at the top saying the diagrams render on GitHub, and in VS Code with a Mermaid preview extension.
- Link `DIAGRAM.md` from `README.md` and `INTRO.md` with one line each, near their existing top links. Re-read those files right before editing, because P9-14 is editing them in parallel.

**Constraints:** documentation only, so no `src/` changes. Don't read `.env`, run no git write commands, add no dependency, and don't open the holdout files. Make no real Gemini calls. Leave the running servers alone.

## Report
Use `_shared.md`'s format: the list of diagrams with one line each, any facts you couldn't confirm in code, and how you checked the Mermaid syntax.
