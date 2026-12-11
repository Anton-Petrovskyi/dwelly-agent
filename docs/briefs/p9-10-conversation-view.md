# Brief P9-10: a conversation view of each case in the trace UI

Read `docs/briefs/_shared.md`, `CLAUDE.md` and `.claude/rules/*.md`. Then read all of `src/trace/ui/` (about 600 lines), plus `src/trace/attention-reasons.ts`, `src/trace/needs-human.ts` and `src/core/stages.ts`.

**The user's request:** "open the UI and see the entire conversation with all status updates". Today a case page (`/cases/:id`) is one timeline that mixes every technical step (`outbox.attempt`, `llm.understand`, …) in with the messages. To follow the dialogue you have to pick out the blue and green rows.

**Goal:** the case page opens on a **Conversation** view that reads like a chat log with status updates. The current timeline stays one click away.

## Items
1. **Two views of one case.**
   - `/cases/:id` shows the Conversation view.
   - `/cases/:id?view=trace` shows today's full timeline, unchanged.
   - Put a toggle link at the top of both pages, and keep `?refresh` working on both.
   - `/events/:id` stays as it is.
2. **A header card** above the thread. Leave out any field that has no value. It shows:
   - title, urgency, current stage, world case status;
   - contractor (name), agreed slot, cost and whether it's approved;
   - when the case is flagged: a red "Needs a person" line with the reasons in plain words, using `plainWords` from `attention-reasons.ts`.
3. **Stage progress.** One line of the stages this case actually passed through, in order, with the current one highlighted. Take them from the `stagePath` / `nextStage` of its `policy.decided` and stage traces. Show only the stages the case went through, not every possible stage.
4. **The thread**, ordered by sim time.
   - **Messages from others** (`message.received` events routed to the case, including merged fragments): on the left. Each shows the role badge (tenant / landlord / contractor / neighbour), name, channel, sim time, subject and full body. Fragments merged by the debounce are marked "merged".
   - **Our messages** (`send_message` outbox rows for the case): on the right. Each shows the recipient, purpose, full subject and body, and the delivery state: sent, queued, unknown, failed, or "not sent (dry run)". Also show whether it came from a template or the model, when the matching `llm.draft` trace says so.
   - **Status rows**, centred and small. Each says one thing in plain words, with the reason code beside it:
     - case opened in the world;
     - stage changed A → B;
     - urgency raised or lowered;
     - contractor chosen, with the one-line ranking reason;
     - work order created / accepted / declined;
     - cost recorded, landlord approval recorded, slot agreed;
     - reminder or chase sent, contractor let go;
     - world `case.updated` (for example status resolved);
     - flagged for a person;
     - case closed.
   - **Leave out of the thread:** `outbox.attempt` and `outbox.result` noise, `intake.*`, and `llm.understand` internals. Every row links to its entry in the full timeline (an anchor in `?view=trace`), so nothing is hidden for good.
5. **Readable at a glance.**
   - Tenant, landlord and contractor bubbles each get their own colour. Ours are on the right in a neutral colour.
   - Use the existing CSS approach in `style.ts`, with plain server-rendered HTML.
   - No JS framework and no new dependency.
   - Escape every message body. Inbound text is untrusted, so keep using the existing `html.ts` escaping and test it with a `<script>` body.
6. **Structure.**
   - A pure `buildConversation(sources)` returns typed items, next to `buildTimeline`.
   - A separate view renders them.
   - Reuse `caseSources`, or extend it, rather than writing a second query path.
   - Respect the Biome limits (200 lines per file, 30 per function). Split files rather than suppress.

## Tests
Write the tests first, for the pure builder.
- Messages in and out come out in sim-time order.
- Stage changes and work-order events become status rows.
- Outbox noise is filtered out.
- Dry-run messages are marked "not sent (dry run)".
- A flagged case shows its plain-words reasons.
- A merged fragment is marked.
- A `<script>` body is escaped.

Extend `app.test.ts` for both views and for the toggle.

## Verify by hand (offline, $0)
1. Run `bun run scenario happy-path-full`.
2. Start `bun run ui --db <printed path> --port 4031` and fetch `/cases/case-1`. Check that the thread reads as a full dialogue: report → contractor → quote → approval → slot → visit → done → closed.
3. Do the same for `landlord-silent` (a flagged case) and `gas-leak`.
4. Stop the UI processes you started.

## Docs
- One short paragraph in `docs/demo-script.md` (where it describes `bun run ui`): the case page opens on the conversation, and `?view=trace` gives the full timeline.
- One line in `INTRO.md`'s trace UI section, if there is one.

Don't edit other docs. A parallel agent (P9-09) is editing `docs/architecture.md`, `docs/system-design.md`, `README.md`, `src/core`, `src/llm` and `src/agent`, so stay out of those.

**Constraints:**
- No real Gemini calls. Don't read `.env`, run no git write commands, add no dependency, no `biome-ignore`, and don't open the holdout files.
- A local sim (port 4010) and `api:docs` (port 8088) are running. Leave them.
- The P9-09 agent is also running `bun run check` and scenarios. If a failure is clearly in its files, say so rather than "fixing" it.

## Report
Use `_shared.md`'s format. Run `bun run check` and the scenarios above, and include one screenful of the rendered conversation as text: tags stripped, as an excerpt.

## Addition (user request, sent to the running agent)
1. **"Dialogue only" filter on the full timeline.** `?view=trace&only=dialogue` shows only the message rows, in and out, with no technical steps.
   - It keeps `?refresh`.
   - A toggle at the top switches between "All steps" and "Dialogue only", and marks the active one.
2. **Messages stand out on the full timeline too.** The subject and body of each in/out row show as a message block, visible without expanding the row:
   - its own background tint: light blue for inbound, light green for ours;
   - padding, rounded corners, line breaks kept (`pre-wrap`).

   The raw JSON stays in the expandable details.
3. **Tests:**
   - the filter shows only message rows, in order;
   - the toggle links are present;
   - message blocks carry the in/out classes;
   - bodies stay escaped.

## Second addition (user request, sent to the running agent)
**A journey popover on the cases list.** Hovering over (or focusing) a case's Stage cell on `/` shows:
- the stages it passed through, in order, muted with ✓;
- the current stage, highlighted, with a red tint if it needs a person;
- the stages still expected next on the normal path, from `src/core/stages.ts`; or "end of journey" for a terminal or side path.

It is done in pure CSS. One pure `stageJourney(passed, current)` function feeds both this popover and the conversation view's stage line. Test it first.
