// The landlord changes their mind after saying yes. Their latest word stands: the approval comes
// off the order, the contractor hears it once, and the landlord gets an answer. "Cancel it"
// ends the job and closes the case; a plain no puts it on hold until they decide again. The
// tenant hears about a hold only once a visit was arranged. Pure: no IO.

import { landlordDeclines } from "./cancel-policy";
import type { Action, DecisionInput } from "./decision";
import { jobOf, messageTo, type Outcome } from "./policy-parts";
import type { Stage } from "./stages";

/** Stages where an approval stands and the job is under way. */
const APPROVED_STAGES: readonly Stage[] = ["scheduling", "scheduled", "in_progress"];
const CANCELLED_NEXT_STEP = "We have cancelled the job and closed the request.";
const HELD_NEXT_STEP = "The job is on hold until you tell us to go ahead.";

/** The landlord takes back an approval; undefined when there was none or this is no withdrawal. */
export function landlordWithdraws(input: DecisionInput): Outcome | undefined {
  const order = jobOf(input).order;
  if (order?.landlordApproved !== true || !APPROVED_STAGES.includes(input.case.stage)) {
    return undefined;
  }
  const { cancellation, approval } = input.understanding.mentions;
  if (cancellation === true) {
    return withdrawAndCancel(input);
  }
  return approval === "reject" ? withdrawAndHold(input) : undefined;
}

/** "Cancel it" while we wait on their approval: a final no, before anything was approved. */
export function landlordCallsOff(input: DecisionInput): Outcome | undefined {
  return input.understanding.mentions.cancellation === true ? landlordDeclines(input) : undefined;
}

function withdrawAndCancel(input: DecisionInput): Outcome {
  const declined = landlordDeclines(input);
  return {
    actions: [...withdrawal(CANCELLED_NEXT_STEP), ...declined.actions],
    nextStage: declined.nextStage,
    reasons: ["LANDLORD_WITHDREW", ...declined.reasons],
  };
}

function withdrawAndHold(input: DecisionInput): Outcome {
  const actions: Action[] = [
    ...withdrawal(HELD_NEXT_STEP),
    messageTo("contractor", "job_on_hold", {}, { proactive: true }),
  ];
  if (visitArranged(input)) {
    actions.push(messageTo("reporter", "visit_on_hold", {}, { proactive: true }));
  }
  actions.push({ type: "wait_for_landlord" });
  return { actions, nextStage: "awaiting_landlord", reasons: ["LANDLORD_WITHDREW"] };
}

/** The approval comes off the world order, and the landlord hears what we did. */
function withdrawal(nextStep: string): Action[] {
  return [
    { type: "patch_work_order", changes: { landlord_approved: false } },
    messageTo("sender", "withdrawal_noted", { nextStep }),
  ];
}

/** A time is booked, or the tenant was already asked about one. */
function visitArranged(input: DecisionInput): boolean {
  const { order, sent } = jobOf(input);
  return (order?.slot ?? null) !== null || sent.includes("slot_check");
}
