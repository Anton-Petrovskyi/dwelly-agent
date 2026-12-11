// The tenant says the fault is still there after the contractor reported the work done. The
// first time, the same contractor comes back under their own workmanship: no new order and no
// new cost, so the landlord is told for information only, and a visit time is agreed as usual.
// The second time we don't loop: a person takes over. A different, new problem is not this.
// Pure: no IO.

import type { Action, DecisionInput } from "./decision";
import { jobOf, messageTo, type Outcome } from "./policy-parts";

/** The callback message, once sent, marks the case's first "not fixed". */
const CALLBACK_PURPOSE = "work_callback";
const WORK_DONE_PURPOSE = "work_done";

/** The reporter says it is still not fixed, after the work was reported done. */
export function tenantSaysNotFixed(input: DecisionInput): Outcome | undefined {
  const { sent } = jobOf(input);
  if (input.understanding.mentions.not_fixed !== true) {
    return undefined;
  }
  // `sent` starts at the callback, so the work done before it is only seen in the first round.
  if (sent.includes(CALLBACK_PURPOSE)) {
    return personTakesOver(input);
  }
  return sent.includes(WORK_DONE_PURPOSE) ? callBack(input) : undefined;
}

/**
 * The same contractor is asked back, and we wait for their time; the world case is no longer
 * resolved. An extra charge they quote goes to the landlord like any quote (job-policy.ts).
 */
function callBack(input: DecisionInput): Outcome {
  const contractorName = jobOf(input).order?.contractorName;
  const whatChanged = input.understanding.issue_summary;
  const actions: Action[] = [
    { type: "patch_case", changes: { status: "in_progress" } },
    messageTo("contractor", CALLBACK_PURPOSE, { whatChanged, contractorName }, { proactive: true }),
    { type: "wait_for_reply", wait: "slot_request_silent" },
    messageTo(
      "landlord",
      "callback_landlord",
      { whatChanged, contractorName },
      { proactive: true },
    ),
    messageTo("sender", "callback_tenant", { contractorName }),
  ];
  return { actions, nextStage: "scheduling", reasons: ["WORK_NOT_FIXED_CALLBACK"] };
}

/** The agent flags the case and the tenant hears a person is looking (human-review.ts). */
function personTakesOver(input: DecisionInput): Outcome {
  const { stage } = input.case;
  const reopen: Action = { type: "patch_case", changes: { status: "in_progress" } };
  const actions = stage === "in_progress" ? [] : [reopen];
  return { actions, nextStage: "in_progress", reasons: ["WORK_NOT_FIXED_AGAIN"] };
}

/** A contractor's price after a callback: extra work, so the landlord decides on it. */
export function isExtraChargeAfterCallback(input: DecisionInput): boolean {
  const cost = input.understanding.mentions.cost_gbp;
  return cost !== undefined && cost > 0 && jobOf(input).sent.includes(CALLBACK_PURPOSE);
}
