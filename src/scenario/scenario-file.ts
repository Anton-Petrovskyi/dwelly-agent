// A scenario file as the runner reads it: the sim's scenario plus the keys only the runner
// uses: `expect` (what a good run must show), `seed_outbox` (test-only intents), a timeline
// entry's `understanding` (the scripted LLM answer for that message, so runs stay offline) and
// `understandings` (the same for messages the world writes: scripted replies, a quote).
// They live here, not in src/sim, because they speak the agent's vocabulary (event outcomes,
// outbox statuses, understandings), and the sim must not import agent code. Objects stay strict.

import { z } from "zod";
import { STAGES } from "../core/stages";
import { events, outbox, workOrders } from "../db/schema";
import { URGENCIES, understandingSchema } from "../llm/understanding";
import { actorMessageSchema, caseCreateSchema } from "../sim/request-schemas";
import { readScenarioJson, scenarioSchema, timelineEntrySchema } from "../sim/scenario-schema";

/** Exact counts: a key the scenario leaves out must not occur at all. */
function exactCounts<const Keys extends readonly [string, ...string[]]>(keys: Keys) {
  return z.partialRecord(z.enum(keys), z.number().int().nonnegative());
}

/** How one of our cases must end up; `in_world`: whether a world case was created for it. */
const caseExpectSchema = z.strictObject({
  stage: z.enum(STAGES).optional(),
  urgency: z.enum(URGENCIES).optional(),
  in_world: z.boolean().optional(),
});

const countSchema = z.number().int().nonnegative();

/** An exact count, or bounds: `{ max: 1 }` allows none or one. */
const countRangeSchema = z.union([
  countSchema,
  z.strictObject({ min: countSchema.optional(), max: countSchema.optional() }),
]);

/** What one actor must have received from us: `count` messages, with (and without) these texts. */
const messagesExpectSchema = z.strictObject({
  count: countRangeSchema,
  /** Texts the first message must contain (safety advice comes first). */
  first_includes: z.array(z.string().min(1)).optional(),
  /** Texts some message must contain. */
  includes: z.array(z.string().min(1)).optional(),
  /** Texts no message may contain. */
  excludes: z.array(z.string().min(1)).optional(),
});

/** How the world's record of one of our cases must end up (from the sim's state). */
const worldCaseExpectSchema = z.strictObject({
  title_includes: z.array(z.string().min(1)).optional(),
  title_excludes: z.array(z.string().min(1)).optional(),
  urgency: z.enum(URGENCIES).optional(),
  status: z.enum(["open", "in_progress", "resolved", "closed"]).optional(),
});

/** The facts on a contractor's latest world work order (from the sim's state). */
const worldWorkOrderExpectSchema = z.strictObject({
  slot: z.string().nullable().optional(),
  landlord_approved: z.boolean().nullable().optional(),
  cost_estimate_gbp: z.number().nullable().optional(),
});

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
  /** Our cases by id ("case-1"); exact: a case not listed must not exist. */
  cases: z.record(z.string().min(1), caseExpectSchema).optional(),
  /** Messages the sim received from us, by actor id; exact: anyone not listed got none. */
  messages: z.record(z.string().min(1), messagesExpectSchema).optional(),
  /** Understanding calls made (one `llm.understand` trace each), exact or bounds. */
  model_calls: countRangeSchema.optional(),
  /** Reason codes some decision (route, policy, contractor stage, timer) must have traced. */
  reasons_include: z.array(z.string().min(1)).optional(),
  /** Reason codes no decision may have traced (a wrong route, a wrong reply). */
  reasons_exclude: z.array(z.string().min(1)).optional(),
  /** Our work orders by contractor id, with the status each ended in; exact, in raise order. */
  work_orders: z.record(z.string().min(1), z.enum(workOrders.status.enumValues)).optional(),
  /** The world's final record of our cases, by our case id. */
  world_cases: z.record(z.string().min(1), worldCaseExpectSchema).optional(),
  /** The world's final record of each contractor's latest work order, by contractor id. */
  world_work_orders: z.record(z.string().min(1), worldWorkOrderExpectSchema).optional(),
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

const runnerTimelineEntrySchema = timelineEntrySchema.extend({
  understanding: understandingSchema.optional(),
});

/** The scripted understanding of a message the world writes, matched by its exact body. */
const replyUnderstandingSchema = z.strictObject({
  body: z.string().min(1),
  understanding: understandingSchema,
});

/** TEST-ONLY: every understanding call fails from `from_ms` to `to_ms` of the run's clock. */
const llmOutageSchema = z
  .strictObject({ from_ms: seedAtMs, to_ms: seedAtMs })
  .refine((outage) => outage.from_ms < outage.to_ms, "from_ms must be before to_ms");

const runnerScenarioSchema = scenarioSchema.extend({
  llm_outage: llmOutageSchema.optional(),
  timeline: z.array(runnerTimelineEntrySchema),
  understandings: z.array(replyUnderstandingSchema).optional(),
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
