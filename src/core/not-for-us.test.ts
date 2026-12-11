import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import { answerNotForUs, MISDIRECTED_REPLY, notForUsKind, OFF_TOPIC_REPLY } from "./not-for-us";

const CHATTER: Understanding = {
  ...LEAK_UNDERSTANDING,
  is_maintenance_report: false,
  is_property_fault: false,
  trade: null,
  message_kind: "misdirected",
};

const FIRST = { repliedRecently: false, injection: false };

function kindOf(overrides: Partial<Understanding>, actorRole = "tenant") {
  return notForUsKind({ actorRole, understanding: { ...CHATTER, ...overrides } });
}

describe("messages not meant for us", () => {
  it("sets aside a tenant's misdirected, off-topic or spam message", () => {
    expect(kindOf({ message_kind: "misdirected" })).toBe("misdirected");
    expect(kindOf({ message_kind: "off_topic" })).toBe("off_topic");
    expect(kindOf({ message_kind: "spam" })).toBe("spam");
  });

  it("acts on maintenance and case follow-ups as before", () => {
    expect(kindOf({ message_kind: "maintenance" })).toBeUndefined();
    expect(kindOf({ message_kind: "case_follow_up" })).toBeUndefined();
  });

  it("never sets aside a message that reports a fault, whatever kind the model gave it", () => {
    expect(kindOf({ is_maintenance_report: true })).toBeUndefined();
  });

  it("never sets aside a message that names a hazard", () => {
    expect(kindOf({ safety_risk: "gas" })).toBeUndefined();
  });

  it("leaves landlord and contractor messages to the job policy", () => {
    expect(kindOf({}, "landlord")).toBeUndefined();
    expect(kindOf({}, "contractor")).toBeUndefined();
  });

  it("answers a misdirected message once with the fixed polite reply", () => {
    expect(answerNotForUs("misdirected", FIRST)).toEqual({
      reply: MISDIRECTED_REPLY,
      reasons: ["MISDIRECTED_MESSAGE"],
    });
  });

  it("answers an off-topic message once with the repairs-only reply", () => {
    expect(answerNotForUs("off_topic", FIRST)).toEqual({
      reply: OFF_TOPIC_REPLY,
      reasons: ["OFF_TOPIC_MESSAGE"],
    });
  });

  it("sends nothing to a sender already answered in the last 24 sim-hours", () => {
    expect(answerNotForUs("off_topic", { ...FIRST, repliedRecently: true })).toEqual({
      reply: undefined,
      reasons: ["OFF_TOPIC_MESSAGE", "MESSAGE_BUDGET_EXHAUSTED"],
    });
  });

  it("never answers spam", () => {
    expect(answerNotForUs("spam", FIRST)).toEqual({ reply: undefined, reasons: ["SPAM_IGNORED"] });
  });

  it("traces an injection attempt inside such a message, and still sends only the fixed reply", () => {
    expect(answerNotForUs("off_topic", { ...FIRST, injection: true })).toEqual({
      reply: OFF_TOPIC_REPLY,
      reasons: ["INJECTION_ATTEMPT_TRACED", "OFF_TOPIC_MESSAGE"],
    });
  });
});
