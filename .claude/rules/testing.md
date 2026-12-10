---
paths:
  - "**/*.test.ts"
  - "tests/**"
  - "src/testing/**"
---

# Testing

- Tests read like specs: `describe("outbox")` / `it("marks a timed-out POST /cases as unknown and never retries it")`.
- Unit tests sit next to their module (`foo.test.ts`). End-to-end tests live in `tests/e2e` and run the sim in-process against a temporary `DATA_DIR`, never `data/`.
- Use the shared doubles in `src/testing/fakes.ts` (`fakeWorld`, `answerFromFeed`, `worldEvent`, `fakeClock`, `freshDb`, `silentLogger`, `testConfig`, `fakeOutbox`) and, for the sim's HTTP tests, `src/testing/sim-app.ts` (`simApp`) instead of writing new ones.
- Inject time and sleep through a fake clock. Unit tests never wait on real time, call the network or call a real LLM.
- LLM evals go in `tests/evals`. They cost money, so they run manually and are left out of `bun run test` (see `vitest.config.ts`).
- When you fix a bug, first add the test or scenario that fails without the fix.
