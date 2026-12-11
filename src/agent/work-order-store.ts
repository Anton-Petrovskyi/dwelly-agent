// Our work orders in SQLite. The world has no GET /work-orders, so this is the record of whom
// we asked, what they answered, and whom we let go. It answers the questions the contractor
// stage asks: is an order pending on this case, who is excluded, which order does an accept or
// decline event mean, and which case is a contractor writing about.

import { and, desc, eq, inArray } from "drizzle-orm";
import type { Exclusion } from "../core/contractor-choice";
import type { Queryable } from "../db/client";
import { cases, workOrders } from "../db/schema";
import { isoAt } from "../lib/time";

export type WorkOrderRow = typeof workOrders.$inferSelect;
type WorkOrderStatus = WorkOrderRow["status"];
type NewOrder = { id: string; caseId: string; contractorId: string };
/** What a job step records on the order: the facts we PATCH, a proposed time, the status. */
export type OrderUpdate = Partial<
  Pick<
    WorkOrderRow,
    "costEstimateGbp" | "landlordApproved" | "slot" | "proposedSlot" | "optionCostsGbp" | "status"
  >
>;

/** What an accept or decline event says about its order; any part may be missing. */
export type OrderRef = { worldWorkOrderId?: string; worldCaseId?: string; contractorId?: string };

/** Orders a contractor may still be working on, so their messages belong to that case. */
const LIVE_STATUSES: WorkOrderStatus[] = ["pending", "accepted"];

/** The case's orders, oldest first. */
export function ordersOf(db: Queryable, caseId: string): WorkOrderRow[] {
  return db
    .select()
    .from(workOrders)
    .where(eq(workOrders.caseId, caseId))
    .orderBy(workOrders.createdAt, workOrders.id)
    .all();
}

/** `<caseId>/wo-<n>`: the case's n-th order, so re-raising after a crash finds the same row. */
export function nextOrderId(caseId: string, existing: readonly WorkOrderRow[]): string {
  return `${caseId}/wo-${existing.length + 1}`;
}

export function findOrder(db: Queryable, id: string): WorkOrderRow | undefined {
  return db.select().from(workOrders).where(eq(workOrders.id, id)).get();
}

/** Contractors out of the running on this case: they declined, went silent, or were let go. */
export function exclusionsFrom(orders: readonly WorkOrderRow[]): Exclusion[] {
  return orders.flatMap((order): Exclusion[] => {
    if (order.status === "declined") return [{ contractorId: order.contractorId, why: "declined" }];
    if (order.status === "abandoned") return [{ contractorId: order.contractorId, why: "silent" }];
    if (order.status === "cancelled")
      return [{ contractorId: order.contractorId, why: "released" }];
    return [];
  });
}

export function insertOrder(db: Queryable, order: NewOrder, nowMs: number): void {
  const at = isoAt(nowMs);
  db.insert(workOrders)
    .values({ ...order, status: "pending", createdAt: at, updatedAt: at })
    .onConflictDoNothing()
    .run();
}

export function setOrderStatus(db: Queryable, id: string, status: WorkOrderStatus, nowMs: number) {
  updateOrder(db, id, { status }, nowMs);
}

export function updateOrder(db: Queryable, id: string, changes: OrderUpdate, nowMs: number) {
  db.update(workOrders)
    .set({ ...changes, updatedAt: isoAt(nowMs) })
    .where(eq(workOrders.id, id))
    .run();
}

/** The case's latest order that is still in play (pending or accepted), if any. */
export function liveOrderOn(db: Queryable, caseId: string): WorkOrderRow | undefined {
  return db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.caseId, caseId), inArray(workOrders.status, LIVE_STATUSES)))
    .orderBy(desc(workOrders.createdAt), desc(workOrders.id))
    .get();
}

/** By the world's order id; failing that, the contractor's latest order on the named case. */
export function matchOrder(db: Queryable, ref: OrderRef): WorkOrderRow | undefined {
  if (ref.worldWorkOrderId !== undefined) {
    const byWorldId = db
      .select()
      .from(workOrders)
      .where(eq(workOrders.worldWorkOrderId, ref.worldWorkOrderId))
      .get();
    if (byWorldId !== undefined) return byWorldId;
  }
  if (ref.contractorId === undefined || ref.worldCaseId === undefined) {
    return undefined;
  }
  return latestOrderFor(db, ref.contractorId, ref.worldCaseId);
}

function latestOrderFor(db: Queryable, contractorId: string, worldCaseId: string) {
  const row = db
    .select({ order: workOrders })
    .from(workOrders)
    .innerJoin(cases, eq(workOrders.caseId, cases.id))
    .where(and(eq(workOrders.contractorId, contractorId), eq(cases.worldCaseId, worldCaseId)))
    .orderBy(desc(workOrders.createdAt), desc(workOrders.id))
    .get();
  return row?.order;
}

/** The cases of the contractor's live orders, newest first, each once. */
export function liveOrderCasesOf(db: Queryable, contractorId: string): string[] {
  const rows = db
    .select({ caseId: workOrders.caseId })
    .from(workOrders)
    .where(
      and(eq(workOrders.contractorId, contractorId), inArray(workOrders.status, LIVE_STATUSES)),
    )
    .orderBy(desc(workOrders.createdAt), desc(workOrders.id))
    .all();
  return [...new Set(rows.map((row) => row.caseId))];
}
