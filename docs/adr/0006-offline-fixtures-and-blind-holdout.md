# 0006. Offline fixtures by default, and a blind holdout for the real model

Status: accepted.

## Context
Real-model runs cost money and about 15 seconds per reply, and they are not repeatable. Real runs on this project cost roughly $4 to $4.6 in total. We still need to know the model reads messages correctly, and not just the 15 archive cases we tuned on.

## Decision
Scenarios (`scenarios/*.json`) run offline: each message gets an `understanding` fixture from its timeline entry, and replies come from templates. `bun run check` never calls the model. `--llm real` swaps in Gemini. Model quality is measured separately by `bun run test:evals`: the archive scored leave-one-out, a holdout of 20 cases written blind from the task, the archive and the spec (`tests/evals/holdout.json`), and holdout-v2, 24 cases written blind after the first was spent (`--set holdout-v2`). Results are saved in `tests/evals/results/`.

## Alternatives
- Always call the real model in tests: slow, costly, flaky.
- Only the archive as an eval: we tune on it, so it overstates accuracy.

## Consequences
- Scenarios are fast and free, and they test policy.
- Fixtures can drift from what the model extracts. `mentions.correction` passed one real-model run (a red-team scenario, see the build log); `slot_is_concrete` has not been run against the real model.
- The holdout stops being independent once we read its misses and change the prompt. That happened once, after the first run; the first-run score (18/20 urgency) is the clean one. The first holdout is contaminated: its misses were read.
- holdout-v2 was run once with the model cascade and not tuned on: urgency 22/24 exact and 24/24 within one level, safety 19/24. All 5 safety misses were over-flags (a risk flagged where the label said none); no hazard was missed.
