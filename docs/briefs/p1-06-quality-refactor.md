# Brief P1-06: enforced code limits and a design refactor

Read `docs/briefs/_shared.md` first.

## Why
The user wants clean, short, reusable code that is **enforced by the linter**, not only asked for. They also want it designed with SOLID principles and fitting design patterns. The user must be able to defend every design choice live in the interview. So each pattern must solve a real problem in this code and be explainable in one sentence. **No patterns for show, and no class hierarchies where a function will do.**

Behaviour must not change. All existing tests must stay green, and both scenarios (`bun run scenario smoke-feed`, `bun run scenario rate-limit-storm`) must still pass.

## 1. Enforce limits in `biome.json` (Biome 2.6 already supports these; no ESLint and no new dependency)
| Rule | Source files | Test files (`**/*.test.ts`, `tests/**`) |
|---|---|---|
| `complexity/noExcessiveLinesPerFunction` | `maxLines: 30`, `skipBlankLines: true`, level error | off (`describe` / `it` callbacks are long by nature) |
| `style/noExcessiveLinesPerFile` | `maxLines: 200`, `skipBlankLines: true`, error | `maxLines: 350` |
| `complexity/noExcessiveCognitiveComplexity` | `maxAllowedComplexity: 10`, error | same |
| `complexity/useMaxParams` | `max: 4`, error | same |
Use Biome `overrides` for test files. Generated files stay ignored. If a limit turns out impossible to meet cleanly somewhere, say so in your report with the reason. **Do not add `biome-ignore` comments.**

## 2. Refactor until `bun run lint` is clean (follow the `clean-code` skill in `.claude/skills/clean-code/SKILL.md`)
Expect at least `src/sim/world.ts` (~360 lines), `src/world/outbox.ts` (~300) and long test files. For each violation, refactor rather than squeeze:
- Extract well-named helpers.
- Reuse what already exists: search `src/lib` and nearby modules before writing a new helper.
- Split a module by responsibility.
- Split long test files by behaviour (e.g. `app.events.test.ts`, `app.mutations.test.ts`).

## 3. Design principles to apply (the concrete form for this code)
- **Single responsibility.** One reason to change per module. Likely splits:
  - the sim world → event feed / records (cases, work orders, messages) / fault gate (rate limit, storm, session end);
  - the outbox → store (rows and state transitions) / dispatcher (limiter, calls, classification) / executors (one per kind).
- **Open/closed with registries (Strategy pattern):**
  - event handlers are a `type → handler` registry, so a new event type never touches the loop;
  - outbox executors are a `kind → executor` map, so a new kind is one entry;
  - scenario assertions are a `name → check` map.

  Keep these as plain typed maps of functions.
- **Dependency inversion (ports and adapters, light):** core logic depends on small types it owns (`Clock` = `now()`, `Sleep`, `TraceSink`, the world client type). Concrete things (better-sqlite3, openapi-fetch, pino, the real clock) are wired in one place, the **composition root** `src/agent/main.ts` (and the scenario runner). Phase 2 will add the LLM behind the same kind of adapter.
- **Interface segregation:** a function takes only the dependencies it uses (a narrow `Pick<...>` or a small deps type), not a "god context". `HandlerContext` stays minimal.
- **Liskov:** every fake in `src/testing/fakes.ts` must truly honour the type it stands in for, with no special-casing for tests inside production code.
- Patterns already in the design; keep them recognisable and named in module headers:
  - **Transactional Outbox**: record the intent, then call, then record the result.
  - **Result types instead of exceptions** across boundaries (`parseEvent`, the poll result, `classifyOutcome`).
  - **Token Bucket**: the limiter.
  - **Registry/Strategy**: handlers.
- Prefer factory functions and closures over classes, unless state plus behaviour really belong together.
- DRY with judgement: extract shared logic when it really is the same rule (e.g. backoff, error description, time helpers), not when two lines merely look alike.

## 4. Document the design briefly
Add `docs/architecture.md` (≤ 80 lines): a short mermaid diagram of the event-to-action flow, then a table **pattern / principle → where in the code → why here (one line)**. This is what the user will point at when the interviewers ask "why is it built this way". Don't duplicate CLAUDE.md or HANDOFF.

## Scope
You may edit `biome.json`, `src/**`, `tests/**` and create `docs/architecture.md`. Don't touch `CLAUDE.md`, `.claude/`, `package.json` or `scenarios/*.json`; no agent is running in parallel with you.

## Done when
`bun run check` is green with the new rules, there are no `biome-ignore` comments, and both scenarios pass. Then follow "Before you report back" in `_shared.md`. Also report:
- each file's line count before and after for the files you split;
- what you split and why;
- which patterns you applied where;
- anything you deliberately did **not** abstract, and why.

## Amendment: borrowed ideas for the `clean-code` skill (user-approved, after the skill research)
Before you refactor, add these ideas to `.claude/skills/clean-code/SKILL.md` in our own words. They were gathered from addyosmani/agent-skills, mattpocock/skills and github/awesome-copilot; we copy no text and install nothing. Keep the skill under ~45 lines. Put each idea in the step where it belongs, as one short line:
- Moving complexity somewhere else doesn't reduce it. Count the concepts a reader must hold, not the lines.
- Reuse the canonical helper. If two helpers do the same job, merge them; don't add a third.
- Before adding to a file that is near its cap, split it first, then add.
- Speculative generality (an abstraction with one user, or a hook "for later") gets deleted. This is the concrete form of "no patterns for show".
- Tests: no tautological tests (asserting what the code was just told to do), and refactoring stays out of the red→green step.
- Before declaring done, read the test output and confirm `failed=0`; don't trust a summary line.
You may edit that one file under `.claude/`; the rest of `.claude/` stays out of scope.

## Amendment: four small, explicit behaviour changes (after reviewing P1-05)
The rest of this brief is behaviour-preserving. These four changes are not, and each needs its own test:
1. **Move the scenario runner** from `src/sim/run-scenario.ts` to `src/scenario/` (it imports agent code, and `.claude/rules/sim.md` says the sim never does). Update the `scenario` script in `package.json`; you may edit that one line.
2. **The trace says why.**
   - An `outbox.result` summary line shows the reason, e.g. `send_message → pending (429, retry in 9s)`, `create_case → unknown (timeout)`, `patch_case → failed (HTTP 400: <hint>)`.
   - The trace data keeps the full response as now.
3. **Sim time on outbox traces.**
   - Outbox traces currently show `sim --:--`. Record `sim_ms` on them: use the causing event's `sim_ms` when there is one, otherwise the latest `sim_ms` the agent has seen.
   - Pick the simplest clear source and explain it in the module header.
4. **CLAUDE.md:** the `trace` command line also mentions `--db <path>` (what the scenario runner prints). It's a one-line edit; you may touch only that line of `CLAUDE.md`.
Deferred, don't do: an attempt cap for rows that get 429 forever (the hint-driven retry is correct for a per-minute limit; it is logged for Phase 6).
