import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { DEFAULT_CONTRACTORS } from "../sim/default-contractors";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import type { DecisionInput, MessageAction } from "./decision";
import {
  APPROVED_CONTRACTORS_LINE,
  findRequested,
  requestedContractorFit,
  requestedPreference,
} from "./requested-contractor";
import { triage } from "./triage";

function asking(requested: string, overrides: Partial<Understanding> = {}): Understanding {
  return { ...LEAK_UNDERSTANDING, ...overrides, mentions: { requested_contractor: requested } };
}

function input(fit: "fits" | "not_used" | undefined): DecisionInput {
  return {
    case: { stage: "new", urgency: undefined },
    actorRole: "tenant",
    understanding: asking("my own plumber"),
    facts: { senderIsReporter: true, requestedContractor: fit },
  };
}

function replyOf(actions: ReturnType<typeof triage>["actions"]): MessageAction | undefined {
  return actions.find((action): action is MessageAction => action.type === "message");
}

describe("requested contractor: matching the directory by name", () => {
  it("matches a name the tenant shortened, case-insensitively, with 'and' read as '&'", () => {
    expect(findRequested("thames and vale", DEFAULT_CONTRACTORS)?.id).toBe("c_B");
    expect(findRequested("FLOWFIX", DEFAULT_CONTRACTORS)?.id).toBe("c_A");
  });

  it("matches nobody for a name we don't know, or one that fits several", () => {
    expect(findRequested("Pipe Pros", DEFAULT_CONTRACTORS)).toBeUndefined();
    expect(findRequested("plumbing", DEFAULT_CONTRACTORS)).toBeUndefined();
  });

  it("fits: in the directory, the right trade, Gas Safe when the job needs it", () => {
    const boiler = { trade: "plumber", needs_gas_safe: true };

    expect(requestedContractorFit(asking("Thames & Vale", boiler), DEFAULT_CONTRACTORS)).toBe(
      "fits",
    );
  });

  it("not used: the contractor matches but can't do this job (wrong trade, or not Gas Safe)", () => {
    const boiler = { trade: "plumber", needs_gas_safe: true };

    expect(requestedContractorFit(asking("Bright Spark"), DEFAULT_CONTRACTORS)).toBe("not_used");
    expect(requestedContractorFit(asking("FlowFix", boiler), DEFAULT_CONTRACTORS)).toBe("not_used");
  });

  it("not used: an unknown name, or the tenant's own plumber", () => {
    expect(requestedContractorFit(asking("Pipe Pros"), DEFAULT_CONTRACTORS)).toBe("not_used");
    expect(requestedContractorFit(asking("my own plumber"), DEFAULT_CONTRACTORS)).toBe("not_used");
  });

  it("says nothing when no contractor was named", () => {
    expect(requestedContractorFit(LEAK_UNDERSTANDING, DEFAULT_CONTRACTORS)).toBeUndefined();
  });

  it("turns a matched name into a preference for the ranking, and an unknown one into none", () => {
    expect(requestedPreference("Thames & Vale", DEFAULT_CONTRACTORS)).toMatchObject({
      contractorId: "c_B",
      reason: "REQUESTED_CONTRACTOR_FIRST",
    });
    expect(requestedPreference("my own plumber", DEFAULT_CONTRACTORS)).toBeUndefined();
    expect(requestedPreference(undefined, DEFAULT_CONTRACTORS)).toBeUndefined();
  });
});

describe("requested contractor: what the tenant hears", () => {
  it("adds the approved-contractors line to the case-opened reply when we can't use their choice", () => {
    const outcome = triage(input("not_used"));

    expect(replyOf(outcome.actions)?.notice).toBe(APPROVED_CONTRACTORS_LINE);
    expect(outcome.reasons).toContain("REQUESTED_CONTRACTOR_NOT_USED");
  });

  it("adds nothing when their choice fits: the ranking asks them first", () => {
    const outcome = triage(input("fits"));

    expect(replyOf(outcome.actions)?.notice).toBeUndefined();
    expect(outcome.reasons).not.toContain("REQUESTED_CONTRACTOR_NOT_USED");
  });

  it("adds nothing when the report opens no contractor job (we only asked questions)", () => {
    const vague = { recommended_path: "need_more_info" as const, missing_info: ["Where?"] };
    const outcome = triage({ ...input("not_used"), understanding: asking("x", vague) });

    expect(outcome.nextStage).toBe("clarifying");
    expect(outcome.reasons).not.toContain("REQUESTED_CONTRACTOR_NOT_USED");
  });
});
