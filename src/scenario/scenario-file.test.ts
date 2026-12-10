import { describe, expect, it } from "vitest";
import { loadRunnerScenario, parseRunnerScenario } from "./scenario-file";

const BARE = { name: "bare", description: "no timeline", timeline: [] };

describe("loadRunnerScenario", () => {
  it.each(["smoke-feed", "rate-limit-storm"])(
    "loads scenarios/%s.json with a valid expect block",
    async (name) => {
      const scenario = await loadRunnerScenario(name);

      expect(scenario.expect).toBeDefined();
    },
  );
});

describe("parseRunnerScenario: sim keys", () => {
  it("still rejects a misspelt top-level key", () => {
    expect(() => parseRunnerScenario({ ...BARE, expects: {} })).toThrow(/Invalid scenario/);
  });
});

describe("parseRunnerScenario: expect block", () => {
  it("accepts exact counts keyed by known outcomes, outbox statuses and operations", () => {
    const expectBlock = {
      events_processed_exactly_once: true,
      outcomes: { unrecognised: 2 },
      traces_include: ["event.discovered"],
      outbox: { succeeded: 1, blocked_session_ended: 1 },
      sim_mutations: { send_message: 1 },
    };

    expect(parseRunnerScenario({ ...BARE, expect: expectBlock }).expect).toEqual(expectBlock);
  });

  it.each([
    ["a misspelt check", { events_processed_once: true }],
    ["an outcome we never record", { outcomes: { ignored: 1 } }],
    ["an outbox status that does not exist", { outbox: { sent: 1 } }],
    ["a negative count", { sim_mutations: { create_case: -1 } }],
  ])("rejects %s", (_label, expectBlock) => {
    expect(() => parseRunnerScenario({ ...BARE, expect: expectBlock })).toThrow(/Invalid scenario/);
  });
});

describe("parseRunnerScenario: test-only outbox seeds", () => {
  it("accepts a message seed and a case seed with valid request bodies", () => {
    const seeds = [
      { at_ms: 0, kind: "create_case", body: { title: "Leak", urgency: "high" } },
      { at_ms: 5, kind: "send_message", actor_id: "tenant_1", body: { body: "On it" } },
    ];

    expect(parseRunnerScenario({ ...BARE, seed_outbox: seeds }).seed_outbox).toEqual(seeds);
  });

  it.each([
    ["a kind that needs a world id", { at_ms: 0, kind: "patch_case", body: { status: "open" } }],
    ["a body the world would reject", { at_ms: 0, kind: "create_case", body: { title: "Leak" } }],
    ["a message without an actor", { at_ms: 0, kind: "send_message", body: { body: "Hi" } }],
  ])("rejects %s", (_label, seed) => {
    expect(() => parseRunnerScenario({ ...BARE, seed_outbox: [seed] })).toThrow(/Invalid scenario/);
  });
});
