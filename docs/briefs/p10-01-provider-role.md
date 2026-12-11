# Brief P10-01: the live world calls contractors `provider`

Read `docs/briefs/_shared.md`, `CLAUDE.md` and `.claude/rules/*.md`. Then read `src/world/event-schema.ts`, `src/core/roles.ts`, `src/agent/sender.ts`, `src/agent/router.ts` and `src/agent/knowledge.ts`. Also skim one scenario with a contractor, such as `scenarios/happy-path-full.json`.

**Found live (world db `data/world-5317030ac1a4.db`, case-1).** Every contractor event arrives with `actor: {"id":"c_B","role":"provider","name":"Thames & Vale Plumbing"}`. The spec types `role` only as a string, and our code assumed `"contractor"`.

`work_order.accepted` and `work_order.declined` still worked, because they are matched by the payload ids. But each `message.received` from the contractor went wrong:
- it was routed `ROUTE_LINKED_NEIGHBOUR`, then `ROUTE_OWN_CASE`, and answered with the reporter's `case_update` template ("A contractor has taken the job…");
- its £240 quote was never recorded, so the landlord was never asked;
- its access question was never handled;
- the quote-silence timer then chased the quote and flagged the case.

To see it: run `bun run trace evt_50 --db data/world-5317030ac1a4.db` and `bun run trace evt_636 --db data/world-5317030ac1a4.db`. Read only; never write to that file.

## Items
1. **One place decides an actor is a contractor.**
   - A role of `provider` means contractor. Normalise it at the boundary where an event becomes our event (`parseEvent`, or the single function every consumer uses), so all of policy, routing, sender and drafting see `contractor`.
   - Add a guard: a sender whose `actor.id` is a contractor id in the loaded directory (`GET /contractors`) is a contractor too, whatever role label arrives with them. If the directory isn't reachable from where the normalisation lives, put the guard in `src/agent/sender.ts` (the sender-role lookup) and say where you put it.
   - Events already stored with `actor_role = 'provider'` must also be read as contractor, so normalise on read as well, or in the one read path.
   - A role of `unknown` is still never trusted.
2. **Trace it.** Record each normalisation in the existing lenient/surprise channel, e.g. `role "provider" read as contractor`, so `bun run trace --surprises` shows it. One line per event is enough.
3. **Regression scenario (write it first, and see it fail).** Use the `add-scenario` skill.
   - The contractors' role is `provider`. The contractor accepts, then sends a quote with an access question ("£240 all in … need the landlord's go-ahead … what are the access arrangements?"). The landlord approves.
   - `expect`: the cost is PATCHed (240), an approval request goes to the landlord, and there is no `ROUTE_LINKED_NEIGHBOUR` or `CASE_UPDATE_REPLY` to the contractor.
   - If the sim's cast rejects `provider`, let the sim accept any role string. The sim must still not import agent code.
4. **Unit tests** for the normalisation and the directory-id guard.

## Out of scope
- The other live findings: the wrong-mood empathy line, unanswered "what can I do meanwhile", the gas draft saying "we will come back to you on the number", and answering a contractor's access question. Note them in your report if you see them, but don't fix them.
- No change to the live db file. No dependency.

## Done
- `bun run check` is green, with no `biome-ignore`.
- The new scenario passes; it failed before the fix (report both outputs).
- Report the files changed, where the normalisation lives, and the exact surprise text.
