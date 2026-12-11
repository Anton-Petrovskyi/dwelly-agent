import { describe, expect, it } from "vitest";
import type { SafetyRisk, Understanding, Urgency } from "../llm/understanding";
import type { Mitigation } from "../llm/understanding-mitigation";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import { described, FLOWFIX_ORDER } from "../testing/job-input";
import type { DecisionInput } from "./decision";
import { NO_JOB } from "./job-types";
import { oneLevelDown, urgencyFloor } from "./mitigation";
import { decide } from "./policy";

const VALVE_SHUT: NonNullable<Mitigation> = {
  action: "turned off the little valve under the sink",
  stopped: true,
  by: "tenant",
  leaves_without: [],
};

type Setup = {
  urgency?: Urgency;
  hazards?: SafetyRisk[];
  role?: string;
  senderIsReporter?: boolean;
  withOrder?: boolean;
  understanding?: Partial<Understanding>;
};

/** The reporter of a high under-sink leak with FlowFix on the order writes about it again. */
function onLeakCase(setup: Setup = {}): DecisionInput {
  const role = setup.role ?? "tenant";
  const order = setup.withOrder === false ? undefined : FLOWFIX_ORDER;
  return {
    case: {
      stage: "awaiting_quote",
      urgency: setup.urgency ?? "high",
      trade: "plumber",
      hazards: setup.hazards ?? [],
    },
    actorRole: role,
    understanding: {
      ...LEAK_UNDERSTANDING,
      urgency: "medium",
      mitigation: VALVE_SHUT,
      ...setup.understanding,
    },
    facts: { senderIsReporter: setup.senderIsReporter ?? role === "tenant" },
    job: { ...NO_JOB, order, fromOrderContractor: role === "contractor" },
  };
}

describe("urgency floor: never below what is still needed", () => {
  it("has no floor when the fault is contained and nothing is lost", () => {
    expect(urgencyFloor({ ...LEAK_UNDERSTANDING, mitigation: VALVE_SHUT })).toBe("low");
  });

  it("keeps high when the whole flat's water is shut off", () => {
    const mainsOff = { ...VALVE_SHUT, action: "shut the main stopcock", leaves_without: ["water"] };

    expect(urgencyFloor({ ...LEAK_UNDERSTANDING, mitigation: mainsOff } as Understanding)).toBe(
      "high",
    );
  });

  it("keeps high while the message still shows a hazard", () => {
    const understanding = { ...LEAK_UNDERSTANDING, mitigation: VALVE_SHUT };

    expect(urgencyFloor({ ...understanding, safety_risk: "security" })).toBe("high");
  });

  it("drops one level at most, and never below the floor", () => {
    expect(oneLevelDown("emergency", "low")).toBe("high");
    expect(oneLevelDown("high", "low")).toBe("medium");
    expect(oneLevelDown("medium", "low")).toBe("low");
    expect(oneLevelDown("high", "high")).toBeUndefined();
    expect(oneLevelDown("low", "low")).toBeUndefined();
  });
});

describe("policy: lowering the urgency after a concrete mitigation", () => {
  it("lowers a contained leak one level: PATCH, the contractor told to keep the order, the tenant told", () => {
    const decision = decide(onLeakCase());

    expect(described(decision.actions)).toEqual([
      "patch_case",
      "message:sender:urgency_lowered",
      "message:contractor:urgency_lowered_contractor",
    ]);
    expect(decision.actions[0]).toEqual({ type: "patch_case", changes: { urgency: "medium" } });
    expect(decision.reasons).toEqual(["URGENCY_LOWERED_MITIGATED"]);
    expect(decision.nextStage).toBe("awaiting_quote");
  });

  it("lowers an emergency only to high, even when the model reads it lower", () => {
    const decision = decide(
      onLeakCase({ urgency: "emergency", understanding: { urgency: "low" } }),
    );

    expect(decision.actions[0]).toEqual({ type: "patch_case", changes: { urgency: "high" } });
  });

  it("lowers on a mitigation even when the model keeps the problem's own urgency", () => {
    const decision = decide(onLeakCase({ understanding: { urgency: "high" } }));

    expect(decision.reasons).toEqual(["URGENCY_LOWERED_MITIGATED"]);
  });

  it("tells only the tenant when no contractor has the job yet", () => {
    const decision = decide(onLeakCase({ withOrder: false }));

    expect(described(decision.actions)).toEqual(["patch_case", "message:sender:urgency_lowered"]);
  });

  it("keeps high when the mitigation leaves the flat without water", () => {
    const mainsOff = { ...VALVE_SHUT, leaves_without: ["water" as const] };

    const decision = decide(onLeakCase({ understanding: { mitigation: mainsOff } }));

    expect(decision.actions.some((action) => action.type === "patch_case")).toBe(false);
    expect(decision.reasons).toEqual(["URGENCY_NOT_LOWERED", "CASE_UPDATE_REPLY"]);
  });

  it("never lowers on vague reassurance", () => {
    const decision = decide(onLeakCase({ understanding: { mitigation: null } }));

    expect(described(decision.actions)).toEqual(["message:sender:case_update"]);
    expect(decision.reasons).toEqual(["URGENCY_NOT_LOWERED", "CASE_UPDATE_REPLY"]);
  });

  it("never lowers when the fault has not stopped", () => {
    const slowed = { ...VALVE_SHUT, stopped: false };

    const decision = decide(onLeakCase({ understanding: { mitigation: slowed } }));

    expect(decision.reasons).toEqual(["URGENCY_NOT_LOWERED", "CASE_UPDATE_REPLY"]);
  });

  it("never lowers on a neighbour's word", () => {
    const decision = decide(onLeakCase({ senderIsReporter: false }));

    expect(decision.reasons).toEqual(["URGENCY_NOT_LOWERED", "CASE_UPDATE_REPLY"]);
  });

  it("never lowers a gas case, keeps the safety advice in the reply, and says why", () => {
    const smellGone = { mitigation: null, urgency: "low" as const };

    const decision = decide(
      onLeakCase({ urgency: "emergency", hazards: ["gas"], understanding: smellGone }),
    );

    expect(described(decision.actions)).toEqual(["message:sender:case_update"]);
    expect(decision.actions[0]).toMatchObject({ safetyBlock: expect.stringContaining("0800") });
    expect(decision.reasons).toEqual(["URGENCY_NOT_LOWERED_SAFETY", "CASE_UPDATE_REPLY"]);
  });

  it.each(["water_near_electrics", "fire_electrical", "health", "structural"] as const)(
    "never lowers a case once %s was reported, whatever the mitigation",
    (hazard) => {
      const decision = decide(onLeakCase({ hazards: [hazard] }));

      expect(decision.reasons[0]).toBe("URGENCY_NOT_LOWERED_SAFETY");
    },
  );

  it("lowers on the word of the contractor on the order, and tells the tenant", () => {
    const isolated = { ...VALVE_SHUT, action: "isolated it", by: "contractor" as const };

    const decision = decide(
      onLeakCase({ role: "contractor", understanding: { mitigation: isolated } }),
    );

    expect(described(decision.actions)).toEqual(["patch_case", "message:reporter:urgency_lowered"]);
  });

  it("only notes a contractor's mitigation that fails the guards", () => {
    const decision = decide(onLeakCase({ role: "contractor", hazards: ["structural"] }));

    expect(decision.actions).toEqual([]);
    expect(decision.reasons).toEqual(["URGENCY_NOT_LOWERED_SAFETY", "CONTRACTOR_MESSAGE_NOTED"]);
  });

  it("raises the urgency again when the fault comes back", () => {
    const backAgain = { mitigation: null, urgency: "high" as const };

    const decision = decide(onLeakCase({ urgency: "medium", understanding: backAgain }));

    expect(decision.reasons).toEqual(["RETRIAGE_UP_NEW_FACTS"]);
    expect(decision.actions[1]).toEqual({ type: "patch_case", changes: { urgency: "high" } });
  });
});
