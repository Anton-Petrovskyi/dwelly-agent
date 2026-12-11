# Brief P7-01: the story (README, demo script, ADRs)

Read `docs/briefs/_shared.md` (code style doesn't apply; you write docs), `docs/TASK.md`, `CLAUDE.md`, `docs/architecture.md`, `PROGRESS.md`, and skim `docs/build-log.md` (the decisions and the red-team report in `docs/red-team/`).

## Audience
The interviewers, and the user, who must defend every word live. Plain, short, honest. Nothing claimed that the code or the tests don't show. **Write in your own words, and quote numbers from the build log and the eval results** (`tests/evals/results/`). Don't invent new ones.

## 1. `README.md` (root, ≤ 150 lines)
1. What it is (3 lines) and the ladder rungs it reaches, with the proof (scenario names).
2. **How to run** (copy-paste): install, `.env` from the example, `bun run check`, `bun run sim` + `bun run agent`, `bun run scenario <name>`, `bun run ui`, `bun run trace`, `bun run test:evals`, `bun run llm:check`. Live-session steps: set `WORLD_URL`/`WORLD_TOKEN`, `DRY_RUN=true` for the first minutes, then `false`.
3. **Architecture:** one mermaid diagram (poll → store → route → understand → decide → outbox → world, with traces), and a link to `docs/architecture.md` for the pattern table. Don't duplicate it.
4. **Design trade-offs** (5–8 bullets, each with "why" and "cost"), e.g. code decides vs LLM; safety text is code; one db per world; the outbox with `unknown` instead of retries; FIFO head-of-line; the fake world as opponent; fixtures offline vs `--llm real`.
5. **How we know it works:** tests and scenario counts, the eval table (archive leave-one-out + blind holdout), the red-team summary.
6. **Known weaknesses** (honest): the `ASSUMED` sim behaviours, the sim-speed estimate, `unknown` create_case not reconciled, ~15s per reply, the "later" items from the red-team, payload shapes not yet confirmed live.
7. **What I'd change after a live run:** a short list.
8. **How it was built:** coordinator + briefed subagents, `docs/briefs/`, `docs/build-log.md`, the `.claude/` harness, reviewer and red-team agents. 3–5 lines, with links.

## 2. `docs/demo-script.md` (≤ 80 lines)
The 60-minute session run order:
1. Point at the live world with `DRY_RUN=true`; open `bun run ui`.
2. Watch the first events and narrate the decisions from the page.
3. Switch `DRY_RUN=false`.
4. When something breaks: trace → hypothesis → brief the coding agent with the trace excerpt → failing scenario (`add-scenario` skill) → fix → rerun.
5. Likely new requirements and **where each change lands** (one line each: the policy rule / stage / timer / prompt file).
6. Reset-the-world steps (new token → new db automatically).

## 3. `docs/adr/` (4–6 ADRs, each ≤ 25 lines)
Format: Context / Decision / Alternatives / Consequences; never delete, supersede. Candidates:
- 0001 code decides, the LLM understands;
- 0002 transactional outbox + `unknown` for non-idempotent calls;
- 0003 one SQLite db per world;
- 0004 safety advice is deterministic code;
- 0005 Biome-enforced size limits instead of ESLint;
- 0006 offline fixtures + blind holdout evals.

## Done when
Every command in the README exists in `package.json`; every file path you link exists; mermaid blocks are fenced as `mermaid`. Report the files and their line counts.

**Cost rule (user decision):** run **no** real-model commands (`--llm real`, `test:evals`, `llm:check`). Document them, but don't execute them. Verify the docs by running only `bun run check` and offline scenarios.
Also fix the stale description in `scenarios/red-team-odd-slot.json`: the case no longer "stays in scheduling". The slot is now written as "Tuesday 6:30pm".
