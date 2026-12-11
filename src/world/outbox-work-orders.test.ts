import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { insertOrder } from "../agent/work-order-store";
import type { Db } from "../db/client";
import { cases, outbox as outboxTable, workOrders } from "../db/schema";
import { fakeOutbox } from "../testing/fakes";
import type { OutboxIntent } from "./outbox-types";

const RAISE: OutboxIntent = {
  kind: "create_work_order",
  idempotencyKey: "raise:case_1/wo-1:create_work_order",
  caseId: "case_1",
  request: { workOrderId: "case_1/wo-1", body: { contractor_id: "c_A" } },
};

const APPROVE: OutboxIntent = {
  kind: "patch_work_order",
  idempotencyKey: "evt_9:patch_work_order:landlord_approved",
  caseId: "case_1",
  request: { workOrderId: "case_1/wo-1", body: { landlord_approved: true } },
};

const CREATED = {
  id: "world-wo-1",
  case_id: "world-case-1",
  contractor_id: "c_A",
  slot: null,
  status: "pending",
  cost_estimate_gbp: null,
  landlord_approved: null,
  created_at: "2026-12-10T09:00:00.000Z",
};

function withOrder(db: Db) {
  insertOrder(db, { id: "case_1/wo-1", caseId: "case_1", contractorId: "c_A" }, 0);
}

const order = (db: Db) => db.select().from(workOrders).get();
const needsAttention = (db: Db) =>
  db.select().from(cases).where(eq(cases.id, "case_1")).get()?.needsAttention;

describe("outbox and our work orders", () => {
  it("sends the case's world id, not ours, and stores the world's order id on success", async () => {
    const { db, world, outbox } = fakeOutbox([Response.json(CREATED, { status: 201 })]);
    withOrder(db);
    outbox.enqueue(RAISE);

    await outbox.dispatchDue();

    expect(await world.requests[0]?.json()).toEqual({
      case_id: "world-case-1",
      contractor_id: "c_A",
    });
    expect(order(db)?.worldWorkOrderId).toBe("world-wo-1");
  });

  it("marks the order failed and flags the case when the world refuses it", async () => {
    const refused = Response.json({ error: "not_found" }, { status: 404 });
    const { db, outbox } = fakeOutbox([refused]);
    withOrder(db);
    outbox.enqueue(RAISE);

    await outbox.dispatchDue();

    expect(order(db)?.status).toBe("failed");
    expect(needsAttention(db)).toBe(true);
  });

  it("keeps the order pending when the outcome is unknown, and never re-POSTs it", async () => {
    const { db, world, outbox } = fakeOutbox([new Error("socket hang up")]);
    withOrder(db);
    outbox.enqueue(RAISE);

    await outbox.dispatchDue();
    await outbox.dispatchDue();

    expect(order(db)?.status).toBe("pending");
    expect(needsAttention(db)).toBe(false);
    expect(world.requests).toHaveLength(1);
  });

  it("sends a work-order PATCH to the world's order id, looked up when it is sent", async () => {
    const patched = Response.json({ ...CREATED, landlord_approved: true }, { status: 200 });
    const { db, world, outbox } = fakeOutbox([patched]);
    withOrder(db);
    db.update(workOrders).set({ worldWorkOrderId: "world-wo-1" }).run();
    outbox.enqueue(APPROVE);

    await outbox.dispatchDue();

    expect(world.requests[0]?.url).toMatch(/\/work-orders\/world-wo-1$/);
    expect(await world.requests[0]?.json()).toEqual({ landlord_approved: true });
  });

  it("fails a work-order PATCH, unsent, when the order has no world id", async () => {
    const { db, world, outbox } = fakeOutbox([]);
    withOrder(db);
    outbox.enqueue(APPROVE);

    await outbox.dispatchDue();

    expect(world.requests).toEqual([]);
    expect(db.select().from(outboxTable).get()?.status).toBe("failed");
  });
});
