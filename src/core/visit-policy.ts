// Once the visit is booked (slot-policy.ts agrees the time): tell the tenant the confirmed time,
// follow the job on site, and close the loop when it is done: the tenant hears what was done,
// the landlord the final cost, and the tenant's thanks closes the case (their silence too, in
// the end: reply-waits.ts). Pure: no IO.

import type { Action, DecisionInput, Reason } from "./decision";
import { jobOf, messageTo, type Outcome, replyIfAsked } from "./policy-parts";

/** The contractor once the visit is booked: confirms it, arrives, or reports the work done. */
export function contractorOnTheJob(input: DecisionInput): Outcome | undefined {
  const { work_status, confirms_slot } = input.understanding.mentions;
  const { stage } = input.case;
  if (work_status === "done") {
    return workDone(input);
  }
  if (work_status === "on_site" && stage === "scheduled") {
    const started: Action = { type: "patch_case", changes: { status: "in_progress" } };
    return { actions: [started], nextStage: "in_progress", reasons: ["CONTRACTOR_ON_SITE"] };
  }
  if (confirms_slot === true && stage === "scheduled") {
    return visitConfirmed(input);
  }
  return undefined;
}

/** The tenant after the work is done: anything but a new problem closes the case quietly. */
export function tenantAfterWork(input: DecisionInput): Outcome | undefined {
  if (input.understanding.is_maintenance_report) {
    return undefined;
  }
  const reply = replyIfAsked(input);
  const close: Action = { type: "patch_case", changes: { status: "closed" } };
  const reasons: Reason[] = ["CASE_CLOSED_TENANT_CONFIRMED", ...reply.reasons];
  return { actions: [close, ...reply.actions], nextStage: "closed", reasons };
}

/** Told once (the contractor may confirm more than once); each confirmation ends our wait. */
function visitConfirmed(input: DecisionInput): Outcome | undefined {
  const { order, sent } = jobOf(input);
  if (order?.slot == null) {
    return undefined;
  }
  if (sent.includes("visit_confirmed")) {
    return { actions: [], nextStage: input.case.stage, reasons: ["VISIT_CONFIRMED"] };
  }
  const facts = { slot: order.slot, contractorName: order.contractorName };
  const told = messageTo("reporter", "visit_confirmed", facts, { proactive: true });
  return { actions: [told], nextStage: input.case.stage, reasons: ["VISIT_CONFIRMED"] };
}

/**
 * Resolved in the world; the tenant hears what was done (and we wait for their word), the
 * landlord the final cost.
 */
function workDone(input: DecisionInput): Outcome {
  const order = jobOf(input).order;
  const finalCost = input.understanding.mentions.cost_gbp;
  const quote = order?.costGbp ?? undefined;
  const differs = finalCost !== undefined && quote !== undefined && finalCost !== quote;
  const contractorName = order?.contractorName;
  const workDone = input.understanding.issue_summary;
  const actions: Action[] = [
    { type: "patch_case", changes: { status: "resolved" } },
    messageTo("reporter", "work_done", { workDone, contractorName }, { proactive: true }),
    { type: "wait_for_reply", wait: "resolved_check" },
  ];
  const reasons: Reason[] = ["WORK_COMPLETED"];
  if (differs) {
    actions.push({ type: "patch_work_order", changes: { cost_estimate_gbp: finalCost } });
    reasons.push("FINAL_COST_DIFFERS");
  }
  const costs = { costGbp: finalCost ?? quote, quoteGbp: differs ? quote : undefined };
  const landlordFacts = { workDone, contractorName, ...costs };
  actions.push(messageTo("landlord", "work_done_landlord", landlordFacts, { proactive: true }));
  return { actions, nextStage: "resolved", reasons };
}
