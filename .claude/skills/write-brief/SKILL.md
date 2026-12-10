---
name: write-brief
description: The coordinator's template for briefing a subagent. Writes docs/briefs/<phase>-<nn>-<slug>.md and adds a build-log entry. Use before handing implementation or investigation work to a subagent.
argument-hint: <phase>-<nn>-<slug> <one-line goal>
disable-model-invocation: true
---

Arguments: $ARGUMENTS (brief id such as `p2-01-triage`, then the goal).

Existing briefs, for numbering and tone:
!`ls docs/briefs`

1. Read `docs/briefs/_shared.md` and the latest entries in `docs/build-log.md`, so the brief doesn't repeat shared rules or contradict a decision.
2. Write `docs/briefs/<id>.md` with these sections, as short as the work allows:
   - **Title** `# Brief <ID>: <what>`, then the line ``Read `docs/briefs/_shared.md` first.``
   - **Goal:** what to build and why it matters for the result (link `docs/TASK.md` or `docs/HANDOFF.md` sections, don't paste them).
   - **Context to read:** the exact files and doc sections, in order.
   - **Decided:** choices that are fixed, each with its reason. **Open:** what the subagent may decide, and how to report the choice.
   - **Scope:** files it owns, files it must not touch, and other agents working in parallel.
   - **Tests:** the behaviours to prove, written as spec-style test names; which scenarios must pass.
   - **Done when:** the exact commands that must pass (always `bun run check`), then the report format from `_shared.md`.
3. Add a build-log entry under the current phase: `### <ID> <title>`, a link to the brief, and one line on why this work and this split.
4. Show the user the brief path and a three-line summary, then stop. Launching the subagent is a separate step.
