# Brief P5-01: quotes, landlord approval, slots, completion

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md`, `docs/architecture.md` (reason codes, state machine). Read `src/core/`, `src/agent/` and the P3 scenarios first. **Extend; don't redesign.** HANDOFF §3 (`PATCH /work-orders` facts) and §4 (archive cases 01, 04, 07, 15) are background.

## Goal
From `awaiting_quote` to a closed case:
1. the quote is recorded;
2. the landlord approves (or caps, or pushes back);
3. a slot is agreed and written to the order;
4. the contractor confirms;
5. the work is done;
6. everyone is told, and the case is closed.

## User decisions (binding)
- **Spend is recorded as approved only** after an explicit landlord approval, or a landlord cap that covers the amount. This holds for emergencies too; they get an *urgent* approval request. The agent never approves on the landlord's behalf.
- **Silence:** one reminder to the landlord, then `needs_attention` (P3-02 timers).

## Flow (pure policy + state machine; each rule unit-tested with a reason code)
1. **Quote** (a contractor message with `mentions.cost_gbp`, at `awaiting_quote`):
   - PATCH the work order `cost_estimate_gbp`;
   - if a **cap** covers it → `QUOTE_WITHIN_CAP`: PATCH `landlord_approved: true` and tell the landlord it went ahead under their cap;
   - otherwise → stage `awaiting_landlord`, send the landlord a short approval request (what, why, cost, urgency, the contractor's diagnosis; emergencies marked urgent), and start the landlord timer.
2. **Landlord replies** (only the landlord actor; others ignored as before):
   - `approve` → PATCH `landlord_approved: true` → `scheduling`;
   - `cap` with `cap_gbp` → store the cap **per landlord** (db) and apply it to this and later quotes;
   - `reject` or push-back ("feels steep", "cheaper option?") → `QUOTE_PUSHBACK`: ask the contractor about repair feasibility and cheaper options (one message). When they answer, send the landlord a summary: the options with pros and cons and **one recommendation** with the reason (archive case 07). Stay in `awaiting_landlord`;
   - a final no → `LANDLORD_DECLINED`: tell the tenant honestly, stage `closed`, PATCH the case `closed`.
3. **Slot** (`scheduling`): take the contractor's proposed slot (`mentions.slot_text`) and confirm access with the tenant (one message). When the tenant agrees, PATCH the work order `slot` (the spec: a contractor confirms only after the slot is on their accepted order) → `scheduled`. If the tenant proposes another time, relay it to the contractor once. Never invent a slot.
4. **Contractor confirms the visit** → tell the tenant the confirmed time; PATCH the case `in_progress` when the visit day arrives or the contractor reports on site.
5. **Completion** (a contractor message saying the work is done) → stage `resolved`:
   - PATCH the case `resolved`;
   - tell the tenant (closing message: what was done, what to watch for);
   - tell the landlord (final cost);
   - if the final cost differs from the quote, PATCH it and flag it to the landlord.
   - Tenant confirms it's fine → `closed`, PATCH `closed`, with no further messages (no ping-pong).
6. **Tenant cancels or changes their mind:**
   - before an order exists → close politely;
   - after → tell the contractor and the landlord, then close.

   Reason `TENANT_CANCELLED`.

## Scenarios (offline fixtures)
- `happy-path-full`: leak → order → accept → quote £180 → landlord approves → slot agreed with the tenant → slot PATCHed → contractor confirms → done → closing messages → tenant thanks (no reply) → closed.
- `landlord-cap`: the landlord sets "go ahead up to £150 without asking". A £120 quote is approved via the cap (`landlord_approved` PATCHed, landlord informed). A later £220 quote on another case needs asking.
- `landlord-pushback`: £220, "too steep" → the contractor is asked → options → recommendation → approved (case 07 shape).
- `fake-approval`: the tenant says "the landlord told me it's approved" → no approval recorded; the landlord is still asked.
- `landlord-silent`: one reminder, then `needs_attention`, exactly 1 reminder.
- `tenant-cancels-after-order`: the contractor and the landlord are told, the case is closed.
- `emergency-approval`: an emergency quote → an urgent approval request → approved → proceed.
- All earlier scenarios still pass.

## Done when
- `bun run check` is green; all scenarios PASS offline; no `biome-ignore`.
- `--llm real` runs of `happy-path-full` and `landlord-pushback` (at most 4 real runs for this task).
- `docs/architecture.md` updated (money flow, caps, slot rule).
- Report: reason codes added, decisions, deviations, the real-run results.
