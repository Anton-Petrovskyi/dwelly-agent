# Shared rules for every subagent brief

Every brief in this folder links here. Read this first.

## Ground rules
- Read `docs/HANDOFF.md` sections 3, 5 and 8 for context. `docs/api/openapi.json` is the API contract.
- Do **not** run git write commands (add, commit, init, push, checkout, reset). Read-only git is fine.
- Do **not** add, remove or upgrade dependencies. Approved and pinned: see `package.json`. If you think you need another one, stop and say so in your report.
- Never read `.env` or any `.env.*` except `.env.example`.
- Stay inside the scope your brief gives you. Other agents may be editing other folders at the same time. If a check fails only because of files outside your scope, say so and move on.

## Code style (readability first: a reviewer must understand every line live)
- Short single-purpose functions, named for what they return or decide (`nextBackoffMs`, `isRetryable`).
- Named constants, early returns, no clever one-liners, no deep nesting.
- A 2–5 line header comment per module saying **why** it exists (not what each line does).
- Pure logic takes its dependencies as parameters (clock `now()`, `sleep()`, `fetch`, db) so tests need no real time or network.
- Validate data at the edges with Zod; trust typed data inside.
- No `any`. No unused exports. No speculative code for later phases.
- Tests read like specs: `describe("outbox")` / `it("marks a timed-out POST /cases as unknown and never retries it")`.
- Imports without file extensions (tsconfig uses `moduleResolution: bundler`, run via tsx on Node 22).

## Before you report back
1. Run the checks your brief names (at least the typecheck, the lint and your tests).
2. Re-read your own diff once for duplication and naming. Biome enforces the size limits. (From Phase 2 on, implementers **don't** run the `simplify` skill: each run started 4 review agents. One review per phase replaces it; see the build log, "Lean approach".)
3. Re-run the checks.

## Report format (keep it under ~400 words)
- Files created or changed.
- Decisions you made that the brief did not fix, each with one line of *why*.
- Deviations from the brief and why.
- Verification: the exact commands you ran and their results (pass/fail counts).
- Open risks or questions.
