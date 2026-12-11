// Which job rule a message meets, by who wrote it and where the case stands: a `stage → rule`
// table per role. Landlords answer approval requests and set caps; the contractor on the order
// quotes, sets out options, proposes and confirms times and reports the work; the reporter
// agrees a time, cancels, confirms the fix or says it is still not fixed. A message no rule
// takes returns undefined and the general policy handles it. Pure: no IO.

import { tenantCancels } from "./cancel-policy";
import { isCorrection, tenantCorrects } from "./correction-policy";
import type { DecisionInput } from "./decision";
import { isExtraChargeAfterCallback, tenantSaysNotFixed } from "./not-fixed-policy";
import { jobOf, type Outcome } from "./policy-parts";
import {
  landlordAnswers,
  onQuote,
  onQuoteBeforeAccept,
  optionsToLandlord,
  recordCap,
} from "./quote-policy";
import { contractorWhileScheduling, tenantWhileScheduling } from "./slot-policy";
import type { Stage } from "./stages";
import { contractorOnTheJob, tenantAfterWork } from "./visit-policy";
import { landlordCallsOff, landlordWithdraws } from "./withdraw-policy";

type Rule = (input: DecisionInput) => Outcome | undefined;

const CONTRACTOR_RULES: Partial<Record<Stage, Rule>> = {
  awaiting_acceptance: quoteBeforeAccept,
  awaiting_quote: quoteIfPriced,
  awaiting_landlord: optionsIfAsked,
  scheduling: (input) => extraCharge(input) ?? contractorWhileScheduling(input),
  scheduled: contractorOnTheJob,
  in_progress: contractorOnTheJob,
};

const REPORTER_RULES: Partial<Record<Stage, Rule>> = {
  scheduling: tenantWhileScheduling,
  in_progress: tenantSaysNotFixed,
  resolved: (input) => tenantSaysNotFixed(input) ?? tenantAfterWork(input),
};

export function landlordJobStep(input: DecisionInput): Outcome | undefined {
  if (input.case.stage === "awaiting_landlord") {
    return landlordAnswers(input) ?? landlordCallsOff(input);
  }
  return landlordWithdraws(input) ?? capIfSet(input);
}

function capIfSet(input: DecisionInput): Outcome | undefined {
  const { approval, cap_gbp } = input.understanding.mentions;
  return approval === "cap" && cap_gbp !== undefined ? recordCap(input, cap_gbp) : undefined;
}

/** Only the contractor holding the case's order speaks for the job. */
export function contractorJobStep(input: DecisionInput): Outcome | undefined {
  if (!jobOf(input).fromOrderContractor) {
    return undefined;
  }
  return CONTRACTOR_RULES[input.case.stage]?.(input);
}

/** Only the person who reported the problem can correct it, call it off, book it or sign it off. */
export function reporterJobStep(input: DecisionInput): Outcome | undefined {
  if (!input.facts.senderIsReporter || input.case.stage === "new") {
    return undefined;
  }
  if (isCorrection(input)) {
    return tenantCorrects(input);
  }
  if (input.understanding.mentions.cancellation === true) {
    return tenantCancels(input);
  }
  return REPORTER_RULES[input.case.stage]?.(input);
}

function quoteIfPriced(input: DecisionInput): Outcome | undefined {
  const cost = input.understanding.mentions.cost_gbp;
  return cost === undefined ? undefined : onQuote(input, cost);
}

/** A price for extra work after a callback goes to the landlord like the first quote. */
function extraCharge(input: DecisionInput): Outcome | undefined {
  const cost = input.understanding.mentions.cost_gbp;
  return cost !== undefined && isExtraChargeAfterCallback(input) ? onQuote(input, cost) : undefined;
}

function quoteBeforeAccept(input: DecisionInput): Outcome | undefined {
  const cost = input.understanding.mentions.cost_gbp;
  return cost === undefined ? undefined : onQuoteBeforeAccept(input, cost);
}

/** Their answer to our push-back question, once we asked and before the landlord had it. */
function optionsIfAsked(input: DecisionInput): Outcome | undefined {
  const { sent } = jobOf(input);
  const asked = sent.includes("quote_pushback") && !sent.includes("quote_options");
  return asked ? optionsToLandlord(input) : undefined;
}
