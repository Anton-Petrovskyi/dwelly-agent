# Brief P9-14: tenants who demand top priority, and staying kind when they are rude

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md` and `docs/architecture.md`. Then read:
- `src/llm/prompts/triage.ts` (now `triage-v9`), `src/llm/understanding.ts` (`sentiment` exists but no code uses it);
- `src/llm/prompts/draft.ts`, `src/llm/draft-guard.ts`, `src/llm/draft-templates.ts`, `src/llm/draft-routine.ts`;
- `src/core/policy-parts.ts` (`CASE_UPDATE_REPLY`), `src/core/next-steps.ts` (`STATUS_BY_STAGE`);
- `src/agent/human-review.ts`;
- the scenarios `chaser-burst` and `red-team-impatient-chaser`.

**What we already do:**
- Capitals or "URGENT" never raise urgency. A prompt rule handles this, and `chaser-burst` tests it.
- A burst of chasers is merged and answered once.
- New facts do raise urgency.

**The gaps (user request):**
1. A tenant who insists on top priority gets only a plain status line. Nothing acknowledges how they feel, says we are doing all we can, or tells them what would make it an emergency.
2. Nothing in code adapts our tone to an upset or rude tenant. `sentiment` is extracted, then ignored.

**The user's direction:** "try to calm them down: explain that we understand them and are doing all we can to help them ASAP". Stay polite even when the tenant is not.

## Items
1. **Two new facts**, both optional with a `false` default, so old fixtures still parse. Bump the prompt to `triage-v10`.
   - `demands_priority`: the sender pushes for faster or top-priority handling ("this must be top priority", "I need someone TODAY", "why is nobody here yet").
   - `hostile`: insults, abuse or threats.
   - Prompt rule: neither fact changes `urgency`. Urgency comes from the facts of the problem only, as now. If the message also carries **new facts** (water now near sockets, no heating with a baby at home), urgency is judged on those, as today.
2. **A calming reply when priority is demanded and nothing new was said.** Code chooses it; the reason is `PRIORITY_REQUEST_ACKNOWLEDGED`. It is a template, so no model call is needed for the reply:
   - An empathy opener, honest and specific: "I completely understand how stressful this is, and I'm sorry it isn't sorted yet. We're doing everything we can to get it fixed as quickly as possible."
   - Where the case stands now (the existing `STATUS_BY_STAGE` line), plus the next concrete step and who is waiting on whom.
   - What would make it an emergency, as one code-owned line: "If anything changes, for example water reaching electrics, no heating or hot water at all, or you can't secure the flat, tell us straight away and we'll treat it as an emergency."
   - It never promises a time or a priority the facts don't support.
3. **The tone follows the sentiment** in every reply to a reporter, whether template or model draft. When `sentiment` is `frustrated`, `angry` or `distressed`, or `hostile` is true, code puts one empathy line first. Choose the line by sentiment from a small code table, for example frustrated: "I'm sorry for the frustration, and I understand why you're upset." Write it once, not on every message in a thread: at most one empathy line per reporter per stage.
4. **Never mirror rudeness.**
   - Add to the draft prompt: stay calm, kind and respectful whatever the tone. Never comment on the sender's tone or language, never blame, never lecture.
   - Extend the draft guard to reject drafts that contain "calm down", "your tone", "rude", "inappropriate", "language" (when used about the sender), "as I said", "as previously stated" or "unfortunately you". A rejected draft falls back to the template, as the guard does today.
   - Add a test for each phrase.
5. **Hostile messages are still served.**
   - Insults alone: answer as usual, politely, with the empathy line. No flag.
   - A threat of violence or harm to staff, contractors or neighbours: still handle the repair, but flag the case `needs_attention` with reason `HOSTILE_THREAT_FLAGGED`, so a person reviews it before a contractor visits. Add plain words to `attention-reasons.ts`.
   - A threat to withhold rent or complain: no comment on it, no flag; treat it as `demands_priority`.
6. **Repeated demands.** At most one calming reply per reporter per stage per 24 sim-hours. A second demand in that window gets the short status line only. A **third** demand in that window flags the case `PERSISTENT_PRIORITY_DEMAND` for a person: a tenant this unhappy deserves a human. The tenant gets the human-review notice once, as usual.
7. **Debounce still comes first**, so a burst of chasers is one message, as today.

## Tests and scenarios
- Unit tests first: the policy with `demands_priority` and no new facts, then with new facts; the empathy-line table; the once-per-stage limit; the third-demand flag; the hostile-threat flag; the guard phrases.
- Offline scenarios (`expect` blocks, added to the e2e list):
  - `priority-demand`: a dripping tap, then "This needs to be TOP priority, I want someone today!". Urgency stays medium; one calming reply with status and emergency criteria; no flag.
  - `priority-demand-new-fact`: "…and now it's dripping onto the plug sockets". Re-triage up to emergency (`RETRIAGE_UP_NEW_FACTS`), with the safety block.
  - `rude-tenant`: "Useless lot, you idiots still haven't fixed my boiler". The reply is polite, has the empathy line and none of the guard phrases; the case goes on normally.
  - `hostile-threat`: "if the plumber turns up late I'll smash his van". The repair goes on, the case is flagged `HOSTILE_THREAT_FLAGGED`, and the reply is polite.
  - `persistent-demand`: three separate demands, spaced beyond the debounce window. One calming reply, one status line, then a flag and the human-review notice.
- Update `chaser-burst` and `red-team-impatient-chaser` expectations only if the new reply legitimately replaces the old status reply, and say so. Their urgency must stay medium.

## Docs
- Add the codes to `docs/architecture.md`.
- Add one decision to `docs/system-design.md` (Problem → Decision → How → Why → Cost): pressure never buys priority, facts do; kindness is code-guaranteed.
- Add a row to the README / `INTRO.md` tables of handled message kinds.
- Refresh the test and scenario counts with the real figures.

**Constraints:**
- No real Gemini calls and no evals; `triage-v10` is checked offline only.
- Don't read `.env`, run no git write commands, add no dependency, no `biome-ignore`, and don't open the holdout files.
- Servers are running on 4010, 4020, 4041–4052 and 8088. Leave them.
- Another small agent may be editing `tests/e2e/scenarios.test.ts` (giving `showcase` its own timeout). Re-read that file right before you add scenarios to it.

## Report
Use `_shared.md`'s format. Run `bun run check` and every non-red-team scenario before reporting. Quote the calming reply and the rude-tenant reply as actually sent.
