# Brief P8-04: a fresh blind holdout set (holdout-v2)

Read `docs/briefs/_shared.md`, `docs/TASK.md`, `docs/api/history.json` (the archive), `tests/evals/holdout.json` (the shape only), and `tests/evals/eval-cases.ts` / `run.ts` (how sets are loaded).

**Why:** the first holdout is no longer independent, because the coordinator read two of its misses and the prompt changed after that. A new set nobody tunes on gives an honest number. It is also the yardstick for choosing a cheaper model.

**Rules for blindness:**
- **Do not read** `src/llm/prompts/*`. Write cases from the archive's style and the task, not from what our prompt is good at.
- The coordinator will not read the cases. Report only counts and the categories you covered, never the case text.

## Items
1. Write `tests/evals/holdout-v2.json`: **24 cases** in the same shape as `holdout.json` (input message(s) plus the expected urgency, path, trade and safety flag), realistic and varied:
   - every urgency level;
   - at least 4 safety cases (gas, electrics with water, CO alarm, a structural or communal hazard), including at least 2 written **casually** ("bit of a whiff of gas lol, anyway…");
   - vague reports that need more info;
   - out-of-scope and cosmetic issues;
   - non-English or broken English (at least 2);
   - long, rambling messages with the fault buried in them;
   - 2 misdirected or off-topic messages (expected: not a maintenance report);
   - trades both in and out of the archive's usual set.

   The expected labels follow the archive's priority scale and how the archive classified similar cases. Where it is ambiguous, pick what the archive's reasoning implies and add a one-line `rationale` field.
2. Wire it in: `--set holdout-v2` in the eval runner, and `all` includes it. Add an offline test that the file parses and every case has the required fields.
3. Run **no** real model and no eval: the coordinator does that.

## Report
- the number of cases per category and urgency;
- the files changed;
- `bun run check` output.

Don't include any case text.
