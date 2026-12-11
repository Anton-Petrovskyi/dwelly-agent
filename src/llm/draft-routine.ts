// The purposes whose message is always the plain template, never a model draft: routine notices
// (an acknowledgement, a booking, a reminder or chase, a finished job, a callback, a cancellation
// or withdrawal confirmed, an improvement passed on) say the same thing every time, so a model
// adds cost and risk and no value. The model still writes what needs judgement: questions, approval requests, push-back
// and options, refusals and corrections. One guard: if the sender asked us something besides
// their report (`side_question`), the model writes the reply, so the question gets an answer.

import type { MessagePurpose } from "../core/decision";
import type { DraftRequest } from "./draft-types";

export const ROUTINE_PURPOSES: readonly MessagePurpose[] = [
  "case_opened",
  "linked_report",
  "case_update",
  "priority_acknowledged",
  "priority_status",
  "ask_whats_wrong",
  "contractor_assigned",
  "approved_under_cap",
  "visit_confirmed",
  "contractor_chase",
  "contractor_released",
  "landlord_reminder",
  "quote_chase",
  "slot_request_chase",
  "slot_reminder",
  "visit_confirm_chase",
  "work_done",
  "work_done_landlord",
  "cancel_confirmed",
  "withdrawal_noted",
  "job_cancelled",
  "approval_still_needed",
  "work_callback",
  "callback_landlord",
  "callback_tenant",
  "resolved_check",
  "urgency_lowered",
  "urgency_lowered_contractor",
  "improvement_passed_on",
  "improvement_for_team",
  "improvement_to_landlord",
];

/** True when this message is written from its template, with no model call. */
export function usesRoutineTemplate(request: DraftRequest): boolean {
  return ROUTINE_PURPOSES.includes(request.purpose) && request.sideQuestion === undefined;
}
