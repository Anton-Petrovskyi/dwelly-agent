---
name: explain-case
description: Explains, from our own traces, why the agent did each step for one event or case. Use when someone asks why the agent decided or did something, or to narrate a run during the demo. Takes an event id or case id. Read-only.
argument-hint: <eventId|caseId>
allowed-tools: Bash(bun run trace *) Read Grep Glob
disallowed-tools: Edit Write NotebookEdit
---

Explain the agent's behaviour for `$ARGUMENTS` from the trace, never from memory or from how the code is supposed to work.

1. Run `bun run trace $ARGUMENTS`. If a step's data is cut short, run `bun run trace $ARGUMENTS --json`.
   - For a scenario run, use the trace command the runner printed: it points at that run's temporary database.
   - "No traces found" usually means the env points at another world's database. Say so and ask which run is meant.
2. Walk through the timeline in order. For each step, say in one plain sentence what happened and why, and quote the step name, its `sim_ms`, and any reason code or outcome in its data (for example `event.processed … outcome unrecognised`).
3. Name the decisions: what the agent acted on, what it left alone, and which rule or reason code drove each.
4. Flag anything that looks wrong (a missing step, a retry of a non-idempotent call, an `unknown` or `failed` outbox row, a long `sim_ms` gap) with the trace line that shows it.

Only read. If the trace shows a bug, describe it and suggest a scenario that would reproduce it; don't fix it.
