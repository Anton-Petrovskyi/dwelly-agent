// What a fired timer did, in plain words: a chase or reminder went out, or a silent contractor
// was let go. A timer that only flags the case says nothing here; its flag line speaks for it.

import { field, str } from "../format";

/** What we were waiting for, per timer kind (`TIMER_KINDS` in src/db/schema-values.ts). */
const WAITING_FOR: Readonly<Record<string, string>> = {
  contractor_silent: "the contractor has not answered the work order",
  landlord_silent: "the landlord has not answered",
  quote_silent: "the contractor has sent no quote",
  tenant_slot_silent: "the tenant has not answered about the visit time",
  visit_unconfirmed: "the contractor has not confirmed the visit",
  slot_request_silent: "the contractor has given no visit time",
  resolved_check: "the tenant has not said whether the fix held",
};

/** Reason-code prefix → what the timer did. */
const OUTCOMES: readonly [prefix: string, words: string][] = [
  ["CHASE_", "Chase sent"],
  ["REMIND_", "Reminder sent"],
];
const LET_GO_PREFIX = "ABANDON_";

export function timerText(data: unknown): string[] {
  const reasons = field(data, "reasons");
  const codes = Array.isArray(reasons) ? reasons.map(String) : [];
  if (codes.some((code) => code.startsWith(LET_GO_PREFIX))) {
    return ["Contractor let go: no answer, even after a chase"];
  }
  const outcome = OUTCOMES.find(([prefix]) => codes.some((code) => code.startsWith(prefix)));
  if (outcome === undefined) {
    return [];
  }
  const kind = str(data, "kind");
  return [`${outcome[1]}: ${WAITING_FOR[kind] ?? kind}`];
}
