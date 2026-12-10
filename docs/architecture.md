# Architecture: why it is built this way

How one event becomes an action, and which pattern or principle sits where. The design itself is in `docs/HANDOFF.md`; the rules are in `CLAUDE.md` and `.claude/rules/`.

## Event to action

```mermaid
flowchart LR
  W[(World API)] -->|GET /events| P[poller]
  P -->|batch + next_cursor, one transaction| ES[(events table)]
  ES --> PR[process: pending events in feed order]
  PR -->|type → handler| H[handler registry]
  H -->|enqueue intent, key from event id| OB[(outbox table)]
  OB --> D[dispatcher]
  D -->|token?| L[limiter]
  D -->|kind → executor| X[executors]
  X -->|POST / PATCH| W
  X --> C[classifyOutcome]
  C -->|succeeded / pending / unknown / failed / blocked| OB
  PR -.-> T[(traces)]
  D -.-> T
```

The loop (`src/agent/loop.ts`) runs poll → process → dispatch → rest, and dispatches on every turn, even when the poll failed. It rests only when the poll stored nothing new and the cursor did not move. Every arrow into a table commits together with its trace.

## Patterns and principles

| Pattern / principle | Where | Why here (one line) |
|---|---|---|
| Transactional Outbox | `src/world/outbox.ts`, `outbox-store.ts`, `outbox-recovery.ts` | Intent is on disk before the call and the result after it, so a crash never leaves "did we send it?" unanswered. |
| Head-of-line FIFO + atomic claim | `dispatchDue` / `headRow` / `transition(onlyFrom)` in the outbox | An older patch never lands after a newer one, a message never overtakes its case, and a row is sent only by whoever moved it out of `pending`. |
| Single-instance lock | `src/db/instance-lock.ts`, `openAgentDb` in `src/agent/runtime.ts` | Two agents on one db would break exactly-once and could duplicate a `POST /cases`; a dead owner's lock is taken over and traced. |
| Idempotency keys | `OutboxIntent.idempotencyKey`, unique in `outbox` | Re-running an event after a crash enqueues nothing new. |
| Result types, not exceptions | `parseEvent`, `pollOnce`, `callWorld`, `classifyOutcome` | Bad input and failed calls are normal here; the caller must handle them, and the loop must never die. |
| Token Bucket | `src/world/limiter.ts` | Stays under a self-chosen mutation budget with short bursts, instead of learning the limit from 429s. |
| Registry / Strategy | handlers (`type → handler`), executors (`kind → executor`), scenario checks (`expect key → check`), trace summaries (`step → summariser`) | A new event type, call kind or assertion is one entry; the loop, dispatcher and runner never change. |
| Single responsibility | outbox: dispatcher / store / executors / outcome / reason / recovery / types; sim: feed / records / cast / fault gate / clock | Each file has one reason to change, and each fits on a screen in the interview. |
| Dependency inversion (light ports) | `now: () => number`, `Sleep` (`src/lib/sleep.ts`), `TraceSink` (`src/trace/store.ts`), `WorldClient` | Core logic takes small types it owns, so tests inject a fake clock and fetch with no real time or network. |
| Composition roots | `src/agent/main.ts`, `src/scenario/harness.ts` + `main.ts`, both through `src/agent/runtime.ts` | The only places the real clock, network and logger are chosen; one shared builder makes the db lock, client, limiter, outbox and handlers, so the two roots cannot drift. |
| Interface segregation | `Pick<OutboxDeps, …>` in `outbox.ts`, narrow deps in `pollOnce`, minimal `HandlerContext` | A function gets only what it uses, so its signature says what it can touch. |
| Liskov for fakes | `src/testing/fakes.ts` (`fakeWorld` runs the real client over a fake `fetch`) | Tests exercise production code paths; production code has no test-only branches. |
| Pure decision, thin I/O | `classifyOutcome`, `resultReason`, `checkExpectations` | The decision table is unit-tested row by row; the db and network code around it stays boring. |
| Sim as opponent | `src/sim/**` never imports agent code or `src/db` (`src/sim/boundaries.test.ts`); the runner's `expect` / `seed_outbox` schemas live in `src/scenario/scenario-file.ts` | A sim that shares the agent's code would agree with its bugs. |

## Deliberate choices

- **Functions over classes in the agent**, because its state lives in SQLite: modules are plain functions over an explicit deps object. The **sim uses small classes** (`EventFeed`, `Records`, `Cast`, `FaultGate`, `SimWorld`) because each one is in-memory state plus the rules that change it.
- **Factories return objects of closures over module functions** (`createOutbox`, `createLimiter`), so each function stays short and takes only its deps.
- **Sim time on outbox traces** comes from the db at trace time: the causing event's `sim_ms`, else the newest `sim_ms` we have stored. No extra state, right after a restart.
- **No abstraction for one user.** There is one world client, one database and one logger, so there is no repository layer, DI container or logger interface.
