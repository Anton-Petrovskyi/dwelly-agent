# Brief P6-03: fix round 2, policy correctness

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md`, `docs/architecture.md`, and `docs/red-team/2026-12-10-phase-6.md` (RT#). Reviewer items are R#. Fix round 1 (P6-02) is done: read its changes in `docs/architecture.md` and the code before you start.

**Method:** for each item, first write a failing unit test or **offline** scenario (with understanding fixtures), see it fail, fix it, rerun. The red-team noticed that **in every finding the model understood correctly and the decision was wrong**. So fix the policy and state machine in `src/core`, not the prompt, unless a field is truly missing.

## Items
1. **RT1: landlord withdraws approval** ("hold off, cancel").
   - PATCH `landlord_approved: false`, tell the contractor to hold (one message) and reply to the landlord.
   - Stage back to `awaiting_landlord`, or closed if they cancel the job outright. Tell the tenant only if a visit was already arranged.
   - Reason `LANDLORD_WITHDREW`.
2. **RT2 + RT7: the tenant corrects the fault after reporting it** ("scrap that, the light's fine, it's actually the tap").
   - This is a **correction**, not a cancel: add `mentions.correction` (or a `corrects_previous` flag) to the understanding.
   - Re-triage: PATCH the case title, description and urgency.
   - If the trade changed: tell the current contractor the job is withdrawn (one courtesy message), mark the order `cancelled`, select for the new trade. Any pending landlord approval is re-asked for the new job.
   - Reason `TENANT_CORRECTED_FAULT`.
3. **RT3: an outlier quote refused.**
   - (a) A quote far above the norm for the trade is flagged to the landlord with the comparison. The norm is the archive's cost per trade: median, and "far" means > 3× the median, or > £1,000 for a non-emergency. Code computes it from the archive; the trade list is already loaded.
   - (b) When the landlord rejects and the contractor offers **no options**, the policy gets a **second quote**: raise an order with the next-best contractor, tell the landlord.
   - (c) `summariseOptions` must never claim "none of the alternatives fixes it" when there were no alternatives.
   - Reasons: `QUOTE_OUTLIER_FLAGGED`, `SECOND_QUOTE_REQUESTED`.
4. **RT4: empty or garbled email.** When `is_maintenance_report` is false and there's no actionable content: **no case**, one short reply asking what's wrong. A second garbled message gets no reply (budget). Reason `NO_ACTIONABLE_CONTENT`.
5. **RT6: slot rules.**
   - The written slot must be a **concrete** time the contractor proposed or confirmed, and the tenant either accepted it or it falls in a window the tenant gave.
   - A tenant's vague window ("any weekday evening after 6pm") is relayed to the contractor and never written as the slot.
   - When the contractor then names a concrete time inside that window, write it, tell the tenant, and expect the confirmation.
   - Add `slot_is_concrete: boolean` to the extraction if needed.
6. **R7: an approve can't overwrite the quote.** A cost named in an approval is used only if it matches one of the options we sent (after a `quote_options` message). Otherwise keep the quote, and trace `APPROVAL_COST_IGNORED`.
7. **R8: the message budget is enforced once**, at commit time, for every proactive message (`contractor_delay`, `urgency_raised`, …). Over-budget messages are dropped and traced `MESSAGE_BUDGET_EXHAUSTED`. Safety messages and direct answers are exempt.
8. **R10: one message-key helper** (`to:purpose`) in `send-message.ts`, used everywhere.
9. **R11: duplicates.**
   - `src/core/roles.ts` for role constants and the default-name sentinel (no `name === "there"` comparisons).
   - One trace helper (reuse `traceForCause`).
   - Rename the `JobNeeds` `NO_JOB` → `NO_NEEDS`.
10. **RT later items that are cheap:**
    - Greetings: if the name looks generic ("The landlord", a company name), greet with "Hello" plus the role-appropriate form, never "Hi The".
    - After `session_ended`, the agent stops starting new contractor selection and timers for cases that never reached the world (trace `SESSION_ENDED_NO_NEW_WORK`).
11. **Scenario assertions the red-team needed** (`src/scenario`):
    - `messages.excludes` (text must not appear);
    - `messages.count {min,max}` per actor;
    - final work-order fields (slot, approved, cost) and case fields (title, urgency, status) from the sim's state.

## Scope
`src/**`, `tests/**`, `scenarios/**`; you may update the `expect` blocks in `scenarios/red-team-*.json` to the new assertions **without weakening them**. Also `docs/architecture.md` and `db:generate`. Not CLAUDE.md, `.claude`, PROGRESS.md or the build log.

## Done when
- `bun run check` is green; all non-red-team scenarios PASS offline; no `biome-ignore`.
- **No real Gemini runs and no evals** (the user's cost decision, after ~$4.5 spent). Prove each red-team fix with an **offline** version of that red-team scenario (understanding fixtures copied from what the real run's trace showed the model extracting; read the report's trace excerpts).
- **Cost item:** lower the model's thinking for **message drafting** only (wording, not decisions): set the AI SDK / Google provider option for a low thinking level or budget on draft calls. Check the exact option in the installed `ai-sdk` skill and `@ai-sdk/google` docs, and unit-test that the option is passed. Triage keeps the default.
- Report per item: the change, the test that failed first, and the reason codes.
