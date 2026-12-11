import { describe, expect, it } from "vitest";
import { estimateSpeed, simNow } from "./sim-time";

describe("sim time", () => {
  it("estimates the world's speed from sim time over wall time between polls", () => {
    const window = [
      { simMs: 0, receivedAtMs: 1_000 },
      { simMs: 60_000, receivedAtMs: 2_000 },
      { simMs: 120_000, receivedAtMs: 3_000 },
    ];

    expect(estimateSpeed(window)).toBe(60);
  });

  it("reads one poll's catch-up as one sample: 100 events at once, then one 10s later, is ≈ 1", () => {
    const catchUp = Array.from({ length: 100 }, (_, index) => ({
      simMs: index * 18_000,
      receivedAtMs: 5_000,
    }));
    const next = { simMs: 99 * 18_000 + 10_000, receivedAtMs: 15_000 };

    expect(estimateSpeed([...catchUp, next])).toBe(1);
  });

  it("assumes real time until two polls have stored events, and never runs slower", () => {
    expect(estimateSpeed([])).toBe(1);
    expect(estimateSpeed([{ simMs: 5_000, receivedAtMs: 1_000 }])).toBe(1);
    const batch = [
      { simMs: 0, receivedAtMs: 1_000 },
      { simMs: 9_000, receivedAtMs: 1_000 },
    ];
    expect(estimateSpeed(batch)).toBe(1);
    const lagged = [
      { simMs: 0, receivedAtMs: 0 },
      { simMs: 100, receivedAtMs: 5_000 },
    ];
    expect(estimateSpeed(lagged)).toBe(1);
  });

  it("clamps an implausible speed to MAX_SPEED", () => {
    const window = [
      { simMs: 0, receivedAtMs: 0 },
      { simMs: 3_600_000, receivedAtMs: 10 },
    ];

    expect(estimateSpeed(window)).toBe(100);
  });

  it("extrapolates from the latest event by the wall time since, times the speed", () => {
    expect(simNow({ simMs: 10_000, receivedAtMs: 1_000 }, 10, 4_000)).toBe(40_000);
    expect(simNow(undefined, 10, 4_000)).toBe(0);
  });
});
