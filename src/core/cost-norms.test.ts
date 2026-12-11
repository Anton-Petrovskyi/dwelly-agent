import { describe, expect, it } from "vitest";
import { costNormsFrom } from "./cost-norms";

describe("cost norms from the archive", () => {
  it("takes the median past cost per trade, ignoring jobs with no trade or no cost", () => {
    const norms = costNormsFrom([
      { trade: "plumber", costGbp: 85 },
      { trade: "plumber", costGbp: 310 },
      { trade: "plumber", costGbp: 120 },
      { trade: "electrician", costGbp: 70 },
      { trade: "electrician", costGbp: 220 },
      { trade: null, costGbp: 0 },
      { trade: "locksmith", costGbp: null },
    ]);

    expect(norms.get("plumber")).toBe(120);
    expect(norms.get("electrician")).toBe(145);
    expect(norms.has("locksmith")).toBe(false);
  });
});
