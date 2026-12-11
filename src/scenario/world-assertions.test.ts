import { describe, expect, it } from "vitest";
import { freshDb, seedWorldCase } from "../testing/fakes";
import { type AssertionResult, checkExpectations, type Observation } from "./assertions";

const TAP_CASE = {
  id: "world-1",
  title: "Kitchen tap will not turn off",
  urgency: "medium",
  status: "open",
};

function observation(overrides: Partial<Observation> = {}): Observation {
  const db = freshDb();
  seedWorldCase(db, "case-1", "world-1");
  return {
    db,
    settled: true,
    simEvents: [],
    simMutations: [],
    simMessages: [],
    simCases: [TAP_CASE],
    simWorkOrders: [],
    ...overrides,
  };
}

function failures(results: AssertionResult[]) {
  return results.filter((check) => !check.pass).map(({ name, detail }) => ({ name, detail }));
}

describe("world state assertions", () => {
  it("checks the world's final title, urgency and status for one of our cases", () => {
    const pass = checkExpectations(
      { world_cases: { "case-1": { title_includes: ["tap"], urgency: "medium", status: "open" } } },
      observation(),
    );
    const fail = checkExpectations(
      { world_cases: { "case-1": { title_excludes: ["tap"], status: "closed" } } },
      observation(),
    );

    expect(failures(pass)).toEqual([]);
    expect(failures(fail)).toEqual([
      {
        name: "world_cases",
        detail:
          'case-1 title "Kitchen tap will not turn off" has "tap"; case-1 status open, expected closed',
      },
    ]);
  });

  it("checks the final slot, approval and cost on a contractor's latest world order", () => {
    const order = { contractor_id: "c_A", slot: "Any weekday evening", landlord_approved: true };
    const run = observation({
      simWorkOrders: [{ ...order, cost_estimate_gbp: 180, created_at: "2026-12-10T09:00:00Z" }],
    });

    const results = checkExpectations(
      {
        world_work_orders: {
          c_A: { slot: "Tuesday 6:30pm", landlord_approved: true, cost_estimate_gbp: 180 },
          c_B: { landlord_approved: null },
        },
      },
      run,
    );

    expect(failures(results)).toEqual([
      {
        name: "world_work_orders",
        detail: 'c_A slot "Any weekday evening", expected "Tuesday 6:30pm"; c_B has no world order',
      },
    ]);
  });
});
