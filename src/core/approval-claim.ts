// Only the landlord can approve spend, whatever a message claims. The policy already ignores an
// approval from anyone else; this tells the reporter so, in code-written words, so a tenant who
// said "the landlord already approved it" doesn't wait on a visit that needs a yes first. The
// line rides on our reply when there is one, else it goes on its own. Pure: no IO.

import type { DecisionInput, MessageAction } from "./decision";
import { messageTo, type Outcome } from "./policy-parts";
import { CONTRACTOR_ROLE, LANDLORD_ROLE } from "./roles";

export const LANDLORD_MUST_APPROVE =
  "Just so you know: only the landlord can approve the cost of a repair, so we still need their go-ahead before any paid work is booked. We'll keep you updated.";

/** True when someone other than the landlord says a spend is approved, capped or refused. */
export function claimsApprovalWithoutAuthority({ actorRole, understanding }: DecisionInput) {
  const approval = understanding.mentions.approval;
  const claims = approval !== undefined && approval !== "none";
  return claims && actorRole !== LANDLORD_ROLE;
}

/** A reporter's claimed approval: our reply to them carries the notice, or one is added. */
export function answerApprovalClaim(input: DecisionInput, outcome: Outcome): Outcome {
  if (!claimsApprovalWithoutAuthority(input) || input.actorRole === CONTRACTOR_ROLE) {
    return outcome;
  }
  const reasons = [...outcome.reasons, "TENANT_TOLD_LANDLORD_MUST_APPROVE" as const];
  const replyAt = outcome.actions.findIndex(isReplyToSender);
  if (replyAt === -1) {
    const notice = messageTo("sender", "approval_still_needed", {}, {});
    return { ...outcome, actions: [...outcome.actions, withNotice(notice)], reasons };
  }
  const actions = outcome.actions.map((action, index) =>
    index === replyAt && isReplyToSender(action) ? withNotice(action) : action,
  );
  return { ...outcome, actions, reasons };
}

function isReplyToSender(action: Outcome["actions"][number]): action is MessageAction {
  return action.type === "message" && action.to === "sender";
}

/** Our line goes after any notice the reply already carries. */
function withNotice(message: MessageAction): MessageAction {
  const notice = [message.notice, LANDLORD_MUST_APPROVE].filter((line) => line !== undefined);
  return { ...message, notice: notice.join(" ") };
}
