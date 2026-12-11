// Plain templates for the job's messages, from the quote to the closing note: approval
// requests, options, visit times, completion and call-offs. Like the triage templates they are
// the drafting fallback and the offline drafter, and they say only what the facts say.

import type { MessagePurpose } from "../core/decision";
import { formatGbp } from "../lib/money";
import { about, letter, lines, type Template } from "./draft-lines";
import type { DraftFacts } from "./draft-types";

type JobPurpose = Extract<
  MessagePurpose,
  | "approval_request"
  | "approved_under_cap"
  | "quote_pushback"
  | "pushback_noted"
  | "quote_options"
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
>;

const URGENT_LINE = "URGENT: this is an emergency, so we need your answer as soon as possible.";
const WATCH_FOR =
  "If anything isn't right, or the problem comes back, just reply and we'll get it looked at.";

export const JOB_TEMPLATES: Readonly<Record<JobPurpose, Template>> = {
  approval_request: (facts) => ({
    subject: `${isUrgent(facts) ? "URGENT approval needed" : "Approval needed"}: ${about(facts)}`,
    body: letter(facts, [
      isUrgent(facts) ? URGENT_LINE : undefined,
      `${who(facts)} has quoted ${gbp(facts.costGbp)} for this job (${about(facts)}).`,
      facts.diagnosis === undefined ? undefined : `Their diagnosis: ${facts.diagnosis}`,
      outlierLine(facts),
      `We judge it ${facts.urgency ?? "routine"} priority. Can we go ahead? Reply to approve, or tell us if you'd like other options first.`,
    ]),
  }),
  approved_under_cap: (facts) => ({
    subject: `Approved under your limit: ${about(facts)}`,
    body: lines(
      facts,
      `${who(facts)} quoted ${gbp(facts.costGbp)} for this job (${about(facts)}).`,
      `That is within your ${gbp(facts.capGbp)} limit, so we have gone ahead and are booking the visit.`,
    ),
  }),
  quote_pushback: (facts) => ({
    subject: `Your quote: ${about(facts)}`,
    body: lines(
      facts,
      `The landlord would like to look at alternatives before approving your ${gbp(facts.costGbp)} quote for this job (${about(facts)}).`,
      "Could the existing part be repaired, or is there a cheaper option that would do the job? Please set out each option with its cost, pros and cons.",
    ),
  }),
  pushback_noted: (facts) => ({
    subject: "Looking at the options",
    body: lines(
      facts,
      `Understood. We have gone back to ${who(facts)} about repair and cheaper options, and we will set them out for you with pros and cons.`,
    ),
  }),
  quote_options: (facts) => ({
    subject: `Options for ${about(facts)}`,
    body: letter(facts, [
      `As promised, here are the options from ${who(facts)}.`,
      (facts.options ?? []).map((option) => `- ${option}`).join("\n"),
      facts.recommendation,
      "Let us know which you would like us to go ahead with.",
    ]),
  }),
  slot_request: (facts) => ({
    subject: `Visit time: ${about(facts)}`,
    body: lines(
      facts,
      `The landlord has approved the work on this job (${about(facts)}).`,
      "Please propose a visit time and we will confirm access with the tenant.",
    ),
  }),
  slot_check: (facts) => ({
    subject: "Proposed visit time",
    body: lines(
      facts,
      `${who(facts)} can come ${facts.slot ?? "at the proposed time"} for your repair (${about(facts)}).`,
      "Does that time work, and can you give them access? If not, tell us a time that suits you.",
    ),
  }),
  slot_counter: (facts) => ({
    subject: `Visit time: ${about(facts)}`,
    body: lines(
      facts,
      `The tenant can't do the time proposed for this job (${about(facts)}); they suggest ${facts.slot ?? "another time"}.`,
      "Does that work for you?",
    ),
  }),
  visit_confirmed: (facts) => ({
    subject: "Your visit is confirmed",
    body: lines(
      facts,
      `${who(facts)} has confirmed they will come ${facts.slot ?? "at the agreed time"} for your repair (${about(facts)}).`,
      "Please make sure they can get in.",
    ),
  }),
  work_done: (facts) => ({
    subject: `All done: ${about(facts)}`,
    body: lines(facts, `${who(facts)} has finished the work. ${facts.workDone ?? ""}`, WATCH_FOR),
  }),
  work_done_landlord: (facts) => ({
    subject: `Completed: ${about(facts)}`,
    body: lines(
      facts,
      `${who(facts)} has completed the work on this job (${about(facts)}). ${facts.workDone ?? ""}`,
      finalCost(facts),
    ),
  }),
  landlord_declined: (facts) => ({
    subject: "An update on your repair",
    body: lines(
      facts,
      `I'm sorry: the landlord has decided not to go ahead with this repair (${about(facts)}), so we are closing this request.`,
      "If the problem gets worse or anything becomes unsafe, tell us straight away.",
    ),
  }),
  job_cancelled: (facts) => ({
    subject: `Cancelled: ${about(facts)}`,
    body: lines(
      facts,
      facts.nextStep,
      `So the job (${about(facts)}) is cancelled and there is nothing more you need to do. Thank you.`,
    ),
  }),
  cancel_confirmed: (facts) => ({
    subject: "Your request is cancelled",
    body: lines(
      facts,
      `Thanks for letting us know. We have cancelled this request (${about(facts)}) and told everyone involved.`,
      "If anything changes, just get in touch.",
    ),
  }),
  quote_chase: (facts) => ({
    subject: `Quote needed: ${about(facts)}`,
    body: lines(
      facts,
      `Thanks for taking on this job (${about(facts)}). We haven't had your quote yet: could you send the cost so we can get the go-ahead?`,
    ),
  }),
  slot_reminder: (facts) => ({
    subject: "Does the visit time work for you?",
    body: lines(
      facts,
      `A quick reminder about your repair (${about(facts)}): could you let us know whether the visit time we suggested works, or which time suits you?`,
    ),
  }),
  visit_confirm_chase: (facts) => ({
    subject: `Please confirm the visit: ${about(facts)}`,
    body: lines(
      facts,
      `We put the agreed visit time on your work order for this job (${about(facts)}). Could you confirm you will attend?`,
    ),
  }),
};

/** A quote far above what the trade usually costs, said plainly with the comparison. */
function outlierLine(facts: DraftFacts): string | undefined {
  if (facts.normGbp === undefined) {
    return undefined;
  }
  return `Please note: that is far above what this kind of job usually costs (about ${gbp(facts.normGbp)} in our records), so you may prefer that we get a second quote.`;
}

function isUrgent(facts: DraftFacts): boolean {
  return facts.urgency === "emergency";
}

function who(facts: DraftFacts): string {
  return facts.contractorName ?? "The contractor";
}

function gbp(amount: number | undefined): string {
  return amount === undefined ? "the quoted amount" : formatGbp(amount);
}

function finalCost(facts: DraftFacts): string | undefined {
  if (facts.costGbp === undefined) {
    return undefined;
  }
  if (facts.quoteGbp === undefined) {
    return `The final cost is ${gbp(facts.costGbp)}, as quoted.`;
  }
  return `The final cost is ${gbp(facts.costGbp)}, which differs from the ${gbp(facts.quoteGbp)} quoted, so please note the change.`;
}
