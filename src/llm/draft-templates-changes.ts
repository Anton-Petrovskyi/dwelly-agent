// Plain templates for a change of plan: a second quote, a landlord withdrawing approval, a
// tenant correcting their report, a message with nothing in it, a visit time that needs
// pinning down or is still missing, an approval claimed by someone who can't give it, a fix
// that didn't hold (the contractor called back), a finished job nobody has confirmed and a
// fault contained (the urgency lowered). Like the other templates they are the drafting
// fallback and the offline drafter, and they say only what the facts say.

import type { MessagePurpose } from "../core/decision";
import { RESOLVED_CHECK_DAYS } from "../core/reply-waits";
import { formatGbp } from "../lib/money";
import { about, lines, type Template } from "./draft-lines";
import type { DraftFacts } from "./draft-types";

type ChangePurpose = Extract<
  MessagePurpose,
  | "second_quote"
  | "withdrawal_noted"
  | "job_on_hold"
  | "visit_on_hold"
  | "report_corrected"
  | "ask_whats_wrong"
  | "slot_pin_down"
  | "slot_request_chase"
  | "approval_still_needed"
  | "work_callback"
  | "callback_landlord"
  | "callback_tenant"
  | "resolved_check"
  | "urgency_lowered"
  | "urgency_lowered_contractor"
>;

export const CHANGE_TEMPLATES: Readonly<Record<ChangePurpose, Template>> = {
  second_quote: (facts) => ({
    subject: `Second quote: ${about(facts)}`,
    body: lines(
      facts,
      `${facts.contractorName ?? "The contractor"} offered no cheaper option than their ${quoted(facts.costGbp)} quote for this job (${about(facts)}).`,
      "So we have let them go and are asking another contractor for a quote. We will come back to you with it before anything is booked.",
    ),
  }),
  withdrawal_noted: (facts) => ({
    subject: `Noted: ${about(facts)}`,
    body: lines(
      facts,
      `Understood. We have withdrawn the approval for this job (${about(facts)}) and told the contractor.`,
      facts.nextStep,
    ),
  }),
  job_on_hold: (facts) => ({
    subject: `On hold: ${about(facts)}`,
    body: lines(
      facts,
      `The landlord has asked us to hold this job (${about(facts)}) for now, so please don't attend or start any work.`,
      "We will be in touch as soon as we know more. Thank you.",
    ),
  }),
  visit_on_hold: (facts) => ({
    subject: "Your visit is on hold",
    body: lines(
      facts,
      `I'm sorry: the visit for your repair (${about(facts)}) is on hold while the landlord reviews the job, so please don't expect the contractor for now.`,
      "We will update you as soon as we can. If the problem gets worse or anything becomes unsafe, tell us straight away.",
    ),
  }),
  report_corrected: (facts) => ({
    subject: `Updated: ${about(facts)}`,
    body: lines(
      facts,
      `Thanks for putting us right. We have updated your report to: ${about({ ...facts, issueSummary: facts.whatChanged ?? facts.issueSummary })}.`,
      facts.nextStep,
    ),
  }),
  ask_whats_wrong: (facts) => ({
    subject: "We couldn't read your message",
    body: lines(
      facts,
      "Thanks for your message. We couldn't tell from it what the problem is (it may have come through empty).",
      "Could you tell us in a sentence or two what the problem is and where in the property?",
    ),
  }),
  slot_pin_down: (facts) => ({
    subject: `Visit time: ${about(facts)}`,
    body: lines(
      facts,
      `Thanks. To book the visit for this job (${about(facts)}), could you give us a specific day and time${facts.slot === undefined ? "" : ` (${facts.slot})`}?`,
    ),
  }),
  slot_request_chase: (facts) => ({
    subject: `Visit time needed: ${about(facts)}`,
    body: lines(
      facts,
      facts.returnVisit === true
        ? `A quick reminder about this job (${about(facts)}): we need a time for the return visit, and we still need one from you.`
        : `A quick reminder about this job (${about(facts)}): the landlord has approved the work, and we still need a visit time from you.`,
      "Could you let us know when you can attend?",
    ),
  }),
  approval_still_needed: (facts) => ({
    subject: "About the approval for your repair",
    body: lines(facts, "Thanks for your message."),
  }),
  work_callback: (facts) => ({
    subject: `Return visit needed: ${about(facts)}`,
    body: lines(
      facts,
      `The tenant tells us the problem is still there after your work on this job (${about(facts)}): ${facts.whatChanged ?? "it isn't fixed"}.`,
      "Please arrange a return visit to put it right, and let us know a time that suits.",
    ),
  }),
  callback_landlord: (facts) => ({
    subject: `For your information: ${about(facts)}`,
    body: lines(
      facts,
      `For your information: the tenant says the problem on this job (${about(facts)}) is still there (${facts.whatChanged ?? "not fixed"}).`,
      `We have asked ${who(facts)} to come back and put it right under their workmanship. Nothing is needed from you unless they quote for extra work, which we would bring to you first.`,
    ),
  }),
  callback_tenant: (facts) => ({
    subject: "We're getting it looked at again",
    body: lines(
      facts,
      `I'm sorry it still isn't right. We have asked ${who(facts)} to come back and fix it (${about(facts)}).`,
      "We will check a visit time with you as soon as they offer one.",
    ),
  }),
  resolved_check: (facts) => ({
    subject: "Is everything working again?",
    body: lines(
      facts,
      `A quick check on your repair (${about(facts)}). Is everything working again? If we don't hear back, we'll close this in ${RESOLVED_CHECK_DAYS} days.`,
    ),
  }),
  urgency_lowered: (facts) => ({
    subject: "Thanks, that's contained",
    body: lines(
      facts,
      facts.urgency === "high"
        ? "Thanks, that's contained, so it's no longer an emergency, though we're still treating it as a priority."
        : "Thanks, that's contained, so we've moved this to a normal booking.",
      "If it starts again, tell us straight away.",
    ),
  }),
  urgency_lowered_contractor: (facts) => ({
    subject: `Less urgent now: ${about(facts)}`,
    body: lines(
      facts,
      `An update on this job (${about(facts)}): the problem has been contained.`,
      facts.urgency === "high"
        ? "It's no longer an emergency, but still a priority, so please keep the job."
        : "It's no longer urgent, so please keep the job: the next normal slot is fine.",
    ),
  }),
};

function who(facts: DraftFacts): string {
  return facts.contractorName ?? "the contractor";
}

function quoted(costGbp: number | undefined): string {
  return costGbp === undefined ? "original" : formatGbp(costGbp);
}
