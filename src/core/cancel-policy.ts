// Calling a job off: the tenant no longer needs it, or the landlord gives a final no. Whoever
// is involved hears it once, our record of the order says it is off (the API has no cancel),
// and the case closes in the world. Before a work order exists only the tenant is involved.
// Letting a contractor go for a second quote is a call-off that keeps the case open. Pure: no IO.

import type { Action, DecisionInput, MessageAction, Reason } from "./decision";
import { jobOf, messageTo, type Outcome } from "./policy-parts";
import { isBeforeWorldCase, transition } from "./stages";

const CANCELLED_BY_TENANT = "The tenant has told us the job is no longer needed.";
const DECLINED_BY_LANDLORD = "The landlord has decided not to go ahead with the work.";
const ANOTHER_QUOTE = "The landlord has decided to get another quote for this job.";

/** The reporter cancels: close politely; with an order, tell the contractor and the landlord. */
export function tenantCancels(input: DecisionInput): Outcome | undefined {
  if (!transition(input.case.stage, "closed").ok) {
    return undefined;
  }
  const reply = messageTo("sender", "cancel_confirmed", {});
  const hasOrder = jobOf(input).order !== undefined;
  const others = hasOrder
    ? [jobOff("contractor", CANCELLED_BY_TENANT), jobOff("landlord", CANCELLED_BY_TENANT)]
    : [];
  return callOff(input, { told: [reply, ...others], reason: "TENANT_CANCELLED" });
}

/** The landlord's final no: the tenant hears it honestly and the contractor stands down. */
export function landlordDeclines(input: DecisionInput): Outcome {
  const tenant = messageTo("reporter", "landlord_declined", {}, { proactive: true });
  const contractor = jobOff("contractor", DECLINED_BY_LANDLORD);
  return callOff(input, { told: [tenant, contractor], reason: "LANDLORD_DECLINED" });
}

/**
 * The landlord refused the price and the contractor offered nothing cheaper: we let them go
 * politely, tell the landlord, and the case goes back to selection, where the next-best
 * contractor of the trade is asked for a quote (the one let go is excluded).
 */
export function secondQuote(input: DecisionInput): Outcome {
  const order = jobOf(input).order;
  const facts = { contractorName: order?.contractorName, costGbp: order?.costGbp ?? undefined };
  const actions: Action[] = [
    jobOff("contractor", ANOTHER_QUOTE),
    { type: "cancel_order" },
    messageTo("landlord", "second_quote", facts, { proactive: true }),
  ];
  return { actions, nextStage: "selecting_contractor", reasons: ["SECOND_QUOTE_REQUESTED"] };
}

type CallOff = { told: MessageAction[]; reason: Reason };

function callOff(input: DecisionInput, { told, reason }: CallOff): Outcome {
  const actions: Action[] = [...told];
  if (jobOf(input).order !== undefined) {
    actions.push({ type: "cancel_order" });
  }
  if (!isBeforeWorldCase(input.case.stage)) {
    actions.push({ type: "patch_case", changes: { status: "closed" } });
  }
  return { actions, nextStage: "closed", reasons: [reason] };
}

function jobOff(to: "contractor" | "landlord", why: string): MessageAction {
  return messageTo(to, "job_cancelled", { nextStep: why }, { proactive: true });
}
