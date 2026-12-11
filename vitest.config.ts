import { defineConfig } from "vitest/config";

// Unit tests live next to their module; end-to-end scenario tests live in tests/e2e.
// LLM evals (tests/evals/run.ts) are slow and cost money, so they never run in `bun run test`;
// only the eval runner's own offline tests (fake models, tests/evals/*.test.ts) do.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "tests/e2e/**/*.test.ts", "tests/evals/**/*.test.ts"],
  },
});
