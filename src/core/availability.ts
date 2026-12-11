// A contractor's availability is free text in the directory ("24/7", "next-day slots usually
// free"). This reads it with plain keywords into how soon they can come, and says how well that
// fits a job's urgency, so contractor choice is a table, not a guess. Pure: no IO.
// ASSUMED: the keyword lists; the live directory may phrase availability differently.

import type { Urgency } from "../llm/understanding";

export type Availability = "same_day" | "next_day" | "this_week" | "unknown";

/** Checked in order: the soonest promise in the text wins. */
const KEYWORDS: readonly [Exclude<Availability, "unknown">, RegExp][] = [
  ["same_day", /24\s*\/\s*7|same[\s-]day|today|emergency call[\s-]?outs?|around the clock/i],
  ["next_day", /tomorrow|next[\s-]day|next morning/i],
  [
    "this_week",
    /this week|days ahead|within (a|the) week|\bweekdays?\b|\b(mon|tues?|wed(nes)?|thu(rs)?|fri)(day)?s?\b/i,
  ],
];

/** Lower is better. Unknown ranks below a fit that matches, above one that clearly doesn't. */
export const FIT_MATCH = 0;
const FIT_UNKNOWN = 1;
const FIT_MISMATCH = 2;

/** The availabilities that match each urgency; emergency needs same day. */
const MATCHING: Readonly<Record<Urgency, readonly Availability[]>> = {
  emergency: ["same_day"],
  high: ["same_day", "next_day"],
  medium: ["same_day", "next_day", "this_week"],
  low: ["same_day", "next_day", "this_week"],
};

export function availabilityOf(text: string): Availability {
  const found = KEYWORDS.find(([, pattern]) => pattern.test(text));
  return found === undefined ? "unknown" : found[0];
}

/** How well this availability fits the urgency: FIT_MATCH is a match. */
export function fitScore(availability: Availability, urgency: Urgency): number {
  if (MATCHING[urgency].includes(availability)) {
    return FIT_MATCH;
  }
  return availability === "unknown" ? FIT_UNKNOWN : FIT_MISMATCH;
}
