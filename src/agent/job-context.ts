// What the job policy needs to know about a case beyond the message itself, read once per
// message: its live work order, the landlord and their standing cap, what we already asked,
// what the order's trade usually costs, and whether a contractor writing is the one holding the
// order. It also names the people a job message may go to (the contractor on the order, the
// landlord), and flags a decision that needs a landlord when we have never heard from one.

import type { Contractor } from "../core/contractor-choice";
import type { CostNorms } from "../core/cost-norms";
import type { Decision } from "../core/decision";
import type { JobSnapshot } from "../core/job-types";
import { LANDLORD_ROLE } from "../core/roles";
import type { Queryable } from "../db/client";
import { type CaseRow, lastSentAt, type Person, sentPurposes } from "./case-store";
import type { StoredEvent } from "./event-store";
import { capOf, landlordOf } from "./landlord-store";
import { contractorPerson } from "./stage-messages";
import { liveOrderOn, type WorkOrderRow } from "./work-order-store";

export type JobContext = {
  snapshot: JobSnapshot;
  order: WorkOrderRow | undefined;
  contractor: Person | undefined;
  landlord: Person | undefined;
};

type About = { caseRow: CaseRow | undefined; event: StoredEvent };
/** What the agent knows beyond the db: the directory and each trade's usual cost. */
type Known = { contractors: readonly Contractor[]; costNorms: CostNorms };

export function jobContextFor(db: Queryable, { caseRow, event }: About, known: Known): JobContext {
  const order = caseRow === undefined ? undefined : liveOrderOn(db, caseRow.id);
  const contractor =
    order === undefined ? undefined : contractorPerson(order.contractorId, known.contractors);
  const landlord = landlordOf(db, caseRow);
  const snapshot: JobSnapshot = {
    order: order === undefined ? undefined : orderSnapshot(order, contractor?.name),
    capGbp: capFor(db, event, landlord),
    sent: caseRow === undefined ? [] : sentForJob(db, caseRow.id, order),
    fromOrderContractor: order !== undefined && event.actorId === order.contractorId,
    normGbp: order === undefined ? undefined : normFor(order, known),
  };
  return { snapshot, order, contractor, landlord };
}

/**
 * What we said about this order: after a second quote or a correction, the new contractor's
 * quote goes through push-back and options afresh. A warranty callback starts afresh the same
 * way: only what was said since it began counts, so its slot flow asks again as the first did.
 */
function sentForJob(db: Queryable, caseId: string, order: WorkOrderRow | undefined): string[] {
  const callbackAt = lastSentAt(db, caseId, "work_callback");
  const since = [order?.createdAt, callbackAt]
    .filter((at) => at !== undefined)
    .sort()
    .at(-1);
  return sentPurposes(db, caseId, since);
}

/** The usual cost of the trade of the contractor holding the order, if the archive has it. */
function normFor(order: WorkOrderRow, { contractors, costNorms }: Known): number | undefined {
  const trade = contractors.find((listed) => listed.id === order.contractorId)?.trade;
  return trade === undefined ? undefined : costNorms.get(trade);
}

function orderSnapshot(order: WorkOrderRow, contractorName = "the contractor") {
  return {
    contractorName,
    costGbp: order.costEstimateGbp,
    landlordApproved: order.landlordApproved === true,
    slot: order.slot,
    proposedSlot: order.proposedSlot,
    optionCostsGbp: order.optionCostsGbp ?? [],
  };
}

/** The cap of the landlord writing, or of the case's landlord. */
function capFor(db: Queryable, event: StoredEvent, landlord: Person | undefined) {
  const landlordId = event.actorRole === LANDLORD_ROLE ? event.actorId : landlord?.actorId;
  return landlordId == null ? undefined : capOf(db, landlordId);
}

/**
 * A decision that writes to or waits on the landlord when no landlord has ever written to us:
 * the request can't go out, so the decision says so (`NO_LANDLORD_KNOWN`) and the case is
 * flagged for a person, never silently skipped.
 */
export function flagMissingLandlord(decision: Decision, job: JobContext): Decision {
  const needsLandlord = decision.actions.some(
    (action) =>
      (action.type === "message" && action.to === "landlord") ||
      action.type === "wait_for_landlord",
  );
  if (!needsLandlord || job.landlord !== undefined) {
    return decision;
  }
  return { ...decision, reasons: [...decision.reasons, "NO_LANDLORD_KNOWN"] };
}
