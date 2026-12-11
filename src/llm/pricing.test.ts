import { describe, expect, it } from "vitest";
import { costUsd, totalCostUsd } from "./pricing";

const MILLION_EACH = { inputTokens: 1_000_000, outputTokens: 1_000_000, totalTokens: 2_000_000 };

describe("costUsd", () => {
  it("prices input and output per 1M tokens for each tier", () => {
    expect(costUsd("gemini-3.5-flash", MILLION_EACH)).toBeCloseTo(4.5);
    expect(costUsd("gemini-3.5-flash-lite", MILLION_EACH)).toBeCloseTo(2.8);
    expect(costUsd("gemini-2.5-flash-lite", MILLION_EACH)).toBeCloseTo(0.5);
  });

  it("says null for a model it has no price for, never a made-up zero", () => {
    expect(costUsd("fixture", MILLION_EACH)).toBeNull();
  });
});

describe("totalCostUsd", () => {
  it("adds the known costs and is null only when none is known", () => {
    expect(totalCostUsd([0.25, null, 0.5])).toBeCloseTo(0.75);
    expect(totalCostUsd([null, null])).toBeNull();
  });
});
