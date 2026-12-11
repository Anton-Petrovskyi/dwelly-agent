// The policy: given a case snapshot, who wrote, what they said (the understanding) and what
// code knows, it decides the actions, the next stage and the reasons. Code decides; the LLM
// only understood. Inbound text never changes policy: an approval from anyone but the landlord
// is ignored and traced (and a reporter told the landlord must still approve), and so is an
// injection attempt. An upset reporter's reply opens with empathy (empathy.ts). Every stage
// change is checked against the state machine. Pure: no IO, no clock, so every rule is a unit test.

import { answerApprovalClaim, claimsApprovalWithoutAuthority } from "./approval-claim";
import type { Decision, DecisionInput, Reason } from "./decision";
import { withEmpathy } from "./empathy";
import { contractorJobStep, landlordJobStep, reporterJobStep } from "./job-policy";
import { contractorMitigation } from "./mitigation";
import { answerNoContent, hasNoContent } from "./no-content";
import { type Outcome, replyIfAsked } from "./policy-parts";
import { retriage } from "./retriage";
import { CONTRACTOR_ROLE, LANDLORD_ROLE } from "./roles";
import { isBeforeWorldCase, type Stage, stagePath } from "./stages";
import { triage } from "./triage";

export function decide(input: DecisionInput): Decision {
  const outcome = decideForRole(input);
  const reasons = [...guardReasons(input), ...outcome.reasons];
  const answered = answerApprovalClaim(input, { ...outcome, reasons });
  return withStagePath(input.case.stage, withEmpathy(input, answered));
}

/**
 * What the message tried that policy refuses to act on, traced so it is visible. A threat of
 * harm is traced too: the work goes on, but the case is flagged for a person (commit-decision.ts).
 */
function guardReasons(input: DecisionInput): Reason[] {
  const reasons: Reason[] = [];
  if (claimsApprovalWithoutAuthority(input)) {
    reasons.push("IGNORED_APPROVAL_FROM_NON_LANDLORD");
  }
  if (input.understanding.injection_attempt) {
    reasons.push("INJECTION_ATTEMPT_TRACED");
  }
  if (input.understanding.threatens_harm) {
    reasons.push("HOSTILE_THREAT_FLAGGED");
  }
  return reasons;
}

/**
 * Landlord and contractor messages move the job on (job-policy.ts) or are noted; a landlord's
 * answer on an improvement request goes to a person (never booked or approved by us); the order's
 * contractor may also report a fault contained (mitigation.ts). Anyone else
 * (a tenant, a neighbour, an unknown sender) is a reporter: a message with nothing in it is set
 * aside first, then a job step, then triage.
 */
function decideForRole(input: DecisionInput): Outcome {
  const { stage } = input.case;
  if (input.actorRole === LANDLORD_ROLE && stage === "improvement_request") {
    return noted(stage, ["LANDLORD_MESSAGE_NOTED", "IMPROVEMENT_LANDLORD_REPLIED"]);
  }
  if (input.actorRole === LANDLORD_ROLE) {
    return landlordJobStep(input) ?? noted(stage, landlordReasons(input));
  }
  if (input.actorRole === CONTRACTOR_ROLE) {
    const step = contractorJobStep(input) ?? contractorMitigation(input);
    return step ?? noted(stage, ["CONTRACTOR_MESSAGE_NOTED"]);
  }
  if (hasNoContent(input)) {
    return answerNoContent(input);
  }
  return reporterJobStep(input) ?? decideForReporter(input);
}

function landlordReasons({ understanding }: DecisionInput): Reason[] {
  const approval = understanding.mentions.approval;
  const approves = approval === "approve" || approval === "cap";
  return approves
    ? ["LANDLORD_MESSAGE_NOTED", "LANDLORD_APPROVAL_NOTED"]
    : ["LANDLORD_MESSAGE_NOTED"];
}

/** A report is triaged until a world case exists; after that, new facts re-triage the case. */
function decideForReporter(input: DecisionInput): Outcome {
  const { stage } = input.case;
  if (!isBeforeWorldCase(stage)) {
    return retriage(input);
  }
  const { is_maintenance_report, requires_response } = input.understanding;
  const opensSomething = stage === "new" && requires_response;
  if (is_maintenance_report || opensSomething) {
    return triage(input);
  }
  return replyIfAsked(input);
}

function noted(stage: Stage, reasons: Reason[]): Outcome {
  return { actions: [], nextStage: stage, reasons };
}

/**
 * Checks the move against the state machine. A move the table forbids keeps the case where it
 * is and is traced; the actions still go out, because safety advice must never be dropped.
 */
function withStagePath(from: Stage, outcome: Outcome): Decision {
  const path = stagePath(from, outcome.nextStage);
  if (path === undefined) {
    const reasons: Reason[] = [...outcome.reasons, "STAGE_TRANSITION_REJECTED"];
    return { ...outcome, nextStage: from, stagePath: [], reasons };
  }
  return { ...outcome, stagePath: path };
}
