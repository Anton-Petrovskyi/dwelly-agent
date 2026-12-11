// Raises a work order for every case waiting in `selecting_contractor`: a new case, or one whose
// contractor declined or was let go. It runs every loop turn, so whatever sent the case back to
// selection, the next order goes out the same way (a recurrence asks the contractor who did the
// earlier work first, under warranty; then one the tenant named), and a crash before the commit
// just raises it on the next turn (the order id is the case's n-th, so it is the same row).
// Never two pending orders on one case: a case with one is skipped. After the session ended, a
// case that never reached the world gets no order (it could never be sent): it is set aside.

import {
  type Choice,
  type Contractor,
  chooseContractors,
  type JobNeeds,
  type Preference,
} from "../core/contractor-choice";
import { onChosen, onNoCandidate, silenceWaitMs } from "../core/contractor-stage";
import type { Reason } from "../core/decision";
import { requestedPreference } from "../core/requested-contractor";
import { isSessionEnded } from "../db/agent-state";
import type { Queryable } from "../db/client";
import { warrantyPreference } from "./case-memory";
import { type CaseRow, openCases, reporterOf, stageOf, updateCase } from "./case-store";
import { type Cause, traceForCause } from "./cause";
import { commitStage } from "./stage-commit";
import { prepareStageMessages } from "./stage-messages";
import { startTimer } from "./timer-store";
import { stageContextFor, type TurnContext, traceSinkFor } from "./turn-context";
import { exclusionsFrom, insertOrder, nextOrderId, ordersOf } from "./work-order-store";

const NO_NEEDS: JobNeeds = { trade: null, needsGasSafe: false, security: false };
const SELECTING = "selecting_contractor";

/** `preferred`: whom to ask first if they fit, most important first (see preferencesFor). */
type Raise = {
  caseRow: CaseRow;
  orderId: string;
  cause: Cause;
  choice: Choice;
  preferred: Preference[];
};

export async function raisePendingOrders(turn: TurnContext): Promise<void> {
  const sessionEnded = isSessionEnded(turn.db);
  for (const caseRow of casesWaitingForOrder(turn.db)) {
    if (sessionEnded && caseRow.worldCaseId === null) {
      setAside(turn, caseRow);
      continue;
    }
    const raise = planRaise(turn, caseRow);
    if (raise !== undefined) await commitRaise(turn, raise);
  }
}

/** Flagged for a person (so it is not picked up again) and traced once. */
function setAside(turn: TurnContext, caseRow: CaseRow): void {
  const cause = { key: `raise:${caseRow.id}`, simMs: turn.simMs };
  const reasons: Reason[] = ["SESSION_ENDED_NO_NEW_WORK"];
  turn.db.transaction((tx) => {
    updateCase(tx, caseRow.id, { needsAttention: true }, turn.now());
    traceForCause(tx, cause, caseRow.id)("raise.skipped", { reasons }, turn.now());
  });
}

/** Cases in selection that a person isn't already handling. */
function casesWaitingForOrder(db: Queryable): CaseRow[] {
  return openCases(db).filter((row) => row.stage === SELECTING && !row.needsAttention);
}

/** The ranked choice for the case's next order, or nothing while an order is pending. */
function planRaise(turn: TurnContext, caseRow: CaseRow): Raise | undefined {
  const orders = ordersOf(turn.db, caseRow.id);
  if (orders.some((order) => order.status === "pending")) {
    return undefined;
  }
  const orderId = nextOrderId(caseRow.id, orders);
  const contractors = turn.services.directory.list();
  const preferred = preferencesFor(turn, caseRow, contractors);
  const choice = chooseContractors({
    contractors,
    job: caseRow.job ?? NO_NEEDS,
    urgency: caseRow.urgency,
    excluded: exclusionsFrom(orders),
    preferred,
  });
  const cause = { key: `raise:${orderId}`, simMs: turn.simMs };
  return { caseRow, orderId, cause, choice, preferred };
}

/**
 * The warranty contractor comes before the one the tenant named: they fix their own work at no
 * cost to the landlord. The ranking skips either if they no longer fit or are out of the running.
 */
function preferencesFor(
  turn: TurnContext,
  caseRow: CaseRow,
  contractors: readonly Contractor[],
): Preference[] {
  const warranty = warrantyPreference(turn.db, caseRow, turn.simMs);
  const requested = requestedPreference(caseRow.job?.requestedContractor, contractors);
  return [warranty, requested].filter((preference) => preference !== undefined);
}

async function commitRaise(turn: TurnContext, raise: Raise): Promise<void> {
  const { caseRow, cause, choice } = raise;
  const best = choice.ranked[0];
  const stage = stageOf(caseRow);
  const step = best === undefined ? onNoCandidate(stage) : onChosen(stage);
  const preference = raise.preferred.find((entry) => entry.contractorId === best?.contractorId);
  if (preference !== undefined) {
    step.reasons.push(preference.reason);
  }
  const ready = await prepareStageMessages(
    step.messages,
    { caseRow, parties: { reporter: reporterOf(turn.db, caseRow) } },
    { draft: turn.services.draft, trace: traceSinkFor(turn, cause, caseRow.id) },
  );
  const ctx = stageContextFor(turn, cause);
  const trace = {
    step: "contractor.chosen",
    data: { chosen: best?.contractorId ?? null, ...choice },
  };
  commitStage(
    ctx,
    { cause, caseRow, step, ready, trace, needsAttention: best === undefined },
    (tx) => {
      if (best !== undefined) placeOrder(tx, turn, { raise, contractorId: best.contractorId });
    },
  );
}

type Placing = { raise: Raise; contractorId: string };

/** Our order row, its POST (the world case id is filled in at send) and its silence timer. */
function placeOrder(tx: Queryable, turn: TurnContext, { raise, contractorId }: Placing): void {
  const { caseRow, orderId, cause } = raise;
  insertOrder(tx, { id: orderId, caseId: caseRow.id, contractorId }, turn.now());
  const request = { workOrderId: orderId, body: { contractor_id: contractorId } };
  stageContextFor(turn, cause).enqueue("create_work_order", {
    kind: "create_work_order",
    caseId: caseRow.id,
    request,
  });
  const timer = {
    caseId: caseRow.id,
    kind: "contractor_silent" as const,
    actorId: contractorId,
    workOrderId: orderId,
    round: 1,
    waitMs: silenceWaitMs(caseRow.urgency),
    fromSimMs: turn.simMs,
  };
  startTimer(tx, timer, turn.now());
}
