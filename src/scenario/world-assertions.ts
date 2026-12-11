// The scenario checks on the world's own record, read from the sim's state when the run ends:
// the final title, urgency and status of each of our cases, and the slot, approval and cost on
// each contractor's latest work order. They catch a stale title or a vague slot that a count of
// PATCH calls can't see.

import { cases } from "../db/schema";
import { type AssertionResult, type Observation, result, type SimWorkOrder } from "./assertions";
import type { ScenarioExpect } from "./scenario-file";

type WorldCasesExpect = NonNullable<ScenarioExpect["world_cases"]>;
type WorldOrdersExpect = NonNullable<ScenarioExpect["world_work_orders"]>;
type OrderField = keyof WorldOrdersExpect[string];

const ORDER_FIELDS: readonly OrderField[] = ["slot", "landlord_approved", "cost_estimate_gbp"];

export function worldCasesAsExpected(
  expected: WorldCasesExpect,
  run: Observation,
): AssertionResult {
  const worldIds = new Map(
    run.db
      .select()
      .from(cases)
      .all()
      .map((row) => [row.id, row.worldCaseId]),
  );
  const problems = Object.entries(expected).flatMap(([id, want]) => {
    const worldId = worldIds.get(id);
    const got = run.simCases.find((simCase) => simCase.id === worldId);
    return got === undefined ? [`${id} has no world case`] : worldCaseProblems(id, want, got);
  });
  return result("world_cases", problems, `${Object.keys(expected).length} world cases as expected`);
}

function worldCaseProblems(
  id: string,
  want: WorldCasesExpect[string],
  got: Observation["simCases"][number],
): string[] {
  const title = `${id} title "${got.title}"`;
  const missing = (want.title_includes ?? []).filter((text) => !got.title.includes(text));
  const present = (want.title_excludes ?? []).filter((text) => got.title.includes(text));
  const problems = [
    ...missing.map((text) => `${title} lacks "${text}"`),
    ...present.map((text) => `${title} has "${text}"`),
  ];
  if (want.urgency !== undefined && want.urgency !== got.urgency) {
    problems.push(`${id} urgency ${got.urgency}, expected ${want.urgency}`);
  }
  if (want.status !== undefined && want.status !== got.status) {
    problems.push(`${id} status ${got.status}, expected ${want.status}`);
  }
  return problems;
}

export function worldWorkOrdersAsExpected(
  expected: WorldOrdersExpect,
  run: Observation,
): AssertionResult {
  const problems = Object.entries(expected).flatMap(([contractorId, want]) => {
    const theirs = run.simWorkOrders.filter((order) => order.contractor_id === contractorId);
    const latest = theirs.at(-1);
    return latest === undefined
      ? [`${contractorId} has no world order`]
      : orderProblems(contractorId, want, latest);
  });
  const passed = `${Object.keys(expected).length} world work orders as expected`;
  return result("world_work_orders", problems, passed);
}

function orderProblems(contractorId: string, want: WorldOrdersExpect[string], got: SimWorkOrder) {
  return ORDER_FIELDS.flatMap((field) => {
    const wanted = want[field];
    if (wanted === undefined || wanted === got[field]) return [];
    return [
      `${contractorId} ${field} ${JSON.stringify(got[field])}, expected ${JSON.stringify(wanted)}`,
    ];
  });
}
