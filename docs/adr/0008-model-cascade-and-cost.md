# 0008. A cheap-then-strong model cascade, on by default

Status: accepted.

## Context
Reading and replying to one message cost about $0.11 over roughly 15 calls on `gemini-3.5-flash`, and thinking tokens are billed as output. We wanted a much lower price without losing urgency or safety accuracy.

## Decision
`LLM_CASCADE=true` is the default (`src/llm/cascade.ts`). `gemini-3.5-flash-lite` reads a message first, with minimal thinking; `gemini-3.5-flash` reads it again, and its answer replaces the cheap one, when a safety keyword matched, the case awaits money, the sender is a landlord, the cheap call failed, or the cheap answer is urgent, names a safety risk, mentions money or is low-confidence. Drafting uses the cheap model, and routine notices are templates. Each tier has its own breaker. Cost is recorded per call (`costUsd` on `llm.understand` and `llm.draft`).

One eval run per set, prices from Google's pricing page read on 2026-12-10:
- archive: urgency 15/15, path 15/15, trade 10/11, safety 14/15; 22 calls, 7/15 escalated, $0.070. The earlier baseline (3.5 Flash only, triage-v4) scored 15/15, 15/15, 11/11, 14/15: one trade lower.
- holdout v2 (blind): urgency 22/24 (24/24 within one level), path 23/24, trade 11/12, safety 19/24, not-for-us 2/2; 36 calls, 15/24 escalated, $0.129. The 5 safety misses are over-flags; no hazard was missed, and all were on the strong tier.
- thinking output fell from about 1,300 to about 225 tokens per call.

## Alternatives
- Strong model only: the safest reading, but the highest cost per message.
- The cheapest 2.5 Flash-Lite as the first tier: dropped by the user to save eval money, so never measured.

## Consequences
- No urgency or safety accuracy was lost on the archive, which is why it is the default. Setting `LLM_CASCADE=false` restores the old behaviour.
- The 3.5 Flash price is assumed equal to the 3.6 Flash page figure.
- Escalation was 47 to 63% on eval sets full of urgent cases; live traffic should escalate less, but that is a guess to check in the traces.
- The new extraction fields were exercised by these evals only, not by scenario runs with the real model.
