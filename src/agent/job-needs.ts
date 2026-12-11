// What a case's job needs from a contractor (trade, Gas Safe, a locksmith for an unsecured home)
// and whom the tenant asked for by name, as the case row keeps it. Saved as the case first
// enters contractor selection and again when the tenant corrects the fault, so going back to
// selection later asks for the same job. Kept apart from commit-decision.ts for its size.

import type { JobNeeds } from "../core/contractor-choice";
import type { Decision } from "../core/decision";
import type { Understanding } from "../llm/understanding";
import type { CaseRow } from "./case-store";

type Decided = { decision: Decision; understanding: Understanding };

/**
 * The job needs to save, or undefined to keep the case's. A later message (a contractor's
 * "noted", say) never changes them; a correction keeps the contractor the tenant asked for.
 */
export function jobNeedsAfter(record: Decided, caseRow: CaseRow): JobNeeds | undefined {
  const { decision, understanding } = record;
  const corrected = decision.reasons.includes("TENANT_CORRECTED_FAULT");
  const firstSelection =
    caseRow.job === null && decision.stagePath.includes("selecting_contractor");
  if (!corrected && !firstSelection) {
    return undefined;
  }
  const requested = understanding.mentions.requested_contractor ?? caseRow.job?.requestedContractor;
  return {
    trade: understanding.trade,
    needsGasSafe: understanding.needs_gas_safe,
    security: understanding.safety_risk === "security",
    requestedContractor: requested ?? undefined,
  };
}
