// Applies one decision in one transaction: the case (opened if this message starts one), the
// actor's link to it, its stage, status, urgency, job needs and hazards seen, every outbox
// intent and job write in the policy's order, the message-budget log and the traces that
// explain it all (with any mitigation the message reported). A
// landlord's answer ends our wait on them; a closed case ends every wait. Either all of it is
// on disk or none. Intents name our case id; the outbox resolves the world's id when it sends.

import { caseText } from "../core/case-text";
import type { CaseStatus, Decision, Reason } from "../core/decision";
import { hazardsAfter } from "../core/hazards";
import { endedWaits } from "../core/reply-waits";
import { LANDLORD_ROLE, UNKNOWN_ROLE } from "../core/roles";
import { isBeforeWorldCase } from "../core/stages";
import type { Understanding, Urgency } from "../llm/understanding";
import type { EventIntent } from "../world/outbox-types";
import {
  assignEventToCase,
  type CaseRow,
  linkActor,
  openCase,
  reporterOf,
  updateCase,
} from "./case-store";
import { eventCause, traceForCause } from "./cause";
import type { StoredEvent } from "./event-store";
import type { HandlerContext } from "./handlers";
import { applyJobAction, isJobAction } from "./job-commit";
import type { JobContext } from "./job-context";
import { jobNeedsAfter } from "./job-needs";
import type { ReadyAction } from "./outgoing";
import type { Route } from "./router";
import { enqueueMessage } from "./send-message";
import { cancelTimers } from "./timer-store";

export type DecisionRecord = {
  event: StoredEvent;
  understanding: Understanding;
  route: Route;
  caseRow: CaseRow | undefined;
  decision: Decision;
  ready: ReadyAction[];
  job: JobContext;
};

type Context = Pick<HandlerContext, "db" | "enqueue" | "now">;
type Keyed = { localKey: string; intent: EventIntent };

/**
 * Decisions that hand the case to a person: no landlord to ask, a fix that failed twice, the
 * landlord's answer on an improvement request, a threat of harm, a tenant who keeps demanding.
 */
const FLAGGING_REASONS: readonly Reason[] = [
  "NO_LANDLORD_KNOWN",
  "WORK_NOT_FIXED_AGAIN",
  "IMPROVEMENT_LANDLORD_REPLIED",
  "HOSTILE_THREAT_FLAGGED",
  "PERSISTENT_PRIORITY_DEMAND",
];

export function commitDecision(ctx: Context, record: DecisionRecord): void {
  ctx.db.transaction((tx) => {
    const inTx = { ...ctx, db: tx };
    const caseRow = record.caseRow ?? openCaseIfDecided(inTx, record);
    if (caseRow !== undefined) {
      updateCaseFor(inTx, caseRow, record);
    }
    for (const action of record.ready) {
      enqueueAction(inTx, record, { action, caseRow });
    }
    traceDecision(inTx, record, caseRow?.id);
  });
}

function openCaseIfDecided(ctx: Context, record: DecisionRecord): CaseRow | undefined {
  if (record.decision.nextStage === "new") {
    return undefined;
  }
  const input = {
    title: caseText(record.understanding, record.understanding.urgency).title,
    urgency: record.understanding.urgency,
    stage: record.decision.nextStage,
    openedByEventId: record.event.id,
    relatedCaseId: record.route.relatedCaseId,
    hazards: hazardsAfter(null, record.understanding.safety_risk),
  };
  const opened = openCase(ctx.db, input, ctx.now());
  const data = { title: opened.title, relatedCaseId: opened.relatedCaseId };
  traceStep(ctx, record, { step: "case.opened", caseId: opened.id, data });
  return opened;
}

function updateCaseFor(ctx: Context, caseRow: CaseRow, record: DecisionRecord): void {
  const { event, decision } = record;
  if (event.actorId !== null) {
    const actorRole = event.actorRole ?? UNKNOWN_ROLE;
    linkActor(ctx.db, { actorId: event.actorId, actorRole, caseId: caseRow.id }, ctx.now());
  }
  assignEventToCase(ctx.db, event.id, caseRow.id);
  endWaits(ctx, caseRow, record);
  const title = titleAfter(record) ?? caseRow.title;
  const urgency = urgencyAfter(record) ?? caseRow.urgency;
  const status = statusAfter(record) ?? caseRow.status;
  const job = jobNeedsAfter(record, caseRow) ?? caseRow.job;
  const hazards = hazardsAfter(caseRow.hazards, record.understanding.safety_risk);
  const flagged = decision.reasons.some((reason) => FLAGGING_REASONS.includes(reason));
  const needsAttention = caseRow.needsAttention || flagged;
  const changes = {
    stage: decision.nextStage,
    title,
    urgency,
    status,
    job,
    needsAttention,
    hazards,
  };
  updateCase(ctx.db, caseRow.id, changes, ctx.now());
}

/**
 * The title the world case carries: written from the problem as it stands when the case reaches
 * the world (so an answer to our questions, or a correction, names the real fault), and
 * rewritten when the tenant corrects it later.
 */
function titleAfter({ decision, understanding }: DecisionRecord): string | undefined {
  for (const action of decision.actions) {
    if (action.type === "create_case") return caseText(understanding, action.urgency).title;
    if (action.type === "patch_case" && action.changes.title) return action.changes.title;
  }
  return undefined;
}

/** What the world was told, or the provisional judgement while no world case exists. */
function urgencyAfter({ decision, understanding }: DecisionRecord): Urgency | undefined {
  for (const action of decision.actions) {
    if (action.type === "create_case") return action.urgency;
    if (action.type === "patch_case" && action.changes.urgency) return action.changes.urgency;
  }
  return isBeforeWorldCase(decision.nextStage) ? understanding.urgency : undefined;
}

/** The world status the decision patches, if any. */
function statusAfter({ decision }: DecisionRecord): CaseStatus | undefined {
  for (const action of decision.actions) {
    if (action.type === "patch_case" && action.changes.status) return action.changes.status;
  }
  return undefined;
}

/**
 * A landlord's answer to a spend question ends our wait on them; a decision that moves the case
 * on or answers a reply wait ends that wait; any word from the reporter ends the wait for their
 * word on the finished work; a closed case ends all.
 */
function endWaits(ctx: Context, caseRow: CaseRow, record: DecisionRecord): void {
  const { nextStage, reasons } = record.decision;
  if (nextStage === "closed") {
    cancelTimers(ctx.db, { caseId: caseRow.id }, ctx.now());
    return;
  }
  for (const kind of endedWaits(nextStage, reasons)) {
    cancelTimers(ctx.db, { caseId: caseRow.id, kind }, ctx.now());
  }
  if (reporterOf(ctx.db, caseRow)?.actorId === record.event.actorId) {
    cancelTimers(ctx.db, { caseId: caseRow.id, kind: "resolved_check" }, ctx.now());
  }
  const approval = record.understanding.mentions.approval;
  const answered = approval !== undefined && approval !== "none";
  if (record.event.actorRole === LANDLORD_ROLE && answered) {
    cancelTimers(ctx.db, { caseId: caseRow.id, kind: "landlord_silent" }, ctx.now());
  }
}

type ActionOnCase = { action: ReadyAction; caseRow: CaseRow | undefined };

function enqueueAction(ctx: Context, record: DecisionRecord, { action, caseRow }: ActionOnCase) {
  if (isJobAction(action)) {
    applyJobAction(ctx, action, { event: record.event, caseRow, job: record.job });
    return;
  }
  if (action.type === "send") {
    const stage = record.decision.nextStage;
    const cause = eventCause(record.event);
    enqueueMessage(ctx, { message: action, caseId: caseRow?.id, stage, cause });
    return;
  }
  const { localKey, intent } = intentFor(record, { action, caseRow });
  ctx.enqueue(localKey, intent);
}

type CaseAction = Extract<ReadyAction, { type: "create_case" | "patch_case" }>;

function intentFor(
  record: DecisionRecord,
  { action, caseRow }: { action: CaseAction; caseRow: CaseRow | undefined },
): Keyed {
  const caseId = caseRow?.id;
  if (action.type === "create_case") {
    const body = { ...caseText(record.understanding, action.urgency), urgency: action.urgency };
    return { localKey: "create_case", intent: { kind: "create_case", caseId, request: { body } } };
  }
  const localKey = `patch_case:${Object.keys(action.changes).join("+")}`;
  return { localKey, intent: { kind: "patch_case", caseId, request: { body: action.changes } } };
}

type TraceStep = { step: string; caseId: string | undefined; data: object };

function traceStep(ctx: Context, record: DecisionRecord, { step, caseId, data }: TraceStep) {
  traceForCause(ctx.db, eventCause(record.event), caseId)(step, data, ctx.now());
}

function traceDecision(ctx: Context, record: DecisionRecord, caseId: string | undefined) {
  const { route, decision } = record;
  traceStep(ctx, record, {
    step: "route.decided",
    caseId,
    data: { caseId, reasons: route.reasons },
  });
  const data = {
    caseId,
    nextStage: decision.nextStage,
    stagePath: decision.stagePath,
    reasons: decision.reasons,
    actions: decision.actions.map(describeAction),
    mitigation: record.understanding.mitigation ?? undefined,
  };
  traceStep(ctx, record, { step: "policy.decided", caseId, data });
}

/** "create_case", "patch_case", or "message:sender:case_opened". */
function describeAction(action: Decision["actions"][number]): string {
  return action.type === "message" ? `message:${action.to}:${action.purpose}` : action.type;
}
