// What the understander remembers beyond the conversation itself: the facts our db holds on the
// sender's current case (so "the agreed time" or "it" resolves after a long thread), and the
// sender's cases that closed in the last 90 sim-days (so "it's leaking again" can be linked to
// the case it came back from, and its contractor asked first while the work is under warranty).

import { and, desc, eq, max } from "drizzle-orm";
import type { Contractor, Preference } from "../core/contractor-choice";
import { isFinished } from "../core/stages";
import type { Queryable } from "../db/client";
import { conversations, events, workOrders } from "../db/schema";
import type { CaseFacts, ClosedCase } from "../llm/prompts/message";
import { type CaseRow, findCase, stageOf } from "./case-store";
import { liveOrderOn, type WorkOrderRow } from "./work-order-store";

/** How far back a closed case counts as "recent": a recurrence, and the contractor's warranty. */
export const RECENT_CLOSED_SIM_MS = 90 * 24 * 60 * 60_000;
const MAX_CLOSED_CASES = 3;
const MS_PER_DAY = 24 * 60 * 60_000;

/** A sender's closed case, when it closed (sim time), and who did the work, if anyone. */
export type ClosedCaseRow = { caseRow: CaseRow; closedSimMs: number; contractorId?: string };

type Directory = readonly Pick<Contractor, "id" | "name">[];

/** Our structured facts on a case, as the understander sees them. */
export function caseFactsOf(db: Queryable, caseRow: CaseRow, contractors: Directory): CaseFacts {
  const order = liveOrderOn(db, caseRow.id);
  const facts: CaseFacts = { id: caseRow.id, title: caseRow.title, stage: stageOf(caseRow) };
  if (order === undefined) {
    return facts;
  }
  return {
    ...facts,
    contractor: nameOf(order.contractorId, contractors),
    agreedSlot: order.slot ?? undefined,
    proposedSlot: order.proposedSlot ?? undefined,
    quoteGbp: order.costEstimateGbp ?? undefined,
    landlordApproved: order.landlordApproved ?? undefined,
  };
}

/** The sender's cases that closed within RECENT_CLOSED_SIM_MS before `simMs`, newest first. */
export function recentlyClosedOf(db: Queryable, actorId: string, simMs: number): ClosedCaseRow[] {
  const linked = db
    .select({ caseId: conversations.caseId })
    .from(conversations)
    .where(eq(conversations.actorId, actorId))
    .all();
  const closed = linked.flatMap(({ caseId }) => {
    const caseRow = caseId === null ? undefined : findCase(db, caseId);
    return caseRow === undefined || !isFinished(stageOf(caseRow)) ? [] : [closedRow(db, caseRow)];
  });
  return closed
    .filter((row) => simMs - row.closedSimMs <= RECENT_CLOSED_SIM_MS)
    .sort((a, b) => b.closedSimMs - a.closedSimMs)
    .slice(0, MAX_CLOSED_CASES);
}

/** A closed case as the prompt lists it. */
export function asClosedCase(row: ClosedCaseRow, simMs: number, contractors: Directory) {
  const closedDaysAgo = Math.max(0, Math.floor((simMs - row.closedSimMs) / MS_PER_DAY));
  const listed: ClosedCase = { id: row.caseRow.id, title: row.caseRow.title, closedDaysAgo };
  const { contractorId } = row;
  return contractorId === undefined
    ? listed
    : { ...listed, contractor: nameOf(contractorId, contractors) };
}

/**
 * For a recurrence: the contractor who did the closed case's work, while it is still within
 * RECENT_CLOSED_SIM_MS (their warranty), to be asked first.
 */
export function warrantyPreference(
  db: Queryable,
  caseRow: CaseRow,
  simMs: number,
): Preference | undefined {
  const related = caseRow.relatedCaseId === null ? undefined : findCase(db, caseRow.relatedCaseId);
  if (related === undefined) {
    return undefined;
  }
  const { contractorId, closedSimMs } = closedRow(db, related);
  if (contractorId === undefined || simMs - closedSimMs > RECENT_CLOSED_SIM_MS) {
    return undefined;
  }
  const why = `did the work on ${related.id}, closed within 90 days: asked first (warranty)`;
  return { contractorId, why, reason: "WARRANTY_CONTRACTOR_FIRST" };
}

/** The case's closing moment (its last event, in sim time) and who did its work. */
function closedRow(db: Queryable, caseRow: CaseRow): ClosedCaseRow {
  const last = db
    .select({ simMs: max(events.simMs) })
    .from(events)
    .where(eq(events.caseId, caseRow.id))
    .get();
  const contractorId = acceptedOrderOn(db, caseRow.id)?.contractorId;
  return { caseRow, closedSimMs: last?.simMs ?? 0, contractorId };
}

/** The case's latest order a contractor took on (and did not have called off). */
function acceptedOrderOn(db: Queryable, caseId: string): WorkOrderRow | undefined {
  return db
    .select()
    .from(workOrders)
    .where(and(eq(workOrders.caseId, caseId), eq(workOrders.status, "accepted")))
    .orderBy(desc(workOrders.createdAt))
    .get();
}

function nameOf(contractorId: string, contractors: Directory): string {
  return contractors.find((listed) => listed.id === contractorId)?.name ?? contractorId;
}
