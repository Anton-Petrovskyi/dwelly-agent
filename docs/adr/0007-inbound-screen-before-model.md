# 0007. Inbound messages are screened by code before any model call

Status: accepted.

## Context
Every message that reaches the model costs money and time, and the text is written by strangers. A sender can flood us, send one word per message, paste an injection or a script, or arrive while the model is down. A technical error must never reach a tenant, and a gas smell must never wait.

## Decision
Cheap, pure code checks run first, in this order: merge fragments (`debounce`), skip a plain thanks (`acknowledgement`), sanitise, screen, throttle, circuit breaker. Then the model reads the message. Each stop is a code-written reply with a traced reason code (`FRAGMENTS_MERGED`, `ACK_FILTERED`, `SUSPICIOUS_NO_CONTENT`, `SENDER_THROTTLED`, `LLM_UNAVAILABLE`). The limits are named constants: 20 sim-s quiet window (60 at most), 4,000 characters for the model, 20 calls per sender per sim-hour and 300 in total, a breaker that opens after 5 failures for 60 s. A safety keyword skips the waiting and always gets its safety block. The screen's patterns are narrow; the policy already ignores authority claims, so the screen only decides whether the model reads the text.

## Alternatives
- Let the model judge every message, injections included: costs a call per attack and trusts the model with hostile text.
- Broad filters (any link, any capital letters): would block real reports. A test runs the screen over every archive and scenario message.

## Consequences
- A flood or an outage costs little and ends in a bounded number of replies.
- Every non-hazard reply waits at least the 20 sim-second window.
- The patterns can miss a new attack; the policy still never takes money or authority from message text.
- Proof: scenarios `fragments-one-word`, `fragments-with-gas`, `attack-only`, `flood-sender`, `llm-outage`, and the unit tests next to each module.
