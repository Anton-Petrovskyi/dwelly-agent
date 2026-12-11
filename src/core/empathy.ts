// Kindness is code-guaranteed: when a reporter is frustrated, angry, distressed or hostile, the
// first reply to them opens with one empathy line from this table, whether a template or the
// model writes the rest. Once per reporter per stage (the agent knows if they had one), so a
// long thread does not apologise on every message. Rudeness never changes what we do. Pure.

import type { Sentiment, Understanding } from "../llm/understanding";
import type { Action, DecisionInput, MessageAction } from "./decision";
import type { Outcome } from "./policy-parts";
import { CONTRACTOR_ROLE, LANDLORD_ROLE } from "./roles";

const ANGRY_LINE =
  "I'm really sorry this has been so frustrating, and I understand why you're angry.";

const EMPATHY_BY_SENTIMENT: Partial<Record<Sentiment, string>> = {
  frustrated: "I'm sorry for the frustration, and I understand why you're upset.",
  angry: ANGRY_LINE,
  distressed: "I'm so sorry you're dealing with this; I know how worrying it must be.",
};

const COUNTERPARTIES = [LANDLORD_ROLE, CONTRACTOR_ROLE];

/** The empathy line for how the sender feels, or none when they are calm. */
export function empathyLineFor(understanding: Understanding): string | undefined {
  const line = EMPATHY_BY_SENTIMENT[understanding.sentiment];
  if (line !== undefined) {
    return line;
  }
  // Insults with a calm sentiment still get the line an angry sender would.
  return understanding.hostile ? ANGRY_LINE : undefined;
}

/** Puts the line on the first reply to an upset reporter who has not had one in this stage. */
export function withEmpathy(input: DecisionInput, outcome: Outcome): Outcome {
  const line = empathyLineFor(input.understanding);
  const eligible = !COUNTERPARTIES.includes(input.actorRole) && input.facts.empathyShown !== true;
  if (line === undefined || !eligible) {
    return outcome;
  }
  const index = outcome.actions.findIndex(isReplyToSender);
  const reply = outcome.actions[index];
  if (reply === undefined || reply.type !== "message" || reply.empathy !== undefined) {
    return outcome;
  }
  const actions = outcome.actions.map((action, at) =>
    at === index ? { ...reply, empathy: line } : action,
  );
  return { ...outcome, actions, reasons: [...outcome.reasons, "EMPATHY_LINE_ADDED"] };
}

function isReplyToSender(action: Action): action is MessageAction {
  return action.type === "message" && action.to === "sender";
}
