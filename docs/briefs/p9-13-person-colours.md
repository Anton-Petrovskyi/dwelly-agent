# Brief P9-13: each person's messages get their own background colour

Read `docs/briefs/_shared.md`, `CLAUDE.md` and `.claude/rules/*.md`. Then read all of `src/trace/ui/`: the conversation view, the full timeline and the dialogue-only filter from P9-10, and `style.ts`.

**The user's request:** "colour each person's messages differently, so I can see from the background colour who wrote what". Today the conversation view colours bubbles by **role**, and the full timeline tints all inbound messages blue and all of ours green. So two contractors on one case, or a tenant and a neighbour, look the same.

## Items
1. **One colour per person, per page.**
   - Each actor who writes in the case (tenant, neighbour, landlord, each contractor) gets a light background tint from a fixed palette of about 8 accessible tints. Dark text on the tint must meet WCAG AA contrast.
   - Assign tints in the order each person **first appears on the page**, so the same page always looks the same. Use a pure function, for example `personColours(actorIdsInOrder) → Map<actorId, tintIndex>`. Write it test-first.
   - **Our own messages** (the agent's) always use one fixed neutral tint that is not in the palette, plus a small "Dwelly" label.
   - If there are more people than tints, cycle through the palette and keep a left-border pattern or label, so two people never become indistinguishable.
2. **Our messages take the recipient's colour on their border**, as a left or right accent. Then "to FlowFix" visibly matches FlowFix's own messages, while the background stays our neutral.
3. **Legend.** One line at the top of the conversation view and of the dialogue-only timeline, listing each person: a colour swatch, then name (role), for example ■ Ruth Okafor (tenant) · ■ FlowFix Plumbing Ltd (contractor) · ■ The landlord · ■ Dwelly (us).
4. **Apply it everywhere messages are shown:** the conversation view, the full timeline's message blocks, and the dialogue-only filter. All three must use the same colour for the same person on the same case. Status rows and technical rows stay as they are.
5. **Keep the role badge** text on each message. Colour is never the only signal, for accessibility.
6. **Rendering:** plain CSS classes (for example `person-0` … `person-7`, `person-us`) defined in `style.ts`. No inline style built from untrusted text, no JS, no dependency. Message bodies stay escaped.

## Tests
- `personColours` is stable for the same order, gives distinct tints up to the palette size, cycles beyond it, and never gives our neutral tint to a person.
- An app test: the showcase-like case with two contractors (a decline, then an accept) shows two different person classes, and our messages carry `person-us`.
- The legend lists every writer once.

## Check by hand
- Run `bun run scenario showcase`, then `bun run ui --db <printed path> --port 4031`.
- Look at case-2 (Thames & Vale declines, FlowFix takes over: two contractors, tenant and landlord) and case-1.
- In your report, paste the legend line and each message's class from the rendered HTML.
- Stop your UI afterwards.

**Constraints:**
- The P9-12 agent is editing `src/agent` and `src/world` in parallel. **Only touch `src/trace/ui/`** (plus one sentence in `docs/demo-script.md`'s trace UI paragraph: "each person has their own colour; see the legend").
- Don't read `.env`, run no git write commands, add no dependency, no `biome-ignore`, don't open the holdout files, and make no real Gemini calls.
- Several sims and UIs are running (ports 4010, 4020, 4041–4052, 8088). Leave them.
- Run `bun run check` before reporting. If a failure is clearly in `src/agent` or `src/world` from the parallel agent, say so and don't touch it.

## Report
Use `_shared.md`'s format.
