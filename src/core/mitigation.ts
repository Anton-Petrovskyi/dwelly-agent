// Lowering a case's urgency after a concrete mitigation. What the problem is (the urgency the
// model reads) and how fast we must act now are kept apart: a tenant who shut a valve and
// stopped the drip no longer needs the priority slot. The guards exist because "stopped" is not
// "safe" (archive case-01: the flow stopped, yet water had reached a light fitting and the
// ceiling bulged): only the reporter or the order's contractor, never a gas, electrical, fire,
// health (CO) or structural case, one level per message, never below what is still needed.

import { type SafetyRisk, type Understanding, URGENCIES, type Urgency } from "../llm/understanding";
import type { Action, DecisionInput, Reason } from "./decision";
import { jobOf, messageTo, type Outcome, replyIfAsked } from "./policy-parts";
import { CONTRACTOR_ROLE } from "./roles";
import { safetyAdviceFor } from "./safety-advice";

/** Hazards whose case never drops on anyone's word: the risk may outlast the visible fault. */
const NEVER_LOWERED: readonly SafetyRisk[] = [
  "gas",
  "water_near_electrics",
  "fire_electrical",
  "health", // carbon monoxide is reported as a health risk
  "structural",
];
/** The lowest urgency while the home is left without water, heating or a lock, or a hazard remains. */
const STILL_NEEDED_FLOOR: Urgency = "high";
const NO_FLOOR: Urgency = "low";

type Lowering = { to: Urgency } | { refused: Reason };

/** A reporter's message that would lower the urgency: lowered under the guards, else kept. */
export function lowerOrKeep(input: DecisionInput): Outcome {
  const lowering = judgeLowering(input);
  if ("to" in lowering) {
    return lowerUrgency(input, lowering.to);
  }
  const quiet = withHazardAdvice(replyIfAsked(input), guardedHazard(input));
  return { ...quiet, reasons: [lowering.refused, ...quiet.reasons] };
}

/** A contractor's mitigation: lowered under the guards, else only noted. Undefined without one. */
export function contractorMitigation(input: DecisionInput): Outcome | undefined {
  if (input.understanding.mitigation === null) {
    return undefined;
  }
  const lowering = judgeLowering(input);
  if ("to" in lowering) {
    return lowerUrgency(input, lowering.to);
  }
  const reasons: Reason[] = [lowering.refused, "CONTRACTOR_MESSAGE_NOTED"];
  return { actions: [], nextStage: input.case.stage, reasons };
}

/** The lowest urgency the case may drop to after this message. */
export function urgencyFloor(understanding: Understanding): Urgency {
  const leftWithout = understanding.mitigation?.leaves_without ?? [];
  const hazardRemains = understanding.safety_risk !== "none";
  return leftWithout.length > 0 || hazardRemains ? STILL_NEEDED_FLOOR : NO_FLOOR;
}

/** One level below `current`, never below `floor`; undefined when that is no lower. */
export function oneLevelDown(current: Urgency, floor: Urgency): Urgency | undefined {
  const index = URGENCIES.indexOf(current);
  const lowered = Math.max(index - 1, URGENCIES.indexOf(floor));
  return lowered < index ? URGENCIES[lowered] : undefined;
}

function judgeLowering(input: DecisionInput): Lowering {
  if (guardedHazard(input) !== undefined) {
    return { refused: "URGENCY_NOT_LOWERED_SAFETY" };
  }
  const { mitigation } = input.understanding;
  const current = input.case.urgency;
  if (current === undefined || !mitigation?.stopped || !sentByWhoKnows(input)) {
    return { refused: "URGENCY_NOT_LOWERED" };
  }
  const to = oneLevelDown(current, urgencyFloor(input.understanding));
  return to === undefined ? { refused: "URGENCY_NOT_LOWERED" } : { to };
}

/** The first never-lowered hazard on the case or in this message, if any. */
function guardedHazard({ case: snapshot, understanding }: DecisionInput): SafetyRisk | undefined {
  const seen = [...(snapshot.hazards ?? []), understanding.safety_risk];
  return seen.find((risk) => NEVER_LOWERED.includes(risk));
}

/** Only the person who reported it, or the contractor holding the order, can say it's contained. */
function sentByWhoKnows(input: DecisionInput): boolean {
  if (input.actorRole === CONTRACTOR_ROLE) {
    return jobOf(input).fromOrderContractor;
  }
  return input.facts.senderIsReporter;
}

/** PATCH the case; the tenant hears it's a normal booking now, the order's contractor too. */
function lowerUrgency(input: DecisionInput, to: Urgency): Outcome {
  const fromContractor = input.actorRole === CONTRACTOR_ROLE;
  const actions: Action[] = [
    { type: "patch_case", changes: { urgency: to } },
    fromContractor
      ? messageTo("reporter", "urgency_lowered", { urgency: to }, { proactive: true })
      : messageTo("sender", "urgency_lowered", { urgency: to }),
  ];
  if (!fromContractor && jobOf(input).order !== undefined) {
    const notice = { urgency: to };
    actions.push(
      messageTo("contractor", "urgency_lowered_contractor", notice, { proactive: true }),
    );
  }
  return { actions, nextStage: input.case.stage, reasons: ["URGENCY_LOWERED_MITIGATED"] };
}

/** The case's hazard advice still stands: it opens the reply that refuses to lower. */
function withHazardAdvice(outcome: Outcome, hazard: SafetyRisk | undefined): Outcome {
  const safetyBlock = hazard === undefined ? undefined : safetyAdviceFor(hazard);
  if (safetyBlock === undefined) {
    return outcome;
  }
  const actions = outcome.actions.map((action) =>
    action.type === "message" ? { ...action, safetyBlock } : action,
  );
  return { ...outcome, actions };
}
