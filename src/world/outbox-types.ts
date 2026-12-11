// The outbox's vocabulary: which kinds of world-changing call exist and what each one asks of
// the world. The store, the executors and the dispatcher all speak it, so it lives on its own
// and none of them has to import another just for a type.

import type { outbox } from "../db/schema";
import type { components } from "./openapi.gen";

type Schemas = components["schemas"];

export type OutboxKind = (typeof outbox.$inferSelect)["kind"];

/**
 * The request each kind stores. A case patch and a work order name no world case id: they
 * target the row's own case (`caseId`, our id), whose world id is only known once its
 * create_case has succeeded. A work order also names our order, so its world id can be stored.
 */
export type OutboxRequests = {
  create_case: { body: Schemas["CaseCreate"] };
  patch_case: { body: Schemas["CasePatch"] };
  create_work_order: { workOrderId: string; body: Omit<Schemas["WorkOrderCreate"], "case_id"> };
  patch_work_order: { workOrderId: string; body: Schemas["WorkOrderUpdate"] };
  send_message: { actorId: string; body: Schemas["ActorMessage"] };
};

/** The request as sent: path ids are the world's ids, resolved at send time. */
export type WorldRequests = Omit<OutboxRequests, "patch_case" | "create_work_order"> & {
  patch_case: { caseId: string; body: Schemas["CasePatch"] };
  create_work_order: { body: Schemas["WorkOrderCreate"] };
};

export type OutboxIntent = {
  [K in OutboxKind]: {
    kind: K;
    idempotencyKey: string;
    request: OutboxRequests[K];
    /** Our case id: the case the call is about. */
    caseId?: string;
    causedByEventId?: string;
    /** When the decision to queue it was made (its cause's sim time); traced, not stored. */
    causeSimMs?: number;
  };
}[OutboxKind];

/** An intent as a handler enqueues it: the key, the cause and its time come from the event. */
export type EventIntent = WithoutEventKeys<OutboxIntent>;

/** Omit applied to each member of the union, so `kind` still selects the request type. */
type WithoutEventKeys<Intent> = Intent extends unknown
  ? Omit<Intent, "idempotencyKey" | "causedByEventId" | "causeSimMs">
  : never;
