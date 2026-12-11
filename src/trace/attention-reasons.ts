// A case flagged `needs_attention` is only a boolean on the case row; why it was flagged lives in
// the reason codes of the step that flagged it (a timer, a raise, a policy decision, an outbox
// hook). This module knows which codes mean "a person must look" and puts each into plain words,
// so the trace CLI and the trace page explain a flag the same way.

/** Code → what a person should know. A code ending in `_NEEDS_ATTENTION` counts even if new. */
const PLAIN_WORDS: Readonly<Record<string, string>> = {
  CREATE_CASE_UNKNOWN:
    "creating the world case got no clear answer; it may exist. Never re-sent: check with the world first",
  CREATE_CASE_FAILED: "the world refused to create the case",
  CREATED_CASE_WITHOUT_ID: "the world created the case but sent back no id we can use",
  WORK_ORDER_REFUSED: "the world refused the work order; choose a contractor by hand",
  WORK_ORDER_WITHOUT_ID: "the work order was created but came back without an id we can match",
  WORK_ORDER_ROW_UNREADABLE: "a work-order call names no order of ours",
  NO_SUITABLE_CONTRACTOR: "no contractor in the directory fits this job",
  LANDLORD_SILENT_NEEDS_ATTENTION: "the landlord answered neither the request nor the reminder",
  QUOTE_SILENT_NEEDS_ATTENTION: "the contractor accepted but sent no quote, even after a chase",
  TENANT_SLOT_SILENT_NEEDS_ATTENTION:
    "the tenant did not answer about a visit time, even after a reminder",
  VISIT_UNCONFIRMED_NEEDS_ATTENTION:
    "the contractor did not confirm the booked visit, even after a chase",
  NO_LANDLORD_KNOWN: "the job needs the landlord, but no landlord has written to us yet",
  SESSION_ENDED_NO_NEW_WORK: "the session ended before the case reached the world",
  LLM_FAILED_HOLDING_REPLY: "the message could not be understood; the sender got a holding reply",
  SENDER_THROTTLED:
    "the sender went over their model budget for the hour; their messages wait for a person",
  GLOBAL_MODEL_BUDGET: "everyone together went over the hourly model budget; a person must read it",
  LLM_UNAVAILABLE: "the model was down for a long time; the sender got a holding reply",
  SAFETY_KEYWORD_FAST_PATH:
    "code spotted a hazard word while the model could not be asked; safety advice went at once",
  SLOT_REQUEST_SILENT_NEEDS_ATTENTION:
    "the contractor gave no visit time after approval, even after a reminder",
  IMPROVEMENT_LANDLORD_REPLIED:
    "the landlord answered the tenant's improvement request; a person arranges it, we book nothing",
  HOSTILE_THREAT_FLAGGED:
    "the sender threatened harm to staff, a contractor or a neighbour; the repair goes on, but a person reviews it before anyone visits",
  PERSISTENT_PRIORITY_DEMAND:
    "the tenant demanded priority a third time in a day with nothing new; a person should speak to them",
};

/** Codes that explain a step without meaning a person must look: plain words only. */
const NOTED_WORDS: Readonly<Record<string, string>> = {
  MISDIRECTED_MESSAGE: "the message looked meant for someone else; one polite reply, no case",
  OFF_TOPIC_MESSAGE: "the message was not about repairs; one polite reply, no case",
  SPAM_IGNORED: "the message was spam; no reply and no case",
  ROUTINE_TEMPLATE: "a routine notice, written from its fixed template with no model call",
  DRAFT_GUARD_REJECTED: "the model's draft broke a guard rule, so the fixed template went instead",
  TENANT_TOLD_HUMAN_REVIEW: "the reporter was told a member of the team is looking personally",
  TENANT_TOLD_LANDLORD_MUST_APPROVE:
    "someone other than the landlord claimed an approval; they were told only the landlord can",
  RECURRENCE_OF_CLOSED_CASE: "a problem came back: the new case is linked to the closed one",
  WARRANTY_CONTRACTOR_FIRST:
    "the contractor who did the earlier work was asked first: it is still under warranty",
  CHASE_SLOT_REQUEST_SILENT: "the contractor gave no visit time after approval; reminded once",
  IMPROVEMENT_PASSED_TO_LANDLORD:
    "a wish for something new, not a fault: passed to the landlord, no world case, no contractor",
  REQUESTED_CONTRACTOR_FIRST:
    "the contractor the tenant asked for by name fits the job: asked first",
  REQUESTED_CONTRACTOR_NOT_USED:
    "the tenant named a contractor we can't use (not approved, or wrong for the job); policy chose",
  PRIORITY_REQUEST_ACKNOWLEDGED:
    "the tenant pressed for priority with nothing new: one calming reply, urgency unchanged",
  PRIORITY_REPEAT_STATUS: "the tenant pressed again: the plain status only, urgency unchanged",
  EMPATHY_LINE_ADDED: "the sender was upset: code opened the reply with one empathy line",
};

const GENERIC_SUFFIX = "_NEEDS_ATTENTION";
const NO_WORDS = "no plain words yet: see the case's trace";

function isAttentionCode(code: string): boolean {
  return code in PLAIN_WORDS || code.endsWith(GENERIC_SUFFIX);
}

export function plainWords(code: string): string {
  return PLAIN_WORDS[code] ?? NOTED_WORDS[code] ?? NO_WORDS;
}

/** The attention codes among a trace's `reasons`, in the order it lists them. */
export function attentionCodesIn(data: unknown): string[] {
  if (typeof data !== "object" || data === null || !("reasons" in data)) {
    return [];
  }
  const { reasons } = data;
  if (!Array.isArray(reasons)) {
    return [];
  }
  return reasons.filter(
    (code): code is string => typeof code === "string" && isAttentionCode(code),
  );
}
