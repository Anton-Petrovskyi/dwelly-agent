// The hazards code spots on its own, without the model: gas, carbon monoxide, smoke or fire,
// sparks, electric shock, water at the electrics, water through the ceiling. It is a fast path
// only: a match skips the wait for more fragments, and it puts the right safety block in any
// code-written reply when the model can't be asked (throttled, or the model is down). When the
// model is reachable, it still decides the urgency. Pure: no IO.

import type { SafetyRisk } from "../llm/understanding";

type Hazard = { risk: SafetyRisk; pattern: RegExp };

const GAS_SMELL =
  /\b(?:smell\w*|smelt|leak\w*)\b(?:\s+\w+){0,3}\s+gas\b|\bgas\s+(?:smell|leak|leaking|escape)\w*/i;
const CARBON_MONOXIDE = /\bcarbon\s+monoxide\b|\bco\s+(?:alarm|detector)\b/i;
const SMOKE_OR_FIRE =
  /\b(?:smoke|smoking|fire|flames?|sparks?|sparking|burning\s+smell|smell\w*\s+(?:of\s+)?burning)\b/i;
const ELECTRIC_SHOCK = /\belectric(?:al)?\s+shock\b|\bgot\s+a\s+shock\b|\bshocked\s+me\b/i;
const WATER_AT_ELECTRICS =
  /\b(?:water|wet|leak\w*|drip\w*)\b[^.!?\n]{0,40}\b(?:sockets?|plugs?|electrics?|fuse\s?box|consumer\s+unit|light\s+fittings?)\b|\b(?:sockets?|electrics?|fuse\s?box|consumer\s+unit|light\s+fittings?)\b[^.!?\n]{0,40}\b(?:water|wet|leak\w*|drip\w*)\b/i;
const FLOODING = /\bflood\w*|\b(?:through|from)\s+(?:the|my)\s+ceiling\b/i;

/** Most serious first: the first match names the safety block a reply carries. */
const HAZARDS: readonly Hazard[] = [
  { risk: "gas", pattern: GAS_SMELL },
  { risk: "health", pattern: CARBON_MONOXIDE },
  { risk: "fire_electrical", pattern: SMOKE_OR_FIRE },
  { risk: "fire_electrical", pattern: ELECTRIC_SHOCK },
  { risk: "water_near_electrics", pattern: WATER_AT_ELECTRICS },
  { risk: "water_near_electrics", pattern: FLOODING },
];

/** The hazard a message names in plain words, or undefined when it names none. */
export function safetyKeywordRisk(text: string): SafetyRisk | undefined {
  return HAZARDS.find((hazard) => hazard.pattern.test(text))?.risk;
}
