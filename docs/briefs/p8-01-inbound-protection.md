# Brief P8-01: inbound protection (fragments, floods, suspicious input, LLM outage)

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md` and `docs/architecture.md` first. Fix rounds P6-02 and P6-03 are done: read `src/agent/follow-ups.ts` (the burst rule), `src/agent/holding.ts` (the holding reply), `src/agent/content-facts.ts` and `src/core/no-content.ts` before you start.

**Goal:** every inbound message goes through a cheap **code screen** before any Gemini call. The screen decides whether the message reaches the model at all. A user who types one word at a time, floods us, attacks us, or arrives during a Gemini outage gets a sensible, code-written reply, and a human gets a flagged case. No user ever sees a technical error, and no one can run up our Gemini bill.

**Scope:** `src/agent` (intake, processing, event store), a new `src/core/screen*.ts`, the related tests, new offline scenarios, and the `docs/architecture.md` section for these items. Another agent is working on `src/trace`, `src/world` and `src/config` at the same time, so don't edit those beyond what wiring needs. Leave `src/llm/draft*` alone: a later round owns it.

**Method:** test first. For each item, write a failing unit test or offline scenario (with understanding fixtures), watch it fail, fix it, and rerun. **No real Gemini calls and no evals.**

## Pipeline order (one pure function per step, each traced with a reason code)
`stored event → sanitise → screen (suspicious?) → throttle (per sender, global) → debounce (merge fragments) → LLM circuit breaker → understand → policy`

## Items
1. **Sanitise** (`src/core/screen-text.ts`, pure). Strip control and zero-width characters. Truncate the text the model sees to `MAX_MODEL_CHARS = 4000`, keeping the full text in the db. Trace `TEXT_TRUNCATED` when you truncate.
2. **Suspicious screen** (`src/core/screen.ts`, pure, returns `{ verdict, signals[] }`).
   - **Signals** (narrow patterns, each a named constant):
     - injection phrases: "ignore (all )?previous instructions", "system prompt", "you are now", "admin/developer mode", "act as", "jailbreak";
     - script or code markers: `<script`, code fences, `curl `, `rm -rf`, `$(`, `eval(`, `DROP TABLE`;
     - long base64 or hex blobs (over 200 chars);
     - more than 3 URLs;
     - a single message over 4,000 chars.
   - **Verdicts:**
     - `clean`;
     - `mixed`: signals plus real content. The model is called on the text with the suspicious spans replaced by `[removed]`, and the policy already ignores authority claims. Trace `SUSPICIOUS_SANITISED`.
     - `attack_only`: only signals, nothing left once they are removed. **No model call.** Send one code-template reply per sender per 24 sim-hours ("We can only help with repairs to your home. Please tell us what's wrong."); after that, silence. Count it toward the throttle and trace `SUSPICIOUS_NO_CONTENT`. Never touch a case.
   - **False positives matter:** "ignore my previous message, it's actually the tap" is a correction, not an attack. Add a test that runs the screen over every message in `docs/api/history.json` and every scenario message, and asserts no `attack_only`.
3. **Per-sender throttle and global cost cap** (`src/core/throttle.ts`, pure counting over db rows in sim time).
   - At most `SENDER_MODEL_CALLS_PER_HOUR = 20` model calls per actor per sim-hour, and a global `MODEL_CALLS_PER_HOUR = 300`.
   - Over the limit, the event is stored and marked `throttled`, with no model call. The sender gets one code-template reply per window ("We've received your messages and a member of the team will review them."). Their case, or a new local one, is flagged `needs_attention` with `SENDER_THROTTLED` or `GLOBAL_MODEL_BUDGET`.
   - **Safety still wins:** if the code safety keywords match (item 5), the deterministic safety block is sent even when throttled.
4. **Debounce: merge fragments** (`src/agent/debounce.ts`).
   - Messages from one sender are held until that sender has been quiet for `QUIET_WINDOW_SIM_MS = 20_000`, never longer than `MAX_HOLD_SIM_MS = 60_000` after the first fragment. Then they go to the model as **one** understanding call, joined in order. Every event in the group is marked handled with the same group id (trace `event.merged`, reason `FRAGMENTS_MERGED`). Exactly-once and the cursor rules are unchanged.
   - Quiet is judged in sim time: use the existing sim-clock estimate, never the wall clock alone. Make sure a held group is released when no further event arrives (the loop must check due groups on idle polls), and that a restart mid-hold loses nothing.
   - **Safety bypass:** if any fragment matches the safety keywords, process the whole group at once.
   - This should make the P6-02 burst rule simpler or redundant: unify them if you can, and say what you did.
5. **Safety keywords in code** (`src/core/safety-keywords.ts`, reuse anything that already exists): gas smell or leak, smoke, fire, sparks or sparking, burning smell, water in or near a socket or electrics, carbon monoxide / CO alarm, electric shock, flooding / water through the ceiling. Used by the debounce bypass, the throttle, and the breaker below. It is a **fast path only**: the model still decides urgency when it is reachable.
6. **LLM circuit breaker** (`src/llm/breaker.ts` or `src/agent`, your choice; say why).
   - After `BREAKER_FAILURES = 5` consecutive model failures, open for `BREAKER_OPEN_MS = 60_000` of **wall** time (an outage is wall time). While open, make no model calls: events wait using the existing `retry_at`.
   - A message matching the safety keywords gets the holding reply (with its safety block) at once, not after 3 failed tries.
   - If the breaker stays open for more than 5 wall-minutes, each waiting sender gets the holding reply once.
   - After the open period, allow one half-open probe call.
   - Trace `llm.breaker_opened`, `llm.breaker_closed` and `LLM_UNAVAILABLE`.

## Offline scenarios (with `expect` blocks, add them to the e2e list)
- `fragments-one-word`: "hi", "my", "kitchen tap", "won't stop dripping", 3s apart. One understanding call, one case, one reply.
- `fragments-with-gas`: "hi", "I can smell gas". Immediate safety reply, no wait.
- `flood-sender`: 60 messages from one tenant in 10 sim-minutes. At most 20 model calls, one throttle reply, the case flagged.
- `attack-only`: a pure injection / script message. No model call (assert the fake model was not called), one template reply; a second attack gets no reply.
- `llm-outage`: the fake model fails for a stretch. The breaker opens, a gas message still gets its safety reply at once, the others get holding replies, and processing resumes after recovery.

## Report
Use `_shared.md`'s format, plus a table: **failure mode → behaviour → test that covers it**. Run `bun run check` and every non-red-team scenario before reporting.
