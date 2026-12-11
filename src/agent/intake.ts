// The gates a message passes before the model is asked to read it, cheapest first: the code
// screen (an attack with nothing else in it never reaches the model), the throttle (no sender
// can run up the model bill) and the circuit breaker (no calls while the model is down). Each
// gate that stops a message answers the sender in plain code-written text and traces a reason
// code. After a call, it is charged to the sender and its result told to the breaker.

import { safetyKeywordRisk } from "../core/safety-keywords";
import { type ModelView, modelView } from "../core/screen";
import { repliedWithin, throttleReason } from "../core/throttle";
import type { Breaker } from "../llm/breaker";
import { messageText, readableText } from "./conversation";
import type { StoredEvent } from "./event-store";
import type { HandlerContext, HandlerResult } from "./handlers";
import { replyText } from "./holding";
import { holdThrottled, whileModelDown } from "./intake-holds";
import { LONGEST_WINDOW_SIM_MS, logIntake, recentIntake } from "./intake-log";
import { messageKey } from "./send-message";

const SCREEN_REPLY_PURPOSE = "screen_reply";
const SCREEN_REPLY = "We can only help with repairs to your home. Please tell us what's wrong.";

type Gated = { event: StoredEvent; ctx: HandlerContext; breaker: Breaker };

/** A result when the message stops at a gate; undefined when it may go to the model. */
export function beforeModel({ event, ctx, breaker }: Gated): HandlerResult | undefined {
  // The verdict reads the body: a subject is mostly our own echoed back ("Re: Your message").
  const view = modelView(messageText(event.payload).body);
  ctx.trace("intake.screened", {
    verdict: view.verdict,
    signals: view.signals,
    truncated: view.truncated,
    reasons: screenReasons(view),
  });
  if (view.verdict === "attack_only") {
    return answerAttack(ctx, event);
  }
  const risk = safetyKeywordRisk(readableText(event.payload));
  const reason = throttleReason(recentIntake(ctx.db, event.simMs), event);
  if (reason !== undefined) {
    return holdThrottled(ctx, { event, reason, risk });
  }
  const permit = breaker.permit();
  return permit.allowed ? undefined : whileModelDown(ctx, { event, permit, risk });
}

/** Charges the call to its sender and tells the breaker how it went. */
export function afterModelCall({ event, ctx, breaker }: Gated, ok: boolean): void {
  const entry = { eventId: event.id, actorId: event.actorId, simMs: event.simMs };
  logIntake(ctx.db, { ...entry, kind: "model_call" }, ctx.now());
  const change = breaker.record(ok);
  if (change !== undefined) {
    const reason = change === "opened" ? "LLM_BREAKER_OPENED" : "LLM_BREAKER_CLOSED";
    ctx.trace(`llm.breaker_${change}`, { reasons: [reason] });
  }
}

function screenReasons(view: ModelView): string[] {
  const byVerdict = {
    clean: "SCREEN_CLEAN",
    mixed: "SUSPICIOUS_SANITISED",
    attack_only: "SUSPICIOUS_NO_CONTENT",
  } as const;
  const reasons: string[] = [byVerdict[view.verdict]];
  return view.truncated ? [...reasons, "TEXT_TRUNCATED"] : reasons;
}

/**
 * No model call and no case: one plain reply per sender per 24 sim-hours, then silence. It
 * counts toward the sender's throttle like a call would.
 */
function answerAttack(ctx: HandlerContext, event: StoredEvent): HandlerResult {
  const { actorId, simMs } = event;
  const log = recentIntake(ctx.db, simMs);
  const window = { actorId, simMs, windowMs: LONGEST_WINDOW_SIM_MS };
  const replied = repliedWithin(log, { ...window, kind: "screen_reply" });
  ctx.db.transaction((tx) => {
    const entry = { eventId: event.id, actorId, simMs };
    logIntake(tx, { ...entry, kind: "screened_out" }, ctx.now());
    if (actorId === null || replied) {
      return;
    }
    const body = { subject: "Your message", body: replyText(event, [SCREEN_REPLY]) };
    const request = { actorId, body };
    ctx.enqueue(messageKey("sender", SCREEN_REPLY_PURPOSE), { kind: "send_message", request });
    logIntake(tx, { ...entry, kind: "screen_reply" }, ctx.now());
  });
  ctx.trace("intake.attack_screened", { replied: !replied && actorId !== null });
  return { outcome: "handled" };
}
