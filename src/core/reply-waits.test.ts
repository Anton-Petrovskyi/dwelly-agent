import { describe, expect, it } from "vitest";
import { endedWaits, onReplySilent, RESOLVED_CHECK_SIM_MS, replyWaitMs } from "./reply-waits";

const SIM_DAY_MS = 24 * 60 * 60 * 1000;

describe("reply waits: a tenant silent after the work is done", () => {
  it("waits 3 sim-days, whatever the urgency", () => {
    expect(RESOLVED_CHECK_SIM_MS).toBe(3 * SIM_DAY_MS);
    expect(replyWaitMs("resolved_check", "emergency")).toBe(RESOLVED_CHECK_SIM_MS);
    expect(replyWaitMs("resolved_check", "low")).toBe(RESOLVED_CHECK_SIM_MS);
  });

  it("asks once whether everything works again, keeping the case resolved", () => {
    const step = onReplySilent("resolved_check", 1);

    expect(step.messages.map((message) => `${message.to}:${message.purpose}`)).toEqual([
      "reporter:resolved_check",
    ]);
    expect(step).toMatchObject({ nextStage: "resolved", needsAttention: false, closesCase: false });
    expect(step.reasons).toEqual(["CHECK_RESOLVED_SILENT"]);
  });

  it("then closes the case, with no message and no person needed", () => {
    const step = onReplySilent("resolved_check", 2);

    expect(step.messages).toEqual([]);
    expect(step).toMatchObject({
      nextStage: "closed",
      stagePath: ["closed"],
      needsAttention: false,
      closesCase: true,
    });
    expect(step.reasons).toEqual(["CASE_AUTO_CLOSED_NO_REPLY"]);
  });

  it("ends when the case leaves resolved (a callback, a person taking over)", () => {
    expect(endedWaits("scheduling", ["WORK_NOT_FIXED_CALLBACK"])).toContain("resolved_check");
    expect(endedWaits("in_progress", ["WORK_NOT_FIXED_AGAIN"])).toContain("resolved_check");
    expect(endedWaits("resolved", ["CONTRACTOR_MESSAGE_NOTED"])).not.toContain("resolved_check");
  });
});

describe("reply waits: the others", () => {
  it("wait as long as a silent contractor would, by urgency", () => {
    expect(replyWaitMs("quote_silent", "emergency")).toBe(15 * 60_000);
    expect(replyWaitMs("tenant_slot_silent", "medium")).toBe(240 * 60_000);
  });

  it("flag the case for a person after one reminder, and never close it", () => {
    const step = onReplySilent("visit_unconfirmed", 2);

    expect(step).toMatchObject({ nextStage: "scheduled", needsAttention: true, closesCase: false });
  });
});

describe("reply waits: a chase during a warranty callback", () => {
  it("passes the return-visit fact to the reminder message", () => {
    const step = onReplySilent("slot_request_silent", 1, { returnVisit: true });

    expect(step.messages[0]?.facts).toEqual({ returnVisit: true });
  });
});
