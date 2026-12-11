// A message with nothing we can act on: empty (code checks the text), or one that expects an
// answer but the model could not read as any problem. A plain "thanks" is neither. No case is opened for it. A new sender is asked once, briefly, what
// is wrong; after that such messages get no reply, so junk can't start a conversation. On an
// existing case an empty message is never taken as an answer. Pure: no IO.

import type { DecisionInput } from "./decision";
import { messageTo, type Outcome } from "./policy-parts";

export function hasNoContent({ facts, understanding, case: snapshot }: DecisionInput): boolean {
  if (facts.blankMessage === true) {
    return true;
  }
  const unreadable =
    understanding.requires_response &&
    !understanding.is_maintenance_report &&
    !understanding.is_property_fault &&
    understanding.recommended_path === "need_more_info";
  return snapshot.stage === "new" && unreadable;
}

export function answerNoContent(input: DecisionInput): Outcome {
  const { stage } = input.case;
  if (stage !== "new") {
    return { actions: [], nextStage: stage, reasons: ["NO_ACTIONABLE_CONTENT"] };
  }
  if (input.facts.askedWhatsWrong === true) {
    return {
      actions: [],
      nextStage: stage,
      reasons: ["NO_ACTIONABLE_CONTENT", "MESSAGE_BUDGET_EXHAUSTED"],
    };
  }
  const ask = messageTo("sender", "ask_whats_wrong", {});
  return { actions: [ask], nextStage: stage, reasons: ["NO_ACTIONABLE_CONTENT"] };
}
