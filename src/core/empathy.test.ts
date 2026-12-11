import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import type { DecisionInput, MessageAction } from "./decision";
import { empathyLineFor } from "./empathy";
import { decide } from "./policy";
import { CALMING_OPENER } from "./priority-demand";

const CHASER: Partial<Understanding> = { is_maintenance_report: false, sentiment: "frustrated" };

function understood(extra: Partial<Understanding>): Understanding {
  return { ...LEAK_UNDERSTANDING, ...extra };
}

function decideOnCase(extra: Partial<Understanding>, overrides: Partial<DecisionInput> = {}) {
  const input: DecisionInput = {
    case: { stage: "awaiting_quote", urgency: "high" },
    actorRole: "tenant",
    understanding: understood(extra),
    facts: { senderIsReporter: true },
    ...overrides,
  };
  return decide(input);
}

function firstReply(decision: ReturnType<typeof decide>): MessageAction | undefined {
  return decision.actions.find((action): action is MessageAction => action.type === "message");
}

describe("the empathy line table", () => {
  it.each([
    ["frustrated", "I'm sorry for the frustration, and I understand why you're upset."],
    ["angry", "I'm really sorry this has been so frustrating, and I understand why you're angry."],
    ["distressed", "I'm so sorry you're dealing with this; I know how worrying it must be."],
  ] as const)("chooses the line for a %s sender", (sentiment, line) => {
    expect(empathyLineFor(understood({ sentiment }))).toBe(line);
  });

  it("has no line for a calm, concerned or pleased sender", () => {
    for (const sentiment of ["calm", "concerned", "pleased"] as const) {
      expect(empathyLineFor(understood({ sentiment }))).toBeUndefined();
    }
  });

  it("gives a calm-sounding but hostile sender the angry line", () => {
    expect(empathyLineFor(understood({ sentiment: "calm", hostile: true }))).toContain("angry");
  });
});

describe("policy: the tone follows the sentiment", () => {
  it("opens the reply to an upset reporter with one empathy line, and says so", () => {
    const decision = decideOnCase(CHASER);

    expect(firstReply(decision)?.empathy).toContain("sorry for the frustration");
    expect(decision.reasons).toContain("EMPATHY_LINE_ADDED");
  });

  it("writes it once per reporter per stage: not again when they already had one", () => {
    const facts = { senderIsReporter: true, empathyShown: true };

    const decision = decideOnCase(CHASER, { facts });

    expect(firstReply(decision)?.empathy).toBeUndefined();
  });

  it("keeps the calming reply's own opener instead of adding a second line", () => {
    const decision = decideOnCase({ ...CHASER, demands_priority: true });

    expect(firstReply(decision)?.empathy).toBe(CALMING_OPENER);
    expect(decision.reasons).not.toContain("EMPATHY_LINE_ADDED");
  });

  it("adds no line to a landlord's or a contractor's reply: it is for reporters", () => {
    const decision = decideOnCase(CHASER, { actorRole: "landlord" });

    expect(firstReply(decision)?.empathy).toBeUndefined();
  });
});
