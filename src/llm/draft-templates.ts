// A plain message per purpose, written from the facts alone. It is the fallback when drafting
// fails, so a reply is never lost, and the drafter offline scenarios use, so their runs repeat
// exactly. Each template says what happens next using the policy's own words.

import type { MessagePurpose } from "../core/decision";
import { about, lines, type Template } from "./draft-lines";
import { CHANGE_TEMPLATES } from "./draft-templates-changes";
import { JOB_TEMPLATES } from "./draft-templates-job";
import type { DraftedMessage, DraftFacts } from "./draft-types";

const TEMPLATES: Readonly<Record<MessagePurpose, Template>> = {
  ...JOB_TEMPLATES,
  ...CHANGE_TEMPLATES,
  emergency_external: (facts) => ({
    subject: "Urgent: please follow these safety steps now",
    body: lines(facts, "We are treating this as an emergency.", facts.nextStep),
  }),
  case_opened: (facts) => ({
    subject: `We've logged your report: ${about(facts)}`,
    body: lines(
      facts,
      `Thanks for letting us know. We've logged this as ${facts.urgency ?? "a"} priority.`,
      facts.nextStep,
    ),
  }),
  clarifying_questions: (facts) => ({
    subject: "A couple of quick questions about your report",
    body: lines(
      facts,
      "Thanks for getting in touch. So we send the right person, could you tell us:",
    ),
  }),
  out_of_scope: (facts) => ({
    subject: "About your message",
    body: lines(
      facts,
      "I'm sorry you're dealing with this. It isn't a fault in the property that we can repair, but here is what usually helps.",
      facts.nextStep,
    ),
  }),
  self_fix: (facts) => ({
    subject: "Something you can safely try first",
    body: lines(
      facts,
      "Thanks for letting us know. This is often something you can safely sort out yourself, and we're happy to talk you through it.",
      facts.nextStep,
    ),
  }),
  deferred_cosmetic: (facts) => ({
    subject: "Logged for the next redecoration",
    body: lines(
      facts,
      "Thanks for flagging this, it's always better to have it on record.",
      facts.nextStep,
    ),
  }),
  improvement_passed_on: (facts) => ({
    subject: "Your request has gone to your landlord",
    body: lines(facts, "Thanks for your request.", facts.nextStep),
  }),
  improvement_for_team: (facts) => ({
    subject: "Your request for your landlord",
    body: lines(facts, "Thanks for your request.", facts.nextStep),
  }),
  improvement_to_landlord: (facts) => ({
    subject: `A request from your tenant: ${about(facts)}`,
    body: lines(
      facts,
      `Your tenant has asked about an improvement to the flat, not a repair: ${about(facts)}.`,
      facts.nextStep,
    ),
  }),
  urgency_raised: (facts) => ({
    subject: "Update: we've raised the priority of your repair",
    body: lines(
      facts,
      facts.whatChanged === undefined
        ? "We have new information."
        : `New information: ${facts.whatChanged}`,
      `So we're now treating this as ${facts.urgency ?? "higher"} priority.`,
      facts.nextStep,
    ),
  }),
  linked_report: (facts) => ({
    subject: "Thanks, we're already on this",
    body: lines(
      facts,
      `Thank you for telling us. This is linked to a problem we're already handling, and we're now treating it as ${facts.urgency ?? "higher"} priority.`,
      facts.nextStep,
    ),
  }),
  case_update: caseUpdate,
  // Code opens it with our empathy line and closes it with what would make it an emergency.
  priority_acknowledged: (facts) => ({
    subject: "We're on it: where your repair stands",
    body: lines(facts, facts.stageStatus, facts.nextStep),
  }),
  priority_status: caseUpdate,
  contractor_assigned: (facts) => ({
    subject: "A contractor is booked for your repair",
    body: lines(
      facts,
      `Good news: ${facts.contractorName ?? "a contractor"} has taken on the job (${about(facts)}).`,
      facts.nextStep,
    ),
  }),
  contractor_delay: (facts) => ({
    subject: "An update on your repair",
    body: lines(facts, "A quick update on your report.", facts.nextStep),
  }),
  no_contractor_holding: (facts) => ({
    subject: "An update on your repair",
    body: lines(facts, "I want to be straight with you about your report.", facts.nextStep),
  }),
  contractor_chase: (facts) => ({
    subject: `Work order: ${about(facts)}`,
    body: lines(
      facts,
      `We sent you a work order for this job (${about(facts)}) and haven't heard back.`,
      "Could you let us know whether you can take it?",
    ),
  }),
  contractor_released: (facts) => ({
    subject: `Reassigned: ${about(facts)}`,
    body: lines(
      facts,
      `We haven't heard back, so we've reassigned this job (${about(facts)}).`,
      "Please disregard our work order; there is nothing more you need to do. Thank you.",
    ),
  }),
  landlord_reminder: (facts) => ({
    subject: `Reminder: ${about(facts)}`,
    body: lines(
      facts,
      `A gentle reminder that we're waiting for your reply about ${about(facts)}.`,
    ),
  }),
};

function caseUpdate(facts: DraftFacts): DraftedMessage {
  return {
    subject: "Update on your report",
    body: lines(facts, "Thanks for your message.", facts.stageStatus),
  };
}

export function templateMessage(purpose: MessagePurpose, facts: DraftFacts): DraftedMessage {
  return TEMPLATES[purpose](facts);
}
