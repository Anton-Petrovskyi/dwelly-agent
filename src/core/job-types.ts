// What the policy knows and decides once a contractor has the job: the work order as we
// recorded it, the landlord's standing cap, what we have already asked on the case, and the
// actions on the order. Kept apart from decision.ts so the message vocabulary stays readable.
// Pure types: no IO.

import type { ReplyWait } from "./reply-waits";

/** The case's live work order (pending or accepted), as our database records it. */
export type OrderSnapshot = {
  contractorName: string;
  costGbp: number | null;
  landlordApproved: boolean;
  /** The agreed visit time, once written to the order. */
  slot: string | null;
  /** A time one side proposed that the other has not agreed yet. */
  proposedSlot: string | null;
  /** The prices of the options we set out to the landlord, if we did. */
  optionCostsGbp: readonly number[];
};

export type JobSnapshot = {
  order: OrderSnapshot | undefined;
  /** The landlord's standing spend limit, if they set one. */
  capGbp: number | undefined;
  /** Purposes (MessagePurpose values) of the messages already sent on this case. */
  sent: readonly string[];
  /** False when a contractor writes about a case whose order is not theirs. */
  fromOrderContractor: boolean;
  /** What a job of the order's trade usually costs (the archive's median), if known. */
  normGbp?: number;
};

/** The facts `PATCH /work-orders` records (it changes nothing in the world). */
export type OrderChanges = {
  cost_estimate_gbp?: number;
  landlord_approved?: boolean;
  slot?: string;
};

export type JobAction =
  | { type: "patch_work_order"; changes: OrderChanges }
  /** Store the sender's (a landlord's) standing cap. */
  | { type: "record_cap"; capGbp: number }
  /** Remember a concrete visit time until the other side agrees; null forgets a refused one. */
  | { type: "propose_slot"; slot: string | null }
  /** Start the landlord's silence timer (one reminder, then a person looks). */
  | { type: "wait_for_landlord" }
  /** The job is off: our record of the order says so (the API has no cancel). */
  | { type: "cancel_order" }
  /** The contractor took the job without an accept event (they quoted): our record says so. */
  | { type: "accept_order" }
  /** Remember the prices we offered the landlord, so an approval can only pick one of them. */
  | { type: "record_options"; costsGbp: number[] }
  /** Start a wait on a reply the job needs (one reminder, then a person looks). */
  | { type: "wait_for_reply"; wait: ReplyWait };

export const NO_JOB: JobSnapshot = {
  order: undefined,
  capGbp: undefined,
  sent: [],
  fromOrderContractor: false,
};
