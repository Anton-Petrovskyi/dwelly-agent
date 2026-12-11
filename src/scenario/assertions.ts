// Turns a scenario's `expect` block into named pass/fail checks over what a run left behind:
// our database and what the sim saw. CHECKS is a registry (`expect` key → check), so a new
// assertion is one schema key plus one entry; checkExpectations never changes. Each check
// returns { name, pass, detail }. Counts are exact: a key the scenario leaves out must be zero.

import { count, eq, inArray } from "drizzle-orm";
import { OUTCOME_STEPS } from "../agent/process";
import { readCursor } from "../db/agent-state";
import type { Db } from "../db/client";
import { events, outbox, traces } from "../db/schema";
import {
  casesAsExpected,
  countProblems,
  messagesAsExpected,
  reasonsExclude,
  reasonsInclude,
  workOrdersAsExpected,
} from "./case-assertions";
import type { ScenarioExpect } from "./scenario-file";
import { worldCasesAsExpected, worldWorkOrdersAsExpected } from "./world-assertions";

const UNPROCESSED = "unprocessed";

export type AssertionResult = { name: string; pass: boolean; detail: string };

export type Observation = {
  db: Db;
  /** False when the run hit its safety timeout instead of settling. */
  settled: boolean;
  /** Every event the sim released, in feed order. */
  simEvents: { id: string; cursor: number }[];
  /** Every mutation request the sim received, with the status it answered. */
  simMutations: { operation: string; status: number }[];
  /** Every message the sim received from us, in order. */
  simMessages: { actor_id: string; body: string }[];
  /** The world's cases as they ended. */
  simCases: SimCase[];
  /** The world's work orders as they ended, in creation order. */
  simWorkOrders: SimWorkOrder[];
};

export type SimCase = { id: string; title: string; urgency: string | null; status: string };
export type SimWorkOrder = {
  contractor_id: string;
  slot: string | null;
  landlord_approved: boolean | null;
  cost_estimate_gbp: number | null;
  created_at: string;
};

type Counts = Partial<Record<string, number>>;

/** Each `expect` key with the value it has when a scenario sets it. */
type ExpectValues = Required<ScenarioExpect>;
type ExpectKey = keyof ExpectValues;

/** One check per `expect` key, given that key's value; the order here is the report order. */
type Checks = {
  [K in ExpectKey]: (expected: ExpectValues[K], run: Observation) => AssertionResult;
};

const CHECKS: Checks = {
  events_processed_exactly_once: (_wanted, run) => eventsProcessedExactlyOnce(run),
  outcomes: (expected, run) => compareCounts("outcomes", expected, outcomeCounts(run)),
  traces_include: (steps, run) => tracesInclude(steps, run),
  outbox: (expected, run) => compareCounts("outbox", expected, outboxCounts(run)),
  sim_mutations: (expected, run) =>
    compareCounts("sim_mutations", expected, executedMutations(run)),
  cases: (expected, run) => casesAsExpected(expected, run),
  messages: (expected, run) => messagesAsExpected(expected, run),
  model_calls: (expected, run) => modelCalls(expected, run),
  reasons_include: (codes, run) => reasonsInclude(codes, run),
  reasons_exclude: (codes, run) => reasonsExclude(codes, run),
  work_orders: (expected, run) => workOrdersAsExpected(expected, run),
  world_cases: (expected, run) => worldCasesAsExpected(expected, run),
  world_work_orders: (expected, run) => worldWorkOrdersAsExpected(expected, run),
};

/** `run_settled` always, then one result per key the scenario's `expect` block sets. */
export function checkExpectations(expect: ScenarioExpect, run: Observation): AssertionResult[] {
  const keys = Object.keys(CHECKS) as ExpectKey[];
  const results = keys.flatMap((key) => runCheck(key, expect[key], run));
  return [runSettled(run), ...results];
}

function runCheck<K extends ExpectKey>(
  key: K,
  expected: ExpectValues[K] | undefined,
  run: Observation,
): AssertionResult[] {
  return expected === undefined ? [] : [CHECKS[key](expected, run)];
}

function runSettled(run: Observation): AssertionResult {
  const detail = run.settled ? "finished with nothing left to do" : "hit the safety timeout";
  return { name: "run_settled", pass: run.settled, detail };
}

/** Every released event stored and processed, each with one outcome trace; cursor caught up. */
export function eventsProcessedExactlyOnce(run: Observation): AssertionResult {
  const cursor = readCursor(run.db);
  const problems = [...eventProblems(run), ...cursorProblems(run.simEvents, cursor)];
  const passed = `${run.simEvents.length} events, each processed once; cursor ${cursor}`;
  return result("events_processed_exactly_once", problems, passed);
}

function eventProblems(run: Observation): string[] {
  const stored = new Map(
    run.db
      .select()
      .from(events)
      .all()
      .map((row) => [row.id, row]),
  );
  const outcomeTraces = outcomeTraceCounts(run.db);
  const problems: string[] = [];
  for (const { id } of run.simEvents) {
    const row = stored.get(id);
    if (row === undefined) problems.push(`${id} never stored`);
    else if (row.processedAt === null) problems.push(`${id} not processed`);
    const traced = outcomeTraces.get(id) ?? 0;
    if (traced !== 1) problems.push(`${id} has ${traced} outcome traces`);
  }
  return problems;
}

/** Our cursor must equal the last released event's; with no events there is nothing to reach. */
function cursorProblems(simEvents: Observation["simEvents"], cursor: number | undefined) {
  const lastCursor = simEvents.at(-1)?.cursor;
  if (lastCursor === undefined) {
    return [];
  }
  return cursor === lastCursor ? [] : [`stored cursor ${cursor}, sim's last ${lastCursor}`];
}

function tracesInclude(steps: string[], run: Observation): AssertionResult {
  const rows = run.db.selectDistinct({ step: traces.step }).from(traces).all();
  const seen = new Set(rows.map((row) => row.step));
  const missing = steps.filter((step) => !seen.has(step));
  const problems = missing.length === 0 ? [] : [`missing: ${missing.join(", ")}`];
  return result("traces_include", problems, `all ${steps.length} steps present`);
}

const UNDERSTAND_STEP = "llm.understand";

/** One `llm.understand` trace per understanding call the agent made. */
function modelCalls(expected: ExpectValues["model_calls"], run: Observation): AssertionResult {
  const row = run.db
    .select({ total: count() })
    .from(traces)
    .where(eq(traces.step, UNDERSTAND_STEP))
    .get();
  const calls = row?.total ?? 0;
  const problems = countProblems(`${calls} model calls`, expected, calls);
  return result("model_calls", problems, `${calls} model calls`);
}

function compareCounts(name: string, expected: Counts, actual: Counts): AssertionResult {
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  const pass = [...keys].every((key) => (expected[key] ?? 0) === (actual[key] ?? 0));
  const detail = `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
  return { name, pass, detail };
}

function outcomeCounts(run: Observation): Counts {
  const rows = run.db.select({ outcome: events.outcome }).from(events).all();
  return countBy(rows.map((row) => row.outcome ?? UNPROCESSED));
}

function outboxCounts(run: Observation): Counts {
  const rows = run.db.select({ status: outbox.status }).from(outbox).all();
  return countBy(rows.map((row) => row.status));
}

/** Only mutations the world carried out (2xx); a 429 or 403 changed nothing. */
function executedMutations(run: Observation): Counts {
  const executed = run.simMutations.filter((m) => m.status >= 200 && m.status < 300);
  return countBy(executed.map((mutation) => mutation.operation));
}

function outcomeTraceCounts(db: Db): Map<string | null, number> {
  const rows = db
    .select({ eventId: traces.eventId, total: count() })
    .from(traces)
    .where(inArray(traces.step, [...OUTCOME_STEPS]))
    .groupBy(traces.eventId)
    .all();
  return new Map(rows.map((row) => [row.eventId, row.total]));
}

function countBy(keys: string[]): Counts {
  const counts: Counts = {};
  for (const key of keys) {
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export function result(name: string, problems: string[], passedDetail: string): AssertionResult {
  const pass = problems.length === 0;
  return { name, pass, detail: pass ? passedDetail : problems.join("; ") };
}
