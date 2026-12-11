import { describe, expect, it } from "vitest";
import { parseEvent } from "./event-schema";

const VALID_EVENT = {
  id: "evt_42",
  cursor: 42,
  type: "message.received",
  channel: "email",
  actor: { id: "tenant-1", role: "tenant", name: "Priya Shah" },
  sim_ms: 120_000,
  occurred_at: "2026-12-10T09:00:00.000Z",
  payload: { subject: "Leak", body: "Water under the sink" },
};

describe("parseEvent", () => {
  it("accepts a valid event", () => {
    const result = parseEvent(VALID_EVENT);

    expect(result).toEqual({ ok: true, event: VALID_EVENT, issues: [] });
  });

  it("accepts a system event with actor: null", () => {
    const result = parseEvent({ ...VALID_EVENT, channel: "system", actor: null });

    expect(result.ok).toBe(true);
  });

  it("rejects an event without a cursor and returns the reason instead of throwing", () => {
    const { cursor: _cursor, ...withoutCursor } = VALID_EVENT;

    const result = parseEvent(withoutCursor);

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error).toContain("cursor");
  });

  it("accepts event types it has never seen (the envelope does not restrict type)", () => {
    const result = parseEvent({ ...VALID_EVENT, type: "something.brand_new" });

    expect(result.ok).toBe(true);
  });

  it("returns an error for input that is not an object at all", () => {
    expect(parseEvent("garbage").ok).toBe(false);
    expect(parseEvent(undefined).ok).toBe(false);
  });

  it("accepts a channel outside the spec instead of dropping the event", () => {
    const result = parseEvent({ ...VALID_EVENT, channel: "sms" });

    expect(result.ok).toBe(true);
  });

  it("accepts an occurred_at that is not a strict ISO date-time", () => {
    const result = parseEvent({ ...VALID_EVENT, occurred_at: "10/12/2026 09:00" });

    expect(result.ok).toBe(true);
  });
});

describe("parseEvent: lenient actor", () => {
  it.each([
    ["a null name", { id: "tenant-1", role: "tenant", name: null }],
    ["a missing name", { id: "tenant-1", role: "tenant" }],
  ])("accepts an actor with %s, shows a placeholder and reports it", (_label, actor) => {
    const result = parseEvent({ ...VALID_EVENT, actor });

    expect(result).toMatchObject({
      ok: true,
      event: { actor: { id: "tenant-1", role: "tenant", name: "(name not given)" } },
      issues: ["actor.name is missing"],
    });
  });

  it("accepts an actor with no role, and never treats it as any real role", () => {
    const result = parseEvent({ ...VALID_EVENT, actor: { id: "x-1", role: null, name: "Sam" } });

    expect(result).toMatchObject({
      ok: true,
      event: { actor: { id: "x-1", role: "unknown", name: "Sam" } },
      issues: ["actor.role is missing"],
    });
  });

  it("still rejects an actor without an id", () => {
    expect(parseEvent({ ...VALID_EVENT, actor: { role: "tenant", name: "Priya" } }).ok).toBe(false);
  });
});

describe("parseEvent: what differs from the spec", () => {
  it("reports nothing for an event that matches the spec", () => {
    expect(parseEvent(VALID_EVENT)).toMatchObject({ issues: [] });
  });

  it("names an unknown channel and a non-ISO occurred_at", () => {
    const result = parseEvent({ ...VALID_EVENT, channel: "sms", occurred_at: "yesterday" });

    expect(result).toMatchObject({
      issues: [
        'channel "sms" is not one of email, system',
        'occurred_at "yesterday" is not an ISO date-time',
      ],
    });
  });
});

describe("parseEvent actor roles", () => {
  const fromProvider = {
    ...VALID_EVENT,
    actor: { id: "c_B", role: "provider", name: "Thames & Vale Plumbing" },
  };

  it('reads the live world\'s "provider" as a contractor and records it as a surprise', () => {
    const result = parseEvent(fromProvider);

    expect(result.ok && result.event.actor?.role).toBe("contractor");
    expect(result.ok && result.issues).toEqual(['role "provider" read as contractor']);
  });

  it("never trusts a missing role: it stays unknown, with no alias recorded", () => {
    const result = parseEvent({ ...VALID_EVENT, actor: { id: "x-1", name: "Someone" } });

    expect(result.ok && result.event.actor?.role).toBe("unknown");
    expect(result.ok && result.issues).toEqual(["actor.role is missing"]);
  });

  it('leaves a role sent as "unknown" unknown', () => {
    const actor = { id: "x-1", role: "unknown", name: "Someone" };

    const result = parseEvent({ ...VALID_EVENT, actor });

    expect(result.ok && result.event.actor?.role).toBe("unknown");
    expect(result.ok && result.issues).toEqual([]);
  });
});
