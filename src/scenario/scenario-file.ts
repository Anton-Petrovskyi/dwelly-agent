// A scenario file as the runner reads it: the sim's scenario plus the two keys only the runner
// uses, `expect` (what a good run must show) and `seed_outbox` (test-only intents). They live
// here, not in src/sim, because they speak the agent's vocabulary (event outcomes, outbox
// statuses), and the sim must not import the agent's database. Objects stay strict.

import { z } from "zod";
import { events, outbox } from "../db/schema";
import { actorMessageSchema, caseCreateSchema } from "../sim/request-schemas";
import { readScenarioJson, scenarioSchema } from "../sim/scenario-schema";

/** Exact counts: a key the scenario leaves out must not occur at all. */
function exactCounts<const Keys extends readonly [string, ...string[]]>(keys: Keys) {
  return z.partialRecord(z.enum(keys), z.number().int().nonnegative());
}

/** What a run must show. Each key is one named check in src/scenario/assertions.ts. */
const expectSchema = z.strictObject({
  /** Every event the sim released is stored once, processed once, and the cursor caught up. */
  events_processed_exactly_once: z.literal(true).optional(),
  /** Our events by outcome, e.g. { "unrecognised": 5 }. */
  outcomes: exactCounts(events.outcome.enumValues).optional(),
  /** Trace steps that must appear at least once, e.g. "event.discovered". */
  traces_include: z.array(z.string().min(1)).optional(),
  /** Our outbox rows by status. */
  outbox: exactCounts(outbox.status.enumValues).optional(),
  /** Mutations the sim executed (2xx only), by operation. */
  sim_mutations: exactCounts(outbox.kind.enumValues).optional(),
});

const seedAtMs = z.number().int().nonnegative();

/**
 * TEST-ONLY seeding. Phase 1 has no handler that acts on the world, so the runner enqueues
 * these intents into the outbox once the sim clock reaches `at_ms`, to exercise the outbox
 * (429, 403, dry run) end to end. Only kinds that need no world id are allowed.
 */
const seedIntentSchema = z.discriminatedUnion("kind", [
  z.strictObject({ at_ms: seedAtMs, kind: z.literal("create_case"), body: caseCreateSchema }),
  z.strictObject({
    at_ms: seedAtMs,
    kind: z.literal("send_message"),
    actor_id: z.string().min(1),
    body: actorMessageSchema,
  }),
]);

const runnerScenarioSchema = scenarioSchema.extend({
  /** Optional so tests can build bare scenarios; `bun run scenario` requires it. */
  expect: expectSchema.optional(),
  seed_outbox: z.array(seedIntentSchema).optional(),
});

export type RunnerScenario = z.output<typeof runnerScenarioSchema>;
export type ScenarioExpect = z.output<typeof expectSchema>;
export type SeedIntent = z.output<typeof seedIntentSchema>;

export function parseRunnerScenario(raw: unknown): RunnerScenario {
  const result = runnerScenarioSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid scenario:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export async function loadRunnerScenario(name: string): Promise<RunnerScenario> {
  return parseRunnerScenario(await readScenarioJson(name));
}
