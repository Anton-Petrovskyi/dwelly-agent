// Applies one contractor-stage decision in one transaction, whatever caused it (an accept or
// decline event, a timer, a case waiting for an order): the caller's own writes (the order, its
// timer), the case's stage, the messages and the trace that explains it, with its reason codes.
// Either all of it is on disk or none, so a crash re-runs the step cleanly.

import type { StageStep } from "../core/contractor-stage";
import type { Db, Queryable } from "../db/client";
import { type CaseRow, updateCase } from "./case-store";
import { type Cause, traceForCause } from "./cause";
import type { ReadyMessage } from "./outgoing";
import { type Enqueue, enqueueMessage } from "./send-message";

export type StageContext = { db: Db; enqueue: Enqueue; now: () => number };

type StageRecord = {
  cause: Cause;
  caseRow: CaseRow;
  step: StageStep;
  ready: ReadyMessage[];
  /** The trace step ("contractor.chosen", "work_order.decided", "timer.fired") and its data. */
  trace: { step: string; data: object };
  /** Flags the case for a person (nobody fits, the landlord never answered). */
  needsAttention?: boolean;
};

/** The caller's own writes, made inside the same transaction. */
export type AlsoInTransaction = (tx: Queryable) => void;

export function commitStage(ctx: StageContext, record: StageRecord, also: AlsoInTransaction) {
  ctx.db.transaction((tx) => {
    const inTx = { ...ctx, db: tx };
    also(tx);
    const { caseRow, step } = record;
    const needsAttention = record.needsAttention === true || caseRow.needsAttention;
    updateCase(tx, caseRow.id, { stage: step.nextStage, needsAttention }, ctx.now());
    for (const message of record.ready) {
      const sending = { message, caseId: caseRow.id, stage: step.nextStage, cause: record.cause };
      enqueueMessage(inTx, sending);
    }
    traceStage(tx, record, ctx.now());
  });
}

function traceStage(tx: Queryable, record: StageRecord, nowMs: number): void {
  const { step, caseRow } = record;
  const data = {
    caseId: caseRow.id,
    ...record.trace.data,
    nextStage: step.nextStage,
    stagePath: step.stagePath,
    reasons: step.reasons,
    actions: step.messages.map((message) => `message:${message.to}:${message.purpose}`),
  };
  traceForCause(tx, record.cause, caseRow.id)(record.trace.step, data, nowMs);
}
