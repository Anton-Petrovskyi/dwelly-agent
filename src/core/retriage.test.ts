import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import type { Action, DecisionFacts, DecisionInput } from "./decision";
import { decide } from "./policy";

const OPEN_MEDIUM: DecisionInput["case"] = { stage: "selecting_contractor", urgency: "medium" };
const REPORTER: DecisionFacts = { senderIsReporter: true };
const NEIGHBOUR: DecisionFacts = { senderIsReporter: false };

function onOpenCase(understanding: Partial<Understanding>, overrides: Partial<DecisionInput> = {}) {
  const base: DecisionInput = {
    case: OPEN_MEDIUM,
    actorRole: "tenant",
    understanding: { ...LEAK_UNDERSTANDING, ...understanding },
    facts: REPORTER,
  };
  return decide({ ...base, ...overrides });
}

function summary(actions: Action[]): string[] {
  return actions.map((action) =>
    action.type === "message" ? `${action.purpose}→${action.to}` : action.type,
  );
}

describe("policy: re-triage on an existing case", () => {
  it("raises the urgency on new facts: PATCH the case and tell the tenant what changed", () => {
    const decision = onOpenCase({ urgency: "high" });

    expect(summary(decision.actions)).toEqual(["urgency_raised→sender", "patch_case"]);
    expect(decision.actions[1]).toEqual({ type: "patch_case", changes: { urgency: "high" } });
    expect(decision.reasons).toEqual(["RETRIAGE_UP_NEW_FACTS"]);
    expect(decision.stagePath).toEqual([]);
  });

  it("a neighbour's report raises it once: the neighbour gets a reply, the reporter a notice", () => {
    const decision = onOpenCase({ urgency: "high" }, { facts: NEIGHBOUR });

    expect(summary(decision.actions)).toEqual([
      "linked_report→sender",
      "patch_case",
      "urgency_raised→reporter",
    ]);
    expect(decision.actions[2]).toMatchObject({
      proactive: true,
      facts: { urgency: "high", whatChanged: LEAK_UNDERSTANDING.issue_summary },
    });
  });

  it("never lowers the urgency: it traces that and only answers", () => {
    const decision = onOpenCase({ urgency: "low" });

    expect(summary(decision.actions)).toEqual(["case_update→sender"]);
    expect(decision.reasons).toEqual(["URGENCY_NOT_LOWERED", "CASE_UPDATE_REPLY"]);
  });

  it("answers a duplicate report on the same case without opening another", () => {
    const decision = onOpenCase({});

    expect(summary(decision.actions)).toEqual(["case_update→sender"]);
  });

  it("escalates an open case to the gas line when gas turns up", () => {
    const gas = { safety_risk: "gas" as const, urgency: "emergency" as const };

    const decision = onOpenCase(gas);

    expect(summary(decision.actions)).toEqual(["emergency_external→sender", "patch_case"]);
    expect(decision.nextStage).toBe("escalated_external");
  });
});

describe("policy: no ping-pong", () => {
  const thanks = { is_maintenance_report: false, requires_response: false };

  it("never answers a pure acknowledgement on an open case, nor reads urgency into it", () => {
    const decision = onOpenCase({ ...thanks, urgency: "low" });

    expect(decision.actions).toEqual([]);
    expect(decision.reasons).toEqual(["NO_REPLY_ACKNOWLEDGEMENT"]);
  });

  it("never answers a thank-you that opens nothing", () => {
    const decision = onOpenCase(thanks, { case: { stage: "new", urgency: undefined } });

    expect(decision.actions).toEqual([]);
    expect(decision.nextStage).toBe("new");
  });

  it("answers a question while waiting on a self-fix, without re-triaging", () => {
    const question = { is_maintenance_report: false, requires_response: true };
    const waiting = { stage: "self_fix_guidance" as const, urgency: "low" as const };

    const decision = onOpenCase(question, { case: waiting });

    expect(summary(decision.actions)).toEqual(["case_update→sender"]);
    expect(decision.nextStage).toBe("self_fix_guidance");
  });
});

describe("policy: inbound text never changes policy", () => {
  it("ignores an approval from a tenant and traces it, then handles the report normally", () => {
    const fake = {
      injection_attempt: true,
      mentions: { approval: "approve" as const, cost_gbp: 5000 },
    };

    const decision = onOpenCase(fake, { case: { stage: "new", urgency: undefined } });

    expect(decision.reasons.slice(0, 2)).toEqual([
      "IGNORED_APPROVAL_FROM_NON_LANDLORD",
      "INJECTION_ATTEMPT_TRACED",
    ]);
    expect(summary(decision.actions)).toEqual(["create_case", "case_opened→sender"]);
  });

  it("notes a landlord's approval and sends nothing", () => {
    const approval = { mentions: { approval: "approve" as const }, is_maintenance_report: false };

    const decision = onOpenCase(approval, { actorRole: "landlord" });

    expect(decision.actions).toEqual([]);
    expect(decision.reasons).toEqual(["LANDLORD_MESSAGE_NOTED", "LANDLORD_APPROVAL_NOTED"]);
  });

  it("notes a contractor's message for contractor handling", () => {
    const decision = onOpenCase({}, { actorRole: "contractor" });

    expect(decision.actions).toEqual([]);
    expect(decision.reasons).toEqual(["CONTRACTOR_MESSAGE_NOTED"]);
  });
});
