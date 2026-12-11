# Brief P9-12: outbox traces carry the right sim time

Read `docs/briefs/_shared.md`, `CLAUDE.md` and `.claude/rules/*.md`. Then read:
- `src/trace/store.ts` (`recordTrace`);
- `src/world/outbox-store.ts` (`traceRow`, `simMsFor`), `src/world/outbox.ts`, `outbox-cases.ts`, `outbox-work-orders.ts`, `outbox-hooks.ts`;
- `src/agent/cause.ts`, `src/agent/turn-context.ts`, and the loop code that sends the outbox (`src/agent/loop.ts` and what it calls).

**The bug** (found by the P9-10 agent; the user asked for it to be fixed). Every trace written for an outbox row gets the sim time of the row's **causing event** (`simMsFor(db, row.causedByEventId)`). When the row is sent later, its trace shows a time that is too early. That happens with:
- a work order raised after a contractor choice;
- a message queued when a timer fires;
- any `outbox.attempt` or `outbox.result` that runs in a later turn.

These steps are affected: `outbox.attempt`, `outbox.result`, `case.created_in_world`, `work_order.created_in_world`, `work_order.outcome_unknown`, and `case.needs_attention` from the hooks.

As a result, the full timeline shows, for example, "work order created" at 00:01 although the contractor was chosen at 00:21.

**Rule to implement:**
- **`outbox.enqueued` keeps the decision's time:** the sim time of the cause that queued it. That is `Cause.simMs` for the cause, or the timer's due time, not the original event's.
- **Every step that happens when the row is sent or answered** (attempt, result, created_in_world, outcome_unknown, needs_attention hooks) carries the **sim time of the turn doing the sending**. That is the sim "now" the loop already knows (`TurnContext.simMs`, or the newest stored event's `sim_ms`).
- Never use the wall clock. Elapsed time comes from `sim_ms` (a CLAUDE.md invariant).

**How:** pass the sim "now" into the outbox send path, beside `nowMs`, and into the code that queues rows, so `outbox.enqueued` gets the cause's time. Prefer no schema change. If you find one is really needed, stop and explain why in your report rather than adding it. Keep the trace's `eventId` and `caseId` exactly as they are; only `simMs` changes.

**Tests first:**
1. A row caused by an event at sim 1 s, queued by a raise at sim 21 s and sent in a turn at sim 21 s: its `outbox.enqueued`, `outbox.attempt`, `outbox.result` and `work_order.created_in_world` all show 21 s.
2. A message queued when a timer fires at sim T is traced at T, not at the old event's time.
3. A row retried in a later turn (an `unknown` reconcile, or a 429 retry) traces the attempt at that later turn's sim time.
4. Existing tests stay green. If a test asserted the old, wrong time, fix the assertion and say which.

**Check by hand:** run `bun run scenario happy-path-full` and `bun run scenario contractor-silent`, then `bun run trace --db <path> case-1`. The sim-time column must never go backwards within a case, except where steps really come from different events processed in that order. Quote a few lines in your report.

**Constraints:**
- The P9-13 agent is editing `src/trace/ui/` in parallel. **Don't touch `src/trace/ui/`.** The UI's `runningMaxSimMs` workaround stays; it's harmless.
- Don't read `.env`, run no git write commands, add no dependency, no `biome-ignore`, don't open the holdout files, and make no real Gemini calls.
- Several sims and UIs are running (ports 4010, 4020, 4041–4052, 8088). Leave them.
- Run `bun run check` and every non-red-team scenario, `showcase` included, before reporting. If a failure is clearly inside `src/trace/ui`, say so and don't fix it.

## Report
Use `_shared.md`'s format.
