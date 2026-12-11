// The landlord side of our records: who the landlord on a case is (to ask them for approval),
// and their standing spend cap, kept per landlord so it applies to this quote and later ones.
// The world has no landlord directory, so we know a landlord from the messages they sent us.

import { and, desc, eq } from "drizzle-orm";
import { LANDLORD_ROLE, UNKNOWN_NAME } from "../core/roles";
import type { Queryable } from "../db/client";
import { conversations, events, landlordCaps } from "../db/schema";
import { isoAt } from "../lib/time";
import type { CaseRow, Person } from "./case-store";

type NewCap = { landlordId: string; capGbp: number; setByEventId: string };

/**
 * The landlord who wrote to us about this case; failing that (or for a report that opens no
 * case yet), the last landlord who wrote at all (POST /cases notifies the landlord, so they
 * usually write first).
 */
export function landlordOf(db: Queryable, caseRow: CaseRow | undefined): Person | undefined {
  const linked = caseRow === undefined ? undefined : linkedLandlordOf(db, caseRow.id);
  const fromLandlord = eq(events.actorRole, LANDLORD_ROLE);
  const chosen = db
    .select({ actorId: events.actorId, name: events.actorName })
    .from(events)
    .where(
      linked === undefined ? fromLandlord : and(fromLandlord, eq(events.actorId, linked.actorId)),
    )
    .orderBy(desc(events.cursor))
    .get();
  if (chosen?.actorId == null) {
    return undefined;
  }
  return { actorId: chosen.actorId, name: chosen.name ?? UNKNOWN_NAME, role: LANDLORD_ROLE };
}

function linkedLandlordOf(db: Queryable, caseId: string) {
  return db
    .select({ actorId: conversations.actorId })
    .from(conversations)
    .where(and(eq(conversations.caseId, caseId), eq(conversations.actorRole, LANDLORD_ROLE)))
    .get();
}

export function capOf(db: Queryable, landlordId: string): number | undefined {
  const row = db.select().from(landlordCaps).where(eq(landlordCaps.landlordId, landlordId)).get();
  return row?.capGbp;
}

/** The landlord's latest word replaces any earlier cap. */
export function saveCap(db: Queryable, cap: NewCap, nowMs: number): void {
  const updatedAt = isoAt(nowMs);
  db.insert(landlordCaps)
    .values({ ...cap, updatedAt })
    .onConflictDoUpdate({
      target: landlordCaps.landlordId,
      set: { capGbp: cap.capGbp, setByEventId: cap.setByEventId, updatedAt },
    })
    .run();
}
