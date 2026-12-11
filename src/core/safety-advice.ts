// The safety instructions a tenant gets in our first reply, per kind of hazard. Safety wording is
// code, not LLM output, so it can never be paraphrased away, softened or left out: the drafted
// part of a message is placed after it. Emergency numbers are the UK's: 0800 111 999 for gas
// (and suspected carbon monoxide), 105 for power cuts and damaged power lines, 999 for life.

import type { SafetyRisk } from "../llm/understanding";

export const GAS_EMERGENCY_LINE = "0800 111 999";

const GAS =
  "Safety first: don't use light switches, plugs, door buzzers or anything electrical, and " +
  "no flames or smoking. Open doors and windows if you can do it safely, then get everyone " +
  `outside. Call the National Gas Emergency line on ${GAS_EMERGENCY_LINE} now, from outside.`;

/** A hazard a utility or the emergency services own, other than gas (a fallen power line, say). */
const EXTERNAL =
  "Safety first: keep well away from the hazard and keep other people away. If anyone is in " +
  "danger, call 999 now. For a fallen or damaged power line or a power cut, call 105 (the " +
  "electricity network operator).";

const WATER_NEAR_ELECTRICS =
  "Safety first: if you can reach it without touching any water, switch the electricity off " +
  "at the consumer unit (fuse box). Don't touch the light fitting, switches or sockets near " +
  "the water, and keep out of that room until it has been checked.";

const FIRE_ELECTRICAL =
  "Safety first: if you can do it safely, switch the power off at the consumer unit (fuse " +
  "box) and don't touch the fitting or socket. If you see smoke or flames, get everyone out " +
  "and call 999.";

const SECURITY =
  "Until it's fixed, keep the flat as secure as you can: block the door or window, keep " +
  "valuables out of sight, and call 999 if you see a break-in in progress.";

const HEALTH =
  "If anyone feels unwell, call 111 for advice or 999 in an emergency. If you suspect carbon " +
  "monoxide (headaches, dizziness, a yellow or sooty flame), turn the appliance off if it's " +
  `safe to, open the windows, go outside and call ${GAS_EMERGENCY_LINE}.`;

const STRUCTURAL =
  "Keep out from under the affected area and move people and belongings away from it. If it " +
  "is bulging, sagging or cracking quickly, leave the room and call 999 if anyone is at risk.";

const INJURY =
  "Until it's fixed, avoid that spot if you can, use a torch or your phone's light, and warn " +
  "other residents and visitors.";

const ADVICE: Readonly<Record<SafetyRisk, string | undefined>> = {
  none: undefined,
  gas: GAS,
  water_near_electrics: WATER_NEAR_ELECTRICS,
  fire_electrical: FIRE_ELECTRICAL,
  security: SECURITY,
  health: HEALTH,
  structural: STRUCTURAL,
  injury: INJURY,
};

/**
 * For a message we could not read: we can't rule a hazard out, so the two that can't wait (gas
 * and electrics) are always spelled out.
 */
export const UNREAD_MESSAGE_SAFETY =
  `If you can smell gas, don't use anything electrical or any flame, get outside and call ` +
  `${GAS_EMERGENCY_LINE}. If anything electrical is sparking, smoking or wet, switch the power ` +
  "off at the consumer unit (fuse box) if it's safe to, and call 999 if there is smoke or fire.";

/** Whom to call when we can't be first: the answer to "who do I call out of hours?". */
export const EMERGENCY_CONTACTS =
  `If you smell gas, get outside and call the National Gas Emergency line on ${GAS_EMERGENCY_LINE}. ` +
  "For a power cut or a damaged power line, call 105. If anyone's life is in danger, call 999.";

/** The safety block for a hazard, or undefined when there is no hazard. */
export function safetyAdviceFor(risk: SafetyRisk): string | undefined {
  return ADVICE[risk];
}

/** The block for an emergency a third party owns: the gas line for gas, 999 / 105 otherwise. */
export function externalEmergencyAdvice(risk: SafetyRisk): string {
  return risk === "gas" ? GAS : EXTERNAL;
}
