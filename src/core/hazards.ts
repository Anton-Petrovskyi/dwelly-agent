// The hazards a case has seen, kept on the case: a later "it's stopped" must not lower a case
// whose risk can outlast the visible fault (src/core/mitigation.ts), even when the message that
// says so reports no hazard of its own. A hazard, once reported, stays. Pure.

import type { SafetyRisk } from "../llm/understanding";

/** The case's hazards after a message that reported `reported` (in first-seen order). */
export function hazardsAfter(
  seen: readonly SafetyRisk[] | null,
  reported: SafetyRisk,
): SafetyRisk[] {
  const kept = [...(seen ?? [])];
  if (reported === "none" || kept.includes(reported)) {
    return kept;
  }
  return [...kept, reported];
}
