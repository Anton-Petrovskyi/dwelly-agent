import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import type { DecisionFacts, DecisionInput } from "./decision";
import { decide } from "./policy";
import type { Stage } from "./stages";

/** What the model makes of a message it can't read: no report, no fault, more info needed. */
const UNREADABLE: Partial<Understanding> = {
  issue_summary: "The message has no readable content.",
  is_maintenance_report: false,
  is_property_fault: false,
  recommended_path: "need_more_info",
  trade: null,
  requires_response: true,
};

function from(
  understanding: Partial<Understanding>,
  facts: Partial<DecisionFacts> = {},
  stage: Stage = "new",
): DecisionInput {
  return {
    case: { stage, urgency: stage === "new" ? undefined : "medium" },
    actorRole: "tenant",
    understanding: { ...LEAK_UNDERSTANDING, ...understanding },
    facts: { senderIsReporter: true, ...facts },
  };
}

const purposes = (input: DecisionInput) =>
  decide(input).actions.map((action) => (action.type === "message" ? action.purpose : action.type));

describe("no actionable content", () => {
  it("opens no case for an unreadable message and asks once what is wrong", () => {
    const decision = decide(from(UNREADABLE));

    expect(purposes(from(UNREADABLE))).toEqual(["ask_whats_wrong"]);
    expect(decision.nextStage).toBe("new");
    expect(decision.reasons).toEqual(["NO_ACTIONABLE_CONTENT"]);
  });

  it("treats an empty message as unreadable, whatever the model made of it", () => {
    const decision = decide(from({}, { blankMessage: true }));

    expect(purposes(from({}, { blankMessage: true }))).toEqual(["ask_whats_wrong"]);
    expect(decision.nextStage).toBe("new");
  });

  it("stays quiet on a second unreadable message from the same sender", () => {
    const decision = decide(from(UNREADABLE, { askedWhatsWrong: true }));

    expect(decision.actions).toEqual([]);
    expect(decision.reasons).toEqual(["NO_ACTIONABLE_CONTENT", "MESSAGE_BUDGET_EXHAUSTED"]);
  });

  it("never counts an empty message as an answer on an existing case", () => {
    const decision = decide(from({}, { blankMessage: true }, "clarifying"));

    expect(decision.actions).toEqual([]);
    expect(decision.nextStage).toBe("clarifying");
    expect(decision.reasons).toEqual(["NO_ACTIONABLE_CONTENT"]);
  });

  it("stays quiet on a plain thanks: it expects no answer", () => {
    const thanks = { ...UNREADABLE, requires_response: false };

    expect(decide(from(thanks)).reasons).not.toContain("NO_ACTIONABLE_CONTENT");
  });

  it("still answers a readable question that is no fault (out of scope)", () => {
    const question = { ...UNREADABLE, recommended_path: "out_of_scope" as const };

    expect(purposes(from(question))).toEqual(["out_of_scope"]);
  });
});
