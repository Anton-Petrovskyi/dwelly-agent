// A reporter pressing for faster handling with nothing new about the fault. Pressure never buys
// priority, facts do (retriage.ts raises urgency on new facts before this runs), so code answers
// the feeling instead: a calming reply (where the case stands, what happens next, who we wait
// on, what would make it an emergency); a second demand in the window gets the plain status;
// a third goes to a person. The agent counts the replies (src/agent/follow-ups.ts). Pure.

import type { DecisionInput, MessageAction, Reason } from "./decision";
import { stageStatus } from "./next-steps";
import { messageTo, type Outcome } from "./policy-parts";
import type { Stage } from "./stages";

export const CALMING_OPENER =
  "I completely understand how stressful this is, and I'm sorry it isn't sorted yet. We're " +
  "doing everything we can to get it fixed as quickly as possible.";

export const EMERGENCY_CRITERIA =
  "If anything changes, for example water reaching electrics, no heating or hot water at all, " +
  "or you can't secure the flat, tell us straight away and we'll treat it as an emergency.";

/** Who the next step waits on, by stage: it adds to the status line, never repeats it. No times. */
const WAITING_ON_BY_STAGE: Partial<Record<Stage, string>> = {
  case_open: "Right now we're choosing the right contractor for the job.",
  selecting_contractor: "Right now we're choosing the right contractor for the job.",
  awaiting_acceptance: "Right now we're waiting on the contractor to confirm they can take it.",
  awaiting_quote: "Right now we're waiting on the contractor's price.",
  awaiting_landlord:
    "Right now we're waiting on your landlord's go-ahead, and we've already asked for it.",
  scheduling: "Right now we're waiting on the contractor to confirm a visit time.",
  scheduled: "Please make sure the contractor can get in at the agreed time.",
  in_progress: "Right now we're waiting on the contractor to finish and report back to us.",
};

const DEFAULT_WAITING_ON = "We'll update you as soon as the next step is confirmed.";

/** Replies in the window after which the next demand goes to a person instead. */
const REPLIES_BEFORE_PERSON = 2;

export function answerPriorityDemand(input: DecisionInput): Outcome {
  const { stage } = input.case;
  const replies = input.facts.priorityReplies ?? 0;
  if (replies === 0) {
    return answer(stage, calmingReply(stage), "PRIORITY_REQUEST_ACKNOWLEDGED");
  }
  if (replies < REPLIES_BEFORE_PERSON) {
    const status = messageTo("sender", "priority_status", { stageStatus: stageStatus(stage) });
    return answer(stage, status, "PRIORITY_REPEAT_STATUS");
  }
  return { actions: [], nextStage: stage, reasons: ["PERSISTENT_PRIORITY_DEMAND"] };
}

function calmingReply(stage: Stage): MessageAction {
  const facts = { stageStatus: stageStatus(stage), nextStep: waitingOn(stage) };
  return messageTo("sender", "priority_acknowledged", facts, {
    empathy: CALMING_OPENER,
    notice: EMERGENCY_CRITERIA,
  });
}

function answer(stage: Stage, reply: MessageAction, reason: Reason): Outcome {
  return { actions: [reply], nextStage: stage, reasons: [reason] };
}

function waitingOn(stage: Stage): string {
  return WAITING_ON_BY_STAGE[stage] ?? DEFAULT_WAITING_ON;
}
