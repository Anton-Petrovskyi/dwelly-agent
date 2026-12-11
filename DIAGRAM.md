# Dwelly maintenance agent in diagrams

These diagrams render on GitHub, and in VS Code with a Mermaid preview extension.

This file explains the system as a series of small diagrams, one idea each, in the order to present them.
Start with the big picture, follow one message through the pipeline, then zoom in on each part: the gates, the model, routing, the case's stages, a full repair, contractors, the outbox, safety, replies, data, traces, cost and how it was built.
Under every diagram: **Blocks** (what each box is), **Arrows** (numbered A1, A2 … to match the labels on the diagram), **Decisions here** (with links to [`docs/system-design.md`](docs/system-design.md) and the ADRs) and **Say** (one or two sentences to say out loud).
Amber boxes are where the model (Gemini) is used. It only produces facts or wording; green boxes are code that decides.
The facts come from `docs/system-design.md`, `docs/architecture.md`, `docs/how-it-works.md`, the ADRs and `src/`.

## Contents

1. [The big picture](#1-the-big-picture)
2. [One message's journey](#2-one-messages-journey)
3. [The loop's rhythm](#3-the-loops-rhythm) and [wall time versus sim time](#3b-two-clocks-wall-time-and-sim-time)
4. [Intake gates in detail](#4-intake-gates-in-detail)
5. [Understanding and the model cascade](#5-understanding-and-the-model-cascade)
6. [Routing a message to a case](#6-routing-a-message-to-a-case)
7. The case stage machine: [7a. the main path](#7a-stage-machine-the-main-path), [7b. moving back](#7b-stage-machine-moving-back), [7c. triage and side endings](#7c-stage-machine-triage-and-side-endings), [7d. calling it off](#7d-stage-machine-calling-it-off)
8. [A full repair as a sequence](#8-a-full-repair-as-a-sequence)
9. [Contractor choice and silence](#9-contractor-choice-and-silence)
10. [The outbox and reliability](#10-the-outbox-and-reliability)
11. [Safety](#11-safety)
12. [Talking to people](#12-talking-to-people)
13. [Data model](#13-data-model)
14. [Observability](#14-observability)
15. [Cost](#15-cost)
16. [How it was built and tested](#16-how-it-was-built-and-tested)

---

## 1. The big picture

```mermaid
flowchart LR
  subgraph worldBox["The world: the interviewers' simulation"]
    tenant["Tenant"]
    landlord["Landlord"]
    contractor["Contractor"]
    api["World API: event feed + REST"]
  end
  agent["Our agent: bun run agent"]
  db[("SQLite: one db per world")]
  gemini["Gemini via the AI SDK"]
  traceCli["bun run trace"]
  traceUi["Trace UI: bun run ui"]
  apiDocs["API docs: bun run api:docs"]
  sim["Local fake world: bun run sim"]
  scen["Scenarios: bun run scenario"]

  tenant -->|"A1 messages"| api
  landlord -->|"A1 messages"| api
  contractor -->|"A1 messages, accept, decline"| api
  api -->|"A2 GET /events, /contractors, /history/cases"| agent
  agent -->|"A3 POST and PATCH, via the outbox"| api
  agent -->|"A4 events, cases, outbox, timers, traces"| db
  agent -->|"A5 understand and draft"| gemini
  traceCli -->|"A6 read only"| db
  traceUi -->|"A6 read only"| db
  apiDocs -->|"A7 proxy for Try it out"| api
  sim -.->|"A8 same API, offline"| agent
  scen -->|"A9 sim + agent + expect checks"| sim

  classDef llm fill:#fde68a,stroke:#b45309,color:#111
  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class gemini llm
  class agent code
```

**Blocks**
- **Tenant, Landlord, Contractor:** the people the world simulates. They only talk to us through the world.
- **World API:** the event feed (`GET /events`) plus REST calls to open cases, raise work orders and send messages. The contract is `docs/api/openapi.json`.
- **Our agent:** one Node 22 process. A loop reads the feed and works every case.
- **SQLite, one db per world:** our memory and the source of truth for what we created. The file name is a hash of the world URL and token.
- **Gemini:** reads a message into checked facts, and words some replies. It decides nothing.
- **`bun run trace`:** a CLI that prints why the agent did each step.
- **Trace UI (`bun run ui`, port 4020):** web pages over the same traces: cases, conversations, a "needs a human" panel.
- **API docs (`bun run api:docs`, port 8088):** Swagger UI and Redoc for the world API, with a proxy so "Try it out" works from a browser.
- **Local fake world (`bun run sim`, port 4010):** our own copy of the API with scripted actors and faults. It never imports agent code.
- **Scenarios (`bun run scenario <name>`):** start the sim and the agent on a temporary database, then check an `expect` block.

**Arrows**
- **A1:** people write to the world; contractors also accept or decline orders. All of it lands on the event feed.
- **A2:** the agent reads: the feed after its cursor, the contractor directory, and the archive of 15 closed cases (our rubric and cost norms).
- **A3:** the agent writes: `POST /cases`, `PATCH /cases/{id}`, `POST /work-orders`, `PATCH /work-orders/{id}`, `POST /actors/{id}/messages`. Every write goes through the outbox.
- **A4:** everything the agent knows and intends is in SQLite, so a restart resumes where it stopped.
- **A5:** two kinds of model call: understand a message (facts) and draft a reply (words).
- **A6:** the CLI and the UI open the db read-only, so they are safe beside a running agent.
- **A7:** the world sends no CORS headers, so the docs page calls it through a same-origin proxy that adds the token server-side.
- **A8:** the sim serves the same API, so the agent runs unchanged against it.
- **A9:** a scenario is sim + agent + assertions, offline, on fixtures instead of the model.

**Decisions here**
- Code decides, the LLM understands: a misread or injected line can't act directly. [D1](docs/system-design.md#decision-index), [ADR 0001](docs/adr/0001-code-decides-llm-understands.md)
- Our db is the truth for what we created: the API has no `GET /cases`. [D3](docs/system-design.md#decision-index)
- One db per world: a world reset can't mix with old cases. [D7](docs/system-design.md#decision-index), [ADR 0003](docs/adr/0003-one-db-per-world.md)
- The fake world is an opponent: tests that share the agent's code would agree with its bugs. [D20](docs/system-design.md#decision-index), [ADR 0006](docs/adr/0006-offline-fixtures-and-blind-holdout.md)

**Say:** "The world is an event feed and a small REST API. Our agent is one loop that reads the feed into SQLite, asks Gemini only to read and word things, and writes back through an outbox. Everything around it, the trace tools, the docs proxy, the fake world and the scenarios, exists so we can see and prove what it does."

---

## 2. One message's journey

```mermaid
flowchart TD
  feed["World event feed"]
  poller["Poller"]
  store[("events + cursor")]
  gates["Intake gates"]
  understand["Understand: facts only"]
  router["Router: which case?"]
  policy["Policy: code decides"]
  draft["Draft: template or model, then guard"]
  commit["Commit: one transaction"]
  queue[("Outbox")]
  dispatch["Dispatcher + executors"]
  world["World API"]
  traces[("Traces")]

  feed -->|"A1 GET /events after cursor"| poller
  poller -->|"A2 page + next_cursor together"| store
  store -->|"A3 pending events, feed order"| gates
  gates -->|"A4 clean, bounded text"| understand
  understand -->|"A5 Zod-checked facts"| router
  router -->|"A6 facts + chosen case"| policy
  policy -->|"A7 actions, next stage, reason codes"| draft
  draft -->|"A8 words around fixed safety text"| commit
  commit -->|"A9 case, stage, intents, traces"| queue
  queue -->|"A10 oldest first, one queue"| dispatch
  dispatch -->|"A11 POST or PATCH"| world
  dispatch -->|"A12 result classified"| queue
  commit -.->|"A13 every step traced"| traces

  classDef llm fill:#fde68a,stroke:#b45309,color:#111
  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class understand,draft llm
  class gates,router,policy code
```

**Blocks**
- **World event feed:** what happened in the world, one event per message or order answer.
- **Poller:** reads one page after our stored cursor. A failed read is a normal result, never an exception.
- **events + cursor:** the events table and the stored `next_cursor`, written together.
- **Intake gates:** cheap code checks before any model call (diagram 4).
- **Understand:** Gemini turns the text into a Zod-validated "facts form": urgency, trade, safety risk, mentions (approval, slot, cost …). Facts only.
- **Router:** picks which of our cases the message belongs to (diagram 6). Pure code.
- **Policy:** `decide()` chooses the actions, the next stage and reason codes from the facts, the sender's role and the case's stage. Pure code, every rule a unit test.
- **Draft:** routine notices are templates; the model words only replies that need judgement, and a code guard checks them. Safety text is code.
- **Commit:** the case, links, stage, every intended call and the traces in one SQLite transaction.
- **Outbox:** one row per intended world call, with an idempotency key from its cause (diagram 10).
- **Dispatcher + executors:** send due rows, fill in the world's ids, classify the result.
- **World API:** where the change actually happens.
- **Traces:** one row per step, with reason codes: the answer to "why did it do that?"

**Arrows**
- **A1:** read the feed after our cursor.
- **A2:** the page and the new cursor in one transaction, so a crash loses or doubles nothing. The cursor is stored exactly as given; cursors have gaps.
- **A3:** pending events in feed order; a sender's fragments are merged first.
- **A4:** only text that passed the gates reaches the model, cleaned and cut to 4,000 characters.
- **A5:** facts that passed the Zod schema. A failed answer never reaches policy.
- **A6:** the facts plus the case they belong to.
- **A7:** what to do, where the case goes next, and why (reason codes).
- **A8:** the message text; a safety block, if any, sits verbatim on top.
- **A9:** the whole decision, or none of it, lands on disk.
- **A10:** oldest row first, one queue for all cases (head of line): nothing is sent while an older row is still pending, so a newer patch never lands before an older one.
- **A11:** the real HTTP call; our `case-1` becomes the world's id only now.
- **A12:** the result (`succeeded`, `pending`, `unknown`, `failed`, `blocked_session_ended`) goes back on the row, and a hook per kind runs.
- **A13:** every step above writes a trace row in the same transaction as the change it describes.

**Decisions here**
- Code decides, the LLM understands: a misread or injected line can't act. [D1](docs/system-design.md#decision-index), [ADR 0001](docs/adr/0001-code-decides-llm-understands.md)
- Events and cursor in one transaction: no lost or doubled events after a crash. [D2](docs/system-design.md#decision-index)
- Outbox with cause-derived keys: a crash between "decide" and "send" is safe. [D4](docs/system-design.md#decision-index), [ADR 0002](docs/adr/0002-outbox-and-unknown.md)
- Cheap code gates before the model: floods, fragments and attacks cost nothing. [D12](docs/system-design.md#decision-index), [ADR 0007](docs/adr/0007-inbound-screen-before-model.md)
- Templates and a draft guard: no invented prices or promises. [D14](docs/system-design.md#decision-index), [ADR 0009](docs/adr/0009-templates-and-draft-guard.md)

**Say:** "A message goes feed, store, gates, model, router, policy, draft, commit, outbox, world, and every step leaves a trace. The amber boxes are the only places the model runs, and they hand over facts or words: the green boxes decide."

---

## 3. The loop's rhythm

```mermaid
flowchart TD
  start["Start: settle calls caught mid-flight, process stored events"]
  poll["Poll the feed"]
  process["Process pending events, send after each"]
  moved{"Did the feed move on?"}
  noRest["Rest 0: poll again at once"]
  interval["Rest POLL_INTERVAL_MS, default 1 s"]
  backoff["Back off: exponential, capped at 30 s"]
  turn["Turn work: directory, due timers, raise orders, human-review notices"]
  send["Send what is due from the outbox"]
  rest["Rest, then the next turn"]

  start -->|"A1"| poll
  poll -->|"A2 read ok"| process
  poll -->|"A3 read failed"| backoff
  process -->|"A4"| moved
  moved -->|"A5 yes"| noRest
  moved -->|"A6 no"| interval
  noRest -->|"A7"| turn
  interval -->|"A7"| turn
  backoff -->|"A7"| turn
  turn -->|"A8"| send
  send -->|"A9"| rest
  rest -->|"A10"| poll

  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class turn,send code
```

**Blocks**
- **Start:** a create or message caught mid-flight by a crash becomes `unknown`; a PATCH goes back to the queue. Events stored but not processed are handled first.
- **Poll the feed:** one page after our cursor.
- **Process pending events:** each event's handler runs, and the outbox is dispatched after each one, so a safety reply never waits behind a backlog.
- **Did the feed move on?** New events stored, or the cursor moved.
- **Rest 0 / Rest `POLL_INTERVAL_MS` / Back off:** the three ways to wait before the next poll.
- **Turn work:** what the agent starts by itself, not because an event arrived: re-read the contractor directory if empty or stale, fire timers due by sim time, raise a work order for each case waiting in `selecting_contractor`, tell reporters whose case now needs a person.
- **Send:** dispatch the outbox rows that are due.
- **Rest:** sleep the chosen time; the loop never dies.

**Arrows**
- **A1:** after recovery, the loop starts.
- **A2 / A3:** a good read goes to processing; a failed read is traced (`poll.failed`) and backs off.
- **A4:** after processing, decide how long to rest.
- **A5:** the feed moved: there may be more, so poll again at once.
- **A6:** only re-delivered duplicates or nothing: wait the poll interval.
- **A7:** turn work runs on every turn, even when the poll failed. A throw there is traced (`turn_work.failed`) and retried next turn.
- **A8:** then the outbox is sent, also on every turn.
- **A9 / A10:** rest, then poll again.

**Decisions here**
- Sim time and durable timers: waits survive a restart and follow the world's speed. [D9](docs/system-design.md#decision-index)
- Dispatch after each event: a safety reply never waits behind a backlog. [D4](docs/system-design.md#decision-index)
- Result types, not exceptions: a bad read or a throwing handler never stops the loop (the event is marked `failed`). [Resilience table](docs/system-design.md#6-resilience)

**Say:** "The loop is poll, process, do my own work, send, rest. It polls again at once while the feed is moving, waits a second when it is quiet, and backs off when the world is unreachable, and the timers and sends still run either way."

### 3b. Two clocks: wall time and sim time

```mermaid
flowchart LR
  events["Events carry sim_ms"]
  speed["Speed from polls after catch-up, clamped 1 to 100x"]
  simNow["Sim now = latest sim_ms + wall time x speed"]
  timers["Timers: due_sim_ms, fire once"]
  debounce["Debounce: 20 sim-s quiet, 60 max"]
  throttle["Throttle: per sim-hour"]
  wall["Wall clock"]
  breaker["Breaker: 60 s open"]
  holding["Holding reply after 5 min outage"]
  pollWait["Poll interval and backoff"]

  events -->|"A1"| speed
  speed -->|"A2"| simNow
  simNow -->|"A3"| timers
  simNow -->|"A3"| debounce
  simNow -->|"A3"| throttle
  wall -->|"A4"| breaker
  wall -->|"A4"| holding
  wall -->|"A4"| pollWait
```

**Blocks**
- **Events carry `sim_ms`:** the world's own clock, on every event.
- **Speed:** estimated from polls after the feed first caught up (`caught_up_at`), one sample per poll, so the start-up backlog never reads as speed.
- **Sim now:** the latest event's `sim_ms` plus wall time since then times the observed speed (`src/core/sim-time.ts`).
- **Timers, debounce, throttle:** everything about the world's pace runs on sim time.
- **Wall clock:** used only for things about our own machine and the model provider.
- **Breaker, holding reply, poll interval:** an outage of Gemini or of the network is real time, whatever the sim's speed.

**Arrows**
- **A1 / A2:** events give the sim clock and its speed.
- **A3:** "has the contractor been quiet for an hour?", "has the sender stopped typing?", "how many calls this hour?" are sim-time questions.
- **A4:** "has Gemini been down for a minute?" is a wall-time question.

**Decisions here**
- Elapsed time comes from events, not the wall clock: the sim can run 1000x faster. [D9](docs/system-design.md#decision-index)
- Assumed: one speed per world, never slower than real time. [Trade-offs](docs/system-design.md#10-trade-offs-and-weaknesses-honest-list)

**Say:** "There are two clocks. The world's pace, silence, chases and fragments, is measured in sim time from the events. Our own infrastructure, model outages and polling, is measured in wall time."

---

## 4. Intake gates in detail

```mermaid
flowchart TD
  msg["Stored message events"]
  debounce["1 Debounce: merge a sender's fragments"]
  ack["2 Acknowledgement filter"]
  greet["3 Greeting and hours filter"]
  sanitise["4 Sanitise"]
  screen["5 Screen"]
  throttle["6 Throttle"]
  breaker["7 Circuit breaker"]
  model["Understand: model call"]
  ackOut["Code reads it: no model, policy answers or stays quiet"]
  greetOut["Fixed reply, no case"]
  attackOut["Attack only: one code reply per 24 sim-h"]
  throttleOut["Throttled: one code reply, case flagged"]
  breakerOut["Events wait, holding reply"]

  msg -->|"A1"| debounce
  debounce -->|"A2 one merged message"| ack
  ack -->|"A3 has content or awaited sender"| greet
  ack -->|"A4 plain thanks"| ackOut
  greet -->|"A5 has content"| sanitise
  greet -->|"A6 only hello or hours"| greetOut
  sanitise -->|"A7"| screen
  screen -->|"A8 clean or mixed"| throttle
  screen -->|"A9 attack only"| attackOut
  throttle -->|"A10 under budget"| breaker
  throttle -->|"A11 over budget"| throttleOut
  breaker -->|"A12 closed"| model
  breaker -->|"A13 open"| breakerOut

  classDef llm fill:#fde68a,stroke:#b45309,color:#111
  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class model llm
  class debounce,ack,greet,sanitise,screen,throttle,breaker code
```

**Blocks**

| Gate | What it stops or answers | Model called? |
|---|---|---|
| 1 Debounce (`src/agent/debounce.ts`) | Holds a sender's messages until 20 sim-s of quiet (60 at most), then handles them as one. A hazard word releases the group at once. | Once for the merged message |
| 2 Acknowledgement filter (`src/core/acknowledgement.ts`) | "ok", "thanks", "noted", 👍: code supplies the understanding, no reply (`ACK_FILTERED`). Never while we wait on that sender: there "ok" may be an approval (`ACK_SENDER_AWAITED`). | No |
| 3 Greeting and hours filter (`src/core/greeting.ts`) | "hi", "anyone there?", "what are your hours?", "who do I call out of hours?": one fixed reply per 24 sim-h, no case. With an open case, a greeting is a status chaser. | No |
| 4 Sanitise (`src/core/screen-text.ts`) | Drops control and zero-width characters; the model's copy is cut to 4,000 characters, the db keeps all. | (prepares the call) |
| 5 Screen (`src/core/screen.ts`) | Narrow patterns: injection phrases, code, long encoded blobs, many links. `mixed`: those spans become `[removed]`. `attack_only`: no call, one reply per 24 sim-h (`SUSPICIOUS_NO_CONTENT`). | Not for an attack only |
| 6 Throttle (`src/core/throttle.ts`) | 20 model calls per sender and 300 in total per sim-hour. Over it: `throttled`, one code reply, case flagged. A safety keyword still gets its safety block. | No, when over |
| 7 Circuit breaker (`src/llm/breaker.ts`) | After 5 failed calls in a row, no calls for 60 s (wall). Events wait without spending tries; a hazard gets the holding reply at once. | No, while open |

- **Understand:** the only box that calls the model (diagram 5).
- **Exits:** every exit answers in code-written words and traces a reason code, so nobody sees a technical error.

**Arrows**
- **A1:** stored `message.received` events, in feed order.
- **A2:** the fragments as one message: the first event's id, the bodies joined in order.
- **A3 / A4:** content goes on; a plain thanks is read by code (`NO_REPLY_ACKNOWLEDGEMENT`).
- **A5 / A6:** content goes on; a bare greeting or hours question gets the fixed reply.
- **A7:** cleaned text to the screen.
- **A8 / A9:** a clean or partly cleaned message goes on; a pure attack stops here.
- **A10 / A11:** under budget goes on; over budget gets one reply and a flag.
- **A12 / A13:** closed breaker: call the model; open: wait, and hold the sender.

**Decisions here**
- Cheap code gates before any model call: floods, fragments, attacks and outages are handled without the model. [D12](docs/system-design.md#decision-index), [ADR 0007](docs/adr/0007-inbound-screen-before-model.md)
- No reply to thanks: every message we send gets a reply, so answering thanks starts a ping-pong. [D19](docs/system-design.md#decision-index)
- Hold and say so when the model fails: a gas report is never dropped. [D13](docs/system-design.md#decision-index)
- The screen decides only whether the model reads; authority is checked later by role. [D11](docs/system-design.md#decision-index)

**Say:** "Seven cheap code checks run before we spend a cent on the model. Each one that stops a message answers in plain code-written words and leaves a reason code, and the safety advice always gets through."

---

## 5. Understanding and the model cascade

```mermaid
flowchart TD
  input["Message + our case facts + history"]
  early{"Known before a call? Hazard word, money stage, landlord"}
  cheap["Cheap: gemini-3.5-flash-lite"]
  check{"Escalate? Urgent, safety risk, money, low confidence, failed"}
  strong["Strong: gemini-3.5-flash"]
  zod["Zod facts form"]
  fixtures["Offline: scenario fixtures"]
  policy["Policy decides"]
  retry["No tier answered: retry with backoff"]
  holding["Holding reply + safety lines, case flagged"]

  input -->|"A1"| early
  early -->|"A2 no"| cheap
  early -->|"A3 yes, skip cheap"| strong
  cheap -->|"A4"| check
  check -->|"A5 no: cheap answer stands"| zod
  check -->|"A6 yes"| strong
  strong -->|"A7 answer replaces cheap"| zod
  fixtures -.->|"A8 same wrapper"| zod
  zod -->|"A9 valid facts"| policy
  strong -->|"A10 failed"| retry
  retry -->|"A11 after 3 tries, or at once on a hazard"| holding

  classDef llm fill:#fde68a,stroke:#b45309,color:#111
  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class cheap,strong llm
  class early,check,zod,policy,holding code
```

**Blocks**
- **Message + facts + history:** the cleaned text, our facts on the sender's case (stage, contractor, slot, quote), their open and recently closed cases, earlier messages. Inbound text sits inside tags the prompt names as data.
- **Known before a call?** Code checks a safety keyword, a case waiting on money, or a landlord sender (`SAFETY_KEYWORD`, `CASE_AWAITS_MONEY`, `LANDLORD_SENDER`).
- **Cheap tier:** `gemini-3.5-flash-lite` with minimal thinking reads first.
- **Escalate?** Code reads the cheap answer: `URGENT` (emergency or high), `SAFETY_RISK`, `MENTIONS_MONEY`, `LOW_CONFIDENCE`, or `CHEAP_FAILED`.
- **Strong tier:** `gemini-3.5-flash` reads again; its answer replaces the cheap one.
- **Zod facts form:** urgency, trade (must be one the directory has), safety risk, path, mitigation, mentions (approval, cost, slot, correction, requested contractor …). Anything else fails validation.
- **Offline fixtures:** scenarios script the facts per message and go through the same cascade wrapper, so tests need no model.
- **Policy:** decides from the facts (diagram 2).
- **Retry:** the event stays pending with `attempts` and `retry_at`; nothing is lost.
- **Holding reply:** a code-written "a person is looking" with a safety block; the case is flagged.

**Arrows**
- **A1:** the input goes to code's pre-check.
- **A2 / A3:** nothing known: cheap first. A hazard, money or a landlord: straight to the strong model.
- **A4 / A5 / A6:** the cheap answer stands unless an escalation reason holds.
- **A7:** the strong answer is used. If the strong tier fails, a valid cheap answer is used instead (asked for then, if it was skipped).
- **A8:** offline, fixtures stand in for both tiers.
- **A9:** only valid facts reach policy.
- **A10 / A11:** when no tier answers: retry with backoff; after 3 tries, or at once when code sees a hazard word, the holding reply goes out. Each tier has its own breaker (5 failures, 60 s); an open cheap tier sends work straight to the strong one.

**Decisions here**
- Cheap-then-strong cascade with minimal thinking: a real run cost about $0.11. [D15](docs/system-design.md#decision-index), [ADR 0008](docs/adr/0008-model-cascade-and-cost.md)
- Code decides, the LLM understands: the output is facts, never actions. [D1](docs/system-design.md#decision-index), [ADR 0001](docs/adr/0001-code-decides-llm-understands.md)
- Hold and say so when the model fails: never a guess, never a dropped message. [D13](docs/system-design.md#decision-index)
- Fixtures offline, blind holdout for the real model: repeatable tests, honest accuracy. [D20](docs/system-design.md#decision-index), [ADR 0006](docs/adr/0006-offline-fixtures-and-blind-holdout.md)

**Say:** "The cheap model reads first; the strong one reads again whenever a mistake would be costly, safety, money or doubt. That costs about half a cent per message with no loss of urgency accuracy, and if the model is down the tenant gets a holding reply with the safety advice, never silence."

---

## 6. Routing a message to a case

```mermaid
flowchart TD
  msg["Understood message"]
  notForUs{"Not for us? Misdirected, off-topic, spam"}
  politeReply["One polite fixed reply, or none for spam. No case touched"]
  role{"Who wrote?"}
  contractorCase["Contractor: the case of their work order"]
  landlordCase["Landlord: named case, model match, then the one awaiting them"]
  reporter{"Tenant or neighbour: which case?"}
  myCase["Own open case"]
  answer["Answer to our question"]
  neighbourLink["Neighbour: linked to the existing case"]
  namedCase["A case the message names"]
  recurrence["Problem came back: new case linked to the closed one"]
  newCase["New report: triage"]

  msg -->|"A1"| notForUs
  notForUs -->|"A2 yes"| politeReply
  notForUs -->|"A3 no"| role
  role -->|"A4 contractor"| contractorCase
  role -->|"A5 landlord"| landlordCase
  role -->|"A6 tenant or neighbour"| reporter
  reporter -->|"A7"| myCase
  reporter -->|"A8"| answer
  reporter -->|"A9"| neighbourLink
  reporter -->|"A10"| namedCase
  reporter -->|"A11"| recurrence
  reporter -->|"A12"| newCase

  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class notForUs,role,reporter code
```

**Blocks**
- **Understood message:** the facts from diagram 5.
- **Not for us?** The model names the kind (`misdirected`, `off_topic`, `spam`); code acts on it. A message that reports a fault or names a safety risk is never set aside.
- **Polite reply:** one fixed reply per sender per 24 sim-h (`MISDIRECTED_MESSAGE`, `OFF_TOPIC_MESSAGE`); spam gets none (`SPAM_IGNORED`). It never creeps into an open case's history.
- **Who wrote?** Role comes from the event's `actor.role`, never from the text.
- **Contractor:** the case named, then the model's match, then their only live order (`ROUTE_CONTRACTOR_WORK_ORDER`). With several orders and no pointer, never a guess.
- **Landlord:** the case named, the model's match, and only then the one case awaiting them (`ROUTE_AWAITING_LANDLORD`).
- **Own open case:** a tenant writing again stays on their case (`ROUTE_OWN_CASE`).
- **Answer to our question:** our questions, self-fix steps, a proposed time, the finished work (`ROUTE_ANSWER_TO_OUR_QUESTION`).
- **Neighbour link:** the same problem from a neighbour becomes a link (`ROUTE_LINKED_NEIGHBOUR`, a `conversations` row), never a duplicate case.
- **Named case:** `related_case_id` counts only if it names a case we listed (`ROUTE_NAMED_CASE`; else `ROUTE_UNKNOWN_CASE_ID_IGNORED`).
- **Recurrence:** "it's leaking again" links the new case to the sender's case closed in the last 90 sim-days (`RECURRENCE_OF_CLOSED_CASE`); the earlier contractor is asked first under warranty.
- **New report:** triage decides the path: a fault for a contractor, gas (emergency), clarify, self-fix, cosmetic, out of scope (guidance by topic: police, utility supplier, own insurance) or an improvement request (passed to the landlord, no contractor).

**Arrows**
- **A1:** every understood message is checked for "not for us" first.
- **A2 / A3:** not for us: one fixed reply and stop. Otherwise route by role.
- **A4 / A5 / A6:** contractors and landlords go by what the message points at before any guess; reporters go by their cases.
- **A7 to A12:** the reporter's candidates, from the strongest pointer to a new case. Each route traces its reason code.

**Decisions here**
- One real problem stays one case: a neighbour or a chaser never duplicates a case. [Router pattern](docs/architecture.md#patterns-and-principles)
- Authority from `actor.role`, never text: role picks the route and the policy. [D11](docs/system-design.md#decision-index)
- The model names the kind of request, code picks the answer: out-of-scope topics, improvement requests, requested contractors. [D24](docs/system-design.md#decision-index)

**Say:** "Before deciding anything we ask which case this belongs to. Contractors and landlords are matched by what they point at, tenants by their own cases, a neighbour is linked rather than duplicated, and a message that isn't for us gets one polite line and touches nothing."

---

## 7a. Stage machine: the main path

The full table is `TRANSITIONS` in `src/core/stages.ts`. A move the table forbids keeps the stage and is traced (`STAGE_TRANSITION_REJECTED`), but the actions still go out, so safety advice is never dropped. The case stage machine is split into four views so each stays readable.

```mermaid
stateDiagram-v2
  state "selecting_contractor" as selecting
  state "awaiting_acceptance" as acceptance
  state "awaiting_quote" as quote
  state "awaiting_landlord" as approval
  state "scheduling" as scheduling
  state "scheduled" as scheduled
  state "in_progress" as working
  state "resolved" as resolved
  state "closed" as closed

  [*] --> selecting : A1 from triage
  selecting --> acceptance : A2 order raised
  acceptance --> quote : A3 accepted
  quote --> approval : A4 quote needs approval
  approval --> scheduling : A5 landlord approves
  scheduling --> scheduled : A6 both agree a time
  scheduled --> working : A7 contractor on site
  working --> resolved : A8 contractor reports done
  resolved --> closed : A9 tenant confirms, or 6 quiet sim-days
  closed --> [*]
  acceptance --> approval : A10 quote before accept
  acceptance --> scheduling : A11 quote before accept, within cap
  quote --> scheduling : A12 cap covers quote
  scheduled --> resolved : A13 done without on site

  note right of approval
    needs_attention is a flag on the case, not a stage.
    Any stage can carry it. A person looks.
  end note
```

**Blocks**
- **selecting_contractor:** the case waits for a work order; turn work raises one (diagram 9).
- **awaiting_acceptance:** the order is with the contractor; a silence timer runs.
- **awaiting_quote:** they accepted; we wait for the price (one chase, then a person).
- **awaiting_landlord:** an approval request is out; one reminder, then a person.
- **scheduling:** agreeing a concrete visit time between contractor and tenant.
- **scheduled:** the slot is on the order; we wait for the contractor's confirmation.
- **in_progress:** the contractor is on site.
- **resolved:** the work is reported done. Not finished: the case stays open until the tenant confirms.
- **closed:** done. Our ids are `case-<n>`.
- **The note:** `needs_attention` is a flag set beside the stage (a timer gave up, an outbox call ended `unknown`, no landlord known). The trace UI lists flagged cases.

**Arrows**
- **A1:** triage opened a case for a contractor (diagram 7c).
- **A2:** `CONTRACTOR_CHOSEN`, `POST /work-orders`.
- **A3:** `work_order.accepted`; the tenant hears who is coming.
- **A4:** `QUOTE_NEEDS_APPROVAL`; the cost is PATCHed and the landlord asked.
- **A5:** `LANDLORD_APPROVED`, only from the landlord actor.
- **A6:** `SLOT_AGREED`; the slot is PATCHed onto the order.
- **A7:** `CONTRACTOR_ON_SITE`.
- **A8:** `WORK_COMPLETED`; case PATCHed `resolved`, tenant and landlord told.
- **A9:** `CASE_CLOSED_TENANT_CONFIRMED`, or one check after 3 sim-days and auto-close 3 sim-days later (`CASE_AUTO_CLOSED_NO_REPLY`).
- **A10 / A11:** a quote that arrives before the accept event is an implicit accept (`QUOTE_BEFORE_ACCEPT`).
- **A12:** the landlord's standing cap covers it (`QUOTE_WITHIN_CAP`).
- **A13:** a contractor may report done without "on site" first.

**Decisions here**
- A state machine: the policy cannot put a case somewhere that makes no sense. [State machine pattern](docs/architecture.md#patterns-and-principles)
- Authority from the landlord actor only: A5 can't be faked by text. [D11](docs/system-design.md#decision-index)
- Only a concrete time becomes the slot: A6 never writes a vague window. [D16](docs/system-design.md#decision-index)

**Say:** "This is the happy path of a job: choose, accept, quote, approve, schedule, visit, done, closed. The flag that a person must look is deliberately not a stage, so a flagged case keeps its place in the flow."

## 7b. Stage machine: moving back

```mermaid
stateDiagram-v2
  state "selecting_contractor" as selecting
  state "awaiting_acceptance" as acceptance
  state "awaiting_quote" as quote
  state "awaiting_landlord" as approval
  state "scheduling" as scheduling
  state "scheduled" as scheduled
  state "in_progress" as working
  state "resolved" as resolved

  acceptance --> selecting : A1 declined or silent
  quote --> selecting : A2 tenant corrected the trade
  approval --> selecting : A3 second quote, or correction
  scheduling --> selecting : A4 correction
  scheduled --> selecting : A4 correction
  scheduling --> approval : A5 approval withdrawn
  scheduled --> approval : A5 approval withdrawn
  working --> approval : A5 approval withdrawn
  scheduled --> scheduling : A6 the time is changed
  resolved --> scheduling : A7 not fixed, contractor comes back
  resolved --> working : A8 not fixed again, a person takes over
```

**Blocks**
- The same job stages as 7a, showing only the moves backwards.

**Arrows**
- **A1:** `CONTRACTOR_DECLINED`, or `ABANDON_CONTRACTOR_SILENT` after one chase. The contractor is excluded and the next one asked.
- **A2:** a tenant's correction to another trade (`TENANT_CORRECTED_FAULT`); the order is cancelled. Correction is allowed from every stage before the visit.
- **A3:** the landlord refused, the contractor offered no cheaper option, so we let them go politely and ask the next-best (`SECOND_QUOTE_REQUESTED`); or a correction.
- **A4:** a correction after a time was agreed: the contractor hears the job is withdrawn.
- **A5:** the landlord takes back the approval (`LANDLORD_WITHDREW`): `landlord_approved: false` is PATCHed and the contractor is told to hold.
- **A6:** a new visit time is being agreed after one was booked.
- **A7:** the first "it's still not fixed": a warranty callback by the same contractor, no new approval (`WORK_NOT_FIXED_CALLBACK`).
- **A8:** the second time we don't loop: the case is flagged and a person takes over (`WORK_NOT_FIXED_AGAIN`).

**Decisions here**
- Self-healing order raising: a decline, a silence and a second quote all just move the case back to selection, and turn work raises the next order the same way. [Pattern](docs/architecture.md#patterns-and-principles)
- The recommendation is a rule; a second quote when nothing cheaper is offered. [D17](docs/system-design.md#decision-index)

**Say:** "Real jobs go backwards. Every backward move lands on a stage we already know how to handle, so a decline, a silent contractor and a second quote all reuse the same selection step."

## 7c. Stage machine: triage and side endings

```mermaid
stateDiagram-v2
  state "new" as fresh
  state "triage" as triage
  state "clarifying" as clarifying
  state "case_open" as caseOpen
  state "selecting_contractor" as selecting
  state "escalated_external" as external
  state "out_of_scope" as outOfScope
  state "self_fix_guidance" as selfFix
  state "deferred_cosmetic" as cosmetic
  state "improvement_request" as improvement
  state "resolved" as resolved

  [*] --> fresh
  fresh --> triage : A1 first message
  triage --> clarifying : A2 need more info
  triage --> caseOpen : A3 world case opened
  triage --> selecting : A3 world case opened for a contractor
  triage --> external : A4 gas or utility hazard
  triage --> outOfScope : A5 not a property fault
  triage --> selfFix : A6 tenant can fix it
  triage --> cosmetic : A7 cosmetic, low
  triage --> improvement : A8 wish for something new
  caseOpen --> selecting : A9
  caseOpen --> external : A10 emergency path
  selecting --> external : A10 emergency path
  clarifying --> triage : A11 new report, judge afresh
  outOfScope --> triage : A11 new report
  selfFix --> triage : A11 self-fix failed
  improvement --> triage : A11 a fault after all
  selfFix --> resolved : A12 fixed it themselves
  external --> [*]
  cosmetic --> [*]
```

**Blocks**
- **new, triage:** where every case starts; a message is judged in triage.
- **clarifying:** we asked up to 3 focused questions, once (`ASK_FOCUSED_QUESTIONS`). No world case yet.
- **case_open / selecting_contractor:** a world case exists and a contractor is needed. Today the policy goes straight to `selecting_contractor`; `case_open` is allowed by the table and is the fallback when a stored stage can't be read.
- **escalated_external:** gas or a utility hazard: an emergency case, the safety block, never a work order (terminal).
- **out_of_scope:** guidance by topic, no world case.
- **self_fix_guidance:** steps the tenant can try, no world case.
- **deferred_cosmetic:** a low case, a reply, then closed (terminal).
- **improvement_request:** passed to the landlord, no world case, no contractor.

**Arrows**
- **A1:** the first message is triaged.
- **A2:** `need_more_info`; an emergency or an electrical or fire hazard never waits for answers.
- **A3:** `CASE_OPENED_FOR_CONTRACTOR`.
- **A4:** `SAFETY_FIRST_GAS`, `EXTERNAL_NEVER_WORK_ORDER`.
- **A5:** `OUT_OF_SCOPE_NOT_PROPERTY_FAULT`.
- **A6:** `SELF_FIX_GUIDANCE`.
- **A7:** `DEFER_COSMETIC`.
- **A8:** `IMPROVEMENT_PASSED_TO_LANDLORD`.
- **A9:** from `case_open`, the case moves on to contractor selection.
- **A10:** the table also lets a case escalate to the emergency path before any order is raised.
- **A11:** a stage with no world case sends a new report back through triage, judged afresh.
- **A12:** the tenant fixed it with our guidance.

**Decisions here**
- Safety text is code, gas never gets a contractor: a paraphrased or late emergency number is impossible. [D10](docs/system-design.md#decision-index), [ADR 0004](docs/adr/0004-safety-advice-is-code.md)
- The model names the kind of request, code picks the answer: out of scope by topic, improvements to the landlord. [D24](docs/system-design.md#decision-index)

**Say:** "Triage is the fork in the road: most cases go to a contractor, gas goes to the emergency line and never to a contractor, and the side paths answer without opening a world case. Any of those side paths can come back through triage when the tenant writes again."

## 7d. Stage machine: calling it off

```mermaid
stateDiagram-v2
  state "clarifying" as clarifying
  state "case_open" as caseOpen
  state "selecting_contractor" as selecting
  state "awaiting_acceptance" as acceptance
  state "awaiting_quote" as quote
  state "awaiting_landlord" as approval
  state "scheduling" as scheduling
  state "scheduled" as scheduled
  state "in_progress" as working
  state "closed" as closed

  clarifying --> closed : A1
  caseOpen --> closed : A1
  selecting --> closed : A1
  acceptance --> closed : A1
  quote --> closed : A1
  approval --> closed : A2 landlord final no
  scheduling --> closed : A1
  scheduled --> closed : A1
  working --> closed : A1
  closed --> [*]
```

**Blocks**
- Every live stage, and `closed`.

**Arrows**
- **A1:** the tenant cancels (`TENANT_CANCELLED`): a polite confirmation; with a live order the contractor and landlord are told and the order is marked `cancelled`; the case is PATCHed `closed`. The landlord saying "cancel it" also ends the job.
- **A2:** a landlord's no after the options is final (`LANDLORD_DECLINED`): the tenant is told honestly, the contractor stands down.

**Decisions here**
- Every allowed move is in one table, so "can a case go from X to Y?" is a lookup. [State machine pattern](docs/architecture.md#patterns-and-principles)

**Say:** "Any live job can be called off, by the tenant at any stage or by the landlord's final no, and each one tells the people involved and closes the world case."

---

## 8. A full repair as a sequence

From the `happy-path-full` scenario. Every arrow to or from a person passes through the world: their messages arrive on the event feed, and ours go out as `POST /actors/{id}/messages` through the outbox.

```mermaid
sequenceDiagram
  participant T as Tenant
  participant A as Agent
  participant W as World API
  participant C as Contractor
  participant L as Landlord

  T->>A: A1 The pipe under my sink is leaking
  A->>W: A2 POST /cases, urgency medium
  W->>L: A3 the world tells the landlord
  A->>T: A4 case opened
  A->>W: A5 POST /work-orders, FlowFix
  W->>C: A6 work order
  C->>A: A7 accepted
  A->>T: A8 FlowFix is coming, time to follow
  C->>A: A9 quote 180 pounds
  rect rgb(255, 243, 205)
    Note over A,L: Money rule: only the landlord actor can approve spend
    A->>W: A10 PATCH cost_estimate_gbp 180
    A->>L: A11 approval request
    L->>A: A12 Approved, please go ahead
    A->>W: A13 PATCH landlord_approved true
  end
  A->>C: A14 please give a visit time
  C->>A: A15 Thursday 9-11am
  A->>T: A16 does Thursday 9-11am work?
  T->>A: A17 yes
  A->>W: A18 PATCH slot Thursday 9-11am
  C->>A: A19 confirms the visit
  A->>T: A20 visit confirmed
  C->>A: A21 job done
  A->>W: A22 PATCH case resolved
  A->>T: A23 work done, tell us if not right
  A->>L: A23 work done, final cost
  T->>A: A24 All dry under the sink now
  A->>W: A25 PATCH case closed
```

**Blocks**
- **Tenant (Ruth), Contractor (FlowFix Plumbing), Landlord:** actors in the world.
- **Agent:** our service.
- **World API:** where cases and work orders live.
- **The amber band:** the money rule, the only place spend is recorded.

**Arrows**
- **A1:** the report arrives on the feed (`message.received`).
- **A2:** `create_case`; urgency medium (a steady but contained leak).
- **A3:** the spec says `POST /cases` notifies the landlord.
- **A4:** a template reply (`case_opened`).
- **A5:** turn work raises the order (`raise:case-1/wo-1:create_work_order`); FlowFix ranked first.
- **A6 / A7:** the world passes the order on; `work_order.accepted` comes back on the feed.
- **A8:** `contractor_assigned`.
- **A9:** the quote arrives as a message; the model extracts the £180.
- **A10:** the cost is recorded on the order.
- **A11:** with no landlord cap, the landlord is asked (`QUOTE_NEEDS_APPROVAL`), and a landlord wait starts.
- **A12:** the landlord's own message; a tenant saying "the landlord approved" would be ignored.
- **A13:** `LANDLORD_APPROVED`: the approval is written only now.
- **A14 / A15:** `SLOT_REQUESTED`; the contractor names a concrete time.
- **A16 / A17:** `SLOT_PROPOSED_TO_TENANT`; the tenant agrees.
- **A18:** `SLOT_AGREED`: the slot is PATCHed onto the order.
- **A19 / A20:** `VISIT_CONFIRMED`.
- **A21 / A22 / A23:** `WORK_COMPLETED`: case `resolved`, the tenant gets a closing note, the landlord the final cost.
- **A24 / A25:** `CASE_CLOSED_TENANT_CONFIRMED`; no reply to the thanks.

**Decisions here**
- Authority by actor id, never by text: a fake approval can't spend money. [D11](docs/system-design.md#decision-index)
- Only a concrete time becomes the slot: a vague window books nobody. [D16](docs/system-design.md#decision-index)
- Outbox with cause-derived keys: 15 rows, each keyed by the event that caused it. [D4](docs/system-design.md#decision-index)
- Our db is the truth for what we created: our order row mirrors what we PATCH. [D3](docs/system-design.md#decision-index)

**Say:** "Here is one repair end to end, fifteen world calls. The amber band is the money rule: we record the approval only when the landlord actor says yes, whatever anyone else writes."

---

## 9. Contractor choice and silence

```mermaid
flowchart TD
  waiting["Case in selecting_contractor"]
  exclude["Leave out: declined or let go on this case"]
  warranty{"Problem came back? Same contractor still fits"}
  requested{"Tenant asked for one who fits?"}
  rank["Rank: trade, Gas Safe or locksmith, availability for urgency, rating"]
  nobody["Nobody fits: flag, one honest holding message"]
  raise["Raise order: POST /work-orders"]
  timer["Timer: 15, 60 or 240 sim-min by urgency"]
  accepted["Accepted: quote wait starts"]
  declined["Declined"]
  chase["Round 1: one chase"]
  letGo["Round 2: let go, please-disregard note"]

  waiting -->|"A1"| exclude
  exclude -->|"A2"| warranty
  warranty -->|"A3 yes: asked first"| raise
  warranty -->|"A4 no"| requested
  requested -->|"A5 yes: asked first"| raise
  requested -->|"A6 no"| rank
  rank -->|"A7 best fit"| raise
  rank -->|"A8 none"| nobody
  raise -->|"A9"| timer
  timer -->|"A10 answer"| accepted
  timer -->|"A10 answer"| declined
  timer -->|"A11 silence"| chase
  chase -->|"A12 still silent"| letGo
  declined -->|"A13 back to selection"| waiting
  letGo -->|"A13 back to selection"| waiting

  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class warranty,requested,rank code
```

**Blocks**
- **Case in `selecting_contractor`:** turn work raises one order per such case; never two pending.
- **Leave out:** contractors who declined this case or whom we let go for silence on it.
- **Warranty:** a recurrence within 90 sim-days goes first to whoever did the earlier work, if they still fit (`WARRANTY_CONTRACTOR_FIRST`).
- **Requested contractor:** a name the tenant wrote, matched against the live directory, asked first only if it fits the trade and Gas Safe rules (`REQUESTED_CONTRACTOR_FIRST`). Otherwise the tenant hears we use approved contractors (`REQUESTED_CONTRACTOR_NOT_USED`).
- **Rank:** trade (with synonyms), capability (Gas Safe for boilers and gas, a locksmith when the home can't be secured), availability text that fits the urgency (keyword parser), rating, then id. Every contractor gets a reason, traced as `contractor.chosen`.
- **Nobody fits:** `NO_SUITABLE_CONTRACTOR`; the case is flagged and the tenant gets one honest message.
- **Raise order:** our id `case-1/wo-2` is the case's n-th order, so a crash before commit re-raises the same row.
- **Timer:** a `timers` row due in sim time: 15 sim-min for emergency, 60 for high, 240 for medium and low.
- **Accepted / Declined:** `work_order.accepted` or `work_order.declined` from the feed.
- **Chase / Let go:** one chase, then the order is marked `abandoned` (our record only; the API has no cancel) with a courtesy note.

**Arrows**
- **A1 / A2:** the candidate list starts without excluded contractors.
- **A3 to A7:** warranty first, then the requested one, then the ranking.
- **A8:** no candidate left: a person.
- **A9:** the order starts a silence wait.
- **A10:** an answer cancels the wait.
- **A11 / A12:** silence: chase once, then let go.
- **A13:** a decline or a let-go moves the case back to selection, and the next turn raises the next order. The tenant hears about a delay only when it matters (high or emergency).

**Decisions here**
- Pure contractor choice with a reason per contractor: "why FlowFix?" is a lookup. [Pattern](docs/architecture.md#patterns-and-principles)
- Sim time and durable timers: the waits follow the world's speed and survive a restart. [D9](docs/system-design.md#decision-index)
- The model names the requested contractor, code decides whether to use them. [D24](docs/system-design.md#decision-index)

**Say:** "Choosing a contractor is a table, not a guess: trade, Gas Safe, availability for the urgency, rating, with warranty and the tenant's request first if they fit. If someone goes quiet we chase once in sim time, then move on to the next, and if nobody fits a person is told."

---

## 10. The outbox and reliability

```mermaid
flowchart TD
  lock["Single-instance lock on the db"]
  commitRow["Decision commit writes the intent row: pending"]
  dry["DRY_RUN: skipped_dry_run, never sent"]
  claim["Claim: oldest pending row first, atomic"]
  bucket["Token bucket limiter"]
  httpCall["HTTP call to the world"]
  success["succeeded: store the world id"]
  limited["429: pending, wait per hint, budget kept"]
  ended["403: blocked_session_ended"]
  ambiguous{"No response or 5xx"}
  patchRetry["PATCH: retry with backoff, cap 5"]
  unknownRow["create or message: unknown, never resent, case flagged"]
  refused["Other 4xx: failed, case flagged"]
  restart["Restart: in-flight PATCH requeued, create or message unknown"]

  lock -->|"A1"| commitRow
  commitRow -->|"A2 dry run"| dry
  commitRow -->|"A3 live"| claim
  claim -->|"A4"| bucket
  bucket -->|"A5"| httpCall
  httpCall -->|"A6 2xx"| success
  httpCall -->|"A7"| limited
  httpCall -->|"A8"| ended
  httpCall -->|"A9"| ambiguous
  httpCall -->|"A10"| refused
  ambiguous -->|"A11 idempotent"| patchRetry
  ambiguous -->|"A12 not idempotent"| unknownRow
  limited -->|"A13 later"| claim
  patchRetry -->|"A13 later"| claim
  restart -.->|"A14"| claim

  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class claim,ambiguous code
```

**Blocks**
- **Single-instance lock:** `<db>.lock` holds our pid; a second agent stops, a dead owner's lock is taken over.
- **Intent row:** written in the same transaction as the decision, with a unique key from its cause: `evt_1:create_case`, `raise:case-1/wo-1:create_work_order`, `timer:<id>:message:…`. Handling the same event again queues nothing new.
- **`DRY_RUN`:** rows are recorded but never sent, in a separate `-dry` database, so going live starts clean.
- **Claim:** oldest pending row first, one queue for all cases (if it isn't due, nothing behind it goes); a row is sent only by whoever moved it out of `pending`.
- **Token bucket:** our own budget of mutations per minute (`MUTATIONS_PER_MINUTE`), since the world's limit is unknown.
- **HTTP call:** the world id is filled in now (our `case-1` becomes the world's id).
- **succeeded:** the hook stores the world's case or order id.
- **429:** not executed, so the row stays `pending`, the limiter pauses as the hint says, and no retry budget is spent.
- **403:** the session ended: every later mutation is blocked, reading goes on.
- **No response or 5xx:** ambiguous: the world may have acted.
- **PATCH retry:** safe to repeat, up to 5 ambiguous failures.
- **unknown:** `POST /cases`, work orders and messages are never resent; `CREATE_CASE_UNKNOWN` flags the case for a person.
- **failed:** the world refused; a hook flags the case (`CREATE_CASE_FAILED`, `WORK_ORDER_REFUSED`).
- **Restart:** a call caught `in_flight` by a crash: a PATCH goes back to the queue, a create or message becomes `unknown`.

**Arrows**
- **A1:** only one agent per database can write.
- **A2 / A3:** a dry run stops here; a live run queues the row.
- **A4 / A5:** claimed rows pass the limiter and are sent.
- **A6 to A10:** `classifyOutcome` turns the answer into the row's next status. It is pure, so every row of this table is a unit test.
- **A11 / A12:** `IDEMPOTENT` is a record over every kind, so a new kind can't skip the choice.
- **A13:** rows that may still be sent come back through the claim.
- **A14:** after a restart, pending rows resume.

**Decisions here**
- Outbox with cause-derived idempotency keys: a crash between deciding and sending. [D4](docs/system-design.md#decision-index), [ADR 0002](docs/adr/0002-outbox-and-unknown.md)
- `unknown` instead of a blind retry: duplicate cases after a 5xx. Reconciling from the feed would be ideal, but no documented event echoes `POST /cases`, so a person checks. [D5](docs/system-design.md#decision-index)
- Head-of-line FIFO and atomic claim: an old PATCH never lands after a new one. [D6](docs/system-design.md#decision-index)
- One db per world and a separate dry-run db: dry-run rows never block live sends. [D7](docs/system-design.md#decision-index), [ADR 0003](docs/adr/0003-one-db-per-world.md)
- Single-instance lock: two agents can't send one `POST /cases` twice. [D8](docs/system-design.md#decision-index)

**Say:** "Every world call is written down before it is made, with a key from whatever caused it, so a crash or a repeat never sends it twice. When a create times out we don't know if it happened, so we never retry it blindly: we mark it unknown and a person checks."

---

## 11. Safety

```mermaid
flowchart TD
  msg["Incoming message"]
  keywords["Hazard keywords in code"]
  fast["Release debounce, strong model, holding reply if model down"]
  facts["Model facts: safety_risk, urgency, mitigation"]
  gas{"Gas or utility hazard?"}
  external["Emergency case, escalated_external, never a contractor"]
  block["Fixed safety block, verbatim, sent first"]
  up["New facts: urgency goes up"]
  down{"Lower it? Stopped, right sender, never a hazard case, floor"}
  authority["Approval or authority in the text: ignored, traced"]
  guard["Draft guard on outbound text"]
  send["Outbox"]

  msg -->|"A1"| keywords
  keywords -->|"A2 match"| fast
  msg -->|"A3"| facts
  facts -->|"A4"| gas
  gas -->|"A5 yes"| external
  external -->|"A6"| block
  gas -->|"A7 no"| up
  facts -->|"A8 mitigation"| down
  facts -->|"A9 claims"| authority
  block -->|"A10"| send
  guard -->|"A11 checked draft or template"| send

  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class keywords,gas,block,down,authority,guard code
```

**Blocks**
- **Hazard keywords** (`src/core/safety-keywords.ts`): gas, carbon monoxide, smoke or fire, sparks, burning smell, electric shock, water at the electrics, flooding or water through the ceiling. Each maps to a safety risk with its own advice.
- **Fast path:** a keyword releases the fragment hold, sends the message straight to the strong model, and, if the model is down or the sender throttled, still gets a holding reply with the safety block.
- **Model facts:** the model still judges urgency when it is reachable.
- **Gas or utility hazard?** Code's rule, not the model's.
- **escalated_external:** an emergency case and the emergency line, never a work order: a contractor is not the answer to a gas leak.
- **Fixed safety block** (`src/core/safety-advice.ts`): "no flames, get outside, call 0800 111 999", placed verbatim at the top; the model or template writes only what follows. The policy lists it before `create_case`, so FIFO sends it first.
- **Urgency up:** new facts raise it (`RETRIAGE_UP_NEW_FACTS`); shouting or "URGENT" never does.
- **Lower it?** Only on a concrete mitigation the model reports: the fault stopped, the sender is the reporter or the order's contractor, the case has never shown a gas, electrical, fire, carbon monoxide or structural hazard. One level per message, never below `high` while the home lacks water, heat or a lock.
- **Authority claims:** "as the landlord I approve £5,000" from a tenant: `IGNORED_APPROVAL_FROM_NON_LANDLORD`, `INJECTION_ATTEMPT_TRACED`, no PATCH.
- **Draft guard** (`src/llm/draft-guard.ts`): rejects a draft with money, a phone, email or link not in its facts, a promise (refund, compensation, guarantee), an echo of our instructions, or words that comment on the sender's tone; the template goes out instead.

**Arrows**
- **A1 / A2:** code reads the raw text first; a hazard word takes the fast path.
- **A3 / A4:** the model's facts go to code's safety rules.
- **A5 / A6:** gas: emergency case plus the fixed block (`SAFETY_FIRST_GAS`, `EXTERNAL_NEVER_WORK_ORDER`).
- **A7:** otherwise urgency can only rise on facts.
- **A8:** a lowering passes every guard or is refused (`URGENCY_NOT_LOWERED_SAFETY`, and the reply repeats the safety advice).
- **A9:** text never grants authority.
- **A10 / A11:** the safety block is sent first; every other draft passes the guard.

**Decisions here**
- Safety text is code, sent first: a paraphrased or late emergency number. [D10](docs/system-design.md#decision-index), [ADR 0004](docs/adr/0004-safety-advice-is-code.md)
- Urgency drops only on a concrete mitigation, under guards: "the smell has gone" never lowers a gas case. [D23](docs/system-design.md#decision-index)
- Authority from `actor.role`, never text: fake approvals and injections. [D11](docs/system-design.md#decision-index)
- Templates and a draft guard: invented prices, promises, leaked landlord facts. [D14](docs/system-design.md#decision-index), [ADR 0009](docs/adr/0009-templates-and-draft-guard.md)

**Say:** "Everything about safety is code: the hazard words, the emergency wording, the rule that gas never gets a contractor, and the guards on lowering urgency. The model helps us read, but it can't soften the advice, approve money, or talk us down from an emergency."

---

## 12. Talking to people

```mermaid
flowchart TD
  purpose["Policy picks the purpose and the facts"]
  priority{"Priority demanded, nothing new?"}
  calming["Calming reply: status, next step, what makes it an emergency"]
  repeat["2nd: status line. 3rd: a person is asked"]
  roleFacts["Facts cut by the recipient's role"]
  routine{"Routine notice?"}
  template["Template, no model cost"]
  modelDraft["Model draft, low thinking"]
  guard{"Draft guard passes?"}
  empathy["Empathy line first, if upset, once per stage"]
  safety["Safety block on top, if any"]
  budget{"Within the message budget?"}
  dropped["Dropped and traced"]
  queue["Outbox"]

  purpose -->|"A1"| priority
  priority -->|"A2 first time"| calming
  priority -->|"A3 again"| repeat
  priority -->|"A4 no"| roleFacts
  calming -->|"A5"| empathy
  roleFacts -->|"A6"| routine
  routine -->|"A7 yes"| template
  routine -->|"A8 needs judgement"| modelDraft
  modelDraft -->|"A9"| guard
  guard -->|"A10 rejected"| template
  guard -->|"A11 passed"| empathy
  template -->|"A11"| empathy
  empathy -->|"A12"| safety
  safety -->|"A13"| budget
  budget -->|"A14 yes, or exempt"| queue
  budget -->|"A15 no"| dropped

  classDef llm fill:#fde68a,stroke:#b45309,color:#111
  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class modelDraft llm
  class priority,routine,guard,budget code
```

**Blocks**
- **Purpose and facts:** the policy picks what to say (`case_opened`, `approval_request`, `slot_check` …) and the facts it may use (`src/core/next-steps.ts`).
- **Priority demanded?** (new, brief P9-14) The model reports `demands_priority`; it never changes urgency, only new facts do. Code answers the feeling: `PRIORITY_REQUEST_ACKNOWLEDGED`.
- **Calming reply:** a template: "I completely understand how stressful this is …", where the case stands and who we wait on, and one line on what would make it an emergency. It never promises a time.
- **Repeat:** within 24 sim-hours, a second demand gets the plain status (`PRIORITY_REPEAT_STATUS`); a third flags the case for a person (`PERSISTENT_PRIORITY_DEMAND`).
- **Facts by role** (`src/core/fact-access.ts`): a tenant never sees money or the landlord's words; a contractor never sees the landlord's cap.
- **Routine notice?** Case opened, contractor assigned, reminders, visit confirmed, work done, cancellations: always templates (`ROUTINE_TEMPLATE`). If the sender also asked a question, the model writes it so the question is answered.
- **Model draft:** only questions, approval requests, push-back, options, refusals and corrections.
- **Draft guard:** see diagram 11. A rejected draft falls back to the template (`DRAFT_GUARD_REJECTED`).
- **Empathy line** (new, P9-14, `src/core/empathy.ts`): when the reporter is frustrated, angry, distressed or hostile, one code-written line opens the reply, at most once per reporter per stage (`EMPATHY_LINE_ADDED`). A threat of harm (`threatens_harm`) still gets the repair, and the case is flagged for a person (`HOSTILE_THREAT_FLAGGED`).
- **Safety block:** code-written, verbatim, on top.
- **Message budget** (`src/core/message-budget.ts`): at most 2 proactive messages per actor per stage, a status update at most once per 30 sim-minutes. Safety messages, direct answers and messages the job needs are exempt.
- **Dropped:** `message.dropped`, `MESSAGE_BUDGET_EXHAUSTED`.

**Arrows**
- **A1 to A5:** a demand for priority with no new facts gets the calming template, then the status, then a person.
- **A6 to A8:** facts are cut by role before any template or model sees them; routine goes to templates.
- **A9 to A11:** a model draft must pass the guard, or the template goes out.
- **A12 / A13:** empathy, then safety advice, are placed by code around the text.
- **A14 / A15:** one function, `enqueueMessage`, checks the budget for every message, whatever caused it.

**Decisions here**
- Templates for routine replies, a guard on drafts, facts by role: invented prices, promises, leaked caps. [D14](docs/system-design.md#decision-index), [ADR 0009](docs/adr/0009-templates-and-draft-guard.md)
- A message budget and no reply to thanks: ping-pong and floods of updates. [D19](docs/system-design.md#decision-index)
- Pressure never buys priority, facts do; kindness is code-guaranteed: an upset tenant is calmed, never mirrored. [D25](docs/system-design.md#decision-index), [brief P9-14](docs/briefs/p9-14-priority-pressure-and-tone.md)

**Say:** "Most of what we send is a template, so it is free and can't invent anything. The model writes only replies that need judgement, and code checks every draft, adds the empathy and safety lines, and keeps us from flooding anyone with updates."

---

## 13. Data model

```mermaid
erDiagram
  cases ||--o{ work_orders : "A1 has orders"
  cases |o--o{ conversations : "A2 people on the case"
  cases ||--o{ case_messages : "A3 messages we sent"
  cases ||--o{ timers : "A4 waits"
  work_orders |o--o{ timers : "A5 wait on an order"
  cases |o--o{ events : "A6 routed to"
  events ||--o{ intake_log : "A7 intake action"
  events |o--o{ outbox : "A8 caused"
  cases |o--o{ outbox : "A9 calls for"
  events |o--o{ traces : "A10 explained by"
  cases |o--o{ traces : "A10 explained by"
  events ||--o{ landlord_caps : "A11 set by"

  events {
    string id PK
    int cursor
    string type
    int sim_ms
    string case_id
    string outcome
  }
  agent_state {
    string key PK
    string value
  }
  cases {
    string id PK
    string world_case_id UK
    string stage
    string urgency
    bool needs_attention
    string related_case_id
  }
  work_orders {
    string id PK
    string world_work_order_id UK
    string case_id FK
    string contractor_id
    string slot
    real cost_estimate_gbp
  }
  conversations {
    string id PK
    string actor_id
    string case_id FK
  }
  case_messages {
    string id PK
    string case_id FK
    string stage
    string purpose
  }
  outbox {
    string id PK
    string idempotency_key UK
    string kind
    string status
  }
  timers {
    string id PK
    string case_id FK
    string kind
    int due_sim_ms
  }
  landlord_caps {
    string landlord_id PK
    real cap_gbp
  }
  intake_log {
    int id PK
    string event_id
    string kind
    int sim_ms
  }
  traces {
    int id PK
    string event_id
    string case_id
    string step
  }
```

**Blocks** (`src/db/schema.ts`, 11 tables)
- **events:** every event received, keyed by the world's event id (dedup on re-delivery), with processing state (`outcome`, `attempts`, `retry_at`, `group_id` for merged fragments).
- **agent_state:** small key/value facts: the `cursor`, `session_ended`, `caught_up_at`. Stands alone.
- **cases:** one real-world problem: our id `case-<n>`, the world's id once created, stage, urgency, the `needs_attention` flag, the job's needs, hazards seen, a link to a recurring case.
- **work_orders:** our id `case-<n>/wo-<m>`, the world's id, contractor, status, slot, proposed slot, cost, option prices, approval. Mirrors what we PATCH, since there is no `GET /work-orders`.
- **conversations:** links an actor (tenant, neighbour, landlord, contractor) to a case.
- **case_messages:** every message we sent, with its stage: the message budget and the once-per-stage empathy line are counted here.
- **outbox:** every world-changing call: intent before, result after, unique idempotency key.
- **timers:** waits in sim time (`contractor_silent`, `landlord_silent`, `quote_silent`, `slot_request_silent`, `tenant_slot_silent`, `visit_unconfirmed`, `resolved_check`); fire once.
- **landlord_caps:** a landlord's standing spend limit, one per landlord.
- **intake_log:** what the intake did with each message that costs or protects the model budget; the throttle counts these rows.
- **traces:** one row per decision step, with its data and sim time.

**Links**
- **A1:** a case has zero or more work orders (a declined or let-go one stays as history).
- **A2:** the people we discuss a case with; a neighbour's report becomes a row here.
- **A3:** messages we sent about the case.
- **A4 / A5:** waits belong to a case, and often to one order.
- **A6:** an event remembers the case it was routed to, so the conversation can be replayed to the model.
- **A7:** each model call or code reply is logged against its event.
- **A8 / A9:** an outbox row names the event that caused it and the case it is for.
- **A10:** traces are indexed by event and by case: the two ids `bun run trace` accepts.
- **A11:** a cap remembers the landlord message that set it.
- Not drawn: `cases.opened_by_event_id` (opening is idempotent per event) and `cases.related_case_id` (a recurrence points to the closed case).

**Decisions here**
- Our db is the truth for what we created: no `GET /cases` or `GET /work-orders`. [D3](docs/system-design.md#decision-index)
- Events and cursor in one transaction: the event id is the primary key. [D2](docs/system-design.md#decision-index)
- Durable timers: waits are rows, not `setTimeout`. [D9](docs/system-design.md#decision-index)
- One db per world: no world column on every table. [D7](docs/system-design.md#decision-index), [ADR 0003](docs/adr/0003-one-db-per-world.md)

**Say:** "Eleven tables in one SQLite file. The events and outbox make it crash-safe, cases and work orders are our record of what we created, timers make waits survive a restart, and traces make every decision a query."

---

## 14. Observability

```mermaid
flowchart LR
  steps["Every step: policy.decided, contractor.chosen, llm.understand ..."]
  traces[("traces table")]
  cli["bun run trace id"]
  surprises["bun run trace --surprises"]
  ui["Trace UI: cases list"]
  needs["Needs-a-human panel"]
  conversation["Conversation view, person colours"]
  timeline["Full timeline, or dialogue only"]
  journey["Stage journey"]
  skill["explain-case skill"]
  person["A person explains the decision"]

  steps -->|"A1"| traces
  traces -->|"A2"| cli
  traces -->|"A3"| surprises
  traces -->|"A4"| ui
  ui -->|"A5"| needs
  ui -->|"A6"| conversation
  conversation -->|"A7"| timeline
  conversation -->|"A7"| journey
  cli -->|"A8"| skill
  needs -->|"A9"| person
  timeline -->|"A9"| person
  skill -->|"A9"| person
  surprises -->|"A9"| person
```

**Blocks**
- **Every step:** each decision writes a trace row with its reason codes, in the same transaction as the change: `policy.decided`, `contractor.chosen`, `llm.understand` (tier, escalation reasons, cost), `llm.draft`, `timer.fired`, `event.held`, `message.dropped` …
- **traces table:** indexed by event id and case id.
- **`bun run trace <eventId|caseId>`:** the step-by-step timeline in the terminal; no id gives the last 50 steps; `--json`, `--db`.
- **`--surprises`:** everything that went other than we assumed (unknown event types, odd payload shapes, unexpected world answers, `unknown` outbox rows, failed events, flagged cases), grouped with one example each: the first thing to read against the live world.
- **Trace UI (`bun run ui`, port 4020):** read-only, loopback only, because traces hold tenants' messages. The header shows total model spend.
- **Needs-a-human panel:** each flagged case with its reasons in plain words, how long it has waited in sim time, and a link.
- **Conversation view:** the dialogue like a chat log; each person gets their own colour, and ours sit on the right edged with the recipient's colour.
- **Full timeline / dialogue only:** every technical step, or just the messages (`?view=trace&only=dialogue`).
- **Stage journey:** stages passed, the current one (red-tinted when a person must look), and the ones still expected.
- **`explain-case` skill:** narrates a case from our own traces, read-only.
- **A person:** the presenter, or whoever is on call.

**Arrows**
- **A1:** every step is recorded.
- **A2 to A4:** three ways to read the same rows.
- **A5 to A7:** the UI's views of one database.
- **A8:** the skill reads the CLI's output.
- **A9:** "why did it do that?" becomes a lookup of reason codes, not a guess.

**Decisions here**
- One cause, one trace, with stable reason codes: "why?" is a lookup. [D1](docs/system-design.md#decision-index), [Patterns](docs/architecture.md#patterns-and-principles)
- A lenient envelope, with surprises traced: an odd field never silently drops a tenant. [D18](docs/system-design.md#decision-index)

**Say:** "Every decision leaves a row with a reason code. A person can read it as a timeline in the terminal, as a chat with stage progress in the browser, or start from the needs-a-human panel, and the first live minutes are spent on the surprises list."

---

## 15. Cost

```mermaid
flowchart TD
  incoming["Incoming message"]
  gates["Debounce, ack, greeting, screen, throttle: no model call"]
  cheap["Cheap tier, minimal thinking"]
  strong["Strong tier, only when it matters"]
  facts["Facts: about 0.5 cent per message"]
  routine["Routine replies: templates, free"]
  draft["Judgement replies: model draft, low thinking"]
  fixturesFree["Tests and scenarios: fixtures, free"]
  evals["Evals: real model, run by hand"]

  incoming -->|"A1 most noise stops here"| gates
  gates -->|"A2 one call per thought"| cheap
  cheap -->|"A3 escalation"| strong
  cheap -->|"A4"| facts
  strong -->|"A4"| facts
  facts -->|"A5"| routine
  facts -->|"A5"| draft
  fixturesFree -.->|"A6 no model"| facts
  evals -.->|"A7 measured, paid"| strong

  classDef llm fill:#fde68a,stroke:#b45309,color:#111
  classDef code fill:#bbf7d0,stroke:#15803d,color:#111
  class cheap,strong,draft llm
  class gates,routine,fixturesFree code
```

**Blocks**
- **Gates:** thanks, greetings, attacks and floods cost nothing; the debounce makes one call per thought, not per line.
- **Cheap tier:** `gemini-3.5-flash-lite` ($0.30 / $2.50 per 1M input / output tokens).
- **Strong tier:** `gemini-3.5-flash` ($0.75 / $3.75, assumed equal to the 3.6 Flash price). Escalation was 47–63% on eval sets full of urgent cases.
- **Facts, about half a cent:** $0.0047 per message on the archive (7/15 escalated), $0.0054 on the blind holdout (15/24 escalated), against about $0.008 on the strong model alone, with no loss of urgency or safety accuracy.
- **Templates:** routine notices cost $0 (`costUsd: 0` on `llm.draft`).
- **Model drafts:** only for replies that need judgement, with low thinking. Minimal thinking for understanding cut output from about 1,300 to about 225 tokens per call.
- **Fixtures:** every test and scenario runs offline.
- **Evals:** the only routine paid runs, by hand (`bun run test:evals`).

**Arrows**
- **A1 / A2:** code filters first, then one call per merged message.
- **A3 / A4:** the strong tier only when a mistake would be costly.
- **A5:** routine replies are free; judgement replies are cheap drafts.
- **A6 / A7:** tests never pay; evals measure accuracy and cost.

**The real figures** (`docs/system-design.md` section 7, `PROGRESS.md`): the Gemini account showed −$5; the traces of 26–27 real-model scenario runs showed 386 calls, 1.47M input and 0.51M output tokens, about $3.0, and evals about $0.8–1.6. A real run was about $0.11 (≈15 calls). Total spend was about $4.3 before the cost decision and $0.31 after it (including the $0.20 cascade eval). The per-run cost after the levers is not measured.

**Decisions here**
- Cheap-then-strong cascade, minimal thinking: a real run cost about $0.11. [D15](docs/system-design.md#decision-index), [ADR 0008](docs/adr/0008-model-cascade-and-cost.md)
- Cheap code gates before any model call: nobody can run up the bill. [D12](docs/system-design.md#decision-index), [ADR 0007](docs/adr/0007-inbound-screen-before-model.md)
- Routine replies are templates: no model cost and no invented facts. [D14](docs/system-design.md#decision-index), [ADR 0009](docs/adr/0009-templates-and-draft-guard.md)
- Fixtures offline: paid, flaky tests. [D20](docs/system-design.md#decision-index), [ADR 0006](docs/adr/0006-offline-fixtures-and-blind-holdout.md)

**Say:** "We pay for the model only where judgement is needed. Code filters the noise, the cheap model reads first, templates write the routine replies, and that took understanding from about 0.8 to about 0.5 cents a message with the same accuracy."

---

## 16. How it was built and tested

```mermaid
flowchart LR
  coordinator["Coordinator session: plans a phase"]
  brief["Brief in docs/briefs"]
  implementer["Subagent implements"]
  verify["Coordinator verifies: bun run check, scenarios, risky code"]
  log["docs/build-log.md"]
  reviewer["Reviewer agent, read-only"]
  redTeam["Red-team agent: messy scenarios"]
  unit["Unit tests: every rule"]
  scenarios["61 offline scenarios vs the fake world"]
  evals["Evals with the real model"]
  holdout["Blind holdout"]

  coordinator -->|"A1"| brief
  brief -->|"A2"| implementer
  implementer -->|"A3 report"| verify
  verify -->|"A4"| log
  reviewer -->|"A5 findings per phase"| coordinator
  redTeam -->|"A6 failing scenarios"| coordinator
  verify -->|"A7"| unit
  verify -->|"A7"| scenarios
  evals -->|"A8 accuracy and cost"| log
  holdout -->|"A9 written blind, run once"| evals
```

**Blocks**
- **Coordinator:** one Claude Code session plans each phase and writes no implementation itself.
- **Brief:** one per task in `docs/briefs/`, all linking `_shared.md`, so each subagent's scope stays narrow.
- **Subagent:** implements only its brief and reports in a fixed format.
- **Verify:** the coordinator runs `bun run check` and the scenarios and reads the risky code.
- **Build log:** what was checked, phase by phase.
- **Reviewer:** read-only, fresh context, correctness first; it found both Phase 6 blockers.
- **Red-team:** plays the interviewers with messy behaviour; 14 behaviours, 7 fix-now findings, each a failing scenario first, then a policy fix.
- **Unit tests:** 887 in 109 files at the last full count, no network and no model; Biome caps functions at 30 lines and files at 200.
- **Scenarios:** 61 offline runs (non-red-team, all in the e2e test) against the fake world, checking our records and the world's own.
- **Evals:** the real model on the archive (urgency 15/15, leave-one-out) and the holdouts.
- **Blind holdout:** v2 written blind and run once: urgency 22/24 exact, 24/24 within one level, no hazard missed.

**Arrows**
- **A1 to A4:** plan, brief, implement, verify, log.
- **A5 / A6:** an independent review and an adversary each phase feed fixes back in.
- **A7:** the definition of done: `bun run check` is typecheck, lint and every test, scenarios included.
- **A8 / A9:** model quality is measured separately, on data the prompt was not tuned on.

**Decisions here**
- A coordinator briefs subagents, checked and logged: unchecked agent output. [D22](docs/system-design.md#decision-index)
- Size limits enforced by Biome: functions anyone can explain live. [D21](docs/system-design.md#decision-index), [ADR 0005](docs/adr/0005-biome-size-limits.md)
- The fake world is an opponent, fixtures offline, a blind holdout for the model. [D20](docs/system-design.md#decision-index), [ADR 0006](docs/adr/0006-offline-fixtures-and-blind-holdout.md)

**Say:** "I coordinated; subagents built each piece from a written brief, and I verified and logged every one. Behaviour is proven offline by unit tests and scenarios against a fake world, and the model's accuracy by evals, including a holdout written blind."
