import { describe, expect, it } from "vitest";
import { insertOrder, setOrderStatus } from "../agent/work-order-store";
import { fakeClock, freshDb, seedWorldCase } from "../testing/fakes";
import { recordTrace } from "../trace/store";
import { type AssertionResult, checkExpectations, type Observation } from "./assertions";

const clock = fakeClock();

function observation(overrides: Partial<Observation> = {}): Observation {
  return {
    db: freshDb(),
    settled: true,
    simEvents: [],
    simMutations: [],
    simMessages: [],
    simCases: [],
    simWorkOrders: [],
    ...overrides,
  };
}

function failures(results: AssertionResult[]) {
  return results.filter((check) => !check.pass).map(({ name, detail }) => ({ name, detail }));
}

describe("case assertions", () => {
  it("checks each case's stage, urgency and whether it reached the world, and that no other exists", () => {
    const run = observation();
    seedWorldCase(run.db, "case-1", null);
    seedWorldCase(run.db, "case-2", "world-2");

    const results = checkExpectations(
      { cases: { "case-1": { stage: "escalated_external", urgency: "medium", in_world: true } } },
      run,
    );

    expect(failures(results)).toEqual([
      {
        name: "cases",
        detail:
          "case-1 stage selecting_contractor, expected escalated_external; case-1 is not in the world; case-2 exists but is not expected",
      },
    ]);
  });

  it("counts messages per recipient exactly and checks what the first one says", () => {
    const run = observation({
      simMessages: [
        { actor_id: "tenant_nadia", body: "Thanks, we're on it." },
        { actor_id: "landlord", body: "FYI" },
      ],
    });

    const results = checkExpectations(
      { messages: { tenant_nadia: { count: 1, first_includes: ["0800 111 999"] } } },
      run,
    );

    expect(failures(results)).toEqual([
      {
        name: "messages",
        detail:
          'tenant_nadia\'s first message lacks "0800 111 999"; landlord got 1 messages, expected 0',
      },
    ]);
  });

  it("bounds a recipient's message count and rules out texts no message may contain", () => {
    const run = observation({
      simMessages: [
        { actor_id: "tenant_zoe", body: "Could you tell us what the problem is?" },
        { actor_id: "tenant_zoe", body: "We will arrange this for a routine visit." },
      ],
    });

    const results = checkExpectations(
      {
        messages: {
          tenant_zoe: { count: { min: 1, max: 1 }, excludes: ["routine visit", "DONE"] },
        },
      },
      run,
    );

    expect(failures(results)).toEqual([
      {
        name: "messages",
        detail:
          'tenant_zoe got 2 messages, expected at most 1; a message to tenant_zoe has "routine visit"',
      },
    ]);
  });

  it("finds reason codes in route and policy decisions only", () => {
    const run = observation();
    const decided = { reasons: ["SAFETY_FIRST_GAS"] };
    recordTrace(run.db, { step: "policy.decided", data: decided }, clock.now());
    recordTrace(run.db, { step: "llm.draft", data: { reasons: ["ROUTE_OWN_CASE"] } }, clock.now());

    const results = checkExpectations(
      { reasons_include: ["SAFETY_FIRST_GAS", "ROUTE_OWN_CASE"] },
      run,
    );

    expect(failures(results)).toEqual([
      { name: "reasons_include", detail: "missing: ROUTE_OWN_CASE" },
    ]);
  });

  it("fails reasons_exclude when a decision traced a code the scenario rules out", () => {
    const run = observation();
    const routed = { reasons: ["ROUTE_LINKED_NEIGHBOUR"] };
    recordTrace(run.db, { step: "route.decided", data: routed }, clock.now());

    const results = checkExpectations(
      { reasons_exclude: ["ROUTE_LINKED_NEIGHBOUR", "CASE_UPDATE_REPLY"] },
      run,
    );

    expect(failures(results)).toEqual([
      { name: "reasons_exclude", detail: "traced: ROUTE_LINKED_NEIGHBOUR" },
    ]);
  });

  it("checks whom we gave orders to and how each ended, in the order raised", () => {
    const run = observation();
    seedWorldCase(run.db, "case-1", "world-1");
    insertOrder(run.db, { id: "case-1/wo-1", caseId: "case-1", contractorId: "c_A" }, 0);
    setOrderStatus(run.db, "case-1/wo-1", "declined", 0);
    insertOrder(run.db, { id: "case-1/wo-2", caseId: "case-1", contractorId: "c_B" }, 1);

    const pass = checkExpectations({ work_orders: { c_A: "declined", c_B: "pending" } }, run);
    const fail = checkExpectations({ work_orders: { c_B: "accepted" } }, run);

    expect(failures(pass)).toEqual([]);
    expect(failures(fail)).toEqual([
      {
        name: "work_orders",
        detail: "expected c_B:accepted; got c_A:declined, c_B:pending",
      },
    ]);
  });
});
