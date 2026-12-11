import { describe, expect, it } from "vitest";
import { markProcessed, storeBatch } from "../agent/event-store";
import { fakeClock, freshDb, worldEvent } from "../testing/fakes";
import { recordTrace } from "../trace/store";
import { type AssertionResult, checkExpectations, type Observation } from "./assertions";

const clock = fakeClock();

/** A db that stored and processed the given events, each with one outcome trace. */
function processedDb(eventIds: { id: string; cursor: number }[], nextCursor: number) {
  const db = freshDb();
  const batch = eventIds.map(({ id, cursor }) => worldEvent(id, cursor));
  storeBatch(db, { events: batch, nextCursor }, clock.now());
  for (const { id } of eventIds) {
    markProcessed(db, id, "unrecognised", clock.now());
    recordTrace(db, { step: "event.processed", eventId: id, data: {} }, clock.now());
  }
  return db;
}

function observation(overrides: Partial<Observation> & Pick<Observation, "db">): Observation {
  return {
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

describe("checkExpectations", () => {
  it("passes when every released event was processed once and the cursor caught up", () => {
    const simEvents = [
      { id: "evt_1", cursor: 2 },
      { id: "evt_2", cursor: 5 },
    ];
    const db = processedDb(simEvents, 5);

    const results = checkExpectations(
      { events_processed_exactly_once: true, outcomes: { unrecognised: 2 } },
      observation({ db, simEvents }),
    );

    expect(failures(results)).toEqual([]);
  });

  it("names an event we never stored and a cursor that lags the sim", () => {
    const db = processedDb([{ id: "evt_1", cursor: 2 }], 2);
    const simEvents = [
      { id: "evt_1", cursor: 2 },
      { id: "evt_2", cursor: 5 },
    ];

    const results = checkExpectations(
      { events_processed_exactly_once: true },
      observation({ db, simEvents }),
    );

    expect(failures(results)).toEqual([
      {
        name: "events_processed_exactly_once",
        detail: "evt_2 never stored; evt_2 has 0 outcome traces; stored cursor 2, sim's last 5",
      },
    ]);
  });

  it("passes an empty feed once the agent has polled it", () => {
    const db = processedDb([], 0);

    const results = checkExpectations(
      { events_processed_exactly_once: true },
      observation({ db, simEvents: [] }),
    );

    expect(failures(results)).toEqual([]);
  });

  it("treats counts as exact, so a status the scenario left out fails the check", () => {
    const results = checkExpectations(
      { sim_mutations: { send_message: 1 } },
      observation({
        db: freshDb(),
        simMutations: [
          { operation: "send_message", status: 202 },
          { operation: "send_message", status: 429 },
          { operation: "create_case", status: 201 },
        ],
      }),
    );

    expect(failures(results)).toEqual([
      {
        name: "sim_mutations",
        detail: 'expected {"send_message":1}, got {"send_message":1,"create_case":1}',
      },
    ]);
  });

  it("fails a run that hit the safety timeout, and lists trace steps that never appeared", () => {
    const results = checkExpectations(
      { traces_include: ["event.discovered"] },
      observation({ db: freshDb(), settled: false }),
    );

    expect(failures(results)).toEqual([
      { name: "run_settled", detail: "hit the safety timeout" },
      { name: "traces_include", detail: "missing: event.discovered" },
    ]);
  });
});
