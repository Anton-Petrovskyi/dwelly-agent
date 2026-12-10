// The outbox's vocabulary: which kinds of world-changing call exist and what each one asks of
// the world. The store, the executors and the dispatcher all speak it, so it lives on its own
// and none of them has to import another just for a type.

import type { outbox } from "../db/schema";
import type { components } from "./openapi.gen";

type Schemas = components["schemas"];

export type OutboxKind = (typeof outbox.$inferSelect)["kind"];

/** The request each kind needs; path ids are the world's ids. */
export type OutboxRequests = {
  create_case: { body: Schemas["CaseCreate"] };
  patch_case: { caseId: string; body: Schemas["CasePatch"] };
  create_work_order: { body: Schemas["WorkOrderCreate"] };
  patch_work_order: { workOrderId: string; body: Schemas["WorkOrderUpdate"] };
  send_message: { actorId: string; body: Schemas["ActorMessage"] };
};

export type OutboxIntent = {
  [K in OutboxKind]: {
    kind: K;
    idempotencyKey: string;
    request: OutboxRequests[K];
    caseId?: string;
    causedByEventId?: string;
  };
}[OutboxKind];
