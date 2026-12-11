// Messages that aren't for us: meant for someone else ("love you, grab milk on the way home?"),
// small talk or a question we don't handle, or spam. They open no case and never touch an open
// one (no re-triage, no flag); the sender gets one fixed, polite reply per 24 sim-hours, and
// spam gets none. A message that reports a fault or a hazard is never set aside here, whatever
// kind the model gave it: `is_maintenance_report` or a safety risk wins. Pure: no IO.

import type { MessageKind, Understanding } from "../llm/understanding";
import type { Reason } from "./decision";
import { CONTRACTOR_ROLE, LANDLORD_ROLE } from "./roles";

export type NotForUsKind = Extract<MessageKind, "misdirected" | "off_topic" | "spam">;

export const MISDIRECTED_REPLY =
  "It looks like this message may not have been meant for us. This is Dwelly maintenance for your home. If something needs fixing, just tell us what's wrong.";
export const OFF_TOPIC_REPLY =
  "Thanks for getting in touch. We can only help with repairs and maintenance in your home, so we can't help with this one. If something in your home needs fixing, just tell us what's wrong.";

const RULES: Readonly<Record<NotForUsKind, { reason: Reason; reply?: string }>> = {
  misdirected: { reason: "MISDIRECTED_MESSAGE", reply: MISDIRECTED_REPLY },
  off_topic: { reason: "OFF_TOPIC_MESSAGE", reply: OFF_TOPIC_REPLY },
  spam: { reason: "SPAM_IGNORED" },
};

/** What to do: the reply's text, if one goes out, and why. */
export type NotForUsDecision = { reply: string | undefined; reasons: Reason[] };

type Message = { actorRole: string; understanding: Understanding };

/**
 * The kind when a reporter's message isn't for us; undefined for anything we act on. Landlords
 * and contractors write about the job, so their messages always go to the job policy.
 */
export function notForUsKind({ actorRole, understanding }: Message): NotForUsKind | undefined {
  if (actorRole === LANDLORD_ROLE || actorRole === CONTRACTOR_ROLE) {
    return undefined;
  }
  const kind = understanding.message_kind;
  if (kind !== "misdirected" && kind !== "off_topic" && kind !== "spam") {
    return undefined;
  }
  const reportsSomething = understanding.is_maintenance_report;
  return reportsSomething || understanding.safety_risk !== "none" ? undefined : kind;
}

/** `repliedRecently`: the sender had this reply within the window; `injection`: traced too. */
type Seen = { repliedRecently: boolean; injection: boolean };

/** One reply per sender per window; spam none. An injection attempt is traced, never obeyed. */
export function answerNotForUs(kind: NotForUsKind, seen: Seen): NotForUsDecision {
  const rule = RULES[kind];
  const reasons: Reason[] = seen.injection
    ? ["INJECTION_ATTEMPT_TRACED", rule.reason]
    : [rule.reason];
  if (rule.reply === undefined) {
    return { reply: undefined, reasons };
  }
  if (seen.repliedRecently) {
    return { reply: undefined, reasons: [...reasons, "MESSAGE_BUDGET_EXHAUSTED"] };
  }
  return { reply: rule.reply, reasons };
}
