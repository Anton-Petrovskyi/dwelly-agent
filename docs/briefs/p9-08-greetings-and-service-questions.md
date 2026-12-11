# Brief P9-08: greetings and service questions ("hello anybody here?", "what are your hours?")

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md` and `docs/architecture.md` ("Inbound protection", "Outbound safety"). Then read `src/core/acknowledgement.ts`, `src/agent/acknowledgement-gate.ts`, `src/core/not-for-us.ts`, `src/core/no-content.ts` and `src/agent/debounce.ts`.

**The gap (user request):** people often open with "hello, anybody here?", "are you working today?" or "what are your working hours?". Today a bare greeting gets the `NO_ACTIONABLE_CONTENT` reply ("what's wrong?"), or the `off_topic` reply ("we only help with repairs"). The first sounds robotic; the second is rude to a tenant who is about to report something.

**Goal:** a friendly, fixed reply that answers the question and invites the problem, with no model call when the message is clearly only that.

## Items
1. **Code pre-filter** (`src/core/greeting.ts`, pure, in the same style as the acknowledgement filter). It recognises messages that are **only** one of these:
   - a greeting or presence check: "hi", "hello", "anyone there?", "are you there?";
   - an availability or hours question: "are you working today?", "what are your working hours?", "is anyone available at the weekend?";
   - an emergency-contact question: "who do I call out of hours?".

   Match by tokens, as `acknowledgement.ts` does. Anything with fault content ("hello, my boiler is broken") is **not** a greeting and goes to the model as today. Run a test over every message in `docs/api/history.json` and every scenario message: nothing with real content matches.
2. **Debounce first:** "hi" followed by "my tap is leaking" within the quiet window is one merged message, so it's a fault report, not a greeting. Keep the filter **after** the debounce, and test that order.
3. **Template replies** (no model; reasons `GREETING_REPLIED`, `SERVICE_HOURS_REPLIED`):
   - **Greeting:** "Hi, yes, this is Dwelly maintenance. What's the problem at your home? A short description and a photo-friendly detail or two (where, since when) helps us move fast."
   - **Hours:** "We're here 24/7 for repairs. Emergencies (gas smell, flooding, no heat in winter, electrics near water) are handled straight away at any time; anything else is booked at the next suitable slot. What's going on at your home?"
   - **Out-of-hours emergency:** the hours reply plus the deterministic safety lines (gas 0800 111 999, power 105, life-threatening 999).
   - Use the code greeting with the tenant's name, as the other templates do.
4. **Budget:**
   - at most one greeting or hours reply per sender per 24 sim-hours; a repeat gets no reply;
   - it never opens a case, and never touches an open one;
   - it counts toward the throttle the way the acknowledgement filter's outcome does. Check what that is, and say so.
5. **If the sender has an open case**, a greeting or "are you there?" is really a status chaser. Route it to the existing status-update reply instead of the generic greeting, and test that.
6. **Offline scenarios** (with `expect` blocks, added to the e2e list):
   - `greeting-only`: "hello anybody here?" gets one template reply, no model call, no case.
   - `hours-question`: "what are your working hours?" gets the hours reply.
   - `greeting-then-fault`: "hi", then "my kitchen tap won't stop" 5 s later is merged, so it's a normal case.
7. **Docs:** add the codes to `docs/architecture.md`, and one row to the README / `INTRO.md` tables of handled message kinds (if present). Also update the stale counts in `docs/system-design.md` (the tests and scenarios: rerun and quote the real figures).

**Constraints:** no real Gemini calls and no evals. Don't read `.env`, run no git write commands, add no dependency, no `biome-ignore`, and don't open the holdout files. A local sim (port 4010) and `api:docs` (port 8088) are running: leave them.

## Report
Use `_shared.md`'s format. Run `bun run check` and every non-red-team scenario before reporting.
