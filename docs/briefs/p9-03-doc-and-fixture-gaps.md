# Brief P9-03: close the small doc and fixture gaps

Read `docs/briefs/_shared.md`, and the P9-02 entry at the end of `docs/build-log.md`.

**Goal:** the docs and the scenario fixtures say exactly what the code does. Don't change agent behaviour. **No real Gemini calls.** Don't read `.env`, run no git write commands, and don't open `tests/evals/holdout*.json`.

## Items
1. **`docs/architecture.md` reason codes.**
   - List every reason code the code emits: grep `src/` for the code constants and string literals used as reasons.
   - Compare them with the doc and add every missing one with a one-line meaning, in the matching section. That includes at least `TENANT_TOLD_LANDLORD_MUST_APPROVE`, `CHASE_SLOT_REQUEST_SILENT`, `SLOT_REQUEST_SILENT_NEEDS_ATTENTION` and `CREATE_CASE_UNKNOWN`.
   - Add the slot-request wait to the "reply waits" text.
   - Remove codes the code no longer emits.
2. **`scenarios/recurrence-after-close.json`:** make the scenario do what its description says. The second report should come weeks of sim time after the close (for example `closedDaysAgo` or timing about 30 sim-days later, whichever the fixture model supports), still inside the 90-day window. If that's not feasible, correct the description instead and say why.
3. **Quote fixtures:**
   - **(a) Shared quote names FlowFix:** in `recurrence-after-close` and `wrong-trade-after-order`, the approval requests name FlowFix's diagnosis for another contractor. Give each contractor its own quote fixture, so every approval request names the right contractor.
   - **(b) Quote never recorded:** in `prompt-injection` and `misdirected-message`, the sim's quote message has no scripted understanding, so the run ends in a quote chase. Add the missing fixture, so the runs show the intended flow, and update their `expect` blocks and descriptions.
   - Check other scenarios for the same artefact: any scenario whose description says the quote "reads as a plain note" because of a missing fixture. Fix those where the scenario isn't about that.
4. **`docs/how-it-works.md`:** update every place that described these artefacts or quoted the affected runs. Rerun the affected scenarios and refresh any trace lines it quotes.

## Report
- the files changed;
- the scenarios touched, each with before and after check counts;
- `bun run check` output;
- every non-red-team scenario passing.
