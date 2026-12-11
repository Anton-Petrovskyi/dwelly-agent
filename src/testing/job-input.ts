// Decision inputs for the job-policy tests: a message from one role, with these mentions, on a
// case at a given stage that holds FlowFix's £180 order, plus a way to read decisions as short
// strings. Shared so each policy test states only what differs.

import type { Action, DecisionInput } from "../core/decision";
import type { JobSnapshot, OrderSnapshot } from "../core/job-types";
import type { Stage } from "../core/stages";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "./fake-model";

export const FLOWFIX_ORDER: OrderSnapshot = {
  contractorName: "FlowFix Plumbing Ltd",
  costGbp: 180,
  landlordApproved: false,
  slot: null,
  proposedSlot: null,
  optionCostsGbp: [],
};

/**
 * `order: null`: no work order on the case yet. `urgent`: the case is an emergency. `trade`:
 * the trade the case's job needs (a plumber's, unless set).
 */
export type JobSetup = {
  role: string;
  stage: Stage;
  trade?: string | null;
  order?: Partial<OrderSnapshot> | null;
  job?: Partial<Omit<JobSnapshot, "order">>;
  urgent?: boolean;
};

/** A message that reports no new problem, unless `extra` says otherwise. */
export function jobInput(
  mentions: Understanding["mentions"],
  setup: JobSetup,
  extra: Partial<Understanding> = {},
): DecisionInput {
  const job: JobSnapshot = {
    order: setup.order === null ? undefined : { ...FLOWFIX_ORDER, ...setup.order },
    capGbp: undefined,
    sent: [],
    fromOrderContractor: setup.role === "contractor",
    ...setup.job,
  };
  return {
    case: {
      stage: setup.stage,
      urgency: setup.urgent ? "emergency" : "medium",
      trade: setup.trade === undefined ? "plumber" : setup.trade,
    },
    actorRole: setup.role,
    understanding: { ...LEAK_UNDERSTANDING, is_maintenance_report: false, mentions, ...extra },
    facts: { senderIsReporter: setup.role === "tenant" },
    job,
  };
}

/** "patch_work_order", "message:landlord:approval_request", ... */
export function described(actions: Action[]): string[] {
  return actions.map((action) =>
    action.type === "message" ? `message:${action.to}:${action.purpose}` : action.type,
  );
}
