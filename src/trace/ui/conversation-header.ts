// The header card above a conversation: what the case is, where it stands, who is doing the
// work for how much, and, when it is flagged, why a person must look, in plain words.

import { attentionCodesIn, plainWords } from "../attention-reasons";
import { type ConversationContext, partyName } from "./conversation-context";
import type { AttentionReason, CaseHeader } from "./conversation-types";
import type { WorkOrderRow } from "./queries";

type OrderFields = Pick<CaseHeader, "contractor" | "slot" | "cost" | "approved">;

export function caseHeader(ctx: ConversationContext): CaseHeader {
  const row = ctx.sources.case;
  const order = latestOrder(ctx.sources.workOrders);
  return {
    title: row.title,
    urgency: row.urgency,
    stage: row.stage,
    status: row.status,
    ...(order === undefined ? {} : orderFields(ctx, order)),
    attention: row.needsAttention ? attentionReasons(ctx) : [],
  };
}

function latestOrder(orders: WorkOrderRow[]): WorkOrderRow | undefined {
  return [...orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).at(-1);
}

function orderFields(ctx: ConversationContext, order: WorkOrderRow): OrderFields {
  const cost = order.costEstimateGbp;
  return {
    contractor: partyName(ctx, order.contractorId),
    slot: order.slot ?? undefined,
    cost: cost === null ? undefined : `£${cost}`,
    approved: approvalWords(order.landlordApproved, cost !== null),
  };
}

/** Only worth saying once there is a quote to approve, or an answer from the landlord. */
function approvalWords(approved: boolean | null, quoted: boolean): string | undefined {
  if (approved === true) {
    return "approved";
  }
  if (approved === false) {
    return "refused by the landlord";
  }
  return quoted ? "not approved yet" : undefined;
}

/** Every attention code the case's own traces gave, each once, in the order they came. */
function attentionReasons(ctx: ConversationContext): AttentionReason[] {
  const own = ctx.sources.traces.filter((trace) => trace.caseId === ctx.sources.case.id);
  const codes = [...new Set(own.flatMap((trace) => attentionCodesIn(trace.data)))];
  return codes.map((code) => ({ code, words: plainWords(code) }));
}
