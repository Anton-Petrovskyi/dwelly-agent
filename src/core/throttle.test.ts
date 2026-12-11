import { describe, expect, it } from "vitest";
import {
  type IntakeEntry,
  MODEL_CALLS_PER_HOUR,
  repliedWithin,
  SENDER_MODEL_CALLS_PER_HOUR,
  THROTTLE_WINDOW_SIM_MS,
  throttleReason,
} from "./throttle";

const HOUR = THROTTLE_WINDOW_SIM_MS;

function entries(count: number, entry: IntakeEntry): IntakeEntry[] {
  return Array.from({ length: count }, () => entry);
}

describe("throttleReason", () => {
  it("lets a sender's call through while they are under their hourly limit", () => {
    const log = entries(SENDER_MODEL_CALLS_PER_HOUR - 1, {
      actorId: "tenant_a",
      kind: "model_call",
      simMs: 1_000,
    });

    expect(throttleReason(log, { actorId: "tenant_a", simMs: 2_000 })).toBeUndefined();
  });

  it("throttles a sender at their hourly limit, counting screened-out attacks as calls", () => {
    const calls = entries(SENDER_MODEL_CALLS_PER_HOUR - 1, {
      actorId: "tenant_a",
      kind: "model_call",
      simMs: 1_000,
    });
    const attack: IntakeEntry = { actorId: "tenant_a", kind: "screened_out", simMs: 1_500 };

    expect(throttleReason([...calls, attack], { actorId: "tenant_a", simMs: 2_000 })).toBe(
      "SENDER_THROTTLED",
    );
  });

  it("forgets calls older than a sim-hour", () => {
    const log = entries(SENDER_MODEL_CALLS_PER_HOUR, {
      actorId: "tenant_a",
      kind: "model_call",
      simMs: 1_000,
    });

    expect(throttleReason(log, { actorId: "tenant_a", simMs: 1_000 + HOUR })).toBeUndefined();
  });

  it("does not count another sender's calls against this one", () => {
    const log = entries(SENDER_MODEL_CALLS_PER_HOUR, {
      actorId: "tenant_b",
      kind: "model_call",
      simMs: 1_000,
    });

    expect(throttleReason(log, { actorId: "tenant_a", simMs: 2_000 })).toBeUndefined();
  });

  it("stops everyone at the global hourly budget", () => {
    const log = Array.from({ length: MODEL_CALLS_PER_HOUR }, (_, index) => ({
      actorId: `tenant_${index}`,
      kind: "model_call" as const,
      simMs: 1_000,
    }));

    expect(throttleReason(log, { actorId: "tenant_new", simMs: 2_000 })).toBe(
      "GLOBAL_MODEL_BUDGET",
    );
  });
});

describe("repliedWithin", () => {
  const sent: IntakeEntry = { actorId: "tenant_a", kind: "throttle_reply", simMs: 1_000 };

  it("finds the same reply to the same sender inside the window", () => {
    const reply = { actorId: "tenant_a", simMs: 5_000, windowMs: HOUR } as const;

    expect(repliedWithin([sent], { ...reply, kind: "throttle_reply" })).toBe(true);
  });

  it("does not count it once the window has passed, or for another kind or sender", () => {
    const base = { actorId: "tenant_a", simMs: 1_000 + HOUR, windowMs: HOUR } as const;

    expect(repliedWithin([sent], { ...base, kind: "throttle_reply" })).toBe(false);
    expect(repliedWithin([sent], { ...base, simMs: 2_000, kind: "screen_reply" })).toBe(false);
    expect(
      repliedWithin([sent], { ...base, simMs: 2_000, actorId: "tenant_b", kind: "throttle_reply" }),
    ).toBe(false);
  });
});
