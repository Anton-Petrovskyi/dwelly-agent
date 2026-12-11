// A tenant may ask for a contractor by name ("please send FlowFix", "can I use my own plumber?").
// That is inbound text, so it is only a preference: it is matched against the live directory by
// name, and a match that fits the job (trade, Gas Safe) is asked first. It never adds anyone
// who isn't in the directory and never bends the trade or Gas Safe rules. When we can't use
// who they named, the tenant hears why in one code-written line. Pure: no IO.

import type { Understanding } from "../llm/understanding";
import { type Contractor, type JobNeeds, misfitFor, type Preference } from "./contractor-choice";
import type { DecisionFacts, DecisionInput, MessageAction } from "./decision";
import type { Outcome } from "./policy-parts";

export const APPROVED_CONTRACTORS_LINE =
  "We use our approved contractors, so the work is insured and covered by our warranty.";

type Directory = readonly Contractor[];
type Fit = DecisionFacts["requestedContractor"];

/** The one directory contractor whose name matches what the tenant wrote; none if 0 or several. */
export function findRequested(requested: string, contractors: Directory): Contractor | undefined {
  const wanted = padded(requested);
  if (wanted.trim() === "") {
    return undefined;
  }
  const matches = contractors.filter((contractor) => {
    const name = padded(contractor.name);
    return name.includes(wanted) || wanted.includes(name);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/** Whether a contractor the message names can be used for its job; undefined if none named. */
export function requestedContractorFit(understanding: Understanding, contractors: Directory): Fit {
  const requested = understanding.mentions.requested_contractor;
  if (requested == null) {
    return undefined;
  }
  const job: JobNeeds = {
    trade: understanding.trade,
    needsGasSafe: understanding.needs_gas_safe,
    security: understanding.safety_risk === "security",
  };
  const contractor = findRequested(requested, contractors);
  return contractor !== undefined && misfitFor(contractor, job) === undefined ? "fits" : "not_used";
}

/** The named contractor as a preference for the ranking (which still checks they fit). */
export function requestedPreference(
  requested: string | null | undefined,
  contractors: Directory,
): Preference | undefined {
  const contractor = requested == null ? undefined : findRequested(requested, contractors);
  if (contractor === undefined) {
    return undefined;
  }
  const why = "the tenant asked for them by name: asked first";
  return { contractorId: contractor.id, why, reason: "REQUESTED_CONTRACTOR_FIRST" };
}

/**
 * A case opened for a contractor when the tenant named one we can't use: our reply to them
 * says why, and the decision traces it. Whom we do ask is the ranking's business.
 */
export function answerRequestedContractor(input: DecisionInput, outcome: Outcome): Outcome {
  const opensForContractor = outcome.nextStage === "selecting_contractor";
  if (!opensForContractor || input.facts.requestedContractor !== "not_used") {
    return outcome;
  }
  const actions = outcome.actions.map((action) =>
    action.type === "message" && action.to === "sender" ? withLine(action) : action,
  );
  return { ...outcome, actions, reasons: [...outcome.reasons, "REQUESTED_CONTRACTOR_NOT_USED"] };
}

function withLine(message: MessageAction): MessageAction {
  const notice = [message.notice, APPROVED_CONTRACTORS_LINE].filter((line) => line !== undefined);
  return { ...message, notice: notice.join(" ") };
}

/** Lower case, words only, "and" as "&", padded so a match is on whole words. */
function padded(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/\band\b/g, "&")
    .replace(/[^a-z0-9&]+/g, " ")
    .trim();
  return ` ${words} `;
}
