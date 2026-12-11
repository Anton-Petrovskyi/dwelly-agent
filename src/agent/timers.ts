// Fires the waits that have fallen due by the world's sim time, once each. A `kind → fire`
// registry says what silence means: a contractor gets one chase, then is let go politely (the
// case goes back to selection, where the next order is raised); a landlord gets one reminder,
// then the case is flagged for a person; so do the waits on a reply the job needs (a quote, the
// tenant's answer about a time, a visit confirmation: src/core/reply-waits.ts), except a
// tenant silent after the work, whose case is closed. A wait whose reply already came (its
// order is no longer pending, the case has moved on) is cancelled, traced, and does nothing.

import { onContractorSilent, onLandlordSilent, type StageStep } from "../core/contractor-stage";
import { isReplyWait, onReplySilent, type SilentStep, waitFor } from "../core/reply-waits";
import { LANDLORD_ROLE, UNKNOWN_NAME } from "../core/roles";
import type { Queryable } from "../db/client";
import { type CaseRow, findCase, lastSentAt, reporterOf, stageOf, updateCase } from "./case-store";
import { type Cause, traceForCause } from "./cause";
import type { Parties } from "./outgoing";
import { type AlsoInTransaction, commitStage } from "./stage-commit";
import { contractorPerson, prepareStageMessages } from "./stage-messages";
import { cancelTimers, dueTimers, settleTimer, startTimer, type TimerRow } from "./timer-store";
import { stageContextFor, type TurnContext, traceSinkFor } from "./turn-context";
import { findOrder, liveOrderOn, setOrderStatus } from "./work-order-store";

type Firing = { turn: TurnContext; timer: TimerRow };
type Fire = (firing: Firing) => Promise<void>;

const FIRES: Readonly<Record<TimerRow["kind"], Fire>> = {
  contractor_silent: fireContractorSilent,
  landlord_silent: fireLandlordSilent,
  quote_silent: fireReplyWait,
  slot_request_silent: fireReplyWait,
  tenant_slot_silent: fireReplyWait,
  visit_unconfirmed: fireReplyWait,
  resolved_check: fireReplyWait,
};

const LANDLORD = { role: LANDLORD_ROLE, name: UNKNOWN_NAME };
/** A landlord wait means something only while the case still waits on them. */
const AWAITING_LANDLORD = "awaiting_landlord";

export async function checkTimers(turn: TurnContext): Promise<void> {
  for (const timer of dueTimers(turn.db, turn.simMs)) {
    await FIRES[timer.kind]({ turn, timer });
  }
}

async function fireContractorSilent({ turn, timer }: Firing): Promise<void> {
  const order = timer.workOrderId === null ? undefined : findOrder(turn.db, timer.workOrderId);
  const caseRow = findCase(turn.db, timer.caseId);
  if (order?.status !== "pending" || caseRow === undefined) {
    cancelStale({ turn, timer }, `order is ${order?.status ?? "missing"}`);
    return;
  }
  const step = onContractorSilent(stageOf(caseRow), caseRow.urgency, timer.round);
  const abandon = step.reasons.includes("ABANDON_CONTRACTOR_SILENT");
  await commitFiring(
    { turn, timer },
    {
      caseRow,
      step,
      parties: { contractor: contractorPerson(order.contractorId, turn.services.directory.list()) },
      also: (tx) =>
        abandon
          ? setOrderStatus(tx, order.id, "abandoned", turn.now())
          : startNextRound(tx, { turn, timer }),
    },
  );
}

async function fireLandlordSilent({ turn, timer }: Firing): Promise<void> {
  const caseRow = findCase(turn.db, timer.caseId);
  if (caseRow === undefined || stageOf(caseRow) !== AWAITING_LANDLORD) {
    cancelStale({ turn, timer }, `case is ${caseRow === undefined ? "missing" : caseRow.stage}`);
    return;
  }
  const step = onLandlordSilent(stageOf(caseRow), timer.round);
  const giveUp = step.reasons.includes("LANDLORD_SILENT_NEEDS_ATTENTION");
  await commitFiring(
    { turn, timer },
    {
      caseRow,
      step,
      parties: { landlord: { actorId: timer.actorId, ...LANDLORD } },
      needsAttention: giveUp,
      also: (tx) => {
        if (!giveUp) startNextRound(tx, { turn, timer });
      },
    },
  );
}

/** One reminder to whoever we wait on, then a person (or a close); nothing once moved on. */
async function fireReplyWait({ turn, timer }: Firing): Promise<void> {
  const caseRow = findCase(turn.db, timer.caseId);
  const wait = timer.kind;
  if (!isReplyWait(wait) || caseRow === undefined || stageOf(caseRow) !== waitFor(wait).stage) {
    cancelStale({ turn, timer }, `case is ${caseRow?.stage ?? "missing"}`);
    return;
  }
  const returnVisit = lastSentAt(turn.db, caseRow.id, "work_callback") !== undefined;
  const step = onReplySilent(wait, timer.round, returnVisit ? { returnVisit } : {});
  const order = liveOrderOn(turn.db, caseRow.id);
  const directory = turn.services.directory.list();
  const contractor =
    order === undefined ? undefined : contractorPerson(order.contractorId, directory);
  await commitFiring(
    { turn, timer },
    {
      caseRow,
      step,
      parties: { contractor },
      needsAttention: step.needsAttention,
      also: (tx) => afterSilentRound(tx, { turn, timer }, step),
    },
  );
}

/** The next round after a reminder; a close ends the case in the world and every wait on it. */
function afterSilentRound(tx: Queryable, firing: Firing, step: SilentStep): void {
  const { turn, timer } = firing;
  if (step.closesCase) {
    const request = { body: { status: "closed" as const } };
    const enqueue = stageContextFor(turn, causeOf(firing)).enqueue;
    enqueue("patch_case:status", { kind: "patch_case", caseId: timer.caseId, request });
    updateCase(tx, timer.caseId, { status: "closed" }, turn.now());
    cancelTimers(tx, { caseId: timer.caseId }, turn.now());
    return;
  }
  if (!step.needsAttention) startNextRound(tx, firing);
}

/** What a firing decided, and the writes it adds to the commit. */
type Fired = {
  caseRow: CaseRow;
  step: StageStep;
  parties: Parties;
  needsAttention?: boolean;
  also: AlsoInTransaction;
};

async function commitFiring({ turn, timer }: Firing, fired: Fired): Promise<void> {
  const { caseRow, step } = fired;
  const cause = causeOf({ turn, timer });
  const ready = await prepareStageMessages(
    step.messages,
    { caseRow, parties: { reporter: reporterOf(turn.db, caseRow), ...fired.parties } },
    { draft: turn.services.draft, trace: traceSinkFor(turn, cause, caseRow.id) },
  );
  const data = {
    timerId: timer.id,
    kind: timer.kind,
    round: timer.round,
    dueSimMs: timer.dueSimMs,
  };
  const trace = { step: "timer.fired", data };
  const record = { cause, caseRow, step, ready, trace, needsAttention: fired.needsAttention };
  commitStage(stageContextFor(turn, cause), record, (tx) => {
    settleTimer(tx, timer.id, "fired", turn.now());
    fired.also(tx);
  });
}

/** The same wait once more: after the chase or reminder, before we act. */
function startNextRound(tx: Queryable, { turn, timer }: Firing): void {
  const next = {
    caseId: timer.caseId,
    kind: timer.kind,
    actorId: timer.actorId,
    workOrderId: timer.workOrderId ?? undefined,
    subject: timer.subject ?? undefined,
    round: timer.round + 1,
    waitMs: timer.waitMs,
    fromSimMs: turn.simMs,
  };
  startTimer(tx, next, turn.now());
}

function cancelStale({ turn, timer }: Firing, why: string): void {
  const cause = causeOf({ turn, timer });
  turn.db.transaction((tx) => {
    settleTimer(tx, timer.id, "cancelled", turn.now());
    traceForCause(tx, cause, timer.caseId)("timer.stale", { timerId: timer.id, why }, turn.now());
  });
}

function causeOf({ turn, timer }: Firing): Cause {
  return { key: `timer:${timer.id}`, simMs: turn.simMs };
}
