import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import type { Action, DecisionInput, MessageAction } from "./decision";
import { decide } from "./policy";
import { GAS_EMERGENCY_LINE } from "./safety-advice";

const GAS: Partial<Understanding> = {
  issue_summary: "Strong smell of gas in the hall.",
  safety_risk: "gas",
  urgency: "emergency",
  recommended_path: "external_emergency",
  trade: null,
};

function input(understanding: Partial<Understanding>, overrides: Partial<DecisionInput> = {}) {
  const base: DecisionInput = {
    case: { stage: "new", urgency: undefined },
    actorRole: "tenant",
    understanding: { ...LEAK_UNDERSTANDING, ...understanding },
    facts: { senderIsReporter: true },
  };
  return { ...base, ...overrides };
}

function onCase(stage: DecisionInput["case"]["stage"], urgency: Understanding["urgency"]) {
  return { case: { stage, urgency } };
}

function kinds(actions: Action[]): string[] {
  return actions.map((action) =>
    action.type === "message" ? `message:${action.to}` : action.type,
  );
}

function messages(actions: Action[]): MessageAction[] {
  return actions.filter((action): action is MessageAction => action.type === "message");
}

describe("policy: emergencies", () => {
  it("gas: the first action is the safety reply with the gas line, then the case, never a work order", () => {
    const decision = decide(input(GAS));

    expect(kinds(decision.actions)).toEqual(["message:sender", "create_case"]);
    expect(messages(decision.actions)[0]?.safetyBlock).toContain(GAS_EMERGENCY_LINE);
    expect(decision.actions[1]).toEqual({ type: "create_case", urgency: "emergency" });
    expect(decision.nextStage).toBe("escalated_external");
    expect(decision.stagePath).toEqual(["triage", "escalated_external"]);
    expect(decision.reasons).toEqual(["SAFETY_FIRST_GAS", "EXTERNAL_NEVER_WORK_ORDER"]);
  });

  it("gas even when the model recommended a contractor", () => {
    const decision = decide(input({ ...GAS, recommended_path: "contractor", trade: "plumber" }));

    expect(decision.nextStage).toBe("escalated_external");
  });

  it("another utility's hazard names 999 and the power network's 105", () => {
    const powerLine = { ...GAS, safety_risk: "fire_electrical" as const };

    const decision = decide(input(powerLine));

    const [reply] = messages(decision.actions);
    expect(reply?.safetyBlock).toContain("999");
    expect(reply?.safetyBlock).toContain("105");
    expect(decision.reasons).toContain("SAFETY_FIRST_EXTERNAL");
  });

  it("water near electrics: the safety block goes out before the case is created", () => {
    const decision = decide(input({ safety_risk: "water_near_electrics", urgency: "emergency" }));

    expect(kinds(decision.actions)).toEqual(["message:sender", "create_case"]);
    expect(messages(decision.actions)[0]?.safetyBlock).toContain("consumer unit");
    expect(decision.reasons).toContain("SAFETY_FIRST_ELECTRICS");
    expect(decision.nextStage).toBe("selecting_contractor");
  });

  it("never waits for clarification in an emergency", () => {
    const vagueFire = {
      safety_risk: "fire_electrical" as const,
      urgency: "high" as const,
      recommended_path: "need_more_info" as const,
      missing_info: ["Which room?"],
    };

    const decision = decide(input(vagueFire));

    expect(decision.nextStage).toBe("selecting_contractor");
    expect(decision.reasons).toEqual(
      expect.arrayContaining(["EMERGENCY_NO_CLARIFICATION", "SAFETY_FIRST_FIRE"]),
    );
  });
});

describe("policy: paths without a contractor", () => {
  it("out of scope: a polite reply with guidance and no world case", () => {
    const noise = { is_property_fault: false, recommended_path: "out_of_scope" as const };

    const decision = decide(input(noise));

    expect(kinds(decision.actions)).toEqual(["message:sender"]);
    expect(messages(decision.actions)[0]?.facts.nextStep).toContain("noise diary");
    expect(decision.nextStage).toBe("out_of_scope");
    expect(decision.reasons).toEqual(["OUT_OF_SCOPE_NOT_PROPERTY_FAULT"]);
  });

  it("self-fix: guidance and no case; a later report that it failed opens a case", () => {
    const first = decide(input({ recommended_path: "self_fix", urgency: "low" }));
    const failed = decide(input({ urgency: "low" }, onCase("self_fix_guidance", "low")));

    expect(kinds(first.actions)).toEqual(["message:sender"]);
    expect(first.nextStage).toBe("self_fix_guidance");
    expect(kinds(failed.actions)).toEqual(["create_case", "message:sender"]);
    expect(failed.reasons[0]).toBe("SELF_FIX_FAILED");
    expect(failed.stagePath).toEqual(["triage", "selecting_contractor"]);
  });

  it("cosmetic: a low case, a 'logged for redecoration' reply, then the case is closed", () => {
    const decision = decide(input({ recommended_path: "defer_cosmetic", urgency: "low" }));

    expect(decision.actions).toEqual([
      { type: "create_case", urgency: "low" },
      expect.objectContaining({ type: "message", purpose: "deferred_cosmetic" }),
      { type: "patch_case", changes: { status: "closed" } },
    ]);
    expect(decision.nextStage).toBe("deferred_cosmetic");
  });
});

describe("policy: out-of-scope topics and improvement requests", () => {
  const OUT = { is_property_fault: false, recommended_path: "out_of_scope" as const };
  const DISHWASHER: Partial<Understanding> = {
    issue_summary: "The tenant would like a dishwasher installed.",
    is_maintenance_report: false,
    is_property_fault: false,
    urgency: "low",
    recommended_path: "improvement_request",
    trade: null,
  };

  it("a theft gets the crime guidance (police 101) and no noise advice", () => {
    const decision = decide(input({ ...OUT, out_of_scope_topic: "crime" }));

    const nextStep = messages(decision.actions)[0]?.facts.nextStep;
    expect(nextStep).toContain("101");
    expect(nextStep).not.toContain("noise");
  });

  it("a real hazard still wins: the safety block opens the out-of-scope reply", () => {
    const hazard = {
      ...OUT,
      out_of_scope_topic: "crime" as const,
      safety_risk: "security" as const,
    };

    const decision = decide(input(hazard));

    expect(messages(decision.actions)[0]?.safetyBlock).toBeDefined();
  });

  it("an improvement: no world case and no contractor; the landlord is asked and the tenant told", () => {
    const decision = decide(input(DISHWASHER));

    expect(kinds(decision.actions)).toEqual(["message:sender", "message:landlord"]);
    expect(messages(decision.actions).map((message) => message.purpose)).toEqual([
      "improvement_passed_on",
      "improvement_to_landlord",
    ]);
    expect(messages(decision.actions)[0]?.facts.nextStep).toContain("decision for your landlord");
    expect(decision.nextStage).toBe("improvement_request");
    expect(decision.reasons).toEqual(["IMPROVEMENT_PASSED_TO_LANDLORD"]);
  });

  it("an improvement with no landlord known: one reply saying a person will pass it on, flagged", () => {
    const facts = { senderIsReporter: true, noLandlordKnown: true };

    const decision = decide(input(DISHWASHER, { facts }));

    expect(kinds(decision.actions)).toEqual(["message:sender"]);
    expect(messages(decision.actions)[0]?.purpose).toBe("improvement_for_team");
    expect(messages(decision.actions)[0]?.facts.nextStep).toContain(
      "a member of our team will pass it on",
    );
    expect(decision.nextStage).toBe("improvement_request");
    expect(decision.reasons).toEqual(["IMPROVEMENT_PASSED_TO_LANDLORD", "NO_LANDLORD_KNOWN"]);
  });

  it("the landlord's answer on an improvement goes to a person, never booked or approved by us", () => {
    const yes = { ...DISHWASHER, mentions: { approval: "approve" as const, cost_gbp: 400 } };
    const onImprovement = {
      case: { stage: "improvement_request" as const, urgency: "low" as const },
    };

    const decision = decide(input(yes, { ...onImprovement, actorRole: "landlord" }));

    expect(decision.actions).toEqual([]);
    expect(decision.nextStage).toBe("improvement_request");
    expect(decision.reasons).toContain("IMPROVEMENT_LANDLORD_REPLIED");
  });

  it("the tenant reporting a real fault later on an improvement case is triaged afresh", () => {
    const onImprovement = {
      case: { stage: "improvement_request" as const, urgency: "low" as const },
    };

    const decision = decide(input({}, onImprovement));

    expect(decision.stagePath).toEqual(["triage", "selecting_contractor"]);
  });
});

describe("policy: clarification", () => {
  const vague = {
    recommended_path: "need_more_info" as const,
    missing_info: ["Is it the heating, the hot water, or both?", "Any error code?"],
  };

  it("asks the understanding's questions in one message", () => {
    const decision = decide(input(vague));

    expect(messages(decision.actions)).toHaveLength(1);
    expect(messages(decision.actions)[0]?.questions).toEqual(vague.missing_info);
    expect(decision.nextStage).toBe("clarifying");
    expect(decision.reasons).toEqual(["ASK_FOCUSED_QUESTIONS"]);
  });

  it("asks only once: after the round it acts on the best reading", () => {
    const decision = decide(input(vague, onCase("clarifying", "medium")));

    expect(kinds(decision.actions)).toEqual(["create_case", "message:sender"]);
    expect(decision.reasons[0]).toBe("CLARIFICATION_ROUND_USED");
  });

  it("acts at once when there is nothing to ask", () => {
    const decision = decide(input({ ...vague, missing_info: [] }));

    expect(decision.reasons[0]).toBe("NO_QUESTIONS_TO_ASK");
    expect(decision.nextStage).toBe("selecting_contractor");
  });
});

describe("policy: contractor path", () => {
  it("creates the case and tells the tenant what happens next", () => {
    const decision = decide(input({}));

    expect(kinds(decision.actions)).toEqual(["create_case", "message:sender"]);
    expect(messages(decision.actions)[0]).toMatchObject({
      purpose: "case_opened",
      facts: { urgency: "medium", nextStep: expect.stringContaining("routine visit") },
    });
    expect(decision.reasons).toEqual([
      "CASE_OPENED_FOR_CONTRACTOR",
      "CONTRACTOR_SELECTION_PENDING",
    ]);
  });
});
