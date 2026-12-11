# Brief P9-05: after-the-work gaps ("still leaking", and a tenant who never confirms)

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md` and `docs/architecture.md` first. Then read `src/core/visit-policy.ts` (`tenantAfterWork`), `src/core/stages.ts`, `src/core/reply-waits.ts`, `src/agent/timers.ts` and `src/core/contractor-choice.ts` (warranty preference).

**Two gaps the coordinator found:**
1. After the contractor reports the work done, a tenant who says "it's still leaking" has no dedicated path. `tenantAfterWork` returns `undefined` for any maintenance report.
2. A case in `resolved` waits for the tenant to confirm, forever. There is no timer.

**Method:** test first, with a failing unit test or an offline scenario (fixtures) before each fix. **No real Gemini calls and no evals.** Don't read `.env`, run no git write commands, add no `biome-ignore`, and don't open the holdout files.

## Items
1. **Not fixed: call the same contractor back.**
   - Add a narrow understanding field, `mentions.not_fixed: boolean`: the tenant says the fault they reported is **still there** after the work. Describe it in the triage prompt with one example. Fixtures default it to false.
   - **Policy**, when the case is in `resolved` or `in_progress` after a `work_done` and `not_fixed` is true:
     - **First time:** this is a **warranty callback**. Message the same contractor (the fault, and "please arrange a return visit"); send no new work order. Tell the landlord for information only: no approval is needed because no new cost is involved. Tell the tenant who is coming back. Move the stage back to `scheduling`, PATCH the case status to `in_progress`, and use the existing slot flow and its waits. Reason `WORK_NOT_FIXED_CALLBACK`. If the contractor then quotes **extra** money, the normal quote and approval flow applies.
     - **Second time on the same case:** don't loop. Flag `needs_attention` with `WORK_NOT_FIXED_AGAIN`, and tell the tenant that a person is taking over. That message comes from the existing human-review notice.
   - Add the needed stage transitions to `stages.ts`, and test them.
   - A **different** new problem keeps today's behaviour (a new or related case).
2. **Tenant silent after `resolved`.** Add a reply wait, in the same style as the others in `reply-waits.ts`:
   - after `RESOLVED_CHECK_SIM_MS = 3 sim-days`, send one template message: "Is everything working again? If we don't hear back, we'll close this in 3 days." Reason `CHECK_RESOLVED_SILENT`;
   - after another 3 sim-days with no reply, PATCH the case `closed`. Reason `CASE_AUTO_CLOSED_NO_REPLY`;
   - any tenant reply ends the wait: confirmation closes the case as today, and `not_fixed` goes to item 1.

   Use sim time and durable timers, as the other waits do.
3. **Offline scenarios** with `expect` blocks, added to the e2e list. Space same-sender messages 30 s or more apart, because of the debounce.
   - `not-fixed-callback`: the work is done, the tenant says "still dripping". The same contractor gets one callback message, no new `POST /work-orders` is sent, the landlord gets an FYI, a slot is agreed, and the tenant confirms, so the case closes.
   - `not-fixed-twice`: the second "still broken" flags `needs_attention` and the tenant is told a person is taking over.
   - `resolved-tenant-silent`: the work is done and the tenant goes quiet. One check message, then auto-close after 3 more sim-days.
4. **Docs:**
   - `docs/architecture.md`: the new reason codes and the new wait;
   - the failure-mode / non-success tables in `INTRO.md`, `docs/how-it-works.md` (if listed) and the README's Failure modes table: one row each.

## Report
Use `_shared.md`'s format. Run `bun run check` and every non-red-team scenario before reporting.
