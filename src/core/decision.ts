// The vocabulary of a decision: what the policy is given, the actions it can choose and the
// reason codes it explains itself with (listed in reasons.ts). Actions are descriptions, not
// calls: the agent turns them into outbox intents.

import type { SafetyRisk, Understanding, Urgency } from "../llm/understanding";
import type { JobAction, JobSnapshot } from "./job-types";
import type { Reason } from "./reasons";
import type { Stage } from "./stages";

export type { Reason };

/** Why we are writing: each purpose has its own drafting instructions and fallback template. */
export type MessagePurpose =
  | "emergency_external"
  | "case_opened"
  | "clarifying_questions"
  | "out_of_scope"
  | "self_fix"
  | "deferred_cosmetic"
  | "improvement_passed_on"
  | "improvement_for_team"
  | "improvement_to_landlord"
  | "urgency_raised"
  | "urgency_lowered"
  | "urgency_lowered_contractor"
  | "linked_report"
  | "case_update"
  | "priority_acknowledged"
  | "priority_status"
  | "contractor_assigned"
  | "contractor_delay"
  | "no_contractor_holding"
  | "contractor_chase"
  | "contractor_released"
  | "landlord_reminder"
  | "approval_request"
  | "approved_under_cap"
  | "quote_pushback"
  | "pushback_noted"
  | "quote_options"
  | "second_quote"
  | "withdrawal_noted"
  | "job_on_hold"
  | "visit_on_hold"
  | "report_corrected"
  | "ask_whats_wrong"
  | "slot_pin_down"
  | "slot_request"
  | "slot_check"
  | "slot_counter"
  | "visit_confirmed"
  | "work_done"
  | "work_done_landlord"
  | "landlord_declined"
  | "job_cancelled"
  | "cancel_confirmed"
  | "quote_chase"
  | "slot_reminder"
  | "visit_confirm_chase"
  | "slot_request_chase"
  | "approval_still_needed"
  | "work_callback"
  | "callback_landlord"
  | "callback_tenant"
  | "resolved_check";

/**
 * The sender of the message being handled, the person who first reported the case, or the
 * party a contractor-stage step is about (the contractor on the order, the landlord we wait on).
 */
export type Recipient = "sender" | "reporter" | "contractor" | "landlord";

/** What the message must convey, decided by code; the drafter phrases it and never adds facts. */
export type MessageFacts = {
  urgency?: Urgency;
  /** What happens next and when, in our words. */
  nextStep?: string;
  /** Where the case stands, for an update. */
  stageStatus?: string;
  /** The new facts behind a raised urgency, as the understanding summarised them. */
  whatChanged?: string;
  /** The contractor who took the job, for the tenant. */
  contractorName?: string;
  /** The price in question: a quote, or the final cost once the work is done. */
  costGbp?: number;
  /** The original quote, when the final cost differs from it. */
  quoteGbp?: number;
  /** The landlord's standing spend limit. */
  capGbp?: number;
  /** What a job of this trade usually costs, given when the quote is far above it. */
  normGbp?: number;
  /** A visit time, as the contractor or tenant wrote it. */
  slot?: string;
  /** What the contractor found, or what the landlord objected to, as understood. */
  diagnosis?: string;
  /** The contractor's options, one line each, and our recommendation: both written by code. */
  options?: string[];
  recommendation?: string;
  /** What the contractor did, as understood from their report. */
  workDone?: string;
  /** The visit is a warranty callback after "not fixed", not first-time work. */
  returnVisit?: boolean;
};

export type MessageAction = {
  type: "message";
  to: Recipient;
  purpose: MessagePurpose;
  /** Proactive: nobody asked us for it. Only these count toward the message budget. */
  proactive: boolean;
  facts: MessageFacts;
  /** Deterministic safety text that opens the message, if any. */
  safetyBlock?: string;
  /** Focused questions, appended verbatim as a numbered list. */
  questions?: string[];
  /** A line code adds verbatim after the drafted text (who may approve spend, say). */
  notice?: string;
  /** An empathy line code puts straight after the greeting, for an upset sender. */
  empathy?: string;
};

/** The world statuses a case patch may set (open is where every case starts). */
export type CaseStatus = "in_progress" | "resolved" | "closed";

/** What a case patch may change: the fault's text when it is corrected, its urgency, its status. */
export type CaseChanges = {
  title?: string;
  description?: string;
  urgency?: Urgency;
  status?: CaseStatus;
};

export type Action =
  | { type: "create_case"; urgency: Urgency }
  | { type: "patch_case"; changes: CaseChanges }
  | MessageAction
  | JobAction;

/** The case as it stands before this message; `new` when the message opens no case yet. */
export type CaseSnapshot = {
  stage: Stage;
  urgency: Urgency | undefined;
  /** The trade the case's job needs, once it entered contractor selection. */
  trade?: string | null;
  /** Every hazard reported on the case so far, by anyone: some forbid lowering its urgency. */
  hazards?: readonly SafetyRisk[];
};

/** What code knows that the message itself doesn't say. */
export type DecisionFacts = {
  /** False for a neighbour or another tenant writing about someone else's case. */
  senderIsReporter: boolean;
  /**
   * A status update now would repeat itself: the sender's next message is queued right behind
   * this one (one reply answers the burst), or they had one in this stage very recently.
   */
  holdStatusUpdate?: boolean;
  /** The message has no readable text at all (code checked its subject and body). */
  blankMessage?: boolean;
  /** We already asked this sender, with no case open, what is wrong. */
  askedWhatsWrong?: boolean;
  /**
   * A contractor the sender named: `fits` when they are in the directory and fit the job,
   * `not_used` otherwise (unknown, wrong trade, their own tradesperson). Absent: none named.
   */
  requestedContractor?: "fits" | "not_used";
  /** No landlord has ever written to us, so nobody can be messaged for a landlord decision. */
  noLandlordKnown?: boolean;
  /** Replies to a priority demand this sender had in this stage within the last day. */
  priorityReplies?: number;
  /** This sender already had an empathy line from us in this stage. */
  empathyShown?: boolean;
};

export type DecisionInput = {
  case: CaseSnapshot;
  actorRole: string;
  understanding: Understanding;
  facts: DecisionFacts;
  /** The case's work order, the landlord's cap and what we already asked; none before an order. */
  job?: JobSnapshot;
};

export type Decision = {
  actions: Action[];
  nextStage: Stage;
  /** The stages passed through on the way to nextStage; empty when the stage stays. */
  stagePath: Stage[];
  reasons: Reason[];
};
