// Applies a decision's job actions inside its transaction, by `type → write`: what we PATCH
// onto a work order is also written to our record of it (the world has no GET /work-orders), a
// landlord's cap is stored, a proposed time is remembered, the landlord's silence timer starts,
// a called-off order is marked cancelled (ending every wait on the case), an order quoted
// before its accept event is marked accepted, the option prices we offered are kept, and a wait
// on a reply the job needs starts. An action whose subject is missing (no order, no landlord)
// is skipped and traced, never guessed.

import { silenceWaitMs } from "../core/contractor-stage";
import type { JobAction, OrderChanges } from "../core/job-types";
import { replyWaitMs, waitFor } from "../core/reply-waits";
import { type CaseRow, reporterOf } from "./case-store";
import { eventCause, traceForCause } from "./cause";
import type { StoredEvent } from "./event-store";
import type { HandlerContext } from "./handlers";
import type { JobContext } from "./job-context";
import { saveCap } from "./landlord-store";
import { cancelTimers, startTimer } from "./timer-store";
import { type OrderUpdate, updateOrder } from "./work-order-store";

type Context = Pick<HandlerContext, "db" | "enqueue" | "now">;
type About = { event: StoredEvent; caseRow: CaseRow | undefined; job: JobContext };
type Write<T extends JobAction["type"]> = (
  ctx: Context,
  action: Extract<JobAction, { type: T }>,
  about: About,
) => string | undefined;

/** Each write returns why it could not apply, or undefined when it did. */
const WRITES: { [T in JobAction["type"]]: Write<T> } = {
  patch_work_order: patchOrder,
  record_cap: (ctx, action, { event }) => {
    if (event.actorId === null) return "no landlord id";
    const cap = { landlordId: event.actorId, capGbp: action.capGbp, setByEventId: event.id };
    saveCap(ctx.db, cap, ctx.now());
    return undefined;
  },
  propose_slot: (ctx, action, { job }) => {
    if (job.order === undefined) return "no live work order";
    updateOrder(ctx.db, job.order.id, { proposedSlot: action.slot }, ctx.now());
    return undefined;
  },
  wait_for_landlord: waitForLandlord,
  cancel_order: (ctx, _action, { job }) => {
    if (job.order === undefined) return "no live work order";
    updateOrder(ctx.db, job.order.id, { status: "cancelled" }, ctx.now());
    // Nothing we waited on (the landlord's answer, a quote, a visit) matters once it is off.
    cancelTimers(ctx.db, { caseId: job.order.caseId }, ctx.now());
    return undefined;
  },
  accept_order: (ctx, _action, { job }) => {
    if (job.order === undefined) return "no live work order";
    updateOrder(ctx.db, job.order.id, { status: "accepted" }, ctx.now());
    cancelTimers(ctx.db, { workOrderId: job.order.id }, ctx.now());
    return undefined;
  },
  record_options: (ctx, action, { job }) => {
    if (job.order === undefined) return "no live work order";
    updateOrder(ctx.db, job.order.id, { optionCostsGbp: action.costsGbp }, ctx.now());
    return undefined;
  },
  wait_for_reply: waitForReply,
};

export function isJobAction(action: { type: string }): action is JobAction {
  return action.type in WRITES;
}

export function applyJobAction(ctx: Context, action: JobAction, about: About): void {
  // TypeScript cannot tie a union's `type` to its own map entry; WRITES' type guarantees it.
  const write = WRITES[action.type] as Write<JobAction["type"]>;
  const skipped = write(ctx, action, about);
  if (skipped !== undefined) {
    trace(ctx, about, { step: "job.skipped", data: { action: action.type, why: skipped } });
  }
}

/** Our record first, then the PATCH; an agreed time is no longer just a proposal. */
function patchOrder(
  ctx: Context,
  action: Extract<JobAction, { type: "patch_work_order" }>,
  about: About,
): string | undefined {
  const order = about.job.order;
  if (order === undefined) return "no live work order";
  updateOrder(ctx.db, order.id, localChanges(action.changes), ctx.now());
  const localKey = `patch_work_order:${Object.keys(action.changes).join("+")}`;
  const request = { workOrderId: order.id, body: action.changes };
  ctx.enqueue(localKey, { kind: "patch_work_order", caseId: order.caseId, request });
  const data = { workOrderId: order.id, facts: Object.keys(action.changes), ...action.changes };
  trace(ctx, about, { step: "work_order.recorded", data });
  return undefined;
}

function localChanges(changes: OrderChanges): OrderUpdate {
  const update: OrderUpdate = {};
  if (changes.cost_estimate_gbp !== undefined) update.costEstimateGbp = changes.cost_estimate_gbp;
  if (changes.landlord_approved !== undefined) update.landlordApproved = changes.landlord_approved;
  if (changes.slot !== undefined) {
    update.slot = changes.slot;
    update.proposedSlot = null;
  }
  return update;
}

/** One wait per request, named by the event that caused it: one reminder, then a person. */
function waitForLandlord(ctx: Context, _action: JobAction, about: About): string | undefined {
  const { caseRow, job, event } = about;
  if (caseRow === undefined || job.landlord === undefined) return "no landlord known";
  const timer = {
    caseId: caseRow.id,
    kind: "landlord_silent" as const,
    actorId: job.landlord.actorId,
    subject: event.id,
    round: 1,
    waitMs: silenceWaitMs(caseRow.urgency),
    fromSimMs: event.simMs,
  };
  startTimer(ctx.db, timer, ctx.now());
  return undefined;
}

/** One wait per request, named by the event that caused it, on the person it needs. */
function waitForReply(
  ctx: Context,
  action: Extract<JobAction, { type: "wait_for_reply" }>,
  about: About,
): string | undefined {
  const { caseRow, job, event } = about;
  if (caseRow === undefined) return "no case";
  const { on } = waitFor(action.wait);
  const actorId =
    on === "reporter" ? reporterOf(ctx.db, caseRow)?.actorId : job.order?.contractorId;
  if (actorId === undefined) return `no ${on} to wait on`;
  const timer = {
    caseId: caseRow.id,
    kind: action.wait,
    actorId,
    subject: event.id,
    round: 1,
    waitMs: replyWaitMs(action.wait, caseRow.urgency),
    fromSimMs: event.simMs,
  };
  startTimer(ctx.db, timer, ctx.now());
  return undefined;
}

type Step = { step: string; data: object };

function trace(ctx: Context, { event, caseRow }: About, { step, data }: Step): void {
  traceForCause(ctx.db, eventCause(event), caseRow?.id)(step, data, ctx.now());
}
