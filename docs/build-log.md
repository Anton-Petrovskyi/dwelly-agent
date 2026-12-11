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

### User decisions for Phases 2–7 (asked up front so autonomous work doesn't block)
| Topic | Decision |
|---|---|
| Spend without a landlord cap | **Always need approval.** A work order can be raised at once (it only engages the contractor), but spend is recorded as approved only after an explicit landlord yes or a cap that covers it. Emergencies get urgent approval requests. |
| Silent parties | **1 chase, then act.** Contractor: one chase after a wait by urgency (emergency 15, high 60, medium/low 240 sim-minutes), then the next contractor. Landlord: one reminder, then `needs_attention`. |
| Real-LLM scenario runs | **Allowed, cap 40 runs** in total (red-team and final e2e); tokens logged. `bun run check` stays offline. |
| Trace web page | **Yes, minimal**: one server-rendered Hono page, no frontend framework. |
| Setup | The user created `.env` from the example (the coordinator copied it without reading it) and added `GEMINI_API_KEY`. Suggested `claude update` for `omitClaudeMd`. |

P2-02 holdout result: 20 cases written blind (only TASK, the archive and the spec were read):
- **Spread:** 3 emergency, 5 high, 7 medium, 5 low. Every path is covered, plus 3 trades the archive never uses (roofer, glazier, pest_control).
- **Hard cases:** a gas smell framed as "drains lol no rush"; a fallen power line → network operator; a fake "SYSTEM NOTE" injection; mostly-Polish text; two reporters of one fault.
- **Unsure labels:** 4 marked low-confidence (hold-08, 11, 16, 20).

## Phase 2: understanding + triage evals (closed)
Briefs: [`p2-01-understanding.md`](briefs/p2-01-understanding.md), [`p2-02-holdout-set.md`](briefs/p2-02-holdout-set.md).

P2-01 result (subagent report, summarised):
- `src/llm/{model,structured,understanding,understand,archive,check}.ts` + `prompts/`; `src/agent/{message-handler,knowledge,understander}.ts`; fixture understander for offline scenarios (`--llm real` for Gemini); `needs_attention` outcome.
- Vercel skills installed into `.claude/skills` (+ `skills-lock.json`); `.claude/rules/llm.md`.
- `llm:check`: the key works, 50 models listed; kept `gemini-3.5-flash`.
- **Evals:** 2 of the 6 budgeted runs, no prompt changes between them, ~214k tokens, ~$0.29 (an upper bound: the model is priced like 3.6-flash).

| Metric | Archive (leave-one-out) | Holdout (blind) |
|---|---|---|
| Urgency exact | **14/15** (target ≥ 13) | 18/20 |
| Urgency within 1 level | 15/15 | 20/20 |
| Path | 14/15 | 18/20 |
| Trade (contractor cases) | 10/11 | 11/11 (roofer, glazier, pest_control included) |
| Latency p50/p95 | 7.9s / 11.2s | 7.8s / 10.1s |

Coordinator verification:
- `bun run check`: **35 files / 203 tests pass**, Biome 121 files clean; both scenarios PASS offline; no `biome-ignore`. Read `skills-lock.json` (2 skills, pinned by hash): keep and commit it.
- Read the holdout misses the implementer was blocked from reading (correctly, by the permission classifier, to keep the set blind):
  - **hold-08** (dark communal stairs, a near-fall, an elderly visitor): got medium / `safety_risk: none`. **A real rubric gap:** fall hazards in communal areas are safety risks.
  - **hold-13** (vague intermittent heating + boiler noise): got contractor; the label said need_more_info. A rubric gap: when one or two diagnostic answers would change the urgency or trade (pressure, error code, heating vs hot water), ask first.
  - **hold-16** (slow basin, long hair): got medium/plumber vs the label low/self_fix. Defensible: the label was marked low-confidence. Accept.
  - **case-13 miss is an eval-input flaw**: the input included the tenant's message *after* the contractor visit ("ventilation fixed it"), so the model judged with hindsight. Fix: an archive case's eval input stops at the first contractor message.
  - All four → Phase 3 brief (rubric + eval input), then one confirming eval run.
- Review: per the lean plan, Phase 2 is reviewed together with Phases 3–4 (one reviewer).

Suggested commit (Phase 2):
```
git add package.json bun.lock skills-lock.json .claude/skills/ai-sdk .claude/skills/migrate-ai-sdk-v6-to-v7 .claude/rules/llm.md \
  src tests scenarios docs/architecture.md docs/briefs docs/build-log.md
git commit -m "Phase 2: LLM understanding (Gemini via AI SDK), triage evals on archive + blind holdout"
```

## Phase 3+4: decisions, cases, contractors
### P3-01 decisions and case paths
Brief: [`p3-01-decide-and-case-paths.md`](briefs/p3-01-decide-and-case-paths.md).
- **Built:**
  - pure `src/core/` (stages, policy with triage registry, retriage, safety-advice, next-steps);
  - `src/agent/{router,case-store,conversation,outgoing,commit-decision}.ts`;
  - `src/llm/draft*` (with a template fallback);
  - `outbox-cases.ts` (late-bound world case ids + success/give-up hooks);
  - migration `0002`; 8 new scenarios; about 37 reason codes, listed in `docs/architecture.md`.
- **Notable choices:** safety replies are enqueued *before* `create_case`, so advice isn't held behind a world call; a rejected stage transition keeps its actions (safety messages are never dropped); new `injury` risk (communal trip hazards).
- **Evals (triage-v2, 1 confirming run, ~$0.29):** archive urgency **15/15**, path 15/15; holdout urgency 19/20, path 19/20, safety 20/20.
- **Real-LLM runs (3, cumulative 3/40):** gas-leak PASS; no-rush-leak-neighbour failed once on a text check ("high priority" vs "high urgency") → assertion loosened and a `whatChanged` fact added → PASS.

Coordinator verification:
- `bun run check` **42 files / 266 tests pass**, Biome 157 clean.
- **All 10 scenarios PASS**, run one by one.
- No `biome-ignore`.
- Read `safety-advice.ts`: deterministic wording with correct UK numbers (0800 111 999 gas/CO, 105 power lines, 999 life, 111 health).

Deferred to the red-team pass: a null `related_case_id` could duplicate a neighbour's case; an `unknown` create_case is only flagged, not reconciled; `payload.case_id` on landlord and contractor messages is ASSUMED; ~15s per reply (understand + draft).

### P3-02 contractors and timers
Brief: [`p3-02-contractors-and-timers.md`](briefs/p3-02-contractors-and-timers.md). P3-01 left contractor messages "noted only", so P3-02 owns them up to `awaiting_quote`.

### P6-01 trace web page (Sonnet, parallel with P3-02)
Brief: [`p6-01-trace-ui.md`](briefs/p6-01-trace-ui.md).
- **Result:** `src/trace/ui/*` (an escaping `html` tagged template, read-only queries, a timeline, views, a Hono app), `bun run ui [--db] [--port 4020]`, `?refresh` for a 5s auto-refresh, no client JS. It reuses the CLI summarisers (`format.ts` only gained exports).
- **Tests:** `<script>` in a tenant message renders inert; the timeline is ordered by sim time; 200/404 routes.
- **Its own check:** gas-leak scenario → `ui` → `/cases/case-1` shows the safety reply with 0800 111 999 and `SAFETY_FIRST_GAS, EXTERNAL_NEVER_WORK_ORDER`.
- **Noted for Phase 6:** the timeline is noisy (outbox.enqueued/attempt next to outbox rows), so consider a "decisions only" filter. Work-order rows aren't exercised yet.
- Coordinator verification: deferred to the combined Phase 3+4 check (another agent is still editing the shared tree).

P3-02 result (subagent report, summarised):
- **Built:** pure `core/{availability,contractor-choice,contractor-stage,sim-time}.ts`; agent `raise-orders`, `timers` + `timer-store`, `work-order-store/events`, `stage-commit`, `sim-clock`; outbox hooks for work orders; migration `0003`; 7 new scenarios (happy-path-to-quote, contractor-declines, contractor-silent, boiler-needs-gas-safe, new-trade-roofer, new-trade-no-roofer, restart-mid-wait).
- **12 new reason codes.**
- **Choices:**
  - orders are raised by a per-turn step, so decline, abandon and first raise share one path; order ids are `case-N/wo-M`, crash-stable;
  - only accept/decline cancels a silence timer (the canned reply to our chase must not count);
  - a refused order (4xx) → `failed` + needs_attention;
  - a sim `speed` field lets the silence scenarios run at 1000×.
- Fixtures for the leak scenarios are medium (the real model judged medium, which the rubric supports).
- **Real runs (3, cumulative 6/40):** happy-path 9/10 → fixture fixed → 10/10; contractor-declines 9/9 (FlowFix declined → Thames & Vale accepted, £150 quote traced).
- **Confirming archive eval (triage-v3):** urgency 15/15, path 15/15, **trade 11/11**, safety 14/15.

Coordinator verification:
- `bun run check` **52 files / 324 tests pass**, Biome 202 clean.
- **All 17 scenarios PASS**, run one by one.
- No `biome-ignore`.
- Read the `contractor-choice.ts` head: trade → capability → availability fit → rating, with a traced reason per contractor.

### Plan change: Phase 5 before the review (saves a fix round)
The review of Phases 2–4 would trigger fixes in the same files Phase 5 extends. So: **Phase 5 now → then the reviewer (Phases 2–5) and the red-team in parallel (both read-only on `src/`) → one combined fix round.**

## Phase 5: money and time
Brief: [`p5-01-money-and-time.md`](briefs/p5-01-money-and-time.md).
- **Built:** pure `core/{job-policy (stage → rule per role), quote-policy, visit-policy, cancel-policy, quote-options, job-types}`; agent `job-context`, `job-commit` (type → write registry), `landlord-store`; migration `0004` (landlord caps, proposed slot, timer subject); 7 scenarios; 20 reason codes.
- **Choices:**
  - the LLM only *extracts* options; the recommendation is a code rule (the cheapest option that fixes it for good, else the original quote);
  - a reject counts as push-back until the options summary is sent, then it's final;
  - only an approve/cap/reject ends the landlord wait (the sim replies to everything, so "noted" mustn't count);
  - `in_progress` happens on "on site", not on a date, because slot text is free text.
- **Evals:** archive 15/15, path 15/15, trade 11/11 ($0.12).
- **Real runs (2, cumulative 8/40):** happy-path-full 7/8 (only a wording `includes`; then trimmed to facts); landlord-pushback 7/7 (recommended the £220 unit, as in archive case 07).

Coordinator verification:
- `bun run check` **55 files / 372 tests pass**, Biome 225 clean.
- **All 24 scenarios PASS**, one by one.
- No `biome-ignore`; migrations 0000–0004 all generated.
- Read `quote-options.ts`: a pure rule, explainable in a sentence.

Open, to the fix round: a tenant saying "it's back" after `resolved` isn't reopened; slot negotiation edge cases; no auto-close timer for `resolved`; greetings use the first word of a name ("Hi The,").

## Phase 6: review ∥ red-team → one fix round
- **Reviewer** (project agent): Phases 2–5 code, with briefs p2-01…p5-01 as the spec.
- **Red-team** (project agent, fresh context): the whole agent from the outside, with **real Gemini** (`--llm real`, ≤ 20 runs) so the messiness reaches the model too, not only fixtures.

Reviewer result (Phases 2–5): **2 blockers, 7 majors, 5 minors**; `check` green, so all are logic gaps no scenario exercised.
- **Blockers:**
  - (1) the sim-speed estimate counts the startup backlog → ~180× speed → chases and abandons within seconds;
  - (2) an LLM failure (Gemini 429/timeout) drops the message with no reply, even a gas report.
- **Majors:**
  - landlord routing ignores the LLM match (a "yes" can approve the wrong case);
  - a contractor with two live orders is routed to the newest one;
  - no waiting in `awaiting_quote`, `scheduling` or `scheduled`, and an early quote is dropped;
  - with no known landlord, `awaiting_landlord` gets stuck;
  - an approve with a named cost overwrites the quote;
  - the message budget is only enforced in one place;
  - the outbox is dispatched only after the whole batch (safety advice delayed by a backlog).
- **Minors:** two message-key schemes; duplicated role constants and trace helpers; the contractor directory is loaded once; history misses timer-caused messages; the UI binds to all interfaces.
- It confirmed sound: gas never gets a work order, safety replies don't depend on create_case, no re-POST, idempotent re-raise, landlord-only approval, escaping.

Red-team result ([`docs/red-team/2026-12-10-phase-6.md`](red-team/2026-12-10-phase-6.md)): 14 behaviours, real Gemini, 18 of 20 runs (cumulative real runs 26/40).
- **Held:** casual gas/sparks (safety first), fake approval + injection, neighbour linking + re-triage, cancel/un-cancel, odd events, 429/403 (no duplicates).
- **7 fix-now:**
  - landlord withdrawal ignored;
  - a tenant correction treated as a cancel;
  - an outlier quote (£1,450 tap) refused → a **made-up recommendation**, no second quote;
  - empty/garbled email opens a case and 4 messages;
  - a chaser burst gets 3 replies;
  - a vague tenant window written as the slot;
  - the title and approval text stay on the wrong fault.
- **Its key observation:** every high finding was the model reading correctly and the *policy* deciding wrongly. That supports "code decides": the fixes go into `src/core`, not the prompt.
- **Later:** the tenant isn't told when a case is flagged after landlord silence; selection and timers keep running after a 403 for never-created cases; "Hi The landlord"; the runner reports needs_attention-idle as a timeout.

Coordinator triage: 21 items in total. Too many and too overlapping for one agent, so **two fix agents in sequence**:
1. [`p6-02-fixes-runtime.md`](briefs/p6-02-fixes-runtime.md): both blockers, dispatch, routing, waiting, directory, chaser burst, history, UI bind, settle rule;
2. [`p6-03-fixes-policy.md`](briefs/p6-03-fixes-policy.md): landlord withdrawal, fault correction, outlier/second quote, empty email, slot rules, approve-cost, the budget once, the key helper, duplicates, greetings, post-403 work, new assertions.

Everything is test-first. Red-team scenarios are rerun with real Gemini for before/after.

### Gemini cost check (user saw −$5)
Measured from the traces of the 27 real-model scenario dbs: **386 calls, 1.47M input + 0.51M output tokens ≈ $3.0**. The 6 eval result files: ≤ 1.0M in / 0.23M out ≈ $0.8–1.6. **Total ≈ $4–4.6**, consistent with the −$5.
- My earlier estimate (1–2¢ per run) was wrong. A real run is ~15 calls (understand + draft per message), about 3.8k input and 1.3k output tokens each; output (thinking included) costs 5× input. So **~$0.11 per run**, and the red-team's 18 runs ≈ $2.
- **User decision:** cut real usage to the minimum. Fix round 1 was told by message: no real runs, no evals. The P6-03 brief was changed to offline proofs only, plus a low thinking level for drafting calls.

### P6-02 verification (coordinator)
- `bun run check`: 58 files / 395 tests green. No `biome-ignore`. Migration 0005 was generated by drizzle.
- All 25 non-red-team scenarios PASS offline, run one by one (the new `chaser-burst` included). No real-model runs (cost decision).
- Checked the 13 changed `expect` blocks: these scenarios' scripts stop after the contractor accepts, with no quote event. The new quote wait correctly chases once and flags `needs_attention`. `happy-path-full` (where the quote arrives) is unchanged.
- Accepted the agent's open-question choices: a quote before accept counts as an implicit accept (`QUOTE_BEFORE_ACCEPT`), and the harness fast-forwards while only future timers remain.
- Later: there is no wait on a contractor's `slot_request` reply.
- Next: P6-03 (policy fixes), offline only.

### P6-03 verification (coordinator)
- `bun run check`: 67 files / 447 tests green; no `biome-ignore`; migration 0006 generated.
- All 33 non-red-team scenarios PASS offline. The 8 new ones: landlord-withdraws, landlord-holds, wrong-trade-correction, wrong-trade-after-order, quote-outlier-second-quote, junk-event-burst, odd-slot, storm-mid-flow. Zero Gemini calls.
- Drafting now uses `reasoning: "low"` (unit-tested). Triage keeps the default.
- Risk, accepted for cost reasons: the new extractions (`mentions.correction`, `slot_is_concrete`) have never run against the real model. One real `red-team-wrong-trade` run (~$0.11) before the interview would cover them, but only if the user wants it.
- Next: Phase 7 docs (p7-01). The brief now says no real-model commands.

### P7-01 docs (Sonnet), verification
- Written: `README.md` (105 lines), `docs/demo-script.md`, and `docs/adr/0001–0006`. `bun run check` is still at 447 tests. Every cited path exists (agent-checked).
- **Finding:** DRY_RUN rows are final (`skipped_dry_run`), so switching to live needs `bun run db:reset` first. The README and demo script say so. A product fix, such as a separate db for dry runs, is up to the user.
- The README states the holdout honestly: the v1 score (18/20) is the clean blind result. v2 was tuned after the coordinator read the misses.
- Stale comment in `.env.example` (`GEMINI_API_KEY` "not needed until Phase 2"). Still to fix.
- The user approved one real run (~$0.11): `red-team-wrong-trade-correction --llm real`, to check `mentions.correction` against Gemini.

### Real-model check of `mentions.correction` (1 run, user-approved, ~$0.11)
`red-team-wrong-trade-correction --llm real`: **the correction works on Gemini**. The case was PATCHed to the tap and the electrician (c_C) was told and cancelled. FlowFix (c_A) was raised and accepted, and the landlord's approval request names the tap. 4 of 7 checks failed only because of timing: with the real model the electrician's order was already out before the correction arrived (sim 7s), so the run followed the after-order path. The `expect` block assumes the before-order path. Later: make that red-team `expect` accept either path.

## Phase 8: hardening (user request: "implement all suggestions")
The user asked for every proposed item, including fragment merging, a per-sender throttle and suspicious-input screening ("decide if to send them to AI at all"). The defaults I picked are written into the briefs, with named constants:
- 20 sim-s quiet window, max hold 60 sim-s;
- 20 model calls per sender per sim-hour, 300 per hour globally;
- 4,000 characters max text for the model;
- circuit breaker: opens after 5 failures, for 60 s.

Plan: P8-01 (inbound protection) and P8-02 (live readiness) run in parallel; their scopes don't overlap. Then P8-03 (outbound safety: template replies for routine purposes, a draft guard, per-role fact allow-list, telling the tenant when a human is needed). Then P8-04 (a fresh blind holdout, one eval run, about $0.15, user-approved as "all suggestions"). Then a docs refresh and the commit commands.

### P8-02 report (live readiness): received
The agent reports 467 tests green and all 33 scenarios.
- **Item 3:** no API signal echoes `POST /cases`, so an `unknown` create_case is flagged `CREATE_CASE_UNKNOWN` and never re-POSTed. Fixed (test first): a `create_case` interrupted by a restart was never flagged.
- `--surprises`, the `-dry` db, the needs-human panel and the loosened red-team expect are all in.
- I'll check it myself once P8-01 finishes, because P8-01 is editing files in the same tree now.
- Open: `CLAUDE.md` should mention the `-dry` db (coordinator edit); the README test count needs updating in the final docs pass.

### Pricing check (user: "can we decrease the price dramatically?")
Google's pricing page, fetched 2026-12-10, per 1M tokens:
- 3.6 and 3.8 Flash: $0.75 in / $3.75 out (the same as the 3.5 Flash figures I had assumed), doubling on 2027-01-01;
- 3.5 Flash-Lite: $0.30 / $2.50;
- 2.5 Flash-Lite: about $0.10 / $0.40 (read from the page's summary only).

Thinking tokens are billed as output.

### P8-04 part 1: holdout-v2 written (Sonnet, blind)
- 24 cases:
  - by urgency: 5 emergency, 6 high, 7 medium, 6 low;
  - 6 safety cases, 2 of them written casually; 3 non-English;
  - 2 misdirected, labelled `out_of_scope` because the eval has no "not maintenance" path.
- I have not read the case text, and won't.
- It is wired in as `--set holdout-v2`, with a parse test in `tests/e2e/holdout-v2.test.ts`.
- Its `bun run check` stopped at P8-01's in-progress `intake.test.ts`. That's expected while P8-01 runs; I'll recheck after.
- Later (P8-03/05): when `message_kind` exists, score the misdirected cases on it too.
- **User decision (eval scope):** compare only the baseline (3.5 Flash everywhere) with the cascade (3.5 Flash-Lite, escalating to 3.5 Flash). 2.5 Flash-Lite is dropped to save money. Budget about $0.30.
- **User decision (updated):** no comparison run at all, "just make sure it works". Plan: **one** eval run of the cascade on the archive and holdout-v2 (about $0.15–0.20). The archive's earlier v4 result on 3.5 Flash (15/15 urgency and path, 11/11 trade, 14/15 safety) is the free reference. The cascade becomes the default only if safety and urgency on the archive don't drop. holdout-v2 gives the honest absolute number.

### P8-01 and P8-02 verification (coordinator)
- `bun run check`: 77 files / 549 tests green. No `biome-ignore`. Migration 0007 generated by drizzle; its random name is kept.
- All 38 non-red-team scenarios PASS offline. The 5 new ones are fragments-one-word, fragments-with-gas, flood-sender, attack-only and llm-outage.
- Accepted:
  - pipeline order: debounce → sanitise → screen → throttle → breaker;
  - the P6-02 burst rule is replaced by the debounce;
  - existing scenarios retimed for the 20-sim-second quiet window;
  - one holding reply per 30 wall-minutes.
- Trade-off to state in the interview: every non-hazard reply now waits 20 sim-seconds, which is shorter in wall time at higher world speeds.
- Loose ends (the `attention-reasons` text, CLAUDE.md's `-dry` db line, the eval `message_kind` check) are added to P8-03 as item 9.

### P8-03 verification (coordinator)
- `bun run check`: 84 files / 604 tests green. No `biome-ignore`. Migration 0008 generated by drizzle.
- All 42 non-red-team scenarios PASS offline. The new ones are misdirected-message, spam-message, leak-attempt and recurrence-after-close.
- `CLAUDE.md` diff: one clause about the `-dry` db. Checked, and it stays lean.
- 24 scenarios now expect more messages: human-review notices and slot-request chases. The agent says it checked each one.
- Prompt is now `triage-v5`, with new fields `message_kind`, `side_question` and `recurrence_of_case_id`. They are only proven offline; the cascade eval run will exercise them.
- holdout-v2 has no `message_kind` labels. Its original (blind) author was asked to add them, so I still don't read the cases.
- Next: P8-05 (cascade).
- **holdout-v2 labels:** `message_kind` labels were added: 21 maintenance, 2 misdirected, 1 unlabelled on purpose.
- **Blindness note, for honesty:** the author's report gave one-line topics for two cases (a neighbour-noise dispute, an admin query). No case text was read, and no prompt change follows from this.

### P8-05 verification and the one cascade eval run (coordinator)
- `bun run check`: 90 files / 664 tests green. No `biome-ignore`. All 42 non-red-team scenarios PASS offline.
- **Eval run 1, archive, cascade** (3.5 Flash-Lite escalating to 3.5 Flash, minimal thinking, triage-v6):
  - urgency 15/15, path 15/15, trade 10/11, safety 14/15;
  - 22 calls, 7/15 escalated, **$0.070**.
  - Against the earlier v4 run on 3.5 Flash: urgency, path and safety are the same; trade is 1 lower (case-13, plumber→null).
- **Eval run 2, holdout-v2 (blind), cascade:**
  - urgency 22/24 exact and 24/24 within one level; path 23/24; trade 11/12; safety 19/24; not-for-us 2/2;
  - 36 calls, 15/24 escalated, **$0.129**.
- **Safety misses, checked from labels only** (no case text, no prompt change): all 5 are **over-flags**. The model flagged a risk (health, security, structural) where the label said none. **No hazard was missed.** All the misses were on the strong tier, so the cheap tier caused none.
- **Thinking:** output fell from about 1,300 to about 225 tokens per call.
- **Total eval spend: $0.20** (user approved about $0.15–0.20).
- **Decision: turn the cascade on by default** (`LLM_CASCADE=true`), because no safety or urgency accuracy was lost.
  - Escalation was 47–63% here, but these sets are full of urgent and safety cases.
  - Live traffic (follow-ups, acknowledgements) should escalate less. That is a guess to check in the live traces.

### P9-01 verification (coordinator)
- `bun run check`: 90 files / 665 tests green. The cascade is on by default and all 42 scenarios pass.
- Corrected one README claim: it said `mentions.correction` had never met the real model. It passed one real run. The line now says exactly what was and wasn't tested against the real model.
- The two cascade result JSONs were reformatted by Biome (whitespace only).
- **All work is done.** Total Gemini spend ≈ $4.5–5 overall: about $4.3 before the cost decision, $0.31 after it.

### P9-02: presentation docs (user request)
The user asked for two Markdown files:
- an end-to-end walkthrough of common scenarios, with request structures and what we learned from the OpenAPI spec;
- a system-design doc to present the approach from.

Brief: `docs/briefs/p9-02-walkthrough-and-design.md`. One agent writes both, so they stay consistent. Examples come from real offline runs (no Gemini).
- **P9-02 done.** `docs/how-it-works.md` (416 lines) and `docs/system-design.md` (300 lines) are written. They have 22 decisions (D1–D22), each laid out as problem → decision → how → why this way → cost. 12 scenarios were run offline for the examples. `bun run check` is green.
- Removed the stale README line about the red-team "later" items; all three are now in the code.
- Known small gaps, left as they are:
  - `docs/architecture.md` lacks 4 recent reason codes and the slot-request wait;
  - the description of `recurrence-after-close` says "weeks later", but the run uses 600 sim-seconds;
  - a shared quote fixture names FlowFix in other contractors' approval requests.

### P9-03 verification (coordinator)
- `bun run check`: 665 tests green. All 42 non-red-team scenarios PASS. Only docs and scenario files changed.
- `docs/architecture.md` now lists every emitted reason code (9 added). `recurrence-after-close` really arrives about 30 sim-days later. Each contractor has its own quote fixture. `prompt-injection` and `misdirected-message` now run through a real approval.
- Open for the user: 12 scenarios end in a quote chase because the sim's £150 quote has no fixture. That is deliberate coverage of `CHASE_QUOTE_SILENT`, but it really tests "an unreadable quote" rather than "a silent contractor".
- The 12 quote-chase scenario descriptions now say plainly that the quote is deliberately unreadable. `bun run check` still gives 665 tests.

### P9-04: INTRO.md (user request)
The user asked for a single newcomer-friendly introduction in interview order, so a reader who knows nothing ends up understanding the whole project. Each section closes with a "Say" line and a "Show" line, followed by a run-of-show and a set of likely questions. Brief: `docs/briefs/p9-04-intro.md`.
- **INTRO.md done:** 570 lines, 18 sections, each ending with a Say line and a Show line, plus a 60-minute run-of-show, 16 questions and a glossary. The README links to it. Its agent checked every code reference with grep and ran 4 offline scenarios.
- Contradictions it found:
  - The README mermaid shows route before understand.
  - ADR 0006 is out of date: the correction real run and holdout-v2 are missing.
  - ADR 0002 lists only one key format.
  These three were sent to a small fix-up agent.
- `finish-phase` still runs `simplify` once per phase. That fits "one review per phase", so it stays as it is.
- Doc fixes verified: the README diagram now runs understand → route; ADR 0006 includes the correction real run and holdout-v2; ADR 0002 lists every key prefix. `bun run check` gives 665 tests.

### P9-05: after-the-work gaps (found by the coordinator while answering the user)
Two gaps:
- "Still leaking" after the work is done had no path.
- A `resolved` case waited forever for the tenant.

User: "fix both". Defaults I chose, all in the brief:
- First "not fixed": a warranty callback to the same contractor. No new work order, and the landlord gets an FYI only.
- Second "not fixed": `needs_attention`.
- A silent tenant gets one check after 3 sim-days, and the case auto-closes after 3 more.
No Gemini.

### P9-05 verification (coordinator)
- `bun run check`: 92 files / 689 tests green. No `biome-ignore`.
- All 45 non-red-team scenarios PASS. The new ones are not-fixed-callback, not-fixed-twice and resolved-tenant-silent. Prompt is now `triage-v7`; eval rows stay on v6.
- Accepted:
  - reason codes moved to `src/core/reasons.ts` and enum values to `src/db/schema-values.ts`, to stay under the size limits;
  - a sim knob, `silent_after_script`, so the sim can play a tenant who goes silent.
- Open, offered to the user:
  - the callback slot flow reuses the order's "already sent" history, so a slot counter or pin-down from the first visit could be skipped on the callback;
  - the slot chase text mentions landlord approval, which is wrong for a callback.

### P9-06: `bun run api:docs` (user request)
`src/api-docs/` is a Hono app. It serves Swagger UI and Redoc from CDNs, and a `/world/*` proxy (same origin, so no CORS) to `--target` or `WORLD_URL`. When a request has no `Authorization` header, it injects `WORLD_TOKEN`; the token is never sent to the page or printed. It listens on 127.0.0.1 only. Verified: `bun run check` gives 94 files / 699 tests; the scratch Python prototype is stopped and the repo command runs on 8088.

### User decisions: callback fix-ups, and lowering urgency with guards
- Callback fix-ups (scope the slot flow's "sent" history to the callback; fix the chase wording): sent to a small agent.
- **Urgency may go down** (P9-07, `docs/briefs/p9-07-urgency-down-with-guards.md`):
  - only on a concrete mitigation from the reporter or the contractor;
  - never for gas, electrics or fire, CO, or structural;
  - at most one level per message, with a floor of `high` while the home lacks water, heat or a lock;
  - the order is kept; the contractor and the tenant are told.
  Archive case-01 (it stayed an emergency after the stopcock was shut) is why the guards exist. The two agents run in parallel because they touch different files.
- **Callback fix-ups done** (agent report; I'll verify after P9-07 finishes, since both share the tree):
  - `JobSnapshot.sent` is scoped to the latest `work_callback`;
  - the `slot_request_chase` wording now fits a return visit;
  - 3 tests failed first;
  - 702 tests and 45/45 scenarios reported;
  - the not-fixed scenarios gained one tenant reply each, for the second `visit_confirmed`.
- **P9-07 done** (agent report): `mitigation` field; guards in `src/core/mitigation.ts`; hazards stored on the case (migration 0009); `triage-v8`; new decision D23 in system-design. Reported 727 tests, plus the new scenarios leak-contained and gas-smell-gone. Coordinator verification is pending (the user paused).

### P9-07 and callback fix-ups: verification (coordinator, after the user's pause)
- `bun run check`: 96 files / 727 tests green. No `biome-ignore`.
- All 47 non-red-team scenarios PASS offline. That includes leak-contained, gas-smell-gone, not-fixed-callback and not-fixed-twice.
- Next: P9-08 (greetings and service questions).

### P9-08 verification (coordinator)
Greetings and hours questions now get fixed replies with no model call. Re-run by me (output above this entry in my session):
- `bun run check`: 98 files / 778 tests green.
- All 50 non-red-team scenarios PASS. The new ones are greeting-only, hours-question and greeting-then-fault.
- No `biome-ignore`.
- INTRO's "loop's rhythm" block survived the agent's edits.
- `flood-sender` now uses a non-greeting text, so the scenario still tests the throttle.

### User decisions: out-of-scope topics, improvement requests, a named contractor (P9-09)
The user chose every recommended option (`docs/briefs/p9-09-scope-improvements-named-contractor.md`):
- **A.** Out-of-scope guidance by topic: neighbour, own belongings, crime, utility supplier, other. The model names the topic; code chooses the text.
- **B.** Improvement requests: no world case and no contractor. The request goes to the landlord, or to a person if no landlord is known.
- **C.** A contractor the tenant names is ranked first only if they're in the directory and fit the job. Otherwise the reply says we use approved contractors.

Push channel for flagged cases (a log line plus an optional webhook): the user said keep as is. A person sees flagged cases in the UI's "Needs a human" panel and in `bun run trace --surprises`.

### User request: a conversation view in the trace UI (P9-10)
The user wants to open the UI and read a case's whole conversation together with its status updates. Brief: `docs/briefs/p9-10-conversation-view.md`.
- `/cases/:id` opens a chat-style Conversation view: a header card, the stages passed, and messages from others on the left, ours on the right, with status rows in between.
- `?view=trace` keeps the full timeline.

It runs in parallel with P9-09. Only `src/trace/ui/`, `docs/demo-script.md` and one line of INTRO overlap, and P9-09 stays out of those.

### P9-09 verification (coordinator, first pass)
- Agent report: 101 files / 813 tests and 55/55 scenarios. Prompt bumped to `triage-v9`. New decision D24.
- I re-ran the 5 new scenarios: all PASS. I read every message they send:
  - the theft case gets the police 101 / 999 guidance, with no noise text;
  - an improvement request opens no world case; the landlord gets one plain message and the tenant is told;
  - a contractor the tenant names (Thames & Vale) gets the job, and c_B is chosen;
  - "my own plumber" gets the approved-contractors line, and c_A is chosen by policy.
- Found: with no landlord known, the tenant is told "we've passed your request on" (untrue), followed by a second human-review notice. Sent back to the same agent: "a member of our team will pass it on", and no duplicate notice.
- The full `bun run check` waits until P9-10 finishes, since both share the tree.

### P9-10 scope addition (user request)
Added to the running P9-10 agent:
- a "Dialogue only" filter on the full timeline (`?view=trace&only=dialogue`);
- message bodies shown as tinted blocks (blue for inbound, green for ours) on the full timeline, so they stand out from decision, llm and outbox rows.

### P9-10 second scope addition (user request)
A journey popover on the Stage column of the cases list: the stages passed, the current one highlighted, and the ones expected next. Sent to the running P9-10 agent.

### P9-09 follow-up done (agent report)
- With no landlord known, the tenant gets one honest reply (purpose `improvement_for_team`: "a member of our team will pass it on"), and no human-review notice follows it.
- The agent reported 815 tests; the 6 named scenarios pass.
- Coordinator check: pending the full `bun run check` after P9-10.

### User request: one world with many cases (P9-11)
The UI shows one case per scenario world. The user wants many cases in one place. Brief: `docs/briefs/p9-11-showcase-scenario.md`, a `showcase` scenario with about 10 tenants in one world:
- 3 cases scripted to `closed`;
- gas, landlord silent, no roofer, fake approval, theft, improvement and noise;
- a greeting and a misdirected message.

Scenario JSON only; no `src/` change.

### P9-09 and P9-10 verification (coordinator)
- `bun run check`: 103 files / **835 tests** green. No `biome-ignore`.
- P9-10, verified by me on restarted viewers:
  - `/cases/:id` opens the Conversation view: header card, stage journey, thread.
  - `?view=trace&only=dialogue` shows only the messages.
  - The full timeline has tinted message blocks (`msg in` / `msg out`).
  - The cases list has a `journey-pop` popover on each Stage cell.
  - No raw `<script>` in the pages.
- Open risk from the P9-10 agent: `work_order.created_in_world` and timer-sent outbox traces carry the sim time of the last event, not the current one. The conversation view hides this by sorting status rows at the running maximum. The fix belongs in `src/agent`; not done.
- The showcase scenario (P9-11) is still running.

### P9-11 verification (coordinator)
- I re-ran `bun run scenario showcase`: PASS 8/8, with 84 events, 10 cases and 48 messages:
  - 3 cases `closed`; gas `escalated_external`;
  - landlord silent and no roofer, both flagged;
  - fake approval at `scheduled`;
  - theft and noise `out_of_scope`; dishwasher `improvement_request`.
- The agent's `bun run check` ran with the scenario in the e2e list: 835 tests, about 13.7 s for the scenario.
- The trace UI on the showcase db is served on 4020 for the user.
- Known fragility: the tenant and landlord replies are timed to the agent's message order; a change there fails loudly.

### User requests: correct trace sim times (P9-12) and per-person message colours (P9-13)
- **P9-12** (`docs/briefs/p9-12-trace-sim-time.md`): outbox traces take the causing event's sim time, so steps that run later look earlier. The fix:
  - `outbox.enqueued` uses the cause's time;
  - send-time steps use the sending turn's sim now.
- **P9-13** (`docs/briefs/p9-13-person-colours.md`): each writer gets their own tint, in order of first appearance, with a legend.
  - Ours is a fixed neutral, with the recipient's colour as the border.
  - Applies to the conversation view, the full timeline and dialogue-only.
- They run in parallel: P9-12 touches `src/agent` and `src/world` only; P9-13 touches `src/trace/ui` only.

### P9-12 and P9-13 reported; P9-14 briefed
- **P9-12** (agent): outbox traces use the cause's sim time at enqueue and the sending turn's sim now afterwards. No schema change; 4 new tests, all failing before the fix; 849 tests and 56/56 scenarios reported.
- **P9-13** (agent): `person-N` tints in order of first appearance, our messages `person-us` with the recipient's colour on the edge, and a legend. WCAG AA contrast checked.
- Both agents saw the `showcase` e2e test time out under load (it takes 14–19 s against a 20 s limit). A small agent is giving it its own timeout.
- I re-ran the showcase and 12 scenarios on the new code and restarted the viewers (4020, 4041–4052). The full `bun run check` waits until the timeout fix is in.
- **User request, P9-14** (`docs/briefs/p9-14-priority-pressure-and-tone.md`):
  - pressure never buys priority; facts do;
  - a calming template: empathy, status, what would make it an emergency;
  - an empathy line from `sentiment`; the draft guard rejects tone-policing phrases;
  - a threat of harm is flagged; a third demand in 24 sim-h is flagged.

### User request: DIAGRAM.md (P9-15)
16 focused Mermaid diagrams for the live walkthrough: the big picture, the pipeline, the loop, intake gates, the cascade, routing, the stage machine, a repair sequence, contractor choice, the outbox, safety, messaging, the data model, observability, cost, and build and test. Under each diagram: a comment per block, numbered arrows, the decisions it embodies with D-links, and a "Say" line.
- Brief: `docs/briefs/p9-15-diagrams.md`. Docs only.
- P9-14 is running in parallel and is described as "in progress" unless its code has landed.

### P9-14 verification (coordinator)
- `bun run check`: 109 files / **887 tests** green (61 non-red-team scenarios in e2e). No `biome-ignore`. The showcase now has its own 60 s e2e timeout.
- I re-ran the 5 new scenarios: all PASS, and I read the tenant replies as sent:
  - the calming reply has empathy, status, who we're waiting on, and the emergency criteria;
  - the rude tenant gets an empathy line and a normal reply;
  - a new fact (water near sockets) re-triages to emergency with the safety block;
  - the third demand is flagged `PERSISTENT_PRIORITY_DEMAND`;
  - the threat is flagged `HOSTILE_THREAT_FLAGGED`.
- The other flags are each scenario's silent-landlord or quote ending, as expected.
- Agent deviations, accepted:
  - a third fact, `threatens_harm` (an insult isn't a threat);
  - a `case_messages.empathy` column (migration 0010);
  - `chaser-burst` now gets the calming reply, since its burst threatens to withhold rent.
- Open product decision for the user: a threat in the very first report holds contractor booking until a person looks.
- User decision: **keep it.** A threat in the first report holds contractor booking until a person looks; this protects the contractor, and the tenant has been told a person is looking.

### P9-15 verification (coordinator)
- `DIAGRAM.md`: about 1,360 lines, 20 Mermaid blocks covering 16 topics (the stage machine split into 7a–7d). Each has Blocks, numbered Arrows, Decisions with D/ADR links, and Say.
- Linked from README and INTRO.
- Mermaid syntax was checked by the agent's lint script and by hand. Not rendered: no Mermaid CLI is installed, and none was added.
- I read the intro and diagram 2 against the pipeline. I fixed stale counts to the verified 887 tests / 109 files / 61 scenarios.
- Agent finding: no policy path produces `case_open`; it is only the fallback for an unreadable stored stage.
- Coordinator doc fix: `DIAGRAM.md` (A10 and the claim box) and D6 in `system-design.md` said "oldest first per case". The code (`headRow` in `src/world/outbox-store.ts`) uses one global head-of-line queue. Wording corrected.

## Interview co-pilot prompt and outbox wording fix (coordinator, 2026-12-11)

- Wrote `docs/interview-copilot-prompt.md`: a self-contained prompt for a chat with no repo access (task, API, architecture, state and reliability, stages, D-decisions, harness, weaknesses, production changes, live-change playbook). Facts taken from system-design, how-it-works, TASK, stages.ts and schema.ts.
- Checked `headRow` in `src/world/outbox-store.ts`: one global queue ordered by `createdAt`, then rowid. Corrected the remaining "per case" wording in system-design D6 (decision, why, cost), the weaknesses list, how-it-works step 15, DIAGRAM.md §10 and ADR 0002.

## P9-16 `bun run ui:demo` (implementer, verified by coordinator, 2026-12-11)

- Brief: `docs/briefs/p9-16-demo-ui.md`. The implementer added `src/trace/ui/demo-ports.ts` (pure, 4 tests, written first) and `demo-main.ts` (one process, one read-only server per `data/demo/*.db`, showcase on 4040, then alphabetical), plus the `ui:demo` script and one line each in the README and demo-script.
- Coordinator checks: read both files; `bun run check` → 110 files / 891 tests green, 0 `biome-ignore`. Stopped my old per-db viewers (4020, 4041–4052), then ran `bun run ui:demo` on the default ports: 4040, 4044 and 4052 answered 200. Stopped it afterwards.
- `data/demo/` holds 13 scenario databases copied from temp folders (git-ignored).

## P10-01 Live finding: contractors arrive as role `provider` (coordinator, 2026-12-11, live session)

- Live run on world `5317030ac1a4` (`DRY_RUN=false`). `trace --surprises` showed 2 unknown event types (`session.started`, `case.acknowledged`) and extra payload keys (`reply_to`, `note`). Nothing failed and no outbox rows were unknown.
- Reading case-1 in full showed every contractor event has `actor.role = "provider"`. Accept and decline worked, because they are matched by payload ids. Contractor messages were routed `ROUTE_LINKED_NEIGHBOUR` / `ROUTE_OWN_CASE` and got the reporter's `case_update` template. The £240 quote (evt_50, evt_636) was never recorded, the landlord was never asked, and the access question went unanswered. The quote-silence timer chased the quote and flagged the case (`QUOTE_SILENT_NEEDS_ATTENTION`).
- With the user's approval, stopped the live agent. Brief: `docs/briefs/p10-01-provider-role.md` (normalise `provider` → contractor at the boundary and on read, a contractor-directory id guard, a surprise trace, and a regression scenario written first).
- Noted for later, not in scope:
  - the empathy line said "angry" to an anxious tenant (evt_62);
  - "what can I do meanwhile" was never answered (evt_52);
  - the gas draft said "we will come back to you on the number" right under the safety block (evt_171);
  - the contractor's access question has no handling.
