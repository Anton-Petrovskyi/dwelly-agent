// Who may know what. Code decides which of a message's facts each recipient role receives,
// before any template or model sees them, so a draft can't leak what its reader may not know:
// a tenant never sees money (the quote, the landlord's cap, our cost norms) or the landlord's
// wording; a contractor never sees the landlord's cap, our norms or the options we put to the
// landlord. Least privilege: an unknown role gets the tenant's list. Pure: no IO.

import type { MessageFacts } from "./decision";
import { CONTRACTOR_ROLE, LANDLORD_ROLE } from "./roles";

type FactKey = keyof MessageFacts;

const TENANT_FACTS: readonly FactKey[] = [
  "urgency",
  "nextStep",
  "stageStatus",
  "whatChanged",
  "contractorName",
  "slot",
  "workDone",
];

const CONTRACTOR_FACTS: readonly FactKey[] = [...TENANT_FACTS, "costGbp", "quoteGbp", "diagnosis"];

const LANDLORD_FACTS: readonly FactKey[] = [
  ...CONTRACTOR_FACTS,
  "capGbp",
  "normGbp",
  "options",
  "recommendation",
];

const BY_ROLE: Readonly<Record<string, readonly FactKey[]>> = {
  [LANDLORD_ROLE]: LANDLORD_FACTS,
  [CONTRACTOR_ROLE]: CONTRACTOR_FACTS,
};

/** The facts this role may receive, and the keys held back (for the trace). */
export function factsForRole(
  role: string,
  facts: MessageFacts,
): { facts: MessageFacts; withheld: FactKey[] } {
  const allowed = BY_ROLE[role] ?? TENANT_FACTS;
  const kept: MessageFacts = {};
  const withheld: FactKey[] = [];
  for (const key of Object.keys(facts) as FactKey[]) {
    if (facts[key] === undefined) continue;
    if (allowed.includes(key)) {
      Object.assign(kept, { [key]: facts[key] });
    } else {
      withheld.push(key);
    }
  }
  return { facts: kept, withheld };
}
