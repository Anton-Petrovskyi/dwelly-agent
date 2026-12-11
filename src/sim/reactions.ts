// How the fake world answers the agent's requests: each function builds the future event(s)
// a real actor would produce. They are pure (the world decides when they happen), so the
// guessed behaviour sits in one place that is easy to correct after we see the live feed.
// ASSUMED: every payload shape and canned text below; the spec only names the event types.

import type { components } from "../world/openapi.gen";
import type { Actor, ContractorBehaviour, TimelineEntry } from "./scenario-schema";

type Case = components["schemas"]["Case"];
type WorkOrder = components["schemas"]["WorkOrder"];

const DEFAULT_QUOTE_GBP = 150;
const DECLINE_REASON = "Sorry, we're fully booked for the next two weeks.";

export function landlordAcknowledgement(landlord: Actor, simCase: Case, atMs: number) {
  return emailFrom(landlord, atMs, {
    subject: `New case: ${simCase.title}`,
    body: `Thanks for letting me know about "${simCase.title}". Keep me posted on cost before anything is booked.`,
    case_id: simCase.id,
  });
}

export function caseUpdated(caseId: string, changes: object, atMs: number): TimelineEntry {
  return {
    at_ms: atMs,
    type: "case.updated",
    channel: "system",
    actor: null,
    payload: { case_id: caseId, changes },
  };
}

export function actorReply(actor: Actor, body: string, subject: string | undefined, atMs: number) {
  const payload = subject === undefined ? { body } : { subject: `Re: ${subject}`, body };
  return emailFrom(actor, atMs, payload);
}

export function cannedReply(actor: Actor): string {
  return `Thanks, ${actor.name} here. Noted.`;
}

/** What a contractor does after receiving a work order: accept with a quote, decline, or nothing. */
export function contractorDecision(
  contractor: Actor,
  behaviour: ContractorBehaviour,
  workOrder: WorkOrder,
  atMs: number,
): TimelineEntry[] {
  if (behaviour.response === "silent") {
    return [];
  }
  const reaction = { contractor, workOrder, atMs };
  if (behaviour.response === "decline") {
    return [workOrderEvent("work_order.declined", reaction, DECLINE_REASON)];
  }
  const quote = behaviour.quote_gbp ?? DEFAULT_QUOTE_GBP;
  const body =
    behaviour.quote_message ??
    `Happy to take this on. It will be £${quote} all in. Let me know a time that suits.`;
  return [
    workOrderEvent("work_order.accepted", reaction),
    emailFrom(contractor, atMs, {
      subject: "Quote",
      body,
      case_id: workOrder.case_id,
    }),
  ];
}

export function visitConfirmation(contractor: Actor, workOrder: WorkOrder, atMs: number) {
  return emailFrom(contractor, atMs, {
    subject: "Visit confirmed",
    body: `Confirmed: we'll be there ${workOrder.slot}.`,
    case_id: workOrder.case_id,
  });
}

/** Who reacts to which work order, and when. */
type WorkOrderReaction = { contractor: Actor; workOrder: WorkOrder; atMs: number };

function workOrderEvent(
  type: "work_order.accepted" | "work_order.declined",
  { contractor, workOrder, atMs }: WorkOrderReaction,
  reason?: string,
): TimelineEntry {
  const payload = {
    work_order_id: workOrder.id,
    case_id: workOrder.case_id,
    contractor_id: workOrder.contractor_id,
    reason, // undefined on an accept, so it is left out of the JSON
  };
  return { at_ms: atMs, type, channel: "system", actor: contractor, payload };
}

function emailFrom(actor: Actor, atMs: number, payload: Record<string, unknown>): TimelineEntry {
  return { at_ms: atMs, type: "message.received", channel: "email", actor, payload };
}
