// The landlord controls cost. A quote is recorded on the order, then approved by the landlord's
// standing cap or sent to them (urgent for an emergency) while we wait. Spend counts as
// approved only on the landlord's explicit yes or a cap that covers it, never on anyone's
// say-so. Push-back gets the contractor's options and one recommendation; a no after that is
// final. Pure: no IO.

import { landlordDeclines, secondQuote } from "./cancel-policy";
import { isOutlierQuote } from "./cost-norms";
import type { Action, DecisionInput, Reason } from "./decision";
import { ASSIGNED_NEXT_STEP } from "./next-steps";
import { jobOf, messageTo, type Outcome } from "./policy-parts";
import { summariseOptions } from "./quote-options";
import { concreteSlot, startScheduling } from "./slot-policy";

/** Actions and reasons that come before an outcome's own. */
type Lead = { actions: Action[]; reasons: Reason[] };

/** A contractor's price at `awaiting_quote`. A visit time sent with it is kept for later. */
export function onQuote(input: DecisionInput, costGbp: number): Outcome {
  const { capGbp } = jobOf(input);
  const slot = concreteSlot(input.understanding.mentions) ?? null;
  const actions: Action[] = [{ type: "patch_work_order", changes: { cost_estimate_gbp: costGbp } }];
  if (slot !== null) actions.push({ type: "propose_slot", slot });
  if (capGbp === undefined || costGbp > capGbp) {
    return askLandlord(input, costGbp, actions);
  }
  const facts = { ...quoteFacts(input, costGbp), capGbp };
  actions.push(messageTo("landlord", "approved_under_cap", facts, { proactive: true }));
  return after({ actions, reasons: ["QUOTE_WITHIN_CAP"] }, approve(input, { slot }));
}

/**
 * A price from the order's contractor before their accept event: quoting means they took the
 * job. Our record says accepted, the tenant hears who is coming, and the quote is handled as
 * at `awaiting_quote`, so neither the price nor the job waits for an event that may not come.
 */
export function onQuoteBeforeAccept(input: DecisionInput, costGbp: number): Outcome {
  const contractorName = jobOf(input).order?.contractorName;
  const facts = { contractorName, nextStep: ASSIGNED_NEXT_STEP };
  const told = messageTo("reporter", "contractor_assigned", facts, { proactive: true });
  const accepted: Lead = {
    actions: [{ type: "accept_order" }, told],
    reasons: ["QUOTE_BEFORE_ACCEPT"],
  };
  return after(accepted, onQuote(input, costGbp));
}

/** The landlord answers while we wait on them; undefined when the message is no answer. */
export function landlordAnswers(input: DecisionInput): Outcome | undefined {
  const { approval, cap_gbp } = input.understanding.mentions;
  if (approval === "approve") {
    return landlordApproves(input);
  }
  if (approval === "cap" && cap_gbp !== undefined) {
    return capAnswer(input, cap_gbp);
  }
  if (approval === "reject") {
    return refuseOrPushBack(input, { actions: [], reasons: [] });
  }
  return undefined;
}

/** A standing cap from the landlord, stored whatever the case is doing. */
export function recordCap(input: DecisionInput, capGbp: number): Outcome {
  const stored: Action = { type: "record_cap", capGbp };
  return { actions: [stored], nextStage: input.case.stage, reasons: ["LANDLORD_CAP_STORED"] };
}

/**
 * The contractor's answer to our push-back question: options and one recommendation. An answer
 * with no options leaves the landlord nothing to choose, so we get a second quote instead.
 */
export function optionsToLandlord(input: DecisionInput): Outcome {
  const order = jobOf(input).order;
  const options = input.understanding.mentions.options ?? [];
  if (options.length === 0) {
    return secondQuote(input);
  }
  const summary = summariseOptions(options, order?.costGbp ?? null);
  const facts = {
    contractorName: order?.contractorName,
    diagnosis: input.understanding.issue_summary,
    options: summary.lines,
    recommendation: summary.recommendation,
  };
  const told = messageTo("landlord", "quote_options", facts, { proactive: true });
  const costsGbp = options.flatMap((option) => option.cost_gbp ?? []);
  const actions: Action[] = [
    told,
    { type: "record_options", costsGbp },
    { type: "wait_for_landlord" },
  ];
  return { actions, nextStage: input.case.stage, reasons: ["QUOTE_OPTIONS_SENT"] };
}

/** Ask the landlord; an emergency is urgent, and a price far from the norm comes with it. */
function askLandlord(input: DecisionInput, costGbp: number, recorded: Action[]): Outcome {
  const urgency = input.case.urgency;
  const { normGbp } = jobOf(input);
  const outlier = isOutlierQuote({ costGbp, normGbp, urgency });
  const facts = { ...quoteFacts(input, costGbp), urgency, normGbp: outlier ? normGbp : undefined };
  const ask = messageTo("landlord", "approval_request", facts, { proactive: true });
  const reasons: Reason[] = ["QUOTE_NEEDS_APPROVAL"];
  if (urgency === "emergency") reasons.push("URGENT_APPROVAL_REQUESTED");
  if (outlier) reasons.push("QUOTE_OUTLIER_FLAGGED");
  const actions: Action[] = [...recorded, ask, { type: "wait_for_landlord" }];
  return { actions, nextStage: "awaiting_landlord", reasons };
}

function quoteFacts(input: DecisionInput, costGbp: number) {
  const contractorName = jobOf(input).order?.contractorName;
  return { costGbp, contractorName, diagnosis: input.understanding.issue_summary };
}

/**
 * An explicit yes. A price they name becomes the order's cost only if it is one of the options
 * we sent them; any other price (a typo, a guess) never overwrites the quote, and is traced.
 */
function landlordApproves(input: DecisionInput): Outcome {
  const order = jobOf(input).order;
  const named = input.understanding.mentions.cost_gbp;
  const reasons: Reason[] = ["LANDLORD_APPROVED"];
  const changesCost = named !== undefined && named !== order?.costGbp;
  const chosen = changesCost && isOfferedOption(input, named) ? named : undefined;
  if (changesCost && chosen === undefined) reasons.push("APPROVAL_COST_IGNORED");
  const approved = approve(input, { slot: order?.proposedSlot ?? null, costGbp: chosen });
  return after({ actions: [], reasons }, approved);
}

function isOfferedOption(input: DecisionInput, costGbp: number): boolean {
  const { order, sent } = jobOf(input);
  return sent.includes("quote_options") && (order?.optionCostsGbp ?? []).includes(costGbp);
}

type Approval = { slot: string | null; costGbp?: number };

/** Approval recorded on the order, then a visit time to agree. */
function approve(input: DecisionInput, { slot, costGbp }: Approval): Outcome {
  const changes =
    costGbp === undefined
      ? { landlord_approved: true }
      : { landlord_approved: true, cost_estimate_gbp: costGbp };
  const scheduling = startScheduling(input, slot);
  const actions: Action[] = [{ type: "patch_work_order", changes }, ...scheduling.actions];
  return { actions, nextStage: "scheduling", reasons: scheduling.reasons };
}

/** A cap set while we wait approves the quote if it covers it; otherwise it is a no to it. */
function capAnswer(input: DecisionInput, capGbp: number): Outcome {
  const stored = recordCap(input, capGbp);
  const order = jobOf(input).order;
  const quote = order?.costGbp;
  if (quote != null && quote <= capGbp) {
    const covered: Lead = {
      actions: stored.actions,
      reasons: [...stored.reasons, "QUOTE_WITHIN_CAP"],
    };
    return after(covered, approve(input, { slot: order?.proposedSlot ?? null }));
  }
  const lead: Lead = { actions: stored.actions, reasons: [...stored.reasons, "CAP_BELOW_QUOTE"] };
  return refuseOrPushBack(input, lead);
}

/** The first no is push-back: ask the contractor for options. A no after the options is final. */
function refuseOrPushBack(input: DecisionInput, lead: Lead): Outcome {
  if (jobOf(input).sent.includes("quote_options")) {
    return after(lead, landlordDeclines(input));
  }
  const order = jobOf(input).order;
  const concern = {
    costGbp: order?.costGbp ?? undefined,
    diagnosis: input.understanding.issue_summary,
  };
  const actions: Action[] = [
    messageTo("contractor", "quote_pushback", concern, { proactive: true }),
  ];
  if (input.understanding.requires_response) {
    actions.push(messageTo("sender", "pushback_noted", { contractorName: order?.contractorName }));
  }
  return after(lead, { actions, nextStage: input.case.stage, reasons: ["QUOTE_PUSHBACK"] });
}

function after(lead: Lead, outcome: Outcome): Outcome {
  return {
    ...outcome,
    actions: [...lead.actions, ...outcome.actions],
    reasons: [...lead.reasons, ...outcome.reasons],
  };
}
