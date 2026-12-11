// The `mitigation` fact: a concrete step someone already took that contained the fault ("shut
// the stopcock under the sink, it's stopped"). It separates what the problem is (urgency) from
// how fast we must act now; code alone decides whether the case's urgency may drop
// (src/core/mitigation.ts). Vague reassurance ("it's fine now") is null. Kept apart from
// understanding.ts so that file reads on one screen.

import { z } from "zod";

const MITIGATORS = ["tenant", "contractor"] as const;
/** What a home can be left without while a fault is held off. */
const ESSENTIALS = ["water", "heating", "lock"] as const;

const fields = {
  action: z
    .string()
    .min(1)
    .describe("The concrete step taken, as described: 'turned off the stopcock under the sink'."),
  stopped: z
    .boolean()
    .describe("True when the sender says the fault has stopped: no more water, no more dripping."),
  by: z.enum(MITIGATORS).describe("Who took the step."),
  leaves_without: z
    .array(z.enum(ESSENTIALS))
    .describe(
      "What the home is left without because of the step (the main stopcock shut: water); empty when nothing.",
    ),
};

/** What the model fills. */
export const mitigationShape = z
  .object(fields)
  .nullable()
  .describe(
    "A concrete step already taken that contained the fault; null when none was taken or the text only reassures ('it's fine now').",
  );

/** What a scenario fixture may write: strict, `leaves_without` defaults to empty, null by default. */
export const mitigationFixtureShape = z
  .strictObject({ ...fields, leaves_without: fields.leaves_without.default([]) })
  .nullable()
  .default(null);

export type Mitigation = z.output<typeof mitigationShape>;
