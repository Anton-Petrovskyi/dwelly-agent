// Answers a message that isn't for us (src/core/not-for-us.ts): no case is opened and the
// sender's open case is not touched, not even linked to the message, so it can't creep into
// that case's history. The one fixed reply per sender per 24 sim-hours is counted in the
// intake log, like the screen's reply to an attack.

import { answerNotForUs, type NotForUsKind } from "../core/not-for-us";
import { repliedWithin } from "../core/throttle";
import type { StoredEvent } from "./event-store";
import type { HandlerContext, HandlerResult } from "./handlers";
import { replyText } from "./holding";
import { LONGEST_WINDOW_SIM_MS, logIntake, recentIntake } from "./intake-log";
import { messageKey } from "./send-message";

const REPLY_KIND = "not_for_us_reply";

type NotForUs = { kind: NotForUsKind; injection: boolean };

export function replyNotForUs(
  ctx: HandlerContext,
  event: StoredEvent,
  { kind, injection }: NotForUs,
): HandlerResult {
  const { actorId, simMs } = event;
  const window = { actorId, simMs, windowMs: LONGEST_WINDOW_SIM_MS, kind: REPLY_KIND } as const;
  const repliedRecently = repliedWithin(recentIntake(ctx.db, simMs), window);
  const decided = answerNotForUs(kind, { repliedRecently, injection });
  const reply = actorId === null ? undefined : decided.reply;
  ctx.db.transaction((tx) => {
    if (actorId === null || reply === undefined) {
      return;
    }
    const body = { subject: "Your message", body: replyText(event, [reply]) };
    ctx.enqueue(messageKey("sender", REPLY_KIND), {
      kind: "send_message",
      request: { actorId, body },
    });
    logIntake(tx, { eventId: event.id, actorId, simMs, kind: REPLY_KIND }, ctx.now());
  });
  const actions = reply === undefined ? [] : [`message:sender:${REPLY_KIND}`];
  ctx.trace("policy.decided", { caseId: null, kind, reasons: decided.reasons, actions });
  return { outcome: "handled" };
}
