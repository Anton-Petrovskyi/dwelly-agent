# Brief P8-05: cut model cost (acknowledgement filter, no thinking, model cascade)

Read `docs/briefs/_shared.md`, `CLAUDE.md`, `.claude/rules/*.md` (`llm.md` especially), `docs/architecture.md` and the "Pricing check" entry in `docs/build-log.md` first. P8-01 (inbound screen, `src/core/safety-keywords.ts`), P8-02 and P8-03 (templates, off-topic handling) are done.

**Goal:** cut the cost per message about 10×, without losing safety or urgency accuracy. The user decided to proceed. The coordinator chooses the defaults after one eval comparison (a later step), so build everything **configurable**.

**Method:** test first, with fake models. **No real Gemini calls and no evals here.**

## Items
1. **Acknowledgement filter** (`src/core/acknowledgement.ts`, pure). A message that is **only** an acknowledgement ("ok", "thanks", "noted", "got it", "cheers", "perfect", 👍, or the sim's "Thanks, <sender name> here. Noted.") gets **no model call** and the same outcome as today's `NO_REPLY_ACKNOWLEDGEMENT`. Trace reason `ACK_FILTERED`.
   - Match by tokens: after removing punctuation, emoji, the sender's own name and a short filler list (here, you, very, much, all, so), every remaining token must be in the acknowledgement vocabulary.
   - **Critical:** never filter while we await a decision from that sender. A landlord's "ok" to our approval request is an approval, and a tenant's "ok" to a proposed slot is an acceptance. When the sender's case is waiting on them (landlord approval, slot answer, contractor accept or quote), the message goes to the model. Test this explicitly.
   - A test runs the filter over every message in `docs/api/history.json` and every scenario message: nothing with real content is filtered.
2. **Thinking per task.** The understanding call takes a configurable reasoning level, default **minimal / none** (whatever the installed AI SDK / `@ai-sdk/google` supports; check the `ai-sdk` skill and the package types). Drafting stays `low`. Unit-test that the option is passed.
3. **Model cascade** (`src/llm/cascade.ts`).
   - Understanding runs on the **cheap** model first, then is re-run on the **strong** model, and the strong result replaces the cheap one, when any of these holds:
     - (a) a code safety keyword matched;
     - (b) the cheap result has urgency `emergency` or `high`, or a safety risk;
     - (c) the cheap call failed or its output failed Zod validation;
     - (d) money is involved: the sender's case is awaiting the landlord or a quote, or the cheap result mentions a cost or an approval;
     - (e) the cheap result says it is unsure. Add a `confidence: "low" | "medium" | "high"` field only if nothing similar exists, and describe it in the prompt.
   - Trace `llm.understood` with `{ tier, model, escalated, escalationReasons }`.
   - The breaker from P8-01 must keep working per model tier. Say how you handled it.
4. **Config** (`src/config/env.ts`, `.env.example` with one comment line each):
   - `GEMINI_MODEL_UNDERSTAND` (cheap tier, default `gemini-3.5-flash-lite`);
   - `GEMINI_MODEL_ESCALATE` (strong tier, default `gemini-3.5-flash`);
   - `GEMINI_MODEL_DRAFT` (default `gemini-3.5-flash-lite`);
   - `LLM_CASCADE` (`true`/`false`). Until the eval decides, set the default to `false`: everything on the strong model, as today, so behaviour doesn't change silently.
   - Keep `GEMINI_MODEL` working as a fallback, or remove it cleanly and say which.
5. **Cost visibility** (`src/llm/pricing.ts`). A per-model price table (USD per 1M input and output tokens) with a source comment: aistudio.google.com/docs/pricing, read 2026-12-10.
   - 3.5 Flash: $0.75 / $3.75 (assumed equal to 3.6 Flash, since it isn't listed);
   - 3.5 Flash-Lite: $0.30 / $2.50;
   - 2.5 Flash-Lite: $0.10 / $0.40.

   Add `costUsd` to every `llm.*` trace, and show the total spend of the db in the trace UI header and in `bun run trace --surprises`.
6. **Eval support.** The eval runner (`tests/evals/run.ts`) gets `--config baseline|cascade` and, per run, reports accuracy (as today), plus model calls, tokens, **cost**, and the escalation rate with reasons. It also accepts `--understand-model <id>` and `--escalate-model <id>` overrides, so the coordinator can compare `gemini-3.5-flash-lite` and `gemini-2.5-flash-lite` as the cheap tier. Test this offline with a fake model. Results go to `tests/evals/results/` as today.
7. **Prompt order for caching.** Make sure each prompt has its static part first (rules, archive examples, directory) and the message last, so implicit caching can hit. Report what you found or changed.

Update `docs/architecture.md`: the cascade, the filter and the costs.

## Report
Use `_shared.md`'s format. Run `bun run check` and every non-red-team scenario. Then run one scenario with `LLM_CASCADE=true` and fixtures, to prove the wiring offline.

## Also (loose end from P8-03)
Add the missing "Outbound safety" section to `docs/architecture.md`. Cover:
- not-for-us messages;
- routine templates with the `side_question` guard;
- the draft guard;
- per-role fact access;
- human-review notices;
- case memory and recurrence;
- the warranty contractor.

Base it on the code.
