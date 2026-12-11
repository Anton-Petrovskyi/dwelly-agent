// The message budget: nobody should be flooded with updates they didn't ask for. At most
// PROACTIVE_BUDGET such updates per actor, per case, per stage; the agent checks it once, when a
// message is committed, whatever decided to send it. A safety message, an answer to the sender,
// and a request or instruction the job can't go on without are never held back. Pure: no IO.

import type { MessageAction, MessagePurpose } from "./decision";

export const PROACTIVE_BUDGET = 2;

/** Messages the job itself needs: asking, instructing, reminding. Never budgeted. */
const JOB_NEEDS: readonly MessagePurpose[] = [
  "approval_request",
  "quote_pushback",
  "quote_options",
  "slot_request",
  "slot_check",
  "slot_counter",
  "job_cancelled",
  "job_on_hold",
  "slot_pin_down",
  "contractor_chase",
  "contractor_released",
  "landlord_reminder",
  "quote_chase",
  "slot_reminder",
  "visit_confirm_chase",
  "slot_request_chase",
  "work_callback",
  "resolved_check",
];

/** An update nobody asked for: it counts toward the budget and may be held back. */
export function countsTowardBudget(message: MessageAction): boolean {
  if (!message.proactive || message.safetyBlock !== undefined) {
    return false;
  }
  return !JOB_NEEDS.includes(message.purpose);
}

/** True when this message would go over the actor's budget for the stage. */
export function overBudget(message: MessageAction, sentInStage: number): boolean {
  return countsTowardBudget(message) && sentInStage >= PROACTIVE_BUDGET;
}
