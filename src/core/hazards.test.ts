import { describe, expect, it } from "vitest";
import { hazardsAfter } from "./hazards";

describe("case hazards", () => {
  it("adds a newly reported hazard and keeps the earlier ones", () => {
    expect(hazardsAfter(["structural"], "gas")).toEqual(["structural", "gas"]);
  });

  it("keeps a hazard once seen, even when a later message reports none", () => {
    expect(hazardsAfter(["gas"], "none")).toEqual(["gas"]);
  });

  it("starts empty on an older case and never lists a hazard twice", () => {
    expect(hazardsAfter(null, "none")).toEqual([]);
    expect(hazardsAfter(["gas"], "gas")).toEqual(["gas"]);
  });
});
