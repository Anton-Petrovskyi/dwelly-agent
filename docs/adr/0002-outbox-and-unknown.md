# 0002. Transactional outbox, and `unknown` instead of retrying non-idempotent calls

Status: accepted.

## Context
The world has no `GET /cases` or `GET /work-orders`, and `POST /cases`, work orders and messages are not idempotent. A timeout or 5xx on a POST may mean it succeeded. A crash between "decide" and "send" must not lose or repeat an action.

## Decision
Every world mutation is written to the `outbox` table first, with an idempotency key `<cause>:<localKey>`, in the same transaction as the decision and its traces (`src/world/outbox.ts`). A dispatcher sends rows oldest first from one queue for all cases (head of line). Outcomes: succeeded, pending (retry later), `unknown`, failed, blocked (session ended). A non-idempotent call that ends ambiguously becomes `unknown` and is never re-sent: the feed is the place to learn what happened. Idempotent calls (patches) retry with backoff and a cap, and a 429 never spends that cap. A row found `in_flight` after a crash goes back to pending if idempotent, else to `unknown`.

The cause part is:
- `<eventId>`: intents made while handling a feed event (`src/agent/process.ts`, `holding.ts`).
- `timer:<timerId>`: a timer firing (`src/agent/timers.ts`).
- `raise:<caseId>` or `raise:<orderId>`: raising work orders for a case, or one order (`src/agent/raise-orders.ts`).
- `attention:<caseId>`: telling the reporter a person must look (`src/agent/human-review.ts`).
- `seed:<index>`: scenario seed actions (`src/scenario/settle.ts`).

The local key says what the row is: `create_case`, `create_work_order`, `patch_case:<fields>`, `patch_work_order:<fields>` (`commit-decision.ts`, `job-commit.ts`, `raise-orders.ts`), or `message:<to>:<purpose>` (`send-message.ts`).

## Alternatives
- Send directly from handlers with retry: simple, but a retried `POST /cases` can duplicate a case.
- A queue service: more moving parts than one SQLite file needs.

## Consequences
- Re-running an event enqueues nothing new; sends survive restarts.
- A case whose create ended `unknown` is flagged `needs_attention`, not reconciled from the feed yet (a known weakness).
- One stuck row delays later rows for that case (head-of-line FIFO), which keeps patches in order.
