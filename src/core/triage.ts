// Triage: what to do with a report on a problem that has no world case yet (a first report,
// answers to our questions, a self-fix that didn't work). First the path is settled (safety
// and the one-clarification rule can override the understanding's recommendation), then a
// `path → decision` registry says what each path does. Emergencies never wait for answers. A
// contractor the tenant named but we can't use is answered here (requested-contractor.ts).

import type { RecommendedPath, Understanding } from "../llm/understanding";
import type { Action, DecisionFacts, DecisionInput, Reason } from "./decision";
import {
  DEFERRED_NEXT_STEP,
  EXTERNAL_NEXT_STEP,
  IMPROVEMENT_LANDLORD_NEXT_STEP,
  IMPROVEMENT_TEAM_NEXT_STEP,
  IMPROVEMENT_TENANT_NEXT_STEP,
  nextStepFor,
  outOfScopeGuidance,
  SELF_FIX_NEXT_STEP,
} from "./next-steps";
import {
  isExternalEmergency,
  messageTo,
  mustActNow,
  type Outcome,
  safetyFor,
} from "./policy-parts";
import { answerRequestedContractor } from "./requested-contractor";
import { externalEmergencyAdvice } from "./safety-advice";

type SettledPath = { path: RecommendedPath; reasons: Reason[] };

/** Each path's decision, from the understanding and, where it matters, what code knows. */
type PathDecision = (understanding: Understanding, facts: DecisionFacts) => Outcome;

const PATH_DECISIONS: Readonly<Record<RecommendedPath, PathDecision>> = {
  external_emergency: escalateExternally,
  contractor: openForContractor,
  out_of_scope: closeOutOfScope,
  self_fix: guideSelfFix,
  defer_cosmetic: deferCosmetic,
  need_more_info: askQuestions,
  improvement_request: passToLandlord,
};

export function triage(input: DecisionInput): Outcome {
  const settled = settlePath(input);
  const outcome = PATH_DECISIONS[settled.path](input.understanding, input.facts);
  const answered = answerRequestedContractor(input, outcome);
  return { ...answered, reasons: [...settled.reasons, ...answered.reasons] };
}

function settlePath(input: DecisionInput): SettledPath {
  const { understanding } = input;
  if (isExternalEmergency(understanding)) {
    return { path: "external_emergency", reasons: [] };
  }
  if (input.case.stage === "self_fix_guidance") {
    return { path: "contractor", reasons: ["SELF_FIX_FAILED"] };
  }
  if (understanding.recommended_path === "need_more_info") {
    return clarifyOrAct(input);
  }
  return { path: understanding.recommended_path, reasons: [] };
}

/** One clarification round, only when nothing is urgent; otherwise act on the best reading. */
function clarifyOrAct({ understanding, case: snapshot }: DecisionInput): SettledPath {
  const bestReading = understanding.is_property_fault ? "contractor" : "out_of_scope";
  if (mustActNow(understanding)) {
    return { path: "contractor", reasons: ["EMERGENCY_NO_CLARIFICATION"] };
  }
  if (snapshot.stage === "clarifying") {
    return { path: bestReading, reasons: ["CLARIFICATION_ROUND_USED"] };
  }
  if (understanding.missing_info.length === 0) {
    return { path: bestReading, reasons: ["NO_QUESTIONS_TO_ASK"] };
  }
  return { path: "need_more_info", reasons: [] };
}

/** Gas or another utility's hazard: safety first, tell the landlord, never a work order. */
function escalateExternally(understanding: Understanding): Outcome {
  const isGas = understanding.safety_risk === "gas";
  const reply = messageTo(
    "sender",
    "emergency_external",
    { urgency: "emergency", nextStep: EXTERNAL_NEXT_STEP },
    { safetyBlock: externalEmergencyAdvice(understanding.safety_risk) },
  );
  return {
    actions: [reply, { type: "create_case", urgency: "emergency" }],
    nextStage: "escalated_external",
    reasons: [isGas ? "SAFETY_FIRST_GAS" : "SAFETY_FIRST_EXTERNAL", "EXTERNAL_NEVER_WORK_ORDER"],
  };
}

/** Open the case and say what happens next; a safety block goes out before anything else. */
function openForContractor(understanding: Understanding): Outcome {
  const { urgency } = understanding;
  const safety = safetyFor(understanding);
  const reply = messageTo(
    "sender",
    "case_opened",
    { urgency, nextStep: nextStepFor(urgency) },
    { safetyBlock: safety.block },
  );
  const create: Action = { type: "create_case", urgency };
  return {
    actions: safety.block === undefined ? [create, reply] : [reply, create],
    nextStage: "selecting_contractor",
    reasons: [...safety.reasons, "CASE_OPENED_FOR_CONTRACTOR", "CONTRACTOR_SELECTION_PENDING"],
  };
}

/**
 * Nothing to repair: no world case, so the landlord isn't bothered; practical guidance for what
 * it is about. A hazard's safety block still goes first.
 */
function closeOutOfScope(understanding: Understanding): Outcome {
  const safety = safetyFor(understanding);
  const facts = { nextStep: outOfScopeGuidance(understanding.out_of_scope_topic) };
  const reply = messageTo("sender", "out_of_scope", facts, { safetyBlock: safety.block });
  return {
    actions: [reply],
    nextStage: "out_of_scope",
    reasons: [...safety.reasons, "OUT_OF_SCOPE_NOT_PROPERTY_FAULT"],
  };
}

/**
 * A wish for something new, not a fault: the landlord decides, so no world case and no
 * contractor. They hear the request; the tenant hears it was passed on. With no landlord known,
 * the tenant hears a person will pass it on, and the case is flagged for that person.
 */
function passToLandlord(understanding: Understanding, facts: DecisionFacts): Outcome {
  const safety = safetyFor(understanding);
  const reasons: Reason[] = [...safety.reasons, "IMPROVEMENT_PASSED_TO_LANDLORD"];
  const extras = { safetyBlock: safety.block };
  if (facts.noLandlordKnown === true) {
    const nextStep = IMPROVEMENT_TEAM_NEXT_STEP;
    const toTenant = messageTo("sender", "improvement_for_team", { nextStep }, extras);
    const flagged: Reason[] = [...reasons, "NO_LANDLORD_KNOWN"];
    return { actions: [toTenant], nextStage: "improvement_request", reasons: flagged };
  }
  const nextStep = IMPROVEMENT_TENANT_NEXT_STEP;
  const toTenant = messageTo("sender", "improvement_passed_on", { nextStep }, extras);
  const toLandlordFacts = { nextStep: IMPROVEMENT_LANDLORD_NEXT_STEP };
  const toLandlord = messageTo("landlord", "improvement_to_landlord", toLandlordFacts, {
    proactive: true,
  });
  return { actions: [toTenant, toLandlord], nextStage: "improvement_request", reasons };
}

function guideSelfFix(understanding: Understanding): Outcome {
  const safety = safetyFor(understanding);
  const facts = { nextStep: SELF_FIX_NEXT_STEP };
  const reply = messageTo("sender", "self_fix", facts, { safetyBlock: safety.block });
  return {
    actions: [reply],
    nextStage: "self_fix_guidance",
    reasons: [...safety.reasons, "SELF_FIX_GUIDANCE"],
  };
}

/** Logged on a low-urgency case for the next redecoration, then closed. */
function deferCosmetic(_understanding: Understanding): Outcome {
  const reply = messageTo("sender", "deferred_cosmetic", { nextStep: DEFERRED_NEXT_STEP });
  return {
    actions: [
      { type: "create_case", urgency: "low" },
      reply,
      { type: "patch_case", changes: { status: "closed" } },
    ],
    nextStage: "deferred_cosmetic",
    reasons: ["DEFER_COSMETIC"],
  };
}

/** The understanding's focused questions (at most 3, by its schema), in one message. */
function askQuestions(understanding: Understanding): Outcome {
  const safety = safetyFor(understanding);
  const reply = messageTo(
    "sender",
    "clarifying_questions",
    {},
    { safetyBlock: safety.block, questions: understanding.missing_info },
  );
  return {
    actions: [reply],
    nextStage: "clarifying",
    reasons: [...safety.reasons, "ASK_FOCUSED_QUESTIONS"],
  };
}
