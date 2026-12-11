// Who wrote a message, and which of our cases they are plainly about without reading it: the
// case the payload names, a contractor's live work orders. The message handler routes with
// these, and the acknowledgement gate asks them whether we are waiting on this sender.

import { CONTRACTOR_ROLE, UNKNOWN_ROLE } from "../core/roles";
import type { Queryable } from "../db/client";
import type { StoredEvent } from "./event-store";
import { liveOrderCasesOf } from "./work-order-store";

export function roleOf(event: StoredEvent): string {
  return event.actorRole ?? UNKNOWN_ROLE;
}

/** The cases of a contractor's live work orders: what they are likely writing about. */
export function workOrderCasesOf(db: Queryable, event: StoredEvent): string[] {
  if (event.actorRole !== CONTRACTOR_ROLE || event.actorId === null) {
    return [];
  }
  return liveOrderCasesOf(db, event.actorId);
}

/** ASSUMED: messages the world sends about a case (the landlord's, say) carry its `case_id`. */
export function namedWorldCaseId(event: StoredEvent): string | undefined {
  const named = event.payload.case_id;
  return typeof named === "string" ? named : undefined;
}
