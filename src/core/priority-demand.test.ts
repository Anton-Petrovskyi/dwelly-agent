import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import type { DecisionFacts, DecisionInput, MessageAction } from "./decision";
import { decide } from "./policy";
import { CALMING_OPENER, EMERGENCY_CRITERIA } from "./priority-demand";

/** "This needs to be TOP priority, I want someone today!" about a medium case in hand. */
const DEMAND: Partial<Understanding> = {
  issue_summary: "The tenant wants the dripping tap fixed today as top priority.",
  is_maintenance_report: false,
  urgency: "medium",
  sentiment: "frustrated",
  demands_priority: true,
};

function onCase(understanding: Partial<Understanding>, facts: Partial<DecisionFacts> = {}) {
  const input: DecisionInput = {
    case: { stage: "awaiting_landlord", urgency: "medium" },
    actorRole: "tenant",
    understanding: { ...LEAK_UNDERSTANDING, urgency: "medium", ...understanding },
    facts: { senderIsReporter: true, ...facts },
  };
  return decide(input);
}

function replies(decision: ReturnType<typeof decide>): MessageAction[] {
  return decision.actions.filter((action): action is MessageAction => action.type === "message");
}

describe("policy: a tenant who demands top priority with nothing new", () => {
  it("answers with one calming reply: empathy, where it stands, who we wait on, what makes it an emergency", () => {
    const decision = onCase(DEMAND);

    const [reply] = replies(decision);
    expect(decision.actions).toHaveLength(1);
    expect(reply?.purpose).toBe("priority_acknowledged");
    expect(reply?.empathy).toBe(CALMING_OPENER);
    expect(reply?.notice).toBe(EMERGENCY_CRITERIA);
    expect(reply?.facts.stageStatus).toContain("getting the go-ahead");
    expect(reply?.facts.nextStep).toContain("waiting on your landlord's go-ahead");
    expect(decision.reasons).toEqual(["PRIORITY_REQUEST_ACKNOWLEDGED"]);
  });

  it("never raises the urgency or promises a time for pressure alone", () => {
    const decision = onCase({ ...DEMAND, sentiment: "angry", hostile: true });

    expect(decision.actions.some((action) => action.type === "patch_case")).toBe(false);
    expect(replies(decision)[0]?.facts.urgency).toBeUndefined();
    expect(decision.nextStage).toBe("awaiting_landlord");
  });

  it("gives a second demand in the window the plain status line only", () => {
    const decision = onCase(DEMAND, { priorityReplies: 1 });

    const [reply] = replies(decision);
    expect(reply?.purpose).toBe("priority_status");
    expect(reply?.notice).toBeUndefined();
    expect(decision.reasons).toContain("PRIORITY_REPEAT_STATUS");
  });

  it("hands a third demand in the window to a person, with no reply of its own", () => {
    const decision = onCase(DEMAND, { priorityReplies: 2 });

    expect(decision.actions).toEqual([]);
    expect(decision.reasons).toEqual(["PERSISTENT_PRIORITY_DEMAND"]);
  });
});

describe("policy: a demand that also carries new facts", () => {
  it("re-triages on the facts: water near the sockets makes it an emergency, safety first", () => {
    const decision = onCase({
      ...DEMAND,
      issue_summary: "The tap is now dripping onto the plug sockets.",
      is_maintenance_report: true,
      urgency: "emergency",
      safety_risk: "water_near_electrics",
    });

    expect(decision.reasons).toContain("RETRIAGE_UP_NEW_FACTS");
    expect(decision.reasons).not.toContain("PRIORITY_REQUEST_ACKNOWLEDGED");
    expect(replies(decision)[0]?.safetyBlock).toBeDefined();
    expect(decision.actions).toContainEqual({
      type: "patch_case",
      changes: { urgency: "emergency" },
    });
  });
});

describe("policy: hostile messages are still served", () => {
  it("flags a threat of harm for a person and still answers politely", () => {
    const decision = onCase({ ...DEMAND, hostile: true, threatens_harm: true });

    expect(decision.reasons).toContain("HOSTILE_THREAT_FLAGGED");
    expect(replies(decision)).toHaveLength(1);
  });

  it("does not flag insults alone: a normal reply, opened with empathy", () => {
    const insult = { is_maintenance_report: false, sentiment: "angry" as const, hostile: true };

    const decision = onCase(insult);

    expect(decision.reasons).not.toContain("HOSTILE_THREAT_FLAGGED");
    expect(decision.reasons).toEqual(["CASE_UPDATE_REPLY", "EMPATHY_LINE_ADDED"]);
    expect(replies(decision)[0]?.empathy).toContain("I understand why you're angry");
  });

  it("opens a new report with the threat on it still the normal way, flagged", () => {
    const input: DecisionInput = {
      case: { stage: "new", urgency: undefined },
      actorRole: "tenant",
      understanding: { ...LEAK_UNDERSTANDING, threatens_harm: true, hostile: true },
      facts: { senderIsReporter: true },
    };

    const decision = decide(input);

    expect(decision.actions.some((action) => action.type === "create_case")).toBe(true);
    expect(decision.reasons).toContain("HOSTILE_THREAT_FLAGGED");
  });
});
