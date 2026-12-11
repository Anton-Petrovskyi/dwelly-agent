// Where outbox rows meet our work orders. Success of `create_work_order` stores the world's
// id, so the accept or decline event can be matched to it, and a later PATCH can name it (the
// id is looked up when the PATCH is sent). A refusal (4xx) marks the order `failed` and flags
// the case for a person. An `unknown` result is never re-POSTed: the order may exist, so the
// contractor's answer (matched by contractor + case) or the silence timer settles it.

import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Queryable } from "../db/client";
import { workOrders } from "../db/schema";
import type { WorldCall } from "./outbox-cases";
import { flagNeedsAttention, type GiveUpStatus, type HookContext } from "./outbox-hooks";
import { type OutboxRow, traceRow } from "./outbox-store";

const createdSchema = z.object({ id: z.string().min(1) });
const storedRequestSchema = z.object({ workOrderId: z.string().min(1) });
const storedPatchSchema = z.object({ workOrderId: z.string().min(1), body: z.object({}).loose() });

/** A PATCH names our order; the world's id is filled in at send time. */
export function worldWorkOrderPatch(db: Queryable, row: OutboxRow): WorldCall {
  const ours = storedPatchSchema.safeParse(row.request);
  if (!ours.success) {
    return { ok: false, reason: "the patch names no order of ours" };
  }
  const order = db
    .select({ worldId: workOrders.worldWorkOrderId })
    .from(workOrders)
    .where(eq(workOrders.id, ours.data.workOrderId))
    .get();
  if (order?.worldId == null) {
    return { ok: false, reason: `order ${ours.data.workOrderId} has no world id` };
  }
  return { ok: true, request: { workOrderId: order.worldId, body: ours.data.body } };
}

export function storeWorldWorkOrderId(context: HookContext): void {
  const { tx, row, body, nowMs, simMs } = context;
  const ours = storedRequestSchema.safeParse(row.request);
  const created = createdSchema.safeParse(body);
  if (!ours.success || !created.success) {
    flagNeedsAttention(context, "WORK_ORDER_WITHOUT_ID");
    return;
  }
  tx.update(workOrders)
    .set({ worldWorkOrderId: created.data.id })
    .where(eq(workOrders.id, ours.data.workOrderId))
    .run();
  const data = { workOrderId: ours.data.workOrderId, worldWorkOrderId: created.data.id };
  traceRow(tx, row, { step: "work_order.created_in_world", data, simMs }, nowMs);
}

/** Runs for `failed` and `unknown`; only a refusal is certain enough to act on. */
export function settleWorkOrderGiveUp(context: HookContext, status: GiveUpStatus): void {
  const { tx, row, nowMs, simMs } = context;
  const ours = storedRequestSchema.safeParse(row.request);
  if (!ours.success) {
    flagNeedsAttention(context, "WORK_ORDER_ROW_UNREADABLE");
    return;
  }
  if (status === "unknown") {
    const data = {
      workOrderId: ours.data.workOrderId,
      why: "may exist; its answer or the timer settles it",
    };
    traceRow(tx, row, { step: "work_order.outcome_unknown", data, simMs }, nowMs);
    return;
  }
  tx.update(workOrders)
    .set({ status: "failed" })
    .where(eq(workOrders.id, ours.data.workOrderId))
    .run();
  flagNeedsAttention(context, "WORK_ORDER_REFUSED");
}
