---
paths:
  - "src/**/*.ts"
  - "tests/**/*.ts"
  - "*.config.ts"
---

# Code style

Readability comes first: the user must be able to explain every line in a live review.

- Write short, single-purpose functions, named for what they return or decide (`nextBackoffMs`, `isRetryable`).
- Use named constants and early returns. Avoid clever one-liners and deep nesting.
- Give each module a 2–5 line header comment that says why it exists, not what each line does.
- Pure logic takes its dependencies as parameters (`now()`, `sleep()`, `fetch`, the db), so tests need no real time or network.
- Validate data at the edges with Zod and trust the typed data inside.
- No `any`, no unused exports, and no speculative code for later phases.
- Import without file extensions (`moduleResolution: bundler`).
- Prefer small reusable helpers over copy-paste. Search `src/lib` and neighbouring modules before you write a new one.

## Size and complexity

Biome enforces these limits, and `biome.json` is the source of truth for the numbers:

- at most 30 lines per function body (blank lines don't count);
- at most 200 lines per source file (test files have their own cap);
- cognitive complexity of 10 or less;
- at most 4 parameters (use an options object for more).

Write code to fit from the start. When a limit is hit, refactor: extract a well-named helper, reuse an existing one, or split the module by responsibility. The `clean-code` skill has the steps. Never add a `biome-ignore` comment to dodge a size or complexity rule.

## Design

- Each module has one responsibility.
- Extend through registries (`type → handler`, `kind → executor`) instead of editing the loop.
- Core logic depends on small types it owns (a clock, a sleep, a trace sink, the world client type). Concrete libraries are wired only in the composition roots: `src/agent/main.ts` and the scenario runner.
- A function takes only the dependencies it uses.
- Prefer factory functions and closures over classes.
- Use a pattern only when it solves a real problem here and you can explain it in one sentence.

`docs/architecture.md` maps each pattern to the place it lives.
