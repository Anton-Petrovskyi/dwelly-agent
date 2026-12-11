// The per-case state machine. A case moves only along the transitions listed here, so the
// policy cannot put a case somewhere it makes no sense (a gas escalation back into contractor
// selection, say). `triage` is where a message is judged: a case that is new, clarifying, or
// on a no-case side path goes back through it whenever a new report arrives.
// Pure: no IO, no clock.

export const STAGES = [
  "new",
  "triage",
  "clarifying",
  "case_open",
  "selecting_contractor",
  "awaiting_acceptance",
  "awaiting_quote",
  "awaiting_landlord",
  "scheduling",
  "scheduled",
  "in_progress",
  "resolved",
  "closed",
  "escalated_external",
  "out_of_scope",
  "self_fix_guidance",
  "deferred_cosmetic",
  "improvement_request",
] as const;

export type Stage = (typeof STAGES)[number];

export type StageResult = { ok: true; stage: Stage } | { ok: false; error: string };

/** The outcomes triage can lead to. */
const TRIAGED: readonly Stage[] = [
  "clarifying",
  "case_open",
  "selecting_contractor",
  "escalated_external",
  "out_of_scope",
  "self_fix_guidance",
  "deferred_cosmetic",
  "improvement_request",
];

/** Allowed moves out of each stage. Terminal stages have none. */
const TRANSITIONS: Readonly<Record<Stage, readonly Stage[]>> = {
  new: ["triage"],
  triage: TRIAGED,
  // The reporter may also call it off before we know enough to book anyone.
  clarifying: ["triage", "closed"],
  case_open: ["selecting_contractor", "escalated_external", "closed"],
  selecting_contractor: ["awaiting_acceptance", "escalated_external", "closed"],
  // A quote before the accept event is an implicit accept (quote-policy.ts).
  awaiting_acceptance: [
    "awaiting_quote",
    "awaiting_landlord",
    "scheduling",
    "selecting_contractor",
    "closed",
  ],
  // A quote the landlord's standing cap covers goes straight to scheduling.
  awaiting_quote: ["awaiting_landlord", "scheduling", "selecting_contractor", "closed"],
  awaiting_landlord: ["scheduling", "selecting_contractor", "closed"],
  // The landlord may take back their approval (withdraw-policy.ts) until the work is done, and a
  // tenant's correction to another trade sends the job back to selection (correction-policy.ts).
  scheduling: ["scheduled", "awaiting_landlord", "selecting_contractor", "closed"],
  // A contractor may report the job done without saying they were on site first.
  scheduled: [
    "in_progress",
    "resolved",
    "scheduling",
    "awaiting_landlord",
    "selecting_contractor",
    "closed",
  ],
  in_progress: ["resolved", "awaiting_landlord", "closed"],
  // The tenant says it is still not fixed (not-fixed-policy.ts): the first time the contractor
  // comes back (a new visit time), the second time a person takes over while it stays open.
  resolved: ["closed", "scheduling", "in_progress"],
  closed: [],
  escalated_external: [],
  // The tenant reports again: judge afresh (self-fix failed, or a real fault after all).
  out_of_scope: ["triage"],
  self_fix_guidance: ["triage", "resolved"],
  deferred_cosmetic: [],
  // A wish for something new, passed to the landlord: a person arranges it if they agree; a
  // fault reported later is judged afresh.
  improvement_request: ["triage"],
};

/**
 * Stages where a case is done (a deferred cosmetic case is closed in the world on purpose). A
 * `resolved` case is not: it waits for the tenant to confirm the fix before it closes.
 */
const FINISHED: readonly Stage[] = ["closed", "deferred_cosmetic"];

/** Stages where no world case exists yet, so a new report is triaged afresh. */
const BEFORE_WORLD_CASE: readonly Stage[] = [
  "new",
  "clarifying",
  "out_of_scope",
  "self_fix_guidance",
  "improvement_request",
];

export function isStage(value: string): value is Stage {
  return (STAGES as readonly string[]).includes(value);
}

/** One step of the state machine: `to` if the table allows it, else an error saying why not. */
export function transition(from: Stage, to: Stage): StageResult {
  if (TRANSITIONS[from].includes(to)) {
    return { ok: true, stage: to };
  }
  return { ok: false, error: `no transition from ${from} to ${to}` };
}

/**
 * The stages a case passes through to reach `to`: none when it stays put, one step when the
 * table allows it, or two when a new report sends it back through triage first.
 */
export function stagePath(from: Stage, to: Stage): Stage[] | undefined {
  if (from === to) {
    return [];
  }
  if (transition(from, to).ok) {
    return [to];
  }
  const viaTriage = transition(from, "triage").ok && transition("triage", to).ok;
  return viaTriage ? ["triage", to] : undefined;
}

export function isFinished(stage: Stage): boolean {
  return FINISHED.includes(stage);
}

export function isBeforeWorldCase(stage: Stage): boolean {
  return BEFORE_WORLD_CASE.includes(stage);
}
