// The reporter corrects the fault they reported ("scrap that, it's the tap, not the light").
// That is a correction, not a cancel: the case is rewritten (title, description, urgency) and
// the tenant told. When the trade changes, the contractor holding the wrong job hears it is
// withdrawn, our order is cancelled and the case goes back to selection; a landlord already
// asked about the wrong job is told, and the new contractor's quote goes to them afresh. Pure.

import { caseText } from "./case-text";
import type { Action, DecisionInput, MessageAction } from "./decision";
import { stageStatus } from "./next-steps";
import { isExternalEmergency, jobOf, messageTo, type Outcome, safetyFor } from "./policy-parts";
import { isBeforeWorldCase, type Stage } from "./stages";
import { triage } from "./triage";

/** World-case stages where the job can still change: the work has not started. */
const CORRECTABLE: readonly Stage[] = [
  "case_open",
  "selecting_contractor",
  "awaiting_acceptance",
  "awaiting_quote",
  "awaiting_landlord",
  "scheduling",
  "scheduled",
];
const WITHDRAWN =
  "The tenant has corrected their report: the fault needs a different trade, so this job is withdrawn.";
const QUOTE_WITHDRAWN =
  "The tenant has corrected their report, so the quote we sent you is withdrawn. We will send you a quote for the right job.";
const NEW_CONTRACTOR = "We are finding the right contractor for it now.";

/** A correction flag, or a cancel that names a new fault for another trade. */
export function isCorrection({ understanding, case: snapshot }: DecisionInput): boolean {
  const { correction, cancellation } = understanding.mentions;
  if (correction === true) {
    return true;
  }
  const namesNewFault = cancellation === true && understanding.is_maintenance_report;
  return namesNewFault && understanding.trade !== null && understanding.trade !== snapshot.trade;
}

/** Undefined when another rule owns the message: an emergency, or work already under way. */
export function tenantCorrects(input: DecisionInput): Outcome | undefined {
  const { stage } = input.case;
  if (isExternalEmergency(input.understanding)) {
    return undefined;
  }
  if (isBeforeWorldCase(stage)) {
    const judged = triage(input);
    return { ...judged, reasons: ["TENANT_CORRECTED_FAULT", ...judged.reasons] };
  }
  return CORRECTABLE.includes(stage) ? rewriteCase(input) : undefined;
}

function rewriteCase(input: DecisionInput): Outcome {
  const { understanding } = input;
  const { urgency } = understanding;
  const changes = { ...caseText(understanding, urgency), urgency };
  const newTrade = understanding.trade !== input.case.trade;
  const moved = newTrade && jobOf(input).order !== undefined;
  const actions: Action[] = [{ type: "patch_case", changes }, correctedReply(input, newTrade)];
  if (moved) {
    actions.push(...withdrawOrder(input));
  }
  const nextStage = moved ? "selecting_contractor" : input.case.stage;
  return { actions, nextStage, reasons: ["TENANT_CORRECTED_FAULT"] };
}

/** The tenant hears what we now have on record, with safety advice if the real fault needs it. */
function correctedReply(input: DecisionInput, newTrade: boolean): MessageAction {
  const { understanding } = input;
  const nextStep = newTrade ? NEW_CONTRACTOR : stageStatus(input.case.stage);
  const facts = {
    whatChanged: understanding.issue_summary,
    urgency: understanding.urgency,
    nextStep,
  };
  return messageTo("sender", "report_corrected", facts, {
    safetyBlock: safetyFor(understanding).block,
  });
}

function withdrawOrder(input: DecisionInput): Action[] {
  const actions: Action[] = [
    messageTo("contractor", "job_cancelled", { nextStep: WITHDRAWN }, { proactive: true }),
    { type: "cancel_order" },
  ];
  if (jobOf(input).sent.includes("approval_request")) {
    actions.push(
      messageTo("landlord", "job_cancelled", { nextStep: QUOTE_WITHDRAWN }, { proactive: true }),
    );
  }
  return actions;
}
