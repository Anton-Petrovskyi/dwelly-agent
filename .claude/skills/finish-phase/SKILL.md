---
name: finish-phase
description: Closes a build phase. Simplifies the phase's changes, runs the full check, records the verification in the build log, summarises for the user and hands over the git commands, then stops for review. Use when a phase's work is complete.
argument-hint: <phase, e.g. 2>
disable-model-invocation: true
---

Closing phase $ARGUMENTS. Current changes:
!`git status --short`

1. Invoke the built-in `simplify` skill on this phase's changes (reuse, simplification, cleaner code) and apply the findings that keep behaviour the same.
2. Run `bun run check`. If it fails, stop and report the failures; don't paper over them.
3. Run the scenarios this phase added or touched with `bun run scenario <name>` and note pass or fail.
4. Append to `docs/build-log.md` under this phase: what was verified and how (each command and its pass/fail counts), what you read line by line, and findings deferred with a reason. Keep earlier entries as they are.
5. Give the user a short summary:
   - **Works:** what is proven, and by which test or scenario.
   - **Stubbed:** what is faked or deferred.
   - **Open questions:** decisions that need the user.
6. List the exact git commands for the user to run: `git add` with explicit paths (never secrets or `data/`), then `git commit -m "<message>"`. Don't run them.
7. Stop and wait for review. Don't start the next phase.
