// `work_order.accepted` and `work_order.declined`: a contractor's answer to an order we raised.
// The event is matched to our order by the world's order id, falling back to contractor + case
// (an order whose POST ended `unknown` has no world id). An accept moves the case to
// `awaiting_quote`, tells the tenant who is coming and starts the wait for their quote; a
// decline sends it back to selection, where the next candidate is asked. Either way the
// order's silence timer is cancelled.

import { z } from "zod";
import { onAccepted, onDeclined, type StageStep, silenceWaitMs } from "../core/contractor-stage";
import type { Queryable } from "../db/client";
import { type CaseRow, findCase, reporterOf, stageOf } from "./case-store";
import { eventCause } from "./cause";
import type { StoredEvent } from "./event-store";
import type { Handler, HandlerContext } from "./handlers";
import { commitStage } from "./stage-commit";
import { contractorPerson, prepareStageMessages } from "./stage-messages";
import { cancelTimers, startTimer } from "./timer-store";
import type { StageServices } from "./turn-context";
import { matchOrder, type OrderRef, setOrderStatus, type WorkOrderRow } from "./work-order-store";

const DECIDED_STEP = "work_order.decided";

/** ASSUMED: `{ work_order_id, case_id, contractor_id, reason? }`; every field optional here. */
const payloadSchema = z.object({
  work_order_id: z.string().optional(),
  case_id: z.string().optional(),
  contractor_id: z.string().optional(),
  reason: z.string().optional(),
});

type Answer = "accepted" | "declined";
type Matched = { order: WorkOrderRow; caseRow: CaseRow };

export function workOrderHandlers(services: StageServices) {
  return {
    "work_order.accepted": answerHandler("accepted", services),
    "work_order.declined": answerHandler("declined", services),
  };
}

function answerHandler(answer: Answer, services: StageServices): Handler {
  return async (event, ctx) => {
    const payload = payloadSchema.safeParse(event.payload);
    const fields = payload.success ? payload.data : {};
    const ref: OrderRef = {
      worldWorkOrderId: fields.work_order_id,
      worldCaseId: fields.case_id,
      contractorId: fields.contractor_id ?? event.actorId ?? undefined,
    };
    const matched = matchedOrder(ctx, ref);
    if (matched === undefined || matched.order.status !== "pending") {
      traceUnactionable(ctx, { ref, order: matched?.order });
      return { outcome: "handled" };
    }
    await applyAnswer({ event, ctx, services }, { answer, matched, reason: fields.reason });
    return { outcome: "handled" };
  };
}

function matchedOrder(ctx: HandlerContext, ref: OrderRef): Matched | undefined {
  const order = matchOrder(ctx.db, ref);
  const caseRow = order === undefined ? undefined : findCase(ctx.db, order.caseId);
  return order === undefined || caseRow === undefined ? undefined : { order, caseRow };
}

/** An answer we can't place, or one for an order already settled (a late accept, say). */
function traceUnactionable(ctx: HandlerContext, found: { ref: OrderRef; order?: WorkOrderRow }) {
  const { order } = found;
  const reasons = [
    order === undefined ? "WORK_ORDER_EVENT_UNMATCHED" : "WORK_ORDER_ALREADY_SETTLED",
  ];
  ctx.trace(DECIDED_STEP, { ...found.ref, workOrderId: order?.id, status: order?.status, reasons });
}

type Acting = { event: StoredEvent; ctx: HandlerContext; services: StageServices };
type Applying = { answer: Answer; matched: Matched; reason: string | undefined };

async function applyAnswer({ event, ctx, services }: Acting, applying: Applying) {
  const { order, caseRow } = applying.matched;
  const listed = services.directory.list();
  const contractor = contractorPerson(order.contractorId, listed, event.actorName ?? undefined);
  const step = stepFor(applying.answer, caseRow, contractor.name);
  const ready = await prepareStageMessages(
    step.messages,
    { caseRow, parties: { reporter: reporterOf(ctx.db, caseRow), contractor } },
    { draft: services.draft, trace: ctx.trace },
  );
  const cause = eventCause(event);
  const data = { workOrderId: order.id, contractorId: order.contractorId, why: applying.reason };
  const trace = { step: DECIDED_STEP, data };
  commitStage(ctx, { cause, caseRow, step, ready, trace }, (tx) => {
    setOrderStatus(tx, order.id, applying.answer, ctx.now());
    cancelTimers(tx, { workOrderId: order.id }, ctx.now());
    if (applying.answer === "accepted") waitForQuote(tx, { order, caseRow, event }, ctx.now());
  });
}

type Accepted = { order: WorkOrderRow; caseRow: CaseRow; event: StoredEvent };

/** An accepted job needs a price: one chase, then a person (src/core/reply-waits.ts). */
function waitForQuote(tx: Queryable, { order, caseRow, event }: Accepted, nowMs: number): void {
  const timer = {
    caseId: caseRow.id,
    kind: "quote_silent" as const,
    actorId: order.contractorId,
    subject: order.id,
    round: 1,
    waitMs: silenceWaitMs(caseRow.urgency),
    fromSimMs: event.simMs,
  };
  startTimer(tx, timer, nowMs);
}

function stepFor(answer: Answer, caseRow: CaseRow, contractorName: string): StageStep {
  const stage = stageOf(caseRow);
  return answer === "accepted"
    ? onAccepted(stage, contractorName)
    : onDeclined(stage, caseRow.urgency);
}
