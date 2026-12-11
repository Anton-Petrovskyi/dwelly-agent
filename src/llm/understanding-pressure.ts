// How the sender presses us or behaves (triage-v10): a demand for faster handling, insults or
// abuse, a threat of harm. None of them is a fact about the fault, so none changes urgency;
// code uses them only to choose the tone of a reply and whether a person must look
// (src/core/priority-demand.ts, src/core/empathy.ts). Kept apart so understanding.ts stays short.

import { z } from "zod";

/** What the model fills. */
export const pressureShape = {
  demands_priority: z
    .boolean()
    .describe(
      "True when the sender pushes for faster or top-priority handling, or threatens to withhold rent or complain.",
    ),
  hostile: z.boolean().describe("True for insults, abuse or threats in the message."),
  threatens_harm: z
    .boolean()
    .describe("True for a threat of violence or harm to our staff, a contractor or a neighbour."),
};

/** For scenario fixtures: each fact may be left out and then reads false, so old fixtures parse. */
export const pressureFixtureShape = {
  demands_priority: pressureShape.demands_priority.default(false),
  hostile: pressureShape.hostile.default(false),
  threatens_harm: pressureShape.threatens_harm.default(false),
};

/** The facts for a message code read itself (a thanks, a greeting): no pressure at all. */
export const NO_PRESSURE = { demands_priority: false, hostile: false, threatens_harm: false };
