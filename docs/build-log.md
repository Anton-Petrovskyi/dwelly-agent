# Build log

How this repo was built: what the coordinator (Claude Code, Opus) briefed, what the subagents returned, and how each result was checked. History is kept, not cleaned.

Roles: the user decides and runs every git write command. The coordinator plans, writes briefs (`docs/briefs/`), and verifies. Subagents implement.

---

## 2026-12-10 · Phase 1 kickoff

### Inputs read in full

`docs/TASK.md`, `docs/HANDOFF.md`, `docs/api/openapi.json`, `docs/api/history.json` (15 cases).

### Versions checked (`npm view`, Node 22.14.0, Bun 1.2.21)

- Every package's `engines` field accepts Node 22.14. Hono 5 and Vitest 5 need ≥ 22.12.
- **TypeScript 5.9.3, not 7.0.2:** `openapi-typescript@7.13.0` has peer `typescript ^5.x`.
- **@types/node 22.20.7, not 26.x:** match the runtime we actually run.
- `ai@7.1.4` and `@ai-sdk/google@4.0.137` accept zod ^4.1.8 (peer); deferred to Phase 2.

### User decisions

| Question     | Answer                                                                                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dependencies | Approved the pinned list, plus `@types/better-sqlite3@9.6.0` and `pino-pretty@13.2.0` (both outside HANDOFF §8)                                                 |
| Gemini tier  | Paid (prepaid): evals may run a few in parallel                                                                                                                 |
| `DRY_RUN`    | Yes: trace proposed mutations without sending them, for the first live minutes                                                                                  |
| `.claude/`   | Commit it (only `settings.local.json` ignored)                                                                                                                  |
| DB           | One SQLite file per world: `data/world-<sha256(url\|token)[:12]>.db` (replaces HANDOFF's `DATABASE_URL`)                                                        |
| Workflow     | "You work as coordinator, so all work is executed by subagents." Harness files will be reviewed: lean, current best practice. Use skills to raise code quality. |

### Research: Claude Code harness best practice (subagent: claude-code-guide)

Brief: report current official guidance with doc URLs on CLAUDE.md, `.claude/rules`, skills frontmatter, subagent frontmatter, permission syntax (allow `bun run *`, read-only git, deny `.env*`) and a PostToolUse formatter hook. It returned facts with sources (code.claude.com/docs: memory, best-practices, skills, sub-agents, permissions, hooks-guide). Key points adopted:

- CLAUDE.md under 200 lines, only what Claude can't infer (no file map, no architecture tour); no IMPORTANT/caps piling.
- Scoped instructions go to `.claude/rules/*.md` with `paths:` frontmatter; multi-step procedures go to skills (`.claude/skills/<name>/SKILL.md`; `.claude/commands/` is legacy).
- Rules that can't have exceptions are enforced, not just written: permission deny/ask rules and hooks.
- Items it flagged as unverified: the Biome command in the hook, the `**/.env.*` glob, how `bunx` is handled. The harness brief asks the next agent to test these.
  Verified myself: `jq` exists at `/usr/bin/jq` (the hook can use it).

### Plan for Phase 1 agents

1. **P1-01 foundation**: tooling, env, typed client, event envelope, logger, db. Runs alone; everything else depends on it.
2. In parallel after P1-01: **P1-02 fake world** (`src/sim`), **P1-03 agent runtime** (poll loop, outbox, limiter, traces, trace CLI), **P1-04 harness** (CLAUDE.md, `.claude/`).
3. **P1-05 integration**: scenario runner + end-to-end tests (exactly-once across restart, 429 storm, 403).
4. **P1-06 review**: a fresh agent runs the `code-review` skill on the whole diff without my conclusions; fixes go back to an implementer.
   Every implementer runs the `simplify` skill on its own changes before reporting (`_shared.md`).

---

### P1-01 foundation

Brief: [`docs/briefs/p1-01-foundation.md`](briefs/p1-01-foundation.md) (+ [`_shared.md`](briefs/_shared.md)).

Result (subagent report, summarised):
- Built: package.json (exact pins), tsconfig, biome, vitest, drizzle config, `.env.example`, `src/config/env.ts`, `src/logger.ts`, `src/world/{client,event-schema,openapi.gen}.ts`, `src/db/{schema,client,world-db-path,migrate,reset}.ts`, migration `0000_init`, 5 test files / 16 tests.
- **better-sqlite3 install:** bun ignores the package's `gypfile:false`, runs an implicit `node-gyp rebuild`, and that fails. `trustedDependencies: []` is not persisted in `bun.lock`. Fix: `bunfig.toml` `[install] ignoreScripts = true` (none of our deps needs a lifecycle script). The comment in the file explains why.
- **Incident:** its first `bun run format` also reformatted Markdown/JSON under `docs/` (Biome 2.6 formats both). It restored HANDOFF/TASK/api JSON from the git index. My briefs and this log kept formatting-only changes (blank lines, padded tables). Biome now ignores `docs` and `**/*.md`.

Coordinator verification:
- `git diff -- docs/HANDOFF.md docs/TASK.md docs/api .gitignore` is empty (worktree == staged), so the restore is good.
- `bun run check`: tsc clean, Biome 19 files clean, Vitest 5 files / 16 tests pass.
- Read `package.json`, `bunfig.toml`, `biome.json`, `env.ts`, `event-schema.ts`, `client.ts`, `db/client.ts`, `world-db-path.ts`, `schema.ts`, `.env.example`: they match the brief, have clear headers and short functions.
- Findings, each turned into a brief amendment:
  1. The envelope rejects unknown `channel` values and non-strict `occurred_at`. Invalid envelopes are skipped, so one surprise value live = a silently dropped tenant message. → P1-03 makes inbound parsing lenient and traces `event.unexpected_shape`.
  2. `.env.example` uses token `local-sim-token`, while the P1-02 brief said `sim-token`. → P1-02 aligned to `.env.example` (port 4010).

---

### P1-02 fake world and P1-03 agent runtime (parallel)
Briefs: [`p1-02-fake-world.md`](briefs/p1-02-fake-world.md), [`p1-03-agent-runtime.md`](briefs/p1-03-agent-runtime.md). Disjoint folders (`src/sim` + `scenarios/` vs `src/agent` + `src/world/{outbox,limiter}` + `src/trace`), so no worktree isolation is needed.

P1-02 result (subagent report, summarised): `src/sim/{world,reactions,app,request-schemas,scenario-schema,default-contractors,main}.ts`, 2 scenarios, 32 tests.
- Every guess is marked `ASSUMED` in code: payload shapes, error codes other than `validation_failed`, check order (auth → session end → rate limit → validation → 404), default rate limit 30/min, a default landlord actor, unscripted contractors accept at £150.
- Shape choice: `contractor_behaviour: { [id]: { response, quote_gbp? } }`.
- Its simplify pass ran 4 review agents and applied a `{ notFound }` result type, a single `catchUp()` release point, and a single history read.
- It flagged that the `.env.example` comment "any non-empty token works against the sim" is wrong: the sim only accepts `SIM_TOKEN`. → To fix in P1-05.

Coordinator verification: `bunx vitest run src/sim` gives 32/32. Read the `world.ts` header and every `ASSUMED` marker (12). Sizes are reasonable (`world.ts` 359 lines is the largest). Full `check` waits for P1-03, which is still editing shared lint scope.

### Plan change (user request): red-team passes
The user asked for a fresh AI agent that tests the agent's behaviour the way the interviewers will, so we can decide which improvements to do now and which to keep for later.
- **Phase 1:** P1-04 defines `.claude/agents/red-team.md`. It has a fresh context, writes adversarial `scenarios/red-team-*.json`, runs them, and reports in `docs/red-team/<date>-<phase>.md` with a **fix now / later** triage. It reports only, never fixes.
- **End of Phases 3, 4, 5:** a short red-team pass on what each phase added.
- **Phase 6:** a full pass. Each fix-now item becomes a failing scenario, then a fix (via the HANDOFF §11 loop: trace → hypothesis → brief → failing scenario → fix → rerun). Later items go to the README's known weaknesses.

P1-03 result (subagent report, summarised): `src/agent/{event-store,poller,handlers,process,loop,main}.ts`, `src/world/{outbox,outbox-outcome,limiter}.ts`, `src/trace/{store,format,cli}.ts`, `src/db/agent-state.ts`, `src/lib/{backoff,describe-error,time}.ts`, `src/testing/fakes.ts`. Also made event parsing lenient (the amendment) and traces `event.unexpected_shape`.
- Deviation, accepted: a handler's work and `processed_at` are not in one transaction (handlers are async, better-sqlite3 transactions are sync). The outcome + trace commit together after the handler; a crash re-runs the handler, which is safe because outbox keys derive from the event id.
- Deviation, accepted: there is no injectable executor map; tests inject `fetch` into the real client instead, which exercises more real code.
- Its own choices: `IDEMPOTENT` is a `Record<OutboxKind, boolean>` (a new kind can't skip the decision); `dispatchDue` returns instead of sleeping when the limiter refuses, so polling is never blocked by mutations.

Coordinator verification:
- `bun run check`: 13 files / 94 tests pass, lint 53 files clean.
- Read `outbox-outcome.ts` line by line against the brief's decision table: every row is covered (2xx, 429 hint → Retry-After → backoff, 403, 400/404, ambiguous non-idempotent → `unknown`, idempotent retry capped at 5).
- Read `process.ts` and `loop.ts`: crash recovery runs first, one failing handler can't block the feed, and sleep and clock are injected.
- Noted, not fixed now:
  - (a) while reads fail, `dispatchDue` doesn't run (acceptable: no network means no mutations either);
  - (b) an `in_flight` patch becomes `unknown` on restart, though resending it would be safe;
  - (c) the agent proposed an event-scoped `ctx.enqueue(localKey, intent)` so handlers can't forget event-derived keys. **Adopt it in Phase 3**, when the first handler enqueues.

---

### P1-04 harness and P1-05 integration (parallel)
Briefs: [`p1-04-harness.md`](briefs/p1-04-harness.md) (now includes the red-team agent), [`p1-05-integration.md`](briefs/p1-05-integration.md) (+ amendments below). Disjoint files: `CLAUDE.md`, `.claude/`, `.gitignore` vs `src/sim/run-scenario.ts`, the scenario schema, `tests/e2e`, `.env.example`.

### Plan change (user requests): enforced limits, SOLID and patterns, written into the Claude config
The user asked for short files and functions, enforced by lint rules; refactoring toward reuse; SOLID and design patterns; and all of it listed in the Claude config files.
- **Linter:** the user said ESLint, but Biome 2.6 (already installed) has the same rules in stable groups: `noExcessiveLinesPerFunction`, `noExcessiveLinesPerFile`, `noExcessiveCognitiveComplexity`, `useMaxParams` (checked in `node_modules/@biomejs/biome/configuration_schema.json`). So there is no new dependency and no second linter. Limits: 30 lines/function (blank lines skipped), 200 lines/file (350 for tests), cognitive complexity 10, max 4 params. No `biome-ignore` allowed.
- **New brief:** [`p1-06-quality-refactor.md`](briefs/p1-06-quality-refactor.md) turns the rules on, refactors until lint is clean, applies SOLID in a concrete form (SRP splits of `sim/world.ts` and `outbox.ts`; registries for handlers, executors and assertions; ports wired in a composition root; narrow deps), and writes `docs/architecture.md` (pattern → where → why). Guard: a pattern only if it solves a real problem here and is explainable in one sentence (HANDOFF §1: simple designs you can defend). It runs after P1-04 and P1-05, because it touches their files.
- **Sent to the P1-04 agent mid-task (2 messages):**
  - `.claude/rules/code-style.md`: the limits, "refactor, never suppress", reuse-first, a short Design section (SOLID and patterns);
  - `CLAUDE.md`: one line pointing to `biome.json`;
  - the `finish-phase` skill runs the `simplify` skill first;
  - the `reviewer` agent flags duplicated logic.

Updated order: P1-04 ∥ P1-05 → **P1-06 refactor** → **P1-07 review** (a fresh agent with the `code-review` skill) → finish.
- **Third message to P1-04 (user: "maybe download a skill or create one for coding best practices"):** we create our own `.claude/skills/clean-code` and download none. Why: a third-party skill becomes instructions in our sessions (it would need a full review anyway); generic advice would conflict with our limits and the "no patterns for show" guard; a repo-specific skill shows ownership. Split per the docs: `rules/code-style.md` = short always-on constraints; `skills/clean-code` = the refactor procedure (lint → reuse search → smallest fix → tests → never suppress → name the pattern and update `docs/architecture.md`). P1-06 will use this skill for its refactor.
- **Skill research (user: "use the matching skill to research new skills"):** a read-only subagent uses the `find-skills` skill to search for TypeScript, clean-code, SOLID, review and testing skills (including Anthropic's official ones). It reads the actual SKILL.md of the best 3–6 and reports fit, conflicts with our limits, and risks (scripts, remote fetches, broad tools, rule overrides). **It installs nothing**; the user decides between install, borrow ideas, or skip.

---

### P1-04 harness: result and verification
Report (summarised): `CLAUDE.md` (45 lines), `.claude/settings.json`, `rules/{code-style,testing,sim}.md`, `skills/{add-scenario,explain-case,write-brief,finish-phase,clean-code}`, `agents/{reviewer,red-team}.md`, and `.gitignore` + `CLAUDE.local.md`. All three mid-task amendments are in.
- Where it followed the docs over my brief:
  - explain-case is read-only through `disallowed-tools` (`allowed-tools` only pre-approves);
  - red-team gets a fresh context through `omitClaudeMd`;
  - red-team writes are path-scoped by a PreToolUse hook in its frontmatter (exit 2 blocks);
  - `.env` is protected by deny `Read(.env)`, `Read(.env.*)`, then `Read(!.env.example)`.
- Its own choices:
  - only the listing forms of `git branch` are allowed (`git branch *` would allow `-D`);
  - `Edit(openapi.gen.ts)` is denied;
  - edits to migrations ask.
- It tested the hook by hand:
  - it formats `.ts`; it leaves `docs/`, generated files and `.sql` untouched;
  - it needed a `cd "$CLAUDE_PROJECT_DIR"` first, because otherwise Biome used a default config;
  - the red-team write guard: allowed paths exit 0, everything else and `..` paths exit 2.

Coordinator verification:
- Read every file. CLAUDE.md has no file map; it covers commands, invariants and how we work. Rules are path-scoped; skills reference only existing scripts.
- Two claims conflicted with the earlier research, so a claude-code-guide agent checked them against the official docs, with quotes:
  - `omitClaudeMd`: **confirmed** (sub-agents.md), but it needs Claude Code **≥ 2.1.271**. Installed: **2.1.208** (`claude --version`), so it is ignored for now. → Asked the user to run `claude update`. Until then red-team loads CLAUDE.md, while its prompt still forbids reading the design docs.
  - `!` negation in the deny list: **mechanism confirmed** (permissions.md, "a deny pattern that starts with `!` is a gitignore negation… carves out of rules listed before it"). Our exact `.env.example` shape is an inference, so I **tested it live**: I created a dummy `.env.zz-permission-test` (no secret). Read → **denied** ("denied by your permission settings"); `.env.example` → readable. Dummy deleted.
  - Also confirmed: `disallowed-tools` exists for skills; subagent `hooks` with exit 2 block the call.
- Project skills now appear in the session's skill list (add-scenario, clean-code, explain-case). write-brief and finish-phase are hidden from the model, as intended (`disable-model-invocation`).
- Open: Bash deny rules match commands as written (`git -C . push` would pass), and there is no sandbox. Accepted for an interview repo; the user runs git anyway.

### Skill research: result and user decision
Report (summarised): searched skills.sh and read about 28 SKILL.md files through `gh api` (nothing installed; it avoided `npx` because npx downloads code). Anthropic's official skills have nothing on clean code or TypeScript. The community ones that conflict with our rules: `solid` ("ALWAYS", mandatory classes and value objects), wondelai/sickn33 clean-code (class- and exception-centric). gemini-api-dev targets `@google/genai`, not `@ai-sdk/google`, and silently swaps models.
**User decision: "do as you've recommended":**
1. **Phase 2:** install `vercel/ai@ai-sdk` + `vercel/ai@migrate-ai-sdk-v6-to-v7` (official; they stop Claude writing v6 AI SDK code from memory). Add a guard note: never auto-install packages; ignore its AI Gateway push.
2. **Now:** borrow six ideas into our `clean-code` skill, in our own words → amendment to P1-06.
3. **Later phases:** an ADR template and "match the existing convention" (Phase 7); a binary pass/fail judge + golden set (Phase 2 evals); an OWASP LLM01/05/06 checklist (Phase 6 injection defence).

### P1-05 integration: result and verification
Report (summarised): new `src/scenario/{harness,settle,clock,assertions}.ts`, `src/sim/run-scenario.ts`, `src/lib/{sleep,positive-number}.ts`, and `tests/e2e/{exactly-once,outbox,scenarios}.test.ts`. The `expect` schema is strict (exact counts keyed by the db enums). `seed_outbox` is test-only (create_case/send_message, bodies validated by the sim's request schemas). The trace CLI gains `--db`. The `.env.example` comment is fixed.
- Decisions:
  - a shared **virtual clock** for sim and agent, so a run takes ~0.7s and is deterministic (`--speed N` uses real time);
  - the runner hooks the loop's injected `sleep`, so `src/agent` needed no change;
  - the crash test uses a clock that throws between handler and `saveOutcome`, with a precondition that fails loudly if the order changes.
- It found no bugs in P1-01..03.

Coordinator verification:
- `bun run check`: Biome 66 files clean; Vitest **17 files / 115 tests pass**.
- `bun run scenario smoke-feed`: **PASS 6/6** (6 events each processed once, cursor 11, unknown type included).
- `bun run scenario rate-limit-storm`: **PASS 6/6** (outbox: 4 succeeded + 2 blocked_session_ended; sim mutations: create_case 2, send_message 2, so no duplicates).
- Read the storm trace with `bun run trace --db …`: a 429 sets the row back to pending, the retry ~9s later (the hint) succeeds, the 403 blocks, the next intent is blocked without an attempt. Matches the design.
- Findings → P1-06 amendment:
  1. the runner lives in `src/sim` but imports agent code (breaks the sim rule) → move it to `src/scenario/`;
  2. `outbox.result` lines don't say *why* (`pending` without "429, retry in 9s"), which is weak for "show us why from your traces" → reason in the summary;
  3. outbox traces have no sim time (`--:--`);
  4. CLAUDE.md lacks `trace --db`.
- Deferred to Phase 6: an attempt cap for rows that get 429 forever.

---

### P1-06 refactor
Brief: [`p1-06-quality-refactor.md`](briefs/p1-06-quality-refactor.md): Biome limits on, refactor to fit with SOLID and patterns, `docs/architecture.md`, borrowed clean-code ideas, the four explicit changes above. Runs alone, because it touches everything.

P1-06 result (subagent report, summarised):
- `biome.json` enforces 30 lines/function, 200 lines/file (tests: function cap off, 350/file), complexity 10, max 4 params.
- Splits by reason to change:
  - `sim/world.ts` 359 → 109 + event-feed / records / cast / fault-gate / sim-clock;
  - `world/outbox.ts` 302 → 172 + outbox-store / executors / reason;
  - `sim/app.test.ts` 450 → events / mutations / faults.
- Registries: executors, scenario checks, trace summaries. Every outbox row change goes through `transition()` (row + trace in one transaction).
- `docs/architecture.md` (48 lines): a mermaid flow, then pattern → where → why.
- `clean-code` skill: the six borrowed ideas added (24 lines).
- The four explicit changes, each with a test:
  1. the runner moved to `src/scenario/main.ts`, guarded by `src/sim/boundaries.test.ts` (it fails if the sim imports agent code; checked with a probe file);
  2. trace reasons (`pending (429, retry in 9s)`, `unknown (timeout)`, `HTTP 400: <hint>`);
  3. sim time on outbox traces (read from the db at trace time);
  4. `--db` in CLAUDE.md.
- Deviation, accepted: the sim uses small classes (in-memory state + rules; Biome counts nested closures toward the 30 lines). The agent stays functions over SQLite. Documented in architecture.md.

Coordinator verification:
- `bun run check`: Biome **82 files clean**, Vitest **22 files / 129 tests pass**.
- Both scenarios **PASS 6/6**.
- `grep biome-ignore src tests`: 0.
- Largest source file 176 lines.
- Read `biome.json` limits and overrides, and all of `docs/architecture.md`.
- Open: `.claude/rules/testing.md` doesn't list the new `src/testing/sim-app.ts` → goes to the fix step after review.

---

### P1-07 review (two independent reviewers, parallel)
1. The project's own `reviewer` subagent (`.claude/agents/reviewer.md`); this also exercises the harness we built.
2. A general-purpose agent running the built-in `code-review` skill on the Phase 1 code.
Neither gets my findings, only what to review, so their reads aren't anchored on mine. Everything is still uncommitted/untracked, so the targets are named as paths.

P1-07 results:
- **`code-review` skill (high):** no critical findings. 6 important ones, which the agent checked against the code itself: patch recovery → `unknown`; dispatch skipped on poll failure; 429s spend the patch retry budget; busy loop on re-delivered pages; false fail of the empty-feed assertion; the local sim restart reuses the old db. Plus 4 nits.
- **Project `reviewer` agent:** no blockers. 4 majors: two processes per db + abort not honoured + non-atomic claim; 429s count toward the cap; the queue isn't FIFO (an older patch can overwrite a newer one, a message can overtake its `create_case`); no loop-level test of crash recovery. Plus 13 minors, among them a strict `actor` that contradicts the leniency rule, hint parsing taking the first number, two separate composition roots, and the sim importing the db schema. `bun run check` green.
- **Overlap** (found independently by both): 429 retry budget, busy loop, unused exports, trace CLI header. The harness's own reviewer worked as intended: it followed its rules and gave failure scenarios.

Coordinator triage → [`p1-08-review-fixes.md`](briefs/p1-08-review-fixes.md):
- **Fix now:** everything that can bite in a live run (single instance + atomic claim + abort; 429 budget; FIFO; idempotent crash recovery; parse-by-status; hint anchoring; dispatch on poll failure; no busy loop; world-reset detection; lenient actor; one wiring helper with required handlers), plus small cleanups. Every behaviour fix is test-first.
- **Deferred:** the handler trace written twice after a crash re-run (harmless); `ctx.enqueue` (Phase 3); a 429-forever cap (Phase 6).

P1-08 result:
- All items A–G are done, each behaviour fix test-first. The tests that failed first are listed in its report; two hung on the old code (busy loop, world reset).
- New: `instance-lock.ts`, `runtime.ts` (`createAgentRuntime`, one wiring for agent and runner), `outbox-recovery.ts`, `outbox-types.ts`, and migration `0001` (`ambiguous_failures`, generated).
- Coordinator verification: `bun run check` **27 files / 166 tests pass**, Biome 92 files clean, both scenarios **PASS 6/6**, no `biome-ignore`, the migration is drizzle-generated, no stray lock files.
- Its open point: world-reset detection can't fire against our sim (on an empty page the sim echoes `after`, per the spec). → Documented instead: a CLAUDE.md line plus a sim startup hint, "restarted the sim? run `bun run db:reset`". Done by a small Sonnet agent; `check` still green.

## Phase 1: closed (2026-12-10)
- **Works:**
  - exactly-once consumption across restart and crash (e2e tests);
  - cursor gaps;
  - the outbox: 429 hint backoff, 403 session end, `unknown` for ambiguous non-idempotent calls, idempotent recovery, FIFO, atomic claim, single-instance lock;
  - `DRY_RUN`; traces with reasons and sim time; `bun run trace [--db]`;
  - the fake world with 2 scenarios; the harness (CLAUDE.md, rules, 5 skills, reviewer and red-team agents, enforced permissions and hooks).
- **Stubbed:** no business handlers yet (every event → discovery trace). Sim reactions are `ASSUMED`.
- **Suggested commit** (the user runs it; the user said to continue autonomously, so the phases accumulate uncommitted):
  ```
  git add .gitignore CLAUDE.md .claude/settings.json .claude/rules .claude/skills .claude/agents \
    docs/briefs docs/build-log.md docs/architecture.md \
    package.json bun.lock bunfig.toml tsconfig.json biome.json vitest.config.ts drizzle.config.ts .env.example \
    src tests scenarios
  git commit -m "Phase 1: plumbing — event store, outbox, traces, fake world, Claude Code harness"
  ```

## Lean approach from Phase 2 (user request, 2026-12-10)
The user reported ~27% of the 5h usage window spent and asked for a per-phase estimate and a cheaper approach.
- Measured from subagent token reports: Phase 1 cost ~2.3M tokens. Only ~0.66M of that was building. One-offs: harness + docs research + claim checks ~340k, skill research ~110k, a mid-phase refactor ~250k, a double review + fix round ~490k; coordination ~400k.
- Estimate for the remaining phases: ~2.8M with the current approach, ~1.7M lean.
- Changes:
  1. no `simplify` skill inside each implementer (4 agents per run); `_shared.md` updated;
  2. one reviewer per phase;
  3. **Phases 3 + 4 merged** into one brief;
  4. red-team after Phase 5 + the full pass in Phase 6 (not after 3, 4 and 5);
  5. Sonnet for mechanical and doc work, Opus for core logic;
  6. the coordinator reads reports and risky diffs only, with shorter log entries.
- Kept: test-first fixes, `check` at each step, an independent review per phase, red-team before the end.
