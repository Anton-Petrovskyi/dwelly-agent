---
paths:
  - "src/sim/**"
  - "scenarios/**"
---

# Fake world and scenarios

- The sim mirrors the API contract in `docs/api/openapi.json`: the same paths, request limits, status codes and `{ error, details?, hint? }` error body. When the spec changes, change the sim with it.
- The spec doesn't define everything. Mark each guessed behaviour with an `ASSUMED:` comment that says what was guessed. When the live world shows otherwise, fix the sim and remove the marker.
- The sim never imports agent code (`src/agent`, `src/core`, `src/llm`). It is the agent's opponent, not its twin.
- Scenario files are `scenarios/<name>.json`, where `<name>` matches the file name and uses only `a-z`, `0-9` and `-`. The schema is `src/sim/scenario-schema.ts`: read it rather than copying an existing file. Objects are strict, so a typo fails loudly.
- Every scenario has an `expect` block that states what a good property manager would do, as far as the schema's assertions allow.
- Fields the schema marks as test-only seed the runtime. Don't use them to model the world.
