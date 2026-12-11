// Queues one drafted message and logs it against its case, the same way whatever caused it (a
// message decision, an accept, a timer): the outbox intent, plus the row the message budget
// counts (who got what, in which stage, and whether anyone asked for it). Every message's key
// is `message:<to>:<purpose>`, so a cause can send each kind of message once. The message
// budget (src/core/message-budget.ts) is enforced here, once, for every cause.

import type { Reason } from "../core/decision";
import { countsTowardBudget, overBudget } from "../core/message-budget";
import type { Stage } from "../core/stages";
import type { Queryable } from "../db/client";
import type { EventIntent } from "../world/outbox-types";
import { proactiveCount, recordSentMessage } from "./case-store";
import { type Cause, traceForCause } from "./cause";
import type { ReadyMessage } from "./outgoing";

const DROPPED_STEP = "message.dropped";
const BUDGET_SPENT: Reason = "MESSAGE_BUDGET_EXHAUSTED";

/** Queues an intent under `<causeKey>:<localKey>`; the caller's cause decides the prefix. */
export type Enqueue = (localKey: string, intent: EventIntent) => unknown;
type SendContext = { db: Queryable; enqueue: Enqueue; now: () => number };

type Sending = {
  message: ReadyMessage;
  caseId: string | undefined;
  /** The stage the case is in once the decision applies. */
  stage: Stage;
  /** The event, timer or raise that caused it: the key's prefix and the sim time. */
  cause: Cause;
};

/** The local key of a message: one per recipient and purpose within a cause. */
export function messageKey(to: string, purpose: string): string {
  return `message:${to}:${purpose}`;
}

/** Queues the message, unless it is an update over the recipient's budget (then traced). */
export function enqueueMessage(ctx: SendContext, sending: Sending): void {
  const { message, caseId, cause } = sending;
  if (caseId !== undefined && isOverBudget(ctx.db, { ...sending, caseId })) {
    traceDropped(ctx, { ...sending, caseId });
    return;
  }
  const localKey = messageKey(message.action.to, message.action.purpose);
  const request = { actorId: message.recipient.actorId, body: message.drafted.message };
  ctx.enqueue(localKey, { kind: "send_message", caseId, request });
  if (caseId === undefined) {
    return;
  }
  const sent = {
    key: `${cause.key}:${localKey}`,
    caseId,
    actorId: message.recipient.actorId,
    stage: sending.stage,
    purpose: message.action.purpose,
    proactive: countsTowardBudget(message.action),
    simMs: cause.simMs,
    empathy: message.action.empathy !== undefined,
  };
  recordSentMessage(ctx.db, sent, ctx.now());
}

type OnCase = Sending & { caseId: string };

function isOverBudget(db: Queryable, { message, caseId, stage }: OnCase): boolean {
  const sentInStage = proactiveCount(db, caseId, message.recipient.actorId, stage);
  return overBudget(message.action, sentInStage);
}

function traceDropped(ctx: SendContext, { message, caseId, cause }: OnCase): void {
  const { to, purpose } = message.action;
  const data = { to, purpose, actorId: message.recipient.actorId, reasons: [BUDGET_SPENT] };
  traceForCause(ctx.db, cause, caseId)(DROPPED_STEP, data, ctx.now());
}
