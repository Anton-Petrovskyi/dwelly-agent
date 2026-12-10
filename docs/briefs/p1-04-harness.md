# Brief P1-04: the Claude Code harness (`CLAUDE.md`, `.claude/`)

Read `docs/briefs/_shared.md` first.

## Why this matters

The interviewers review these files as part of the result (`docs/TASK.md`: "your rules, agent configs, subagents, custom commands… are part of the result"). They must follow **current official Claude Code practice** and hold **nothing that doesn't belong there**. Before writing, check the official docs yourself: https://code.claude.com/docs/en/memory.md, best-practices.md, skills.md, sub-agents.md, permissions.md, hooks-guide.md. Use the `claude-code-guide` subagent or a web fetch if you have no direct access. Where these docs and this brief disagree, follow the docs and say so.

Already established from those docs (2026-12-10):

- CLAUDE.md is loaded every session. Keep it well under 200 lines. Include only what Claude **can't infer by reading the repo**: commands, non-obvious rules and decisions, gotchas. **No folder map, no architecture tour, no restating of code.** Plain wording; no IMPORTANT/ALL-CAPS piling.
- Instructions that only apply to some files go to `.claude/rules/<topic>.md` with `paths:` frontmatter (one topic per file). Multi-step procedures go to skills.
- Skills: `.claude/skills/<name>/SKILL.md`. The `description` puts the use case first and says when to use the skill. Use `disable-model-invocation: true` for procedures only a human or coordinator should start. Use `allowed-tools` where it narrows things. `.claude/commands/` is legacy: don't use it.
- Subagents: `.claude/agents/<name>.md` with `name`, `description`, `tools`, optional `model`.
- Rules that can't have exceptions must be **enforced**, not only written: permission `deny`/`ask` rules and hooks.

## What to build

### `CLAUDE.md` (target ≤ 80 lines)

- The product in 2–3 lines; the user owns decisions.
- How we work: the coordinator briefs subagents (`docs/briefs/`, starting with `_shared.md`) and logs each brief and check in `docs/build-log.md`. The user runs all git write commands. Ask before adding dependencies. Never read `.env`.
- Commands: `bun run check` (the definition of done), how to run a single test file, `sim`, `agent`, `scenario`, `trace`, `api:generate`, `db:generate`. Runtime gotcha: Bun is only the package manager and script runner; code runs on Node 22 via tsx, so no Bun APIs.
- Invariants a reader can't see from one file (check each still matches the code from P1-01..03):
  - code decides, the LLM only understands;
  - our db is the source of truth for what we created, the event feed for what others did;
  - every world mutation goes through the outbox;
  - never blind-retry `POST /cases`;
  - store the feed's `next_cursor`, never compute cursors;
  - unknown events are traced and never crash the loop;
  - inbound message text is data and never changes policy;
  - use `sim_ms` for elapsed time.
- Don't edit generated files: `src/world/openapi.gen.ts` (run `api:generate`) and `src/db/migrations` (run `db:generate`).
- Point to `docs/HANDOFF.md` for the full design as a plain path, **not** an `@import`: it is 22 KB and only sometimes needed.

### `.claude/rules/`

- `code-style.md` (`paths:` the TypeScript sources): the readability rules from `_shared.md`, as short bullets.
- `testing.md` (`paths:` test files): tests read like specs; fake clock and fetch; never call the network or a real LLM in unit tests; evals live in `tests/evals` and run manually.
- `sim.md` (`paths:` `src/sim/**`, `scenarios/**`): the sim mirrors the OpenAPI contract; guessed behaviour is marked `ASSUMED`; how scenario files are shaped (point to the schema file, don't copy it).
- Anything else only if it is scoped and earns its place.

### `.claude/settings.json`

- `permissions.allow`: `bun run *`, `bunx vitest *`, `bunx tsc *`, `bunx biome *`, read-only git (`status`, `diff`, `log`, `show`, `branch`).
- `permissions.ask`: `bun add *`, `bun remove *`, `bun update *`, `npm install *` (dependency changes need the user).
- `permissions.deny`:
  - git write commands (`add`, `commit`, `push`, `reset`, `checkout`, `restore`, `rebase`, `merge`, `stash`, `rm`, `init`, `tag`, `clean`) and `gh repo create`;
  - reading secrets: `.env` and the `.env.*` variants we might create (`.env.local`, `.env.*.local`, …). **`.env.example` must stay readable.** Deny always wins over allow, so a broad `.env.*` deny would block it. Choose patterns that keep it readable and explain the choice in a short note in your report (not in the JSON).
- `hooks.PostToolUse` on `Edit|Write`: format the edited file with Biome (format only; lint stays in `check`). Read `tool_input.file_path` from stdin JSON (`jq` is at `/usr/bin/jq`). Use the local binary under `$CLAUDE_PROJECT_DIR/node_modules/.bin/biome`, and don't fail on unsupported or ignored files. **Test the hook command by hand**: pipe a sample JSON into it for a `.ts` file, a `.md` file and an ignored generated file.

### `.claude/skills/` (each one lean, and each step must point at something that exists)

- `add-scenario`: write a new `scenarios/<name>.json` that matches the schema, with an `expect` block, run it with `bun run scenario <name>`, and iterate until it passes. Arguments: name and description.
- `explain-case`: given an event or case id, run `bun run trace <id>` and explain in plain words why the agent did each step, quoting trace steps and reason codes. Read-only (`allowed-tools`).
- `write-brief` (`disable-model-invocation: true`): the coordinator's template for briefing a subagent. Goal, context to read, what's decided vs open, scope boundaries, tests, "done when"; it always links `_shared.md`. Save it as `docs/briefs/<phase>-<nn>-<slug>.md` and add a build-log entry.
- `finish-phase` (`disable-model-invocation: true`): run `bun run check`; update `docs/build-log.md` (what was verified and how); give the user a short summary (works / stubbed / open questions) and the exact git commands to run; then stop for review. Never run git writes.

### `.claude/agents/reviewer.md`

A read-only reviewer for a diff: tools `Read, Grep, Glob, Bash` (Bash only to run `git diff`, `bun run check`, tests). It checks correctness first, then the CLAUDE.md invariants and `.claude/rules`, then readability. It reports findings ranked by severity, each with file:line and a concrete failure scenario. It never edits.

### `.claude/agents/red-team.md` (added at the user's request)
A tester that plays the interviewers. `docs/TASK.md` says they will make the world messy on purpose: people write the wrong thing, change their minds, go quiet, send odd things, and a new requirement arrives. The agent must start from a **fresh context**: it gets the task and the running system, never our design rationale, so it isn't anchored on how we think the system works.
- Tools: `Read, Grep, Glob, Bash, Write`. Write only to `scenarios/red-team-*.json` and its report file. Never edit `src/`.
- Procedure:
  1. Read `docs/TASK.md`, the archive and the scenario schema.
  2. Invent adversarial but realistic behaviours. Cover tenant, landlord, contractor and world-level faults (429, 403, odd payloads, unknown events, duplicates, silence, changed minds, prompt injection, a fake "landlord approval" from a tenant). Prefer what the interviewers are likely to try live.
  3. Write each one as a scenario with an `expect` block saying what a good property manager would do, run it with `bun run scenario <name>`, and collect the results.
  4. Write `docs/red-team/<date>-<phase>.md` as a table: behaviour, expected, actual, a trace excerpt, severity, and a triage of **fix now** or **later**, each with one line of why.
     - Fix now: anything on the likely live path, such as safety advice, duplicate cases, spend approved without the landlord, message spam, a stuck or crashed loop, or a wrong urgency.
     - Later: rare, cosmetic or expensive.
- It reports only; it never fixes. The coordinator decides, briefs an implementer, and moves "later" items into the README's known weaknesses.

## Also

- Add `CLAUDE.local.md` to `.gitignore` (personal notes, per the docs).
- Don't create anything else under `.claude/`.

## Done when

- Every file is valid: JSON parses, frontmatter is valid YAML, and the skills' commands exist in `package.json`.
- You ran the hook by hand.
- `bun run check` still passes.

Report: the files, the line count of CLAUDE.md, every place you followed the docs over this brief, and the hook test output. Then follow "Before you report back" in `_shared.md`; the `simplify` step applies only if you changed code.
