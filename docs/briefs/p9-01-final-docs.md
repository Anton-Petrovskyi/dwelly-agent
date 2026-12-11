# Brief P9-01: final docs refresh, cascade on by default

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `docs/build-log.md` (from "Phase 8" to the end), `docs/architecture.md`, `README.md`, `docs/demo-script.md` and `docs/adr/`.

**Audience:** the interviewers, and the user, who must defend every word live. Keep it plain, short and honest. Claim nothing the code, the tests or the build log doesn't show. Quote numbers from the build log and `tests/evals/results/` only.

## Items
1. **Cascade on by default.** In `src/config/env.ts`, make `LLM_CASCADE` default to `true`, and update `.env.example`'s comment. Update any test that pins the old default. Offline scenarios must still pass.
2. **README:**
   - update the counts: 664+ tests (rerun and quote the real figure), 42 offline scenarios;
   - add sections, short, linking `docs/architecture.md`:
     - "Inbound protection": screen, throttle, fragment merge, breaker;
     - "Outbound safety": templates, draft guard, per-role facts, not-for-us messages, human-review notice;
     - "Memory": open case, case facts, recurrence within 90 days;
     - "Cost": acknowledgement filter, minimal thinking, cascade, cost in traces;
   - update the eval table with the two cascade runs from the build log, with their cost;
   - give the honest holdout story: v1 was blind and then got contaminated, and v2 is new and blind, run once;
   - add the safety finding: 5 over-flags and 0 missed hazards;
   - update "Known weaknesses" and "What I would change": drop what is now fixed, and add the 20-sim-second reply delay, the escalation rate unproven on live traffic, the price for 3.5 Flash being assumed, and the new extraction fields being tested by evals only, not by scenario runs;
   - add a "Failure modes" table (failure → behaviour → test), taken from `docs/architecture.md`.
3. **Demo script:**
   - add a "First 5 minutes" block: dry run → `bun run trace --surprises` → decide → go live;
   - add a "When something odd happens" block: where to look (UI needs-human panel, `trace <id>`, `explain-case`);
   - add a "Live change" block: one brief, **one** coding agent, a scenario that reproduces it, `bun run check`, then show the trace. Keep it to a few lines.
4. **New ADRs** (`docs/adr/`, the same short format as the existing ones):
   - `0007-inbound-screen-before-model.md`;
   - `0008-model-cascade-and-cost.md`, with the eval numbers and cost;
   - `0009-templates-and-draft-guard.md`.
5. **Consistency pass:** every path, command and reason code cited in the README, the demo script and the ADRs exists in the code. Fix stale text in `docs/architecture.md` only where it contradicts the code.

**No real Gemini calls.** Don't read `.env`. Run no git write commands.

## Report
- the files changed;
- the claims you were unsure of;
- any contradiction between the code and the docs you found and didn't fix.
