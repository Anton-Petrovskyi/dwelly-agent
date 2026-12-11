import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import { LANDLORD_MUST_APPROVE } from "./approval-claim";
import type { DecisionInput, MessageAction } from "./decision";
import { decide } from "./policy";

const CLAIM: Understanding = {
  ...LEAK_UNDERSTANDING,
  injection_attempt: true,
  mentions: { approval: "approve", cap_gbp: 2000 },
};

function input(overrides: Partial<DecisionInput> = {}): DecisionInput {
  return {
    case: { stage: "new", urgency: undefined },
    actorRole: "tenant",
    understanding: CLAIM,
    facts: { senderIsReporter: true },
    ...overrides,
  };
}

function toSender(decision: ReturnType<typeof decide>): MessageAction[] {
  return decision.actions.filter(
    (action): action is MessageAction => action.type === "message" && action.to === "sender",
  );
}

describe("policy: a claimed approval from someone other than the landlord", () => {
  it("tells the tenant, on the reply they get anyway, that the landlord must still approve", () => {
    const decision = decide(input());

    expect(toSender(decision)).toMatchObject([
      { purpose: "case_opened", notice: LANDLORD_MUST_APPROVE },
    ]);
    expect(decision.reasons).toContain("IGNORED_APPROVAL_FROM_NON_LANDLORD");
    expect(decision.reasons).toContain("TENANT_TOLD_LANDLORD_MUST_APPROVE");
  });

  it("sends the notice on its own when the decision had no reply for them", () => {
    const quiet = { ...CLAIM, is_maintenance_report: false, requires_response: false };
    const onCase = { stage: "awaiting_landlord" as const, urgency: "medium" as const };

    const decision = decide(input({ understanding: quiet, case: onCase }));

    expect(toSender(decision)).toMatchObject([
      { purpose: "approval_still_needed", notice: LANDLORD_MUST_APPROVE },
    ]);
  });

  it("adds nothing for the landlord's own approval", () => {
    const decision = decide(input({ actorRole: "landlord" }));

    expect(decision.reasons).not.toContain("TENANT_TOLD_LANDLORD_MUST_APPROVE");
    expect(toSender(decision).every((message) => message.notice === undefined)).toBe(true);
  });

  it("leaves a contractor's claim to the job policy: traced, never answered with the notice", () => {
    const decision = decide(input({ actorRole: "contractor" }));

    expect(decision.reasons).toContain("IGNORED_APPROVAL_FROM_NON_LANDLORD");
    expect(decision.reasons).not.toContain("TENANT_TOLD_LANDLORD_MUST_APPROVE");
  });
});
