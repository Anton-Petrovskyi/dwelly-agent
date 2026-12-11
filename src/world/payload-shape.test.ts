import { describe, expect, it } from "vitest";
import { parseEvent } from "./event-schema";
import { issueTag, payloadIssues } from "./payload-shape";

const ACCEPTED = { work_order_id: "wo-1", case_id: "c-1", contractor_id: "c_A" };

describe("payloadIssues", () => {
  it("finds nothing wrong with the payloads we assumed", () => {
    expect(payloadIssues("message.received", { subject: "Leak", body: "Help" })).toEqual([]);
    expect(payloadIssues("work_order.declined", { ...ACCEPTED, reason: "busy" })).toEqual([]);
  });

  it("does not judge event types we never read", () => {
    expect(payloadIssues("tenant.typing", { anything: 1 })).toEqual([]);
  });

  it("reports a missing assumed field and the lenient read it caused", () => {
    const issues = payloadIssues("message.received", {});

    expect(issues).toEqual([
      "lenient: message.received payload is not the assumed shape, read leniently",
      "ASSUMED: message.received payload.body is missing",
    ]);
  });

  it("reports an assumed field of another type", () => {
    const issues = payloadIssues("work_order.accepted", { ...ACCEPTED, case_id: 7 });

    expect(issues).toContain("ASSUMED: work_order.accepted payload.case_id is number, not string");
  });

  it("names keys we did not expect, without flagging any field", () => {
    const issues = payloadIssues("message.received", { body: "Hi", priority: "high" });

    expect(issues).toEqual([
      "lenient: message.received payload is not the assumed shape, read leniently (unexpected keys: priority)",
    ]);
  });

  it("tags each issue so surprises can group it", () => {
    const [lenient, assumed] = payloadIssues("message.received", { body: null });

    expect(issueTag(lenient ?? "")).toBe("lenient");
    expect(issueTag(assumed ?? "")).toBe("assumed");
    expect(issueTag('channel "sms" is not one of email, system')).toBe("envelope");
  });
});

describe("parseEvent with payload checks", () => {
  it("lists payload issues next to the envelope's", () => {
    const raw = {
      id: "evt_1",
      cursor: 1,
      type: "message.received",
      channel: "sms",
      actor: { id: "t1", role: "tenant", name: "Priya" },
      sim_ms: 0,
      occurred_at: "2026-12-10T09:00:00.000Z",
      payload: { text: "hello" },
    };

    const result = parseEvent(raw);

    expect(result.ok && result.issues.map(issueTag)).toEqual(["envelope", "lenient", "assumed"]);
  });
});
