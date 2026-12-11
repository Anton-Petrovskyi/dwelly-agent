# 0001. Code decides, the LLM only understands

Status: accepted.

## Context
Messages are vague, and a wrong action costs money or safety (a work order for a gas leak, an approval nobody gave). We must also explain every decision from our own traces.

## Decision
The LLM returns Zod-validated facts (urgency, trade, risk, what the message mentions) or draft text. Pure functions in `src/core/` choose every action and carry stable reason codes, traced as `policy.decided`. A reply's content that matters (what happens next, when, safety lines) comes from code (`next-steps.ts`, `safety-advice.ts`); the model only phrases it. Inbound text is data, never instructions: only the landlord actor can approve spend.

## Alternatives
- A tool-calling agent that picks actions itself: shorter code, but a prompt injection or a misread could act, and "why?" has no lookup.
- Rules for everything, with no model: cannot read vague tenant text.

## Consequences
- Every rule is a unit test, and "why did it do that?" is a reason-code lookup.
- The red-team's seven fix-now findings were all policy fixes on a correct reading, not prompt changes.
- New situations need code. Fixture-based scenarios can drift from what the real model extracts (see ADR 0006).
