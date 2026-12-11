// A scenario is a data file that scripts one run of the fake world: what tenants and landlords
// say and when, how each contractor answers a work order, and which faults to inject.
// Keeping scenarios as JSON (validated here) means a new test case needs no new code.
// Objects are strict, so a typo in a scenario file fails loudly instead of being ignored.
// The runner's keys (`expect`, `seed_outbox`, `understandings`, `llm_outage`, a timeline entry's
// `understanding`) are the runner's business: src/scenario validates them strictly, the sim
// only lets them through.

import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { components } from "../world/openapi.gen";

type Contractor = components["schemas"]["Contractor"];
export type Actor = NonNullable<components["schemas"]["Event"]["actor"]>;

const SCENARIOS_DIR = new URL("../../scenarios/", import.meta.url);
const SCENARIO_NAME_PATTERN = /^[a-z0-9-]+$/;

const actorSchema: z.ZodType<Actor> = z.strictObject({
  id: z.string().min(1),
  role: z.string().min(1),
  name: z.string().min(1),
});

const contractorSchema: z.ZodType<Contractor> = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  trade: z.string().min(1),
  rating: z.number(),
  availability: z.string(),
});

export const timelineEntrySchema = z.strictObject({
  at_ms: z.number().int().nonnegative(),
  type: z.string().min(1),
  channel: z.enum(["email", "system"]),
  actor: actorSchema.nullable(),
  payload: z.record(z.string(), z.unknown()),
  /** The runner's scripted LLM answer for this message; see src/scenario/scenario-file.ts. */
  understanding: z.unknown().optional(),
});

const actorScriptSchema = z.strictObject({
  /** Replies used in order, one per message the agent sends; then a canned reply. */
  replies: z.array(z.string().min(1)).optional(),
  /**
   * True: once the scripted replies run out, the actor sends nothing more. The spec says every
   * message gets a reply; this models a person whose reply never comes within the run.
   */
  silent_after_script: z.boolean().optional(),
});

const contractorBehaviourSchema = z.strictObject({
  response: z.enum(["accept", "decline", "silent"]),
  quote_gbp: z.number().nonnegative().optional(),
  /** The text of the quote email sent with an accept; a canned one when left out. */
  quote_message: z.string().min(1).optional(),
});

const stormSchema = z
  .strictObject({
    from_ms: z.number().int().nonnegative(),
    to_ms: z.number().int().nonnegative(),
  })
  .refine((storm) => storm.from_ms < storm.to_ms, "from_ms must be before to_ms");

const faultsSchema = z.strictObject({
  rate_limit_per_minute: z.number().int().positive().optional(),
  /** Every mutation gets 429 while sim_ms is inside this window. */
  rate_limit_storm: stormSchema.optional(),
  session_ends_at_ms: z.number().int().nonnegative().optional(),
});

export const scenarioSchema = z.strictObject({
  name: z.string().min(1),
  description: z.string().min(1),
  contractors: z.array(contractorSchema).min(1).optional(),
  /** The `actor.role` contractors write with (default "contractor"); the live world sends "provider". */
  contractor_role: z.string().min(1).optional(),
  timeline: z.array(timelineEntrySchema),
  actors: z.record(z.string(), actorScriptSchema).optional(),
  contractor_behaviour: z.record(z.string(), contractorBehaviourSchema).optional(),
  faults: faultsSchema.optional(),
  /**
   * Sim-ms per wall-ms the world runs at (default 1); `--speed` overrides it. A scenario that
   * waits on sim-minute timers runs fast so it plays out in a few virtual seconds.
   */
  speed: z.number().positive().optional(),
  /** Sim-ms between an agent's request and the world's reaction to it. */
  reaction_delay_ms: z.number().int().nonnegative().optional(),
  /** The runner's checks; see src/scenario/scenario-file.ts. */
  expect: z.unknown().optional(),
  /** The runner's test-only outbox seeds; see src/scenario/scenario-file.ts. */
  seed_outbox: z.unknown().optional(),
  /** The runner's scripted LLM answers for messages the world writes; see scenario-file.ts. */
  understandings: z.unknown().optional(),
  /** The runner's scripted model outage; see src/scenario/scenario-file.ts. */
  llm_outage: z.unknown().optional(),
});

export type Scenario = z.output<typeof scenarioSchema>;
export type TimelineEntry = z.output<typeof timelineEntrySchema>;
export type ContractorBehaviour = z.output<typeof contractorBehaviourSchema>;

export function parseScenario(raw: unknown): Scenario {
  const result = scenarioSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid scenario:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export async function loadScenario(name: string): Promise<Scenario> {
  return parseScenario(await readScenarioJson(name));
}

/** The parsed JSON of scenarios/<name>.json, not yet validated. */
export async function readScenarioJson(name: string): Promise<unknown> {
  if (!SCENARIO_NAME_PATTERN.test(name)) {
    throw new Error(`Scenario name must match ${SCENARIO_NAME_PATTERN}: "${name}"`);
  }
  const file = new URL(`${name}.json`, SCENARIOS_DIR);
  return JSON.parse(await readFile(file, "utf8"));
}
