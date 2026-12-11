// When a message can't go through the model (it stayed down, or the sender is over the model
// budget), it must not be dropped: the sender gets one plain reply, written by code, that a
// person is looking at it, with a safety block (the hazard code spotted, or the gas and
// electrics lines when we can't rule one out), and the case is flagged `needs_attention` so the
// trace UI lists it. With no case to flag, a local one is opened.

import { and, eq, gte } from "drizzle-orm";
import { UNKNOWN_NAME, UNKNOWN_ROLE } from "../core/roles";
import { safetyAdviceFor, UNREAD_MESSAGE_SAFETY } from "../core/safety-advice";
import type { Queryable } from "../db/client";
import { caseMessages } from "../db/schema";
import { isoAt } from "../lib/time";
import { greetingFor } from "../llm/draft-lines";
import type { SafetyRisk } from "../llm/understanding";
import {
  assignEventToCase,
  type CaseRow,
  linkActor,
  openCase,
  recordSentMessage,
  stageOf,
  updateCase,
} from "./case-store";
import { eventCause, traceForCause } from "./cause";
import { messageText } from "./conversation";
import type { StoredEvent } from "./event-store";
import type { HandlerContext } from "./handlers";
import { messageKey } from "./send-message";

const HOLDING_PURPOSE = "holding_reply";
const MAX_TITLE = 120;
/** Unknown until a person reads it, so it is listed as high rather than played down. */
const UNREAD_URGENCY = "high";
const PROMISE =
  "Thanks for your message. We've received it and a person is looking at it now; they will " +
  "reply as soon as they can.";

/** What the sender is told: the message's purpose and its lines between greeting and sign-off. */
export type HoldReply = { purpose: string; lines: string[] };

type Holding = {
  event: StoredEvent;
  caseRow: CaseRow | undefined;
  reasons: string[];
  /** Left out when the sender was told already. */
  reply?: HoldReply;
  /** The title of a case opened for it, before the message text. */
  title: string;
};

export function holdMessage(ctx: HandlerContext, holding: Holding): void {
  const { event, caseRow } = holding;
  ctx.db.transaction((tx) => {
    const now = ctx.now();
    const held = caseRow ?? openCase(tx, localCase(event, holding.title), now);
    updateCase(tx, held.id, { needsAttention: true }, now);
    assignEventToCase(tx, event.id, held.id);
    if (event.actorId !== null) {
      const link = { actorId: event.actorId, actorRole: event.actorRole ?? UNKNOWN_ROLE };
      linkActor(tx, { ...link, caseId: held.id }, now);
    }
    if (event.actorId !== null && holding.reply !== undefined) {
      sendReply({ ...ctx, db: tx }, { event, caseRow: held, reply: holding.reply }, event.actorId);
    }
    const data = { caseId: held.id, reasons: holding.reasons };
    traceForCause(tx, eventCause(event), held.id)("event.held", data, now);
  });
}

/** "A person is looking at it", with the block for the hazard code spotted, if any. */
export function holdingReply(risk: SafetyRisk | undefined): HoldReply {
  return { purpose: HOLDING_PURPOSE, lines: [PROMISE, safetyBlockFor(risk)] };
}

/** The block for the hazard code spotted, or the gas and electrics lines when none was. */
export function safetyBlockFor(risk: SafetyRisk | undefined): string {
  return (risk === undefined ? undefined : safetyAdviceFor(risk)) ?? UNREAD_MESSAGE_SAFETY;
}

/** Has this sender had a holding reply since `sinceMs` (wall time)? */
export function hadHoldingReplySince(db: Queryable, actorId: string, sinceMs: number): boolean {
  const row = db
    .select({ id: caseMessages.id })
    .from(caseMessages)
    .where(
      and(
        eq(caseMessages.actorId, actorId),
        eq(caseMessages.purpose, HOLDING_PURPOSE),
        gte(caseMessages.createdAt, isoAt(sinceMs)),
      ),
    )
    .get();
  return row !== undefined;
}

function localCase(event: StoredEvent, label: string) {
  const title = `${label}: ${messageText(event.payload).body}`;
  return {
    title: title.slice(0, MAX_TITLE),
    urgency: UNREAD_URGENCY,
    stage: "new",
    openedByEventId: event.id,
  } as const;
}

type Held = { event: StoredEvent; caseRow: CaseRow; reply: HoldReply };

function sendReply(ctx: HandlerContext, { event, caseRow, reply }: Held, actorId: string): void {
  const body = { subject: "We've received your message", body: replyText(event, reply.lines) };
  const localKey = messageKey("sender", reply.purpose);
  ctx.enqueue(localKey, { kind: "send_message", caseId: caseRow.id, request: { actorId, body } });
  const sent = { key: `${event.id}:${localKey}`, caseId: caseRow.id, actorId };
  const about = { stage: stageOf(caseRow), purpose: reply.purpose, proactive: false };
  recordSentMessage(ctx.db, { ...sent, ...about, simMs: event.simMs }, ctx.now());
}

/** A plain message written by code: greeting, the lines, sign-off. */
export function replyText(event: StoredEvent, lines: string[]): string {
  const greeting = greetingFor(event.actorName ?? UNKNOWN_NAME, event.actorRole ?? UNKNOWN_ROLE);
  return [greeting, ...lines, "Dwelly Property Team"].join("\n\n");
}
