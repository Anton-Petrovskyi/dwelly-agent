// The scenario checks about behaviour rather than plumbing: how each of our cases ended up,
// what each person heard from us (and must not have), which decision reasons were traced, and
// whom we gave orders. Like the other checks they are exact: a case or a recipient the scenario
// doesn't list must not exist; only a message count may be given as bounds.

import { inArray } from "drizzle-orm";
import { cases, traces, workOrders } from "../db/schema";
import { type AssertionResult, type Observation, result } from "./assertions";
import type { ScenarioExpect } from "./scenario-file";

type CasesExpect = NonNullable<ScenarioExpect["cases"]>;
type MessagesExpect = NonNullable<ScenarioExpect["messages"]>;
type WorkOrdersExpect = NonNullable<ScenarioExpect["work_orders"]>;
type CaseRow = typeof cases.$inferSelect;

const DECISION_STEPS = [
  "route.decided",
  "policy.decided",
  "contractor.chosen",
  "work_order.decided",
  "timer.fired",
  "message.dropped",
  "raise.skipped",
  // The intake (src/agent/intake.ts, debounce.ts, holding.ts).
  "intake.screened",
  "intake.ack_filtered",
  "intake.ack_kept",
  "intake.greeting",
  "event.merged",
  "event.held",
  "llm.unavailable",
  "llm.breaker_opened",
  "llm.breaker_closed",
  // Telling a reporter a person took over (src/agent/human-review.ts).
  "case.reporter_told",
];

export function casesAsExpected(expected: CasesExpect, run: Observation): AssertionResult {
  const actual = new Map(
    run.db
      .select()
      .from(cases)
      .all()
      .map((row) => [row.id, row]),
  );
  const ids = new Set([...Object.keys(expected), ...actual.keys()]);
  const problems = [...ids].flatMap((id) => caseProblems(id, expected[id], actual.get(id)));
  return result("cases", problems, `${actual.size} cases as expected`);
}

function caseProblems(id: string, want: CasesExpect[string] | undefined, got?: CaseRow): string[] {
  if (want === undefined) return [`${id} exists but is not expected`];
  if (got === undefined) return [`${id} missing`];
  const problems: string[] = [];
  if (want.stage !== undefined && want.stage !== got.stage) {
    problems.push(`${id} stage ${got.stage}, expected ${want.stage}`);
  }
  if (want.urgency !== undefined && want.urgency !== got.urgency) {
    problems.push(`${id} urgency ${got.urgency}, expected ${want.urgency}`);
  }
  const inWorld = got.worldCaseId !== null;
  if (want.in_world !== undefined && want.in_world !== inWorld) {
    problems.push(`${id} ${inWorld ? "is" : "is not"} in the world`);
  }
  return problems;
}

export function messagesAsExpected(expected: MessagesExpect, run: Observation): AssertionResult {
  const actors = new Set([...Object.keys(expected), ...run.simMessages.map((m) => m.actor_id)]);
  const problems = [...actors].flatMap((actor) => {
    const bodies = run.simMessages.filter((m) => m.actor_id === actor).map((m) => m.body);
    return messageProblems(actor, expected[actor] ?? { count: 0 }, bodies);
  });
  return result("messages", problems, `${run.simMessages.length} messages as expected`);
}

function messageProblems(actor: string, want: MessagesExpect[string], bodies: string[]) {
  const first = bodies[0] ?? "";
  const has = (text: string) => bodies.some((body) => body.includes(text));
  return [
    ...countProblems(`${actor} got ${bodies.length} messages`, want.count, bodies.length),
    ...textProblems(want.first_includes, (text) => !first.includes(text)).map(
      (text) => `${actor}'s first message lacks "${text}"`,
    ),
    ...textProblems(want.includes, (text) => !has(text)).map(
      (text) => `no message to ${actor} has "${text}"`,
    ),
    ...textProblems(want.excludes, has).map((text) => `a message to ${actor} has "${text}"`),
  ];
}

/** The expected texts that break the rule. */
function textProblems(texts: string[] | undefined, broken: (text: string) => boolean): string[] {
  return (texts ?? []).filter(broken);
}

/** `what` says what was counted ("tenant_1 got 3 messages"); `want` is exact or bounds. */
export function countProblems(what: string, want: MessagesExpect[string]["count"], got: number) {
  const prefix = `${what}, expected`;
  if (typeof want === "number") {
    return got === want ? [] : [`${prefix} ${want}`];
  }
  if (want.min !== undefined && got < want.min) return [`${prefix} at least ${want.min}`];
  if (want.max !== undefined && got > want.max) return [`${prefix} at most ${want.max}`];
  return [];
}

export function reasonsInclude(codes: string[], run: Observation): AssertionResult {
  const traced = tracedReasons(run);
  const missing = codes.filter((code) => !traced.has(code));
  const problems = missing.length === 0 ? [] : [`missing: ${missing.join(", ")}`];
  return result("reasons_include", problems, `all ${codes.length} reasons traced`);
}

export function reasonsExclude(codes: string[], run: Observation): AssertionResult {
  const traced = tracedReasons(run);
  const found = codes.filter((code) => traced.has(code));
  const problems = found.length === 0 ? [] : [`traced: ${found.join(", ")}`];
  return result("reasons_exclude", problems, `none of ${codes.length} reasons traced`);
}

function tracedReasons(run: Observation): Set<string> {
  const rows = run.db
    .select({ data: traces.data })
    .from(traces)
    .where(inArray(traces.step, DECISION_STEPS))
    .all();
  return new Set(rows.flatMap((row) => reasonsOf(row.data)));
}

function reasonsOf(data: unknown): string[] {
  if (typeof data !== "object" || data === null || !("reasons" in data)) return [];
  const { reasons } = data;
  return Array.isArray(reasons) ? reasons.filter((code) => typeof code === "string") : [];
}

/** Who got an order and how it ended, in the order raised; exact, so a stray order fails. */
export function workOrdersAsExpected(
  expected: WorkOrdersExpect,
  run: Observation,
): AssertionResult {
  const rows = run.db.select().from(workOrders).orderBy(workOrders.createdAt, workOrders.id).all();
  const actual = rows.map((row) => `${row.contractorId}:${row.status}`);
  const wanted = Object.entries(expected).map(([contractor, status]) => `${contractor}:${status}`);
  const same = actual.join(",") === wanted.join(",");
  const problems = same
    ? []
    : [`expected ${wanted.join(", ")}; got ${actual.join(", ") || "none"}`];
  return result("work_orders", problems, `${rows.length} work orders as expected`);
}
