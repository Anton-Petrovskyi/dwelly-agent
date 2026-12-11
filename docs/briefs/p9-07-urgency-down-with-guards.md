# Brief P9-07: lower urgency on a concrete mitigation, with guards

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md`, `docs/architecture.md`, then `src/core/retriage.ts` (today's `URGENCY_NOT_LOWERED`), `src/llm/understanding.ts` and `src/llm/prompts/triage.ts`. Also read archive `case-01` in `docs/api/history.json`: the stopcock was shut and the flow eased, yet the case stayed an emergency.

**The user's decision:** urgency may go down, but only under strict guards. The idea is to separate what the problem is from how fast we must act now.

**Method:** test first, with a failing unit test or an offline scenario (fixtures) before each change. **No real Gemini calls and no evals.**

## Rules (code decides; the model only reports the fact)
1. **New understanding field** `mitigation`: `{ action: string, stopped: boolean, by: "tenant" | "contractor" } | null`. It describes a **concrete** action already taken that contained the fault ("turned off the stopcock under the sink and it has stopped", "isolated it, no more water").
   - Vague reassurance ("it's fine now", "never mind") is `null`.
   - Describe it in the triage prompt with one positive and one negative example. Fixtures default it to `null`.
2. **Lower only if all of these hold:**
   - `mitigation.stopped` is true;
   - the sender is the case's reporter or the case's contractor;
   - the case's safety category is **not** gas, electrics or fire, CO, or structural. For those, never lower: trace `URGENCY_NOT_LOWERED_SAFETY`.
3. **By at most one level per message.** emergency→high, high→medium, medium→low.
4. **Floor rule:** never go below what is still needed. If the mitigation leaves the home without water, heating or a working lock, or the understanding still shows an ongoing impact, the floor is `high`. Keep the floor logic in one small pure function, and test it.
5. **Effects:**
   - `PATCH /cases` with the new urgency, reason `URGENCY_LOWERED_MITIGATED`, and the mitigation recorded in the trace;
   - the contractor on an existing order is told: "no longer an emergency, the next normal slot is fine". Use a template, and keep the order;
   - the tenant gets one template reply: "Thanks, that's contained, so we've moved this to a normal booking. If it starts again, tell us straight away."
   - A later message that shows the fault is back raises the urgency again through the existing re-triage (test this).
6. Today's `URGENCY_NOT_LOWERED` stays for every lowering that fails the rules (vague text, wrong sender, and so on).

## Offline scenarios (with `expect` blocks, added to the e2e list; space same-sender messages 30 s or more apart)
- `leak-contained`: a high under-sink leak, then the tenant: "I turned off the little valve under the sink, it's stopped dripping." The urgency is PATCHed to medium, the contractor and the tenant are told, and the order is kept.
- `gas-smell-gone`: an emergency gas smell, then the tenant: "the smell has gone now". **No** lowering, `URGENCY_NOT_LOWERED_SAFETY`, and the safety advice still stands.
- (unit) Whole-flat water shut off: the floor keeps `high`.

## Docs
- `docs/architecture.md`: the rule and the codes.
- `docs/system-design.md`: update the decision that says urgency only goes up. Use the Problem → Decision → How → Why → Cost shape, and cite archive case-01 as the reason for the guards.
- `INTRO.md` and `docs/how-it-works.md`: fix any line saying urgency never goes down.

**Another agent** is fixing the warranty-callback slot flow (`slot-policy`, `visit-policy`, job snapshot) at the same time. Stay out of those files. If `bun run check` fails only because of their files, say so.

## Report
Use `_shared.md`'s format. Run `bun run check` and every non-red-team scenario before reporting.
