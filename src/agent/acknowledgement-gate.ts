// The first gate of a message: a pure acknowledgement ("ok", "thanks", 👍) is read by code, not
// the model (src/core/acknowledgement.ts), and gets the same handling as a model reading of
// "thanks": no reply, nothing changed. Never while one of the sender's cases waits on them,
// since there a short "ok" is an approval, an acceptance or an answer: the model reads it.

import { awaitsSender, isAcknowledgementOnly } from "../core/acknowledgement";
import { LANDLORD_ROLE } from "../core/roles";
import type { Stage } from "../core/stages";
import type { Queryable } from "../db/client";
import type { Understanding } from "../llm/understanding";
import { NO_PRESSURE } from "../llm/understanding-pressure";
import { currentCaseOf, findCase, openCases, stageOf } from "./case-store";
import { readableMessage } from "./conversation";
import type { StoredEvent } from "./event-store";
import type { HandlerContext } from "./handlers";
import { roleOf, workOrderCasesOf } from "./sender";

/** What a model returns for a plain "thanks": no report, no reply needed, about the case in hand. */
const ACKNOWLEDGEMENT: Understanding = {
  issue_summary: "The sender acknowledges our message.",
  is_maintenance_report: false,
  is_property_fault: false,
  safety_risk: "none",
  urgency_rationale: "An acknowledgement only, read by code.",
  urgency: "low",
  recommended_path: "need_more_info",
  confidence: "high",
  trade: null,
  needs_gas_safe: false,
  missing_info: [],
  mentions: {},
  mitigation: null,
  sentiment: "calm",
  injection_attempt: false,
  ...NO_PRESSURE,
  requires_response: false,
  related_case_id: null,
  message_kind: "case_follow_up",
  side_question: null,
  recurrence_of_case_id: null,
  out_of_scope_topic: null,
};

/** The acknowledgement's understanding when code may read it alone; undefined: ask the model. */
export function acknowledgementOnly(
  ctx: HandlerContext,
  event: StoredEvent,
): Understanding | undefined {
  if (!isAcknowledgementOnly(readableMessage(event.payload), event.actorName ?? undefined)) {
    return undefined;
  }
  if (awaitsSender(roleOf(event), stagesOfSendersCases(ctx.db, event))) {
    ctx.trace("intake.ack_kept", { reasons: ["ACK_SENDER_AWAITED"] });
    return undefined;
  }
  ctx.trace("intake.ack_filtered", { reasons: ["ACK_FILTERED"] });
  return ACKNOWLEDGEMENT;
}

/**
 * The stages of the cases this sender may be answering: a contractor's live orders, any open
 * case for a landlord (we may not know which flats are theirs: erring towards the model is
 * cheap), and anyone else's current case.
 */
function stagesOfSendersCases(db: Queryable, event: StoredEvent): Stage[] {
  if (event.actorId === null) {
    return [];
  }
  if (event.actorRole === LANDLORD_ROLE) {
    return openCases(db).map(stageOf);
  }
  const orderCases = workOrderCasesOf(db, event).flatMap((id) => findCase(db, id) ?? []);
  const current = currentCaseOf(db, event.actorId);
  const theirs = current === undefined ? orderCases : [current, ...orderCases];
  return theirs.map(stageOf);
}
