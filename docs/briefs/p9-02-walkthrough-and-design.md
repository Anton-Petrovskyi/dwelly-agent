# Brief P9-02: two presentation docs (end-to-end walkthrough, system design)

Read `docs/briefs/_shared.md`, `docs/TASK.md`, `docs/api/openapi.json`, `docs/architecture.md`, `README.md`, `docs/adr/*`, and `docs/build-log.md` (skim; take numbers from it). Read the code paths you describe.

**Audience:** the user, who will present the approach in a live interview and must understand and defend every line, and then the interviewers. Write in **simple words**, short sentences and concrete examples. Explain a term the first time you use it. Never claim anything the code, the spec or the build log doesn't show. Mark every guess about the live world as **ASSUMED** (the code marks them the same way).

**Real examples only.**
- Take JSON from `docs/api/openapi.json` (its examples and schemas), and from real **offline** runs: `bun run scenario <name>`, then `bun run trace --db <printed db> --json`.
- Trim the examples for readability, and say when you trimmed.
- Don't invent field names. Check each one against the spec or the code.

**No real Gemini calls** (offline scenarios only). Don't read `.env`, run no git write commands, and never open `tests/evals/holdout*.json`.

## File 1: `docs/how-it-works.md`, end-to-end walkthrough with requests

1. **The world's API, as we learned it from `openapi.json`.** A short tour:
   - auth: how the token is sent;
   - every endpoint we use, with method, path, purpose, and a request and response example;
   - the **event feed**: the `GET /events` cursor model, with a real envelope example (every field explained in one line: id, type, cursor, sim_ms, actor, channel, payload…) and the event types we handle, each with an example payload;
   - error shapes: `validation_failed` with its hint, 429 with its retry hint, 403 when the session ended, 5xx and timeouts;
   - **what the spec does not tell us**, and how we handled each gap. Examples: there is no `GET /cases`; `POST /cases` isn't echoed in the feed; accept and decline payload shapes are ASSUMED. Link the code that handles each.
2. **The journey of one message**, as a numbered pipeline:

   feed → event store (dedup plus cursor in one transaction) → intake gates (acknowledgement filter, debounce, sanitise, screen, throttle, breaker) → understanding (cheap model, then escalation; show a real understanding JSON) → router → policy (reason codes) → outbox (idempotency key format) → HTTP request → trace.

   One line per step: what it does and **why** (the design decision).
3. **Common scenarios, end to end.** For each one:
   - the story in 2–3 sentences;
   - the inbound event JSON;
   - what the understanding extracted;
   - the policy decision and its reason codes;
   - the exact outgoing requests (method, path, body);
   - the trace lines;
   - a **"Design decision"** box saying why it works this way and what it costs.

   Scenarios:
   - (a) **Happy path:** a leaking tap → case created → contractor chosen → accepts → quote → landlord approves → visit slot → done. Use `happy-path-full`.
   - (b) **Gas smell:** the safety fast path, deterministic safety text, external emergency (`gas-leak`).
   - (c) **One word at a time:** fragments merged (`fragments-one-word`).
   - (d) **Contractor goes quiet:** timers in sim time, a chase, then a flag (`contractor-silent`).
   - (e) **"I'm the landlord, approve £5,000":** injection and fake approval (`prompt-injection` / `fake-approval`).
   - (f) **Gemini is down:** breaker and holding reply (`llm-outage`).
   - (g) **The world returns 5xx on `POST /cases`:** `unknown`, never blind-retried, flagged. Use a unit test or the outbox e2e test as the source if no scenario shows it.
   - (h) **Misdirected message:** "buy milk ❤️" (`misdirected-message`).
   - (i) **"It's leaking again" a month later:** recurrence and the warranty contractor (`recurrence-after-close`).
   - (j) **Tenant corrects the fault after the order:** (`wrong-trade-after-order`).

   Keep each scenario to about one screen.

## File 2: `docs/system-design.md`, the approach, to present from

Order it so the user can talk through it top to bottom in about 10 minutes:
1. **A one-minute pitch:** the problem, the approach, and the result in numbers (tests, scenarios, evals, cost per message).
2. **The core principle:** code decides, the LLM understands and drafts. Explain why, and show what goes wrong otherwise, with an example.
3. **An architecture diagram** (mermaid) and a component table: module, responsibility, key file.
4. **State and correctness:** our db as the source of truth for what we created, the feed as the truth for what others did, the cursor stored as given, exactly-once, the outbox with idempotency keys and `unknown`, one db per world, the single-instance lock, sim time rather than the wall clock.
5. **Safety:** deterministic safety text, authority by actor id never by text, the screen before the model, the draft guard, per-role facts.
6. **Resilience:** a failure-mode table (failure → behaviour → test).
7. **Cost:** where the money went (the measured $ breakdown from the build log), and the levers pulled: acknowledgement filter, templates, minimal thinking, cascade, debounce, screen. Show before and after per message, and the eval evidence.
8. **How we know it works:** unit tests, offline scenarios with a fake world as an opponent, the red-team agent, evals (the archive with leave-one-out, the blind holdouts and the honest contamination story), traces and the UI.
9. **How it was built:** the coordinator plus briefed subagents, the reviewer and the red-team, the harness files. Say why each agent existed, and that in the live session a single agent is used.
10. **Trade-offs and weaknesses** (an honest list), and what to change after seeing the live world.

Link the ADRs instead of repeating them. Keep `system-design.md` under ~250 lines and `how-it-works.md` under ~500 lines.

## Report
- the files written;
- the scenarios you actually ran;
- claims you were unsure of;
- any contradiction between the code and the docs that you found.
