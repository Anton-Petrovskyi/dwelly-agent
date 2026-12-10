---
name: clean-code
description: Reshapes TypeScript in this repo to fit our size, complexity and design rules without changing behaviour. Use when Biome reports noExcessiveLinesPerFunction, noExcessiveLinesPerFile, noExcessiveCognitiveComplexity or useMaxParams, when designing a new module, or when a review flags duplicated logic.
---

The always-on constraints are in `.claude/rules/code-style.md`. The patterns we use, and where each lives, are in `docs/architecture.md`. This skill is the procedure.

1. **See the problem.** Run `bun run lint` and list each violation as file:line and rule. Write the target file's responsibilities, one line each. More than one line usually means the file should split.
   - Measure the concepts a reader must hold at once, not the lines. Moving complexity into another file doesn't reduce it.
2. **Look for reuse first.** Before you write a helper, search `src/lib` and the neighbouring modules for one that already does the job, and use it. If two places duplicate logic, move it into one shared helper.
   - Use the canonical helper. If two helpers already do the same job, merge them instead of adding a third.
3. **Pick the smallest fix that reads best:**
   - *Extract a well-named helper* when a block inside a long function does one nameable thing.
   - *Use an options object* when a function needs more than 4 parameters, or when callers pass several values of the same type in a row.
   - *Use a registry map* when a long `if`/`switch` branches on a type or kind, so new cases are added as entries rather than edits.
   - *Split the module by responsibility* when the file has more than one reason to change, or passes the file-length cap. If you must add to a file near its cap, split it first, then add.
   - *Split a long test file by behaviour* (for example `outbox-retry.test.ts`, `outbox-recovery.test.ts`) and keep the shared setup in `src/testing/fakes.ts`.
   - *Delete speculative generality*: an abstraction with one user, or a hook "for later", goes. That is what "no patterns for show" means in practice.
   For a new module, start from its one-line responsibility and its injected dependencies, then write the code.
4. **Keep behaviour identical.** After each step, run the affected tests (`bunx vitest run <file>`). At the end, run `bun run check`. If a scenario covers the code, also run `bun run scenario <name>`.
   - Tests: never assert only what the code was just told to do (a tautology), and refactor only after green, never inside the red-to-green step.
   - Before you call it done, read the test output yourself and confirm `failed=0`; don't trust a summary line.
5. **Never add `biome-ignore`.** If a limit can't be met cleanly, stop and explain why instead.
6. **Leave a trail.** Name any pattern you introduced in the module's header comment, and update the pattern table in `docs/architecture.md` if the design changed.
