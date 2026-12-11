// The values each enum column of the schema may hold. Kept apart from schema.ts, which is
// about the tables, so each file reads on one screen; drizzle-kit follows the import.

// An envelope that fails validation is traced as `event.invalid` and never stored, so it has
// no outcome here. `throttled`: over the model budget, so it never reached the model.
export const EVENT_OUTCOMES = [
  "handled",
  "unrecognised",
  "needs_attention",
  "failed",
  "throttled",
] as const;
export const URGENCIES = ["low", "medium", "high", "emergency"] as const;
export const CASE_STATUSES = ["open", "in_progress", "resolved", "closed"] as const;
// `abandoned` is our record only: the API has no cancel, so a silent contractor is let go here.
// `failed`: the world refused to create it. `cancelled`: the job was called off (the tenant
// cancelled, or the landlord said a final no); also our record only.
export const WORK_ORDER_STATUSES = [
  "pending",
  "accepted",
  "declined",
  "abandoned",
  "failed",
  "cancelled",
] as const;
export const TIMER_KINDS = [
  "contractor_silent",
  "landlord_silent",
  // Waits on a reply the job needs (src/core/reply-waits.ts).
  "quote_silent",
  "tenant_slot_silent",
  "visit_unconfirmed",
  "slot_request_silent",
  "resolved_check",
] as const;
export const TIMER_STATUSES = ["pending", "fired", "cancelled"] as const;
export const OUTBOX_KINDS = [
  "create_case",
  "patch_case",
  "create_work_order",
  "patch_work_order",
  "send_message",
] as const;
export const OUTBOX_STATUSES = [
  "pending",
  "in_flight",
  "succeeded",
  "failed",
  "unknown",
  "skipped_dry_run",
  "blocked_session_ended",
] as const;

// What the intake did with a message (the `intake_log` table).
export const INTAKE_KINDS = [
  "model_call",
  "screened_out",
  "screen_reply",
  "throttle_reply",
  "safety_reply",
  "not_for_us_reply",
  "greeting_reply",
] as const;
