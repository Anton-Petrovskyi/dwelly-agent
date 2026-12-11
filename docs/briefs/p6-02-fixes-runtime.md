# Brief P6-02: fix round 1, runtime, routing and waiting

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md`, `docs/architecture.md`. Sources: the reviewer's findings (below, numbered R#) and `docs/red-team/2026-12-10-phase-6.md` (RT#).

**Method:** for each item, first write a failing unit test or **offline** scenario (with understanding fixtures), see it fail, fix it, rerun. Extend the existing design and use the `clean-code` skill if limits bite. Each fix that changes behaviour gets a reason code.

## Items
1. **R1 blocker: sim-speed estimate.** Leave the startup catch-up out of the speed window: only use events stored in *different* polls, after the first poll that returned nothing. Add a `MAX_SPEED` clamp (e.g. 100), and default to 1 until there are enough samples. Test: 100 events sharing one `receivedAt`, then one more 10s later → speed ≈ 1, not 180.
2. **R2 blocker: an LLM failure must never drop a message.**
   - On understand failure, leave the event pending (bounded: up to 3 attempts across turns, with backoff; store the attempt count).
   - After the last attempt: send a **deterministic holding reply** ("we've received your message and a person is looking at it now") that **always includes the gas and electrics safety lines**. Flag a case `needs_attention`, creating a local case row if none exists, so the UI lists it.
   - Test: a mock model that always fails → the holding reply is sent once, and the case is flagged.
3. **R9: dispatch promptly.** Call `outbox.dispatchDue` after each processed event, not only after the batch, so safety replies don't wait behind a backlog. Keep FIFO.
4. **R3: landlord routing.** If the LLM's `related_case_id` names a different existing case, route there. Use the awaiting case only when there is no match, or the match is that case. Test: two cases, an approval meant for B lands on B.
5. **R4: contractor with several live orders.** Prefer the named `case_id`, then the LLM match among their order cases. Use the newest order only when there is exactly one. Test it.
6. **R5: nothing waits.**
   - On accept, start a quote timer: one chase, then `needs_attention`.
   - A price arriving while `awaiting_acceptance` is kept and applied after the accept (or treated as an implicit accept). Pick one and explain.
   - `scheduling` with no tenant answer, and `scheduled` with no contractor confirmation: one reminder, then `needs_attention`.
7. **R6: no known landlord.** A landlord-addressed action with no recipient → flag `needs_attention` plus a trace (`NO_LANDLORD_KNOWN`); never a silent skip.
8. **R12: contractor directory.** Reload it when empty or older than N minutes (bounded retry with backoff). Never leave the whole run with an empty directory.
9. **RT5: chaser burst.** Several messages from the same actor on the same case, arriving close together in sim time (e.g. ≤ 60 sim-s apart) and processed in one turn, get **one** reply that answers them together. Also, a "status update" reply goes out at most once per actor per stage per 30 sim-minutes unless there is new information. Reason `COALESCED_FOLLOW_UPS`.
10. **R13: history.** The conversation history joins on `caseId` (ordered by `createdAt`), so timer- and raise-caused messages appear.
11. **R14:** the trace UI binds to `127.0.0.1`.
12. **RT later item: the runner's settle rule.** A run whose only remaining work is `needs_attention` (no due timers, no pending outbox) counts as settled, not a timeout.

## Scope and guardrails
- `src/**`, `tests/**`, `scenarios/**` (not `red-team-*.json`), `docs/architecture.md`, and `db:generate` if needed.
- Not CLAUDE.md, `.claude`, PROGRESS.md or the build log.
- A second fix agent (policy correctness) runs **after** you, so don't start on its items: landlord withdrawal, tenant correction, outlier quotes, empty emails, slot rules, title updates, message keys, duplicate helpers, the approve-overwrites-cost rule and the message budget.

## Done when
- `bun run check` is green; all non-red-team scenarios PASS offline; no `biome-ignore`.
- Rerun these with `--llm real` (≤ 4 real runs) and report the before/after: `red-team-chaser-burst`, plus one P3/P5 happy path.
- Report per item: the change, the test that failed first, and the reason codes.
