// Small building blocks the policy rules share: a message action, the safety block and its
// reason for a hazard, urgency comparison, and the reply-or-stay-quiet rule that stops
// ping-pong (every message we send gets an answer, so we never answer a plain "thanks").

import { type Understanding, URGENCIES, type Urgency } from "../llm/understanding";
import type {
  Decision,
  DecisionInput,
  MessageAction,
  MessageFacts,
  MessagePurpose,
  Reason,
  Recipient,
} from "./decision";
import { type JobSnapshot, NO_JOB } from "./job-types";
import { stageStatus } from "./next-steps";
import { safetyAdviceFor } from "./safety-advice";

/** A decision before its stage path is checked. */
export type Outcome = Omit<Decision, "stagePath">;

type MessageExtras = Pick<MessageAction, "safetyBlock" | "questions" | "notice" | "empathy"> & {
  proactive?: boolean;
};

/** Hazards whose advice cannot wait for a clarifying round. */
const ACT_NOW_RISKS: readonly Understanding["safety_risk"][] = [
  "gas",
  "water_near_electrics",
  "fire_electrical",
];

const SAFETY_REASONS: Partial<Record<Understanding["safety_risk"], Reason>> = {
  water_near_electrics: "SAFETY_FIRST_ELECTRICS",
  fire_electrical: "SAFETY_FIRST_FIRE",
};

export function messageTo(
  to: Recipient,
  purpose: MessagePurpose,
  facts: MessageFacts,
  extras: MessageExtras = {},
): MessageAction {
  const { proactive = false, ...text } = extras;
  return { type: "message", to, purpose, proactive, facts, ...text };
}

/** The safety block for the reported hazard and the reason that explains it, if any. */
export function safetyFor(understanding: Understanding): { block?: string; reasons: Reason[] } {
  const block = safetyAdviceFor(understanding.safety_risk);
  if (block === undefined) {
    return { reasons: [] };
  }
  return {
    block,
    reasons: [SAFETY_REASONS[understanding.safety_risk] ?? "SAFETY_ADVICE_INCLUDED"],
  };
}

/** Gas, or a hazard a utility or the emergency services own: never ours to send a contractor to. */
export function isExternalEmergency(understanding: Understanding): boolean {
  return (
    understanding.safety_risk === "gas" || understanding.recommended_path === "external_emergency"
  );
}

/** An emergency, or a hazard to people right now: act first, never wait for answers. */
export function mustActNow(understanding: Understanding): boolean {
  return understanding.urgency === "emergency" || ACT_NOW_RISKS.includes(understanding.safety_risk);
}

/** Positive when `next` is more urgent than `current`. */
export function urgencyChange(current: Urgency | undefined, next: Urgency): number {
  if (current === undefined) {
    return 0;
  }
  return URGENCIES.indexOf(next) - URGENCIES.indexOf(current);
}

/**
 * Answer with where the case stands if the sender expects a reply; otherwise stay quiet. A
 * reply that would only repeat itself (a burst of chasers, a recent update) is held back.
 */
export function replyIfAsked(input: DecisionInput): Outcome {
  const { stage } = input.case;
  if (!input.understanding.requires_response) {
    return { actions: [], nextStage: stage, reasons: ["NO_REPLY_ACKNOWLEDGEMENT"] };
  }
  if (input.facts.holdStatusUpdate === true) {
    return { actions: [], nextStage: stage, reasons: ["COALESCED_FOLLOW_UPS"] };
  }
  const reply = messageTo("sender", "case_update", { stageStatus: stageStatus(stage) });
  return { actions: [reply], nextStage: stage, reasons: ["CASE_UPDATE_REPLY"] };
}

/** The job facts, or none before a work order exists. */
export function jobOf(input: DecisionInput): JobSnapshot {
  return input.job ?? NO_JOB;
}
