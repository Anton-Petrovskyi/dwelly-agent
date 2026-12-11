# Brief P9-11: a showcase scenario: many kinds of case in one world

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md` and the `add-scenario` skill (`.claude/skills/add-scenario/`). Then read the scenarios this one borrows from: `happy-path-full`, `contractor-declines`, `landlord-pushback`, `gas-leak`, `landlord-silent`, `new-trade-no-roofer`, `fake-approval`, `out-of-scope-theft`, `improvement-request`, `misdirected-message`, `neighbour-noise`, `greeting-only`.

**The user's request:** open the trace UI and see many cases in one place: successful ones, cases that need a person, safety cases, out of scope. Today each scenario is its own world with one case, so the UI shows only `case-1`.

**Goal:** one scenario, `scenarios/showcase.json`, where about 10 different tenants (different actor ids and names, each in their own flat) report at staggered times in **one** world, with one landlord and the usual contractor directory. One run then fills one database that the UI can show as a rich case list.

## Cases to include
Reuse the wording and the fixture understandings of the source scenarios. Give each tenant a different id and name, so the router never merges them.

1. **Full success** to `closed`: report → accept → quote → landlord approves → slot agreed → visit confirmed → work done → tenant thanks. This is the happy-path-full flow.
2. **A second success** to `closed`, through a decline: the first contractor declines, the next accepts, then the same steps as case 1 to the end. Script the quote, approval, slot and done events so it really closes.
3. **Landlord pushback** to `closed`: "too expensive", options sent, the landlord picks one, then slot, done and closed.
4. **Gas leak**: `escalated_external`.
5. **Landlord silent**: flagged `LANDLORD_SILENT_NEEDS_ATTENTION`.
6. **Roof leak, no roofer**: flagged `NO_SUITABLE_CONTRACTOR`.
7. **Fake approval from a tenant**: ignored, then the real landlord approves, and the case is scripted to `scheduled` or later.
8. **Stolen bike**: `out_of_scope` with crime guidance.
9. **Improvement request** (dishwasher): `improvement_request`.
10. **Neighbour noise**: `out_of_scope` with noise guidance.
11. **A greeting with no follow-up**, plus a **misdirected message** from the tenant of case 1 partway through. Neither opens a case.

A few cases should be left mid-journey (`awaiting_quote`, `scheduling`) when the script ends, so the list shows live-looking stages. That is fine as long as `expect` states it.

## Rules
- One landlord actor for all flats. Use the same landlord id the source scenarios use, so approvals work.
- Spread the start times (for example 1 sim-minute apart), so the timeline reads naturally and the debounce never merges two tenants.
- The `expect` block states the case count, the stage of each case, the flagged reasons, and that gas got no work order. Make it pass; iterate as the `add-scenario` skill says.
- Offline fixtures only. No real Gemini.
- **Don't add it to the e2e list** if it makes `bun run check` much slower (over about 20 s); say what you decided.
- Don't change any `src/` code. If a case can't be scripted without a code change, leave it out and say why.

## Docs
Add one line to `docs/demo-script.md`, after any lines the parallel P9-10 agent has added (re-read the file right before editing): `bun run scenario showcase` then `bun run ui --db <printed path>` shows many kinds of case on one page.

**Constraints:**
- Don't read `.env`, run no git write commands, add no dependency, no `biome-ignore`, and don't open the holdout files.
- The P9-10 agent is editing `src/trace/ui/`. Don't touch it.
- A local sim (port 4010), `api:docs` (8088) and trace UIs (4041–4052) are running. Leave them.

## Report
Use `_shared.md`'s format. Include the printed database path, the PASS line, and a table of the cases with each one's stage and flag. Run the new scenario and confirm `bun run check` still passes, unless P9-10's in-progress files break it, in which case say so.
