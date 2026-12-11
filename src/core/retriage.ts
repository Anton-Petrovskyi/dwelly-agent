// Re-triage: a new message about a case that already exists in the world. New facts can raise
// its urgency (PATCH it and tell people what changed) or turn it into a gas or utility
// emergency. Urgency drops only after a concrete mitigation, under the guards in mitigation.ts;
// any other lower reading is traced, never applied. A neighbour's report on someone else's
// case also tells the original reporter (the agent applies the message budget). A demand for
// top priority with nothing new is answered, never obeyed (priority-demand.ts).

import type { Action, DecisionInput, Reason } from "./decision";
import { lowerOrKeep } from "./mitigation";
import { EXTERNAL_NEXT_STEP, nextStepFor } from "./next-steps";
import {
  isExternalEmergency,
  messageTo,
  type Outcome,
  replyIfAsked,
  safetyFor,
  urgencyChange,
} from "./policy-parts";
import { answerPriorityDemand } from "./priority-demand";
import { externalEmergencyAdvice } from "./safety-advice";

export function retriage(input: DecisionInput): Outcome {
  const { understanding, case: snapshot } = input;
  if (isExternalEmergency(understanding) && snapshot.stage !== "escalated_external") {
    return escalateCase(input);
  }
  // A thanks or a question: its "urgency" means nothing, unless it says the fault is contained.
  const reports = understanding.is_maintenance_report;
  const change = urgencyChange(snapshot.urgency, understanding.urgency);
  if (reports && change > 0) {
    return raiseUrgency(input);
  }
  if (understanding.mitigation !== null || (reports && change < 0)) {
    return lowerOrKeep(input);
  }
  // Pressure with nothing new: a calming answer, never a higher priority.
  if (understanding.demands_priority) {
    return answerPriorityDemand(input);
  }
  return replyIfAsked(input);
}

/** The problem turned out to be gas or another utility's hazard: safety first, then escalate. */
function escalateCase({ understanding, case: snapshot }: DecisionInput): Outcome {
  const reply = messageTo(
    "sender",
    "emergency_external",
    { urgency: "emergency", nextStep: EXTERNAL_NEXT_STEP },
    { safetyBlock: externalEmergencyAdvice(understanding.safety_risk) },
  );
  const actions: Action[] = [reply];
  const reasons: Reason[] = [
    understanding.safety_risk === "gas" ? "SAFETY_FIRST_GAS" : "SAFETY_FIRST_EXTERNAL",
    "EXTERNAL_NEVER_WORK_ORDER",
  ];
  if (urgencyChange(snapshot.urgency, "emergency") > 0) {
    actions.push({ type: "patch_case", changes: { urgency: "emergency" } });
    reasons.push("RETRIAGE_UP_NEW_FACTS");
  }
  return { actions, nextStage: "escalated_external", reasons };
}

function raiseUrgency(input: DecisionInput): Outcome {
  const { understanding, case: snapshot, facts } = input;
  const { urgency } = understanding;
  const safety = safetyFor(understanding);
  const told = {
    urgency,
    nextStep: nextStepFor(urgency),
    whatChanged: understanding.issue_summary,
  };
  const patch: Action = { type: "patch_case", changes: { urgency } };
  const reasons: Reason[] = [...safety.reasons, "RETRIAGE_UP_NEW_FACTS"];
  const purpose = facts.senderIsReporter ? "urgency_raised" : "linked_report";
  const actions: Action[] = [
    messageTo("sender", purpose, told, { safetyBlock: safety.block }),
    patch,
  ];
  if (!facts.senderIsReporter) {
    actions.push(messageTo("reporter", "urgency_raised", told, { proactive: true }));
  }
  return { actions, nextStage: snapshot.stage, reasons };
}
