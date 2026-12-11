# Brief P3-02: contractors, work orders, silence

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md`, `docs/architecture.md`. P3-01 built the state machine, policy, router and drafting. Read `src/core/`, `src/agent/router.ts` and P3-01's tests first, and **extend them; don't redesign**. HANDOFF §3 (work-order facts) and §4 (contractor choice) are background.

## Goal
From stage `selecting_contractor`:
1. choose the right contractor;
2. raise the work order;
3. handle accept, decline and silence;
4. stop at `awaiting_quote` (quotes and money are Phase 5).

## 1. Selection: `src/core/contractor-choice.ts` (pure)
- **Trade match** with the understanding's `trade`, normalised: case-insensitive, simple synonyms (`gas engineer` ≈ plumber with Gas Safe).
- **Capability:**
  - a boiler, gas appliance or gas supply job needs **Gas Safe**. Detect it from the contractor's name or availability text; add `needs_gas_safe: boolean` to the understanding;
  - locks and window security need a locksmith.
- **Availability fit:** a pure keyword parser of the free-text `availability` → `same_day | next_day | this_week | unknown` (e.g. "24/7", "today", "same day" / "tomorrow", "next day" / weekday names, "this week"). Rank by fit for the urgency: emergency needs same_day; high prefers same_day or next_day. Unknown ranks below a matching fit.
- **Rating** breaks ties.
- **Exclusions:** contractors that declined this case, and those we abandoned for silence on it.
- Returns a ranked list plus a **reason per candidate** (traced, so "why FlowFix?" is answerable from the trace).
- No candidate → reason `NO_SUITABLE_CONTRACTOR`. The case goes `needs_attention`, and the tenant gets one honest holding message.

## 2. Work orders
- `create_work_order` intent with our case id and the contractor id. The executor resolves `world_case_id`. On success, store the world work-order id (success-hook registry). Our `work_orders` row tracks the status.
- **Never two pending orders on one case**, except after a decline or an abandonment (below).
- `work_order.accepted` → stage `awaiting_quote`. Tell the tenant who is coming and that we'll confirm a time (one message). ASSUMED payload `{ work_order_id, case_id, contractor_id }`; match leniently by our stored ids, falling back to contractor + case.
- `work_order.declined` → mark it declined, trace the reason, raise an order for the next candidate. Tell the tenant only if the delay matters (urgency high or emergency).
- Contractor messages route to the case through their open work order. The understanding's `mentions.cost_gbp` / `slot_text` are **only traced** now (Phase 5 acts on them).

## 3. Silence and timers (user decision: **1 chase, then act**)
- **Sim time "now":** the latest event `sim_ms`, advanced by wall time since that event × the observed sim speed. Estimate the speed from recent events (sim-ms delta ÷ wall-ms delta), default 1. Pure function; mark the speed estimate `ASSUMED`.
- `due timers` are checked every loop turn (a `checkTimers` step after processing, before dispatch). Timers live in the db, e.g. a `timers` table `{ case_id, kind, due_sim_ms, fired }` via `db:generate`, so they survive restarts.
- **Contractor silent** after an order (wait by urgency: emergency 15, high 60, medium/low 240 sim-minutes):
  1. **one** chase message;
  2. after a second wait of the same length, mark the order `abandoned` (our record only; the API has no cancel);
  3. send the contractor a short courtesy "we've reassigned this job, please disregard";
  4. raise an order for the next candidate.

  Reason codes: `CHASE_CONTRACTOR_SILENT`, `ABANDON_CONTRACTOR_SILENT`.
- **Landlord silent** on something we asked (Phase 5 uses it; build the mechanism now): one reminder, then `needs_attention`.
- Timers are cancelled when the awaited reply arrives.

## 4. Scenarios (offline fixtures)
- `happy-path-to-quote`: a leak → case → FlowFix (plumber, best fit) order → accepted → tenant told → stage awaiting_quote.
- `contractor-declines`: the first declines → the next-best is raised → accepted; 2 orders, 1 pending at a time.
- `contractor-silent`: 1 chase, then abandoned + courtesy note, the next contractor is raised; exactly 1 chase message.
- `boiler-needs-gas-safe`: the boiler goes to the Gas Safe plumber even when another plumber has a higher rating.
- `new-trade-roofer`: a roofer is in the directory and gets chosen (scenario contractors override); with no roofer → `NO_SUITABLE_CONTRACTOR` + a holding message.
- `restart-mid-wait`: the agent restarts while a chase timer is pending, and the timer still fires once.
- All P1–P3-01 scenarios still pass.

## Done when
- `bun run check` is green, all scenarios PASS offline, no `biome-ignore`.
- One `--llm real` run of `happy-path-to-quote` and `contractor-declines` (from the real-LLM cap).
- `docs/architecture.md` updated (contractor choice, timers, sim-time estimate).
- Report: the reason codes added, decisions, deviations, the real-run results.
