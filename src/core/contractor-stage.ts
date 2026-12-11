// The policy for a case's contractor stage: what follows a choice of contractor, an accept, a
// decline, and silence (one chase, then let them go and ask the next). Like the message policy
// it returns messages, the next stage and reason codes, and every stage move is checked against
// the state machine. The tenant hears about a delay only when it matters (high or emergency).
// Pure: no IO, no clock.

import type { Urgency } from "../llm/understanding";
import type { MessageAction, Reason } from "./decision";
import { ASSIGNED_NEXT_STEP, DELAY_NEXT_STEP, HOLDING_NEXT_STEP } from "./next-steps";
import { messageTo } from "./policy-parts";
import { type Stage, stagePath } from "./stages";

/** A contractor-stage decision; `stagePath` is empty when the stage stays or the move is refused. */
export type StageStep = {
  nextStage: Stage;
  stagePath: Stage[];
  reasons: Reason[];
  messages: MessageAction[];
};

/** How many chases a silent party gets before we act (user decision: 1 chase, then act). */
const CHASES_BEFORE_ACTING = 1;

const DELAY_MATTERS: readonly Urgency[] = ["high", "emergency"];
const MS_PER_MINUTE = 60_000;

/** How long a contractor may stay silent, in sim-minutes, before each chase or hand-over. */
const SILENCE_WAIT_MINUTES: Readonly<Record<Urgency, number>> = {
  emergency: 15,
  high: 60,
  medium: 240,
  low: 240,
};

export function silenceWaitMs(urgency: Urgency): number {
  return SILENCE_WAIT_MINUTES[urgency] * MS_PER_MINUTE;
}

/** A contractor was chosen: the order goes out and we wait for their answer. */
export function onChosen(stage: Stage): StageStep {
  return step(stage, { nextStage: "awaiting_acceptance", reasons: ["CONTRACTOR_CHOSEN"] });
}

/** Nobody fits: a person must look, and the tenant gets one honest holding message. */
export function onNoCandidate(stage: Stage): StageStep {
  const holding = messageTo(
    "reporter",
    "no_contractor_holding",
    { nextStep: HOLDING_NEXT_STEP },
    { proactive: true },
  );
  return step(stage, {
    nextStage: stage,
    reasons: ["NO_SUITABLE_CONTRACTOR"],
    messages: [holding],
  });
}

/** The contractor took the job: the tenant hears who is coming; a time follows with the quote. */
export function onAccepted(stage: Stage, contractorName: string): StageStep {
  const told = messageTo(
    "reporter",
    "contractor_assigned",
    { contractorName, nextStep: ASSIGNED_NEXT_STEP },
    { proactive: true },
  );
  return step(stage, {
    nextStage: "awaiting_quote",
    reasons: ["CONTRACTOR_ACCEPTED"],
    messages: [told],
  });
}

/** A refusal is normal: back to selection, where the next candidate is asked. */
export function onDeclined(stage: Stage, urgency: Urgency): StageStep {
  return backToSelection(stage, urgency, { reasons: ["CONTRACTOR_DECLINED"], messages: [] });
}

/** Round 1: one chase. Round 2: let them go politely and ask the next candidate. */
export function onContractorSilent(stage: Stage, urgency: Urgency, round: number): StageStep {
  if (round <= CHASES_BEFORE_ACTING) {
    const chase = messageTo("contractor", "contractor_chase", {}, { proactive: true });
    return step(stage, {
      nextStage: stage,
      reasons: ["CHASE_CONTRACTOR_SILENT"],
      messages: [chase],
    });
  }
  const courtesy = messageTo("contractor", "contractor_released", {}, { proactive: true });
  return backToSelection(stage, urgency, {
    reasons: ["ABANDON_CONTRACTOR_SILENT"],
    messages: [courtesy],
  });
}

/** Round 1: one reminder. Round 2: a person must look (the caller flags the case). */
export function onLandlordSilent(stage: Stage, round: number): StageStep {
  if (round <= CHASES_BEFORE_ACTING) {
    const reminder = messageTo("landlord", "landlord_reminder", {}, { proactive: true });
    return step(stage, {
      nextStage: stage,
      reasons: ["REMIND_LANDLORD_SILENT"],
      messages: [reminder],
    });
  }
  return step(stage, { nextStage: stage, reasons: ["LANDLORD_SILENT_NEEDS_ATTENTION"] });
}

type WhyAndWhat = { reasons: Reason[]; messages: MessageAction[] };

function backToSelection(stage: Stage, urgency: Urgency, partial: WhyAndWhat): StageStep {
  if (!DELAY_MATTERS.includes(urgency)) {
    return step(stage, { nextStage: "selecting_contractor", ...partial });
  }
  const delay = messageTo(
    "reporter",
    "contractor_delay",
    { urgency, nextStep: DELAY_NEXT_STEP },
    { proactive: true },
  );
  return step(stage, {
    nextStage: "selecting_contractor",
    reasons: [...partial.reasons, "TENANT_TOLD_OF_DELAY"],
    messages: [...partial.messages, delay],
  });
}

type Proposed = { nextStage: Stage; reasons: Reason[]; messages?: MessageAction[] };

/** Checks the move; a refused one keeps the stage and is traced, the messages still go out. */
function step(from: Stage, proposed: Proposed): StageStep {
  const messages = proposed.messages ?? [];
  const path = stagePath(from, proposed.nextStage);
  if (path === undefined) {
    const reasons: Reason[] = [...proposed.reasons, "STAGE_TRANSITION_REJECTED"];
    return { nextStage: from, stagePath: [], reasons, messages };
  }
  return { nextStage: proposed.nextStage, stagePath: path, reasons: proposed.reasons, messages };
}
