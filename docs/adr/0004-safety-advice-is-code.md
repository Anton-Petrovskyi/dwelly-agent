# 0004. Safety advice is deterministic code

Status: accepted.

## Context
For a gas smell, sparking electrics or a fire risk, the first reply must carry exact instructions and numbers (National Gas Emergency line 0800 111 999, 105 for power lines, 999 for life). A model may paraphrase, soften or drop them, and a tenant who says "no rush" must not change that.

## Decision
`src/core/safety-advice.ts` holds the wording. `src/llm/draft.ts` places it verbatim at the start of the message, and the model writes only the text after it. The safety reply is queued before `create_case`, so it never waits behind a world call. A gas or utility hazard opens an emergency case and moves it to `escalated_external`; it never gets a work order. If drafting fails, the template stands in. If understanding fails three times, a code-written holding reply with the gas and electrics lines goes out (`LLM_FAILED_HOLDING_REPLY`).

## Alternatives
- Ask the model to include the safety text: not reliably verbatim, and not testable by string match.
- Send no advice and escalate only: leaves the tenant without instructions.

## Consequences
- The wording is unit-tested and the same in every run.
- A new hazard type needs a code change and a test.
- The offline scenarios `gas-leak` and `no-rush-leak-neighbour`, and the red-team's `casual-gas`, check this path.
