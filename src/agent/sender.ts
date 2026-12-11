// Who wrote a message, and which of our cases they are plainly about without reading it: the
// case the payload names, a contractor's live work orders. The message handler routes with
// these, and the acknowledgement gate asks them whether we are waiting on this sender. The
// contractor directory is the guard on the role label: someone it lists is a contractor.

import type { Contractor } from "../core/contractor-choice";
import { CONTRACTOR_ROLE, UNKNOWN_ROLE } from "../core/roles";
import type { Queryable } from "../db/client";
import type { TraceSink } from "../trace/store";
import type { StoredEvent } from "./event-store";
import { liveOrderCasesOf } from "./work-order-store";

/**
 * The event as from a contractor when the directory lists its sender, whatever role label came
 * with it (a new alias, a missing role); traced when that changes the role.
 */
export function withDirectoryRole(
  event: StoredEvent,
  contractors: readonly Contractor[],
  trace: TraceSink,
): StoredEvent {
  const listed = contractors.some((contractor) => contractor.id === event.actorId);
  if (!listed || event.actorRole === CONTRACTOR_ROLE) {
    return event;
  }
  trace("sender.role_from_directory", {
    actorId: event.actorId,
    from: event.actorRole,
    to: CONTRACTOR_ROLE,
  });
  return { ...event, actorRole: CONTRACTOR_ROLE };
}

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
