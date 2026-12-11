// Agreeing a visit time after approval. Code never invents a time, and only a concrete one (a
// day with a time or a short arrival window) is ever written to the order: one the contractor
// proposed or confirmed, which the tenant accepted or which answers a window the tenant gave.
// A vague time is pinned down with the contractor; a tenant's window is relayed, never written.
// Once written, the contractor confirms from their side and we wait for that. Pure: no IO.

import type { Understanding } from "../llm/understanding";
import type { Action, DecisionInput, Reason } from "./decision";
import { jobOf, messageTo, type Outcome, replyIfAsked } from "./policy-parts";

/** What the caller adds to its own decision to get a visit time agreed. */
export type SchedulingStart = { actions: Action[]; reasons: Reason[] };

/** The time in the message, if it is concrete enough to book. */
export function concreteSlot(mentions: Understanding["mentions"]): string | undefined {
  return mentions.slot_is_concrete === true ? mentions.slot_text : undefined;
}

/**
 * After approval: check a time already proposed with the tenant, or ask the contractor for one
 * and wait for it (one reminder, then a person).
 */
export function startScheduling(input: DecisionInput, proposed: string | null): SchedulingStart {
  if (proposed !== null) {
    return { actions: slotCheck(input, proposed), reasons: ["SLOT_PROPOSED_TO_TENANT"] };
  }
  const contractorName = jobOf(input).order?.contractorName;
  const ask = messageTo("contractor", "slot_request", { contractorName }, { proactive: true });
  const wait: Action = { type: "wait_for_reply", wait: "slot_request_silent" };
  return { actions: [ask, wait], reasons: ["SLOT_REQUESTED"] };
}

/** The contractor at `scheduling`: answers the tenant's time, or proposes one of their own. */
export function contractorWhileScheduling(input: DecisionInput): Outcome | undefined {
  if (jobOf(input).sent.includes("slot_counter")) {
    return answerToTenant(input);
  }
  const { mentions } = input.understanding;
  const offered = concreteSlot(mentions);
  if (offered !== undefined) {
    return proposeToTenant(input, offered);
  }
  return mentions.slot_text === undefined ? undefined : pinDown(input);
}

/** The tenant answers our proposed time: agree, or offer another time or a window (relayed once). */
export function tenantWhileScheduling(input: DecisionInput): Outcome | undefined {
  const { mentions } = input.understanding;
  const { order, sent } = jobOf(input);
  if (!order?.proposedSlot) {
    return undefined;
  }
  if (mentions.confirms_slot === true) {
    return agreeSlot(order.proposedSlot);
  }
  if (mentions.slot_text === undefined) {
    return undefined;
  }
  if (sent.includes("slot_counter")) {
    const reply = replyIfAsked(input);
    return { ...reply, reasons: ["SLOT_ALREADY_RELAYED", ...reply.reasons] };
  }
  const relay = messageTo(
    "contractor",
    "slot_counter",
    { slot: mentions.slot_text },
    {
      proactive: true,
    },
  );
  // Only a concrete time is kept as the proposal; a window replaces the one the tenant refused.
  const proposal: Action = { type: "propose_slot", slot: concreteSlot(mentions) ?? null };
  return { actions: [proposal, relay], nextStage: "scheduling", reasons: ["SLOT_COUNTER_RELAYED"] };
}

/**
 * The contractor answers the tenant's counter. A time the tenant named is booked on a yes, and
 * a different one goes back to the tenant. A concrete time in reply to the tenant's window is
 * booked and the tenant told. Anything vaguer is pinned down.
 */
function answerToTenant(input: DecisionInput): Outcome | undefined {
  const { mentions } = input.understanding;
  const tenantTime = jobOf(input).order?.proposedSlot ?? null;
  const offered = concreteSlot(mentions);
  if (offered !== undefined && offered !== tenantTime) {
    return tenantTime === null ? bookAndTell(input, offered) : proposeToTenant(input, offered);
  }
  if (tenantTime !== null && (mentions.confirms_slot === true || offered === tenantTime)) {
    return agreeSlot(tenantTime);
  }
  const engaged = mentions.confirms_slot === true || mentions.slot_text !== undefined;
  return engaged ? pinDown(input) : undefined;
}

function proposeToTenant(input: DecisionInput, slot: string): Outcome {
  return {
    actions: [{ type: "propose_slot", slot }, ...slotCheck(input, slot)],
    nextStage: "scheduling",
    reasons: ["SLOT_PROPOSED_TO_TENANT"],
  };
}

/** Ask the contractor once for a specific day and time. */
function pinDown(input: DecisionInput): Outcome | undefined {
  if (jobOf(input).sent.includes("slot_pin_down")) {
    return undefined;
  }
  const facts = { slot: input.understanding.mentions.slot_text };
  const ask = messageTo("contractor", "slot_pin_down", facts, { proactive: true });
  return { actions: [ask], nextStage: "scheduling", reasons: ["SLOT_NOT_CONCRETE"] };
}

/** Written to the order; the contractor confirms it from their side, and we wait for that. */
function agreeSlot(slot: string): Outcome {
  const written: Action = { type: "patch_work_order", changes: { slot } };
  const confirmation: Action = { type: "wait_for_reply", wait: "visit_unconfirmed" };
  return { actions: [written, confirmation], nextStage: "scheduled", reasons: ["SLOT_AGREED"] };
}

/** A time the tenant has not seen yet, inside their window: booked, and they hear when. */
function bookAndTell(input: DecisionInput, slot: string): Outcome {
  const agreed = agreeSlot(slot);
  const facts = { slot, contractorName: jobOf(input).order?.contractorName };
  const told = messageTo("reporter", "visit_confirmed", facts, { proactive: true });
  return { ...agreed, actions: [...agreed.actions, told] };
}

/** Ask the tenant whether the time works, and wait for their answer. */
function slotCheck(input: DecisionInput, slot: string): Action[] {
  const contractorName = jobOf(input).order?.contractorName;
  const ask = messageTo("reporter", "slot_check", { slot, contractorName }, { proactive: true });
  return [ask, { type: "wait_for_reply", wait: "tenant_slot_silent" }];
}
