// What happens to a message the model can't be asked about: the sender is over the model
// budget, or the model is down. Either way a person is asked to look (the sender's case, or a
// local one, is flagged), and the sender hears from us in code-written text, at most once per
// window, so a flood can't turn into a flood of replies. A hazard code spotted always gets its
// safety block, at once: safety never waits for the model.

import { repliedWithin, THROTTLE_WINDOW_SIM_MS, type ThrottleReason } from "../core/throttle";
import type { Permit } from "../llm/breaker";
import type { SafetyRisk } from "../llm/understanding";
import { type CaseRow, currentCaseOf } from "./case-store";
import type { StoredEvent } from "./event-store";
import type { HandlerContext, HandlerResult } from "./handlers";
import {
  type HoldReply,
  hadHoldingReplySince,
  holdingReply,
  holdMessage,
  safetyBlockFor,
} from "./holding";
import { logIntake, recentIntake } from "./intake-log";

/** While the model stays down this long (wall time), each waiting sender is told once. */
export const TELL_WAITING_AFTER_MS = 5 * 60_000;
/** A sender who had a holding reply this recently (wall time) is not sent another. */
const HOLDING_REPLY_GAP_MS = 30 * 60_000;
const THROTTLE_PROMISE = "We've received your messages and a member of the team will review them.";
const SAFETY_FAST_PATH = "SAFETY_KEYWORD_FAST_PATH";
const LLM_UNAVAILABLE = "LLM_UNAVAILABLE";

type Throttled = { event: StoredEvent; reason: ThrottleReason; risk: SafetyRisk | undefined };

/** Over budget: flagged for a person, one plain reply per window (with safety advice if due). */
export function holdThrottled(ctx: HandlerContext, throttled: Throttled): HandlerResult {
  const { event, reason, risk } = throttled;
  const kind = risk === undefined ? "throttle_reply" : "safety_reply";
  const window = { actorId: event.actorId, simMs: event.simMs, windowMs: THROTTLE_WINDOW_SIM_MS };
  const told = repliedWithin(recentIntake(ctx.db, event.simMs), { ...window, kind });
  const reply = told || event.actorId === null ? undefined : throttleReply(kind, risk);
  const reasons = risk === undefined ? [reason] : [reason, SAFETY_FAST_PATH];
  holdMessage(ctx, {
    event,
    caseRow: caseOf(ctx, event),
    reasons,
    reply,
    title: "Held for review",
  });
  if (reply !== undefined) {
    logIntake(
      ctx.db,
      { eventId: event.id, actorId: event.actorId, simMs: event.simMs, kind },
      ctx.now(),
    );
  }
  return { outcome: "throttled" };
}

type Down = {
  event: StoredEvent;
  permit: Extract<Permit, { allowed: false }>;
  risk: SafetyRisk | undefined;
};

/**
 * The breaker is open: a hazard gets the holding reply at once; after TELL_WAITING_AFTER_MS of
 * outage a sender not yet told gets it too; anything else waits for the next probe.
 */
export function whileModelDown(ctx: HandlerContext, down: Down): HandlerResult {
  const { event, permit, risk } = down;
  if (risk !== undefined) {
    return holdForPerson(ctx, event, { risk, reasons: [LLM_UNAVAILABLE, SAFETY_FAST_PATH] });
  }
  if (permit.outageMs >= TELL_WAITING_AFTER_MS && notToldSince(ctx, event, permit.outageMs)) {
    return holdForPerson(ctx, event, { risk, reasons: [LLM_UNAVAILABLE] });
  }
  ctx.trace("llm.unavailable", { retryAtMs: permit.retryAtMs, reasons: [LLM_UNAVAILABLE] });
  return { outcome: "wait", untilMs: permit.retryAtMs };
}

type ForPerson = {
  risk: SafetyRisk | undefined;
  reasons: string[];
  /** The case the sender is plainly about; their current case when left out. */
  caseRow?: CaseRow;
};

/**
 * The model can't read it: the case is flagged for a person and the sender gets the holding
 * reply, unless they had one within HOLDING_REPLY_GAP_MS and name no hazard (their "thanks"
 * to it must not earn another one, or an outage turns into ping-pong).
 */
export function holdForPerson(ctx: HandlerContext, event: StoredEvent, held: ForPerson) {
  const { risk, reasons } = held;
  const toldLately = !notToldSince(ctx, event, HOLDING_REPLY_GAP_MS);
  const reply = risk === undefined && toldLately ? undefined : holdingReply(risk);
  const caseRow = held.caseRow ?? caseOf(ctx, event);
  holdMessage(ctx, { event, caseRow, reasons, reply, title: "Message not understood" });
  return { outcome: "needs_attention" } as const;
}

/** True when the sender has had no holding reply in the last `withinMs` of wall time. */
function notToldSince(ctx: HandlerContext, event: StoredEvent, withinMs: number): boolean {
  if (event.actorId === null) {
    return false;
  }
  return !hadHoldingReplySince(ctx.db, event.actorId, ctx.now() - withinMs);
}

function throttleReply(purpose: string, risk: SafetyRisk | undefined): HoldReply {
  const lines = risk === undefined ? [THROTTLE_PROMISE] : [safetyBlockFor(risk), THROTTLE_PROMISE];
  return { purpose, lines };
}

function caseOf(ctx: HandlerContext, event: StoredEvent) {
  return event.actorId === null ? undefined : currentCaseOf(ctx.db, event.actorId);
}
