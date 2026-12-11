// The waits on a reply the job can't go on without: the contractor's quote after they accept,
// the contractor's visit time after approval, the tenant's answer to a proposed visit time,
// the contractor's confirmation of a booked visit, and the tenant's word that the fix worked.
// Like the other silences: one reminder, then a person is asked to look; a tenant silent after
// the work instead sees the case closed. A wait ends when the case leaves its stage or a
// decision answers it. Pure: no IO, no clock.

import type { Urgency } from "../llm/understanding";
import { type StageStep, silenceWaitMs } from "./contractor-stage";
import type { MessageFacts, MessagePurpose, Reason, Recipient } from "./decision";
import { messageTo } from "./policy-parts";
import type { Stage } from "./stages";

export type ReplyWait =
  | "quote_silent"
  | "slot_request_silent"
  | "tenant_slot_silent"
  | "visit_unconfirmed"
  | "resolved_check";

/** Days a tenant may stay silent after the work, before we ask and again before we close. */
export const RESOLVED_CHECK_DAYS = 3;
const SIM_DAY_MS = 24 * 60 * 60 * 1000;
export const RESOLVED_CHECK_SIM_MS = RESOLVED_CHECK_DAYS * SIM_DAY_MS;

type WaitRule = {
  /** The stage the case waits in; once it moves on, the wait means nothing. */
  stage: Stage;
  /** Who we wait on, and so who gets the one reminder. */
  to: Recipient;
  reminder: MessagePurpose;
  reminded: Reason;
  givenUp: Reason;
  /** Decisions that answer the wait without moving the stage. */
  answeredBy: readonly Reason[];
  /** A fixed wait; without one, as long as a silent contractor gets for the case's urgency. */
  waitMs?: number;
  /** After the reminder: flag the case for a person (the default), or close it. */
  giveUp?: "flag" | "close";
};

const RULES: Readonly<Record<ReplyWait, WaitRule>> = {
  quote_silent: {
    stage: "awaiting_quote",
    to: "contractor",
    reminder: "quote_chase",
    reminded: "CHASE_QUOTE_SILENT",
    givenUp: "QUOTE_SILENT_NEEDS_ATTENTION",
    answeredBy: [],
  },
  slot_request_silent: {
    stage: "scheduling",
    to: "contractor",
    reminder: "slot_request_chase",
    reminded: "CHASE_SLOT_REQUEST_SILENT",
    givenUp: "SLOT_REQUEST_SILENT_NEEDS_ATTENTION",
    answeredBy: ["SLOT_PROPOSED_TO_TENANT", "SLOT_NOT_CONCRETE", "SLOT_AGREED"],
  },
  tenant_slot_silent: {
    stage: "scheduling",
    to: "reporter",
    reminder: "slot_reminder",
    reminded: "REMIND_TENANT_SLOT_SILENT",
    givenUp: "TENANT_SLOT_SILENT_NEEDS_ATTENTION",
    answeredBy: ["SLOT_AGREED", "SLOT_COUNTER_RELAYED", "SLOT_ALREADY_RELAYED"],
  },
  visit_unconfirmed: {
    stage: "scheduled",
    to: "contractor",
    reminder: "visit_confirm_chase",
    reminded: "CHASE_VISIT_UNCONFIRMED",
    givenUp: "VISIT_UNCONFIRMED_NEEDS_ATTENTION",
    answeredBy: ["VISIT_CONFIRMED", "CONTRACTOR_ON_SITE", "WORK_COMPLETED"],
  },
  // A fix nobody denies is a fix: one check, then the case is closed, not flagged.
  resolved_check: {
    stage: "resolved",
    to: "reporter",
    reminder: "resolved_check",
    reminded: "CHECK_RESOLVED_SILENT",
    givenUp: "CASE_AUTO_CLOSED_NO_REPLY",
    answeredBy: [],
    waitMs: RESOLVED_CHECK_SIM_MS,
    giveUp: "close",
  },
};

const WAITS = Object.keys(RULES) as ReplyWait[];
/** One reminder, then a person (user decision: 1 chase, then act). */
const REMINDERS = 1;

export function isReplyWait(kind: string): kind is ReplyWait {
  return kind in RULES;
}

/** The stage a wait belongs to, and who we are waiting on. */
export function waitFor(wait: ReplyWait): { stage: Stage; on: Recipient } {
  return { stage: RULES[wait].stage, on: RULES[wait].to };
}

/** How long the wait lasts before each round. */
export function replyWaitMs(wait: ReplyWait, urgency: Urgency): number {
  return RULES[wait].waitMs ?? silenceWaitMs(urgency);
}

/** What a silent round decides: flag the case for a person, or close it (PATCH and stage). */
export type SilentStep = StageStep & { needsAttention: boolean; closesCase: boolean };

/** Round 1: one reminder. Round 2: a person must look, or (for a finished job) the case closes. */
export function onReplySilent(
  wait: ReplyWait,
  round: number,
  facts: MessageFacts = {},
): SilentStep {
  const rule = RULES[wait];
  const stay = { nextStage: rule.stage, stagePath: [], needsAttention: false, closesCase: false };
  if (round <= REMINDERS) {
    const reminder = messageTo(rule.to, rule.reminder, facts, { proactive: true });
    return { ...stay, reasons: [rule.reminded], messages: [reminder] };
  }
  const given = { ...stay, reasons: [rule.givenUp], messages: [] };
  if (rule.giveUp === "close") {
    return { ...given, nextStage: "closed", stagePath: ["closed"], closesCase: true };
  }
  return { ...given, needsAttention: true };
}

/** The waits a decision ends: its case left their stage, or it answered them. */
export function endedWaits(nextStage: Stage, reasons: readonly Reason[]): ReplyWait[] {
  return WAITS.filter((wait) => {
    const rule = RULES[wait];
    return rule.stage !== nextStage || rule.answeredBy.some((reason) => reasons.includes(reason));
  });
}
