# Brief P9-04: INTRO.md, the whole project for a newcomer, in interview order

Read `docs/briefs/_shared.md`, `docs/TASK.md`, `README.md`, `docs/system-design.md`, `docs/how-it-works.md`, `docs/architecture.md`, `docs/adr/*`, `docs/demo-script.md` and `docs/build-log.md` (skim; take facts and numbers from it). Read code to confirm anything you describe.

**Audience:** a person who knows nothing about the project, and the user, who will use this file as the **order in which to explain the project in the interview**. By the end the reader should understand what the project is, how it works end to end, which design decisions were made and why, how we know it works, and how it was built.

**Style:**
- Simple words and short sentences. Explain each term the first time it appears, and add a glossary at the end.
- Every section builds on the previous one: never use an idea before it has been introduced.
- Give a concrete example in every section: a real message, a real JSON snippet, a real trace line, from the docs above or from an offline scenario run.
- Every section ends with two short lines:
  - **Say:** the one or two sentences to say in the interview;
  - **Show:** the file, command or UI view to put on screen (for example `bun run trace <case>`, `src/core/policy.ts`, the needs-human panel).
- Link to `system-design.md`, `how-it-works.md` and the ADRs for depth instead of repeating them. INTRO must still stand alone as a story.
- Claim nothing the code, tests or build log don't show. Mark live-world guesses as ASSUMED.

## Required order (you may merge or split sections, but keep this flow)
1. **What this is, in 30 seconds:** the problem (a property manager's job, the 5-rung ladder from TASK.md) and what we built.
2. **The world we talk to:** the event feed, what an event is (fields), the cursor as a bookmark, simulation time, the REST actions (cases, work orders, messages), and what the spec doesn't tell us.
3. **The big idea:** code decides, the LLM translates (text → validated facts, decisions → words). Why, with an example of what goes wrong otherwise. Wording: "facts", not "events".
4. **The journey of one message, simply:** feed → store → intake gates → understand → route → decide → outbox → world → trace. One line each, then a short worked example: a tenant's leak report.
5. **A case's life:** the stage state machine, as a mermaid diagram from `src/core/stages.ts`, with each stage in plain words and an example run through them (`happy-path-full`).
6. **Choosing and managing a contractor:** selection rules, accept and decline, quotes, landlord approval and caps, outlier quotes, visit slots (concrete times only).
7. **Talking to the world safely:** the outbox, idempotency keys, never blind-retrying, `unknown`, rate limits, one db per world, the dry-run db, the single-instance lock.
8. **Time and waiting:** sim time, durable timers, one chase then a flag, the reply waits.
9. **Safety and trust:** fixed safety text, authority from the actor's role, the screen before the model, the draft guard, per-role facts, misdirected and spam messages.
10. **When things go wrong:** a failure-mode table (user silent, floods, fragments, LLM down, 5xx, 429, 403, restart), each with its behaviour and test.
11. **Memory:** the open case's history, case facts from the db, recurrence within 90 days.
12. **Cost:** where the $ went (the measured breakdown), and the levers pulled: acknowledgement filter, templates, minimal thinking, cascade, debounce, screen. Before and after per message.
13. **How we know it works:** unit tests, offline scenarios against a fake world that is an opponent, fixtures versus `--llm real`, the red-team agent, evals (archive leave-one-out, the blind holdouts, the honest contamination story), traces, the UI and `--surprises`. Current numbers.
14. **How it was built:** the coordinator plus briefed subagents, the reviewer and the red-team, the harness files (`CLAUDE.md`, rules, skills, agents, hooks, permissions), the build log. Say why each agent existed, and that in the live session one agent is used.
15. **Weaknesses and what I'd change after the live run:** honest.
16. **Interview run-of-show (60 min):** a step plan.
    - Connect: dry run → `trace --surprises` → go live.
    - Watch the first cases in the UI.
    - When something odd happens: the trace and `explain-case`.
    - The new-requirement flow: brief → one agent → scenario → check → trace.
    - The review talk track, as an ordered list pointing back to the sections above.
17. **Likely questions with short answers:** about 15. For example: why not let the LLM call tools? Why SQLite and not a queue broker? What happens if `POST /cases` times out? How do you know the triage is good? Why so many subagents? What would break first at scale? How much does a message cost?
18. **Glossary.**

**Length:** aim for about 500–700 lines. Rather a clear story than exhaustive coverage.

**No real Gemini calls** (offline scenarios only). Don't read `.env`, run no git write commands, and don't open `tests/evals/holdout*.json`. Write the file at the repo root as `INTRO.md`, and link it from the top of `README.md` with one line.

## Report
- the files written;
- the scenarios you ran;
- claims you were unsure of;
- contradictions you found between the docs and the code.
