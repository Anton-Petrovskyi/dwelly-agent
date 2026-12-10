---
name: add-scenario
description: Writes a new fake-world scenario (scenarios/<name>.json) with an expect block, runs it and iterates until it passes. Use when adding an end-to-end test of agent behaviour, reproducing a failure seen in a trace or a live run, or covering a new requirement.
argument-hint: <name> <what the scenario checks>
---

Arguments: $ARGUMENTS. The first word is the scenario name (`a-z`, `0-9`, `-`); the rest describes what the scenario checks. If either is missing, ask for it.

1. Read `src/sim/scenario-schema.ts`: the scenario shape, the faults the sim can inject, and the assertions `expect` supports. Read one file in `scenarios/` as an example of the style.
2. If the name is taken, ask before overwriting.
3. Write `scenarios/<name>.json`:
   - `description`: one sentence on the behaviour under test and what a good property manager would do;
   - `timeline`: realistic messages in plain English, spaced in `at_ms` the way people actually write;
   - `faults`, `contractors`, `contractor_behaviour` and `actors` only when the scenario needs them;
   - `expect`: assert the outcome and the absence of bad actions (no duplicate case, no unapproved spend, no message spam), as far as the schema allows.
4. Run `bun run scenario <name>`.
5. If it fails, read the trace with the command the runner printed, decide whether the scenario or the agent is wrong, and say which. Fix only the scenario here. If the agent is wrong, report the failing assertion and the trace excerpt; don't change `src/` without the user's go-ahead.
6. When it passes, or fails only because of a real agent bug, report the file, the result table and what the scenario proves.

If an assertion you need doesn't exist yet, say so. Don't add fields the schema rejects.
