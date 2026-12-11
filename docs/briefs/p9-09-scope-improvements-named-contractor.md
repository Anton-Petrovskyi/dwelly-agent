# Brief P9-09: out-of-scope topics, improvement requests, a tenant naming a contractor

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md` and `docs/architecture.md`. Then read:
- `src/core/triage.ts` (`closeOutOfScope`) and `src/core/next-steps.ts` (`OUT_OF_SCOPE_GUIDANCE`);
- `src/core/not-for-us.ts`;
- `src/llm/understanding.ts` and `src/llm/prompts/triage.ts` (currently `triage-v8`);
- `src/llm/draft-templates.ts`;
- `src/core/contractor-choice.ts` (`preferredFirst`, `Preference`) and `src/agent/raise-orders.ts` (`warrantyPreference`);
- `src/agent/human-review.ts` and `src/trace/attention-reasons.ts`.

The user chose all three recommended options.

## A. Out-of-scope guidance by topic
**The gap:** `OUT_OF_SCOPE_GUIDANCE` always gives noise advice ("keep a noise diary… environmental health"). So "I dropped my own laptop" or "my bike was stolen from the hallway" gets advice about noise.

1. The model adds one fact: `out_of_scope_topic`, an enum with these values:
   - `neighbour` (noise or behaviour);
   - `own_belongings` (the tenant's own items or appliances);
   - `crime` (theft, break-in already reported, antisocial behaviour);
   - `utility_supplier` (broadband, energy supplier billing, a supply cut that is the supplier's);
   - `other`;
   - or null when the case is in scope.

   It must be **optional with a null default**, so every existing fixture and archive eval still parses.
2. Code holds a table in `next-steps.ts` from topic to one guidance line. Keep the current noise text for `neighbour`. For `crime`: police 101, or 999 if it is happening now. For `utility_supplier`: contact the provider. For `own_belongings`: the tenant's own insurance or the maker. `other` gets a generic line. The model only names the topic; code chooses the text.
3. A real hazard still wins. The safety block stays as today.

## B. Improvement requests (something new, not something broken)
**The gap:** "Can you install a dishwasher / put up shelves / upgrade the boiler?" isn't covered by the prompt. It could take the contractor path and ask the landlord to pay for work when nothing is broken.

1. A new `recommended_path`, `improvement_request`. Add a prompt rule: a wish for something new or better, where nothing is faulty. "The boiler is old and noisy but works" is an improvement; "the boiler is broken" is not. Bump the prompt to `triage-v9`.
2. Policy:
   - **no world case and no contractor**;
   - our own case row, at a new stage `improvement_request`, so later messages route to it;
   - reason `IMPROVEMENT_PASSED_TO_LANDLORD`.
3. **If a landlord is known:** send them one message through the outbox, built from a template that states the tenant's request in their summary words. Tell the tenant from a template: "That's a decision for your landlord, so we've passed your request on and will let you know what they say."
4. **If no landlord is known:** give the tenant the same reply, and flag the case `needs_attention` with reason `NO_LANDLORD_KNOWN`, as the existing flow does.
5. A landlord reply on an improvement case flags `needs_attention` with the new reason `IMPROVEMENT_LANDLORD_REPLIED`. A person arranges it. The agent never books work or treats it as spend approval on its own.
6. Add both codes and plain words to `attention-reasons.ts`, and the stage to the status lines (`STATUS_BY_STAGE`).

## C. A tenant names a contractor
**The gap:** "Please send FlowFix" or "can I use my own plumber?" is silently ignored.

1. A new mention, `mentions.requested_contractor`: the name the tenant gave, as a free string. Optional, null default.
2. Code matches it against the live directory, case-insensitively, on the contractor's name.
   - **Match, and they fit the job** (same trade, and Gas Safe if needed): rank them first, reusing `preferredFirst` and `Preference`. Reason `REQUESTED_CONTRACTOR_FIRST`. Warranty preference, when present, still comes first. Say which wins in a comment and a test.
   - **No match, they don't fit, or "my own plumber":** pick by policy as now. Reason `REQUESTED_CONTRACTOR_NOT_USED`. The tenant's reply gets one code-written line: "We use our approved contractors, so the work is insured and covered by our warranty."
3. This is inbound text. It is only a preference: it never adds a contractor who isn't in the directory, and it never bypasses trade or Gas Safe rules.

## Tests and scenarios
- Write unit tests first for every pure function: the topic → guidance table, the improvement policy (landlord known or unknown), and requested-contractor matching (match and fits, match but wrong trade, unknown name, "own plumber", warranty plus requested).
- Offline scenarios with `expect` blocks, added to the e2e list:
  - `out-of-scope-theft`: "my bike was stolen from the communal hallway" gets the crime guidance, and no noise text.
  - `improvement-request`: "could you install a dishwasher?" with a landlord known gets no world case and no work order; the landlord gets one message, and the tenant is told.
  - `improvement-no-landlord`: the same with no landlord known gets the tenant reply and `NO_LANDLORD_KNOWN`.
  - `requested-contractor`: a leak with "please send Thames & Vale if you can" goes to c_B first.
  - `requested-own-plumber`: "can I just get my own plumber?" is picked by policy, and the reply carries the approved-contractors line.
- Write fixtures for the new understanding fields. Existing fixtures must keep passing unchanged.

## Docs
- Add the new codes and stage to `docs/architecture.md`.
- Add one decision to `docs/system-design.md` (Problem → Decision → How → Why → Cost) covering A, B and C.
- Add rows to the README / `INTRO.md` tables of handled message kinds, where those exist.
- Refresh the test and scenario counts in the docs with the real figures.

**Constraints:**
- No real Gemini calls and no evals; a prompt bump is verified offline only.
- Don't read `.env`, run no git write commands, add no dependency, no `biome-ignore`, and don't open the holdout files.
- A local sim (port 4010) and `api:docs` (port 8088) are running. Leave them, and run scenarios on their own temporary databases as usual.
- Another process may be running `bun run scenario` at the same time; that's fine, each run uses its own port and db.

## Report
Use `_shared.md`'s format. Run `bun run check` and every non-red-team scenario before reporting.
