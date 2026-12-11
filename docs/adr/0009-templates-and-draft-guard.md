# 0009. Routine replies are templates, and every model draft is checked by code

Status: accepted.

## Context
A model draft can invent a price, a phone number or a promise, echo our instructions, or tell a tenant what only the landlord should know. Routine notices say the same thing every time, so a model adds cost and risk and no value.

## Decision
- Routine notices (case opened, contractor assigned, reminders and chases, visit confirmed, work done, cancellations) are always the plain template (`src/llm/draft-routine.ts`, `ROUTINE_TEMPLATE`). The model writes only what needs judgement: questions, approval requests, push-back, refusals, corrections, and any reply where the sender also asked a side question.
- The draft guard (`src/llm/draft-guard.ts`) checks each model draft against the facts it was given. An amount, phone number, email or link the facts don't hold, a promise (refund, compensation, discount, guarantee, waiver) or an echo of our instructions rejects the draft (`DRAFT_GUARD_REJECTED`) and the template goes out.
- Facts are cut by role before any template or model sees them (`src/core/fact-access.ts`): a tenant gets no money or landlord wording, a contractor no cap or norms.
- A message the model reads as misdirected, off-topic or spam opens no case; the first two get one fixed reply per sender per 24 sim-hours.
- When a case is flagged `needs_attention`, the reporter is told once, in code-written words, that a person is looking.

## Alternatives
- Trust the prompt to keep drafts safe: not testable, and a model can still slip.
- Templates for everything: cannot answer a question or explain a push-back.

## Consequences
- A bad draft costs one wasted call, never a wrong message.
- Routine wording is fixed and cheap; a new routine purpose needs a template.
- The guard looks for named patterns, so a new kind of slip needs a new rule.
- Proof: `draft-guard.test.ts`, scenarios `leak-attempt`, `misdirected-message`, `spam-message`.
