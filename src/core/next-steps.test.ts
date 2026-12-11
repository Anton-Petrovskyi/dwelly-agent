import { describe, expect, it } from "vitest";
import { outOfScopeGuidance } from "./next-steps";

describe("out-of-scope guidance by topic", () => {
  it("keeps the noise diary and environmental health advice for a neighbour issue", () => {
    const line = outOfScopeGuidance("neighbour");

    expect(line).toContain("noise diary");
    expect(line).toContain("environmental health");
  });

  it("sends a crime to the police on 101, or 999 if it is happening now, with no noise advice", () => {
    const line = outOfScopeGuidance("crime");

    expect(line).toContain("101");
    expect(line).toContain("999");
    expect(line).not.toContain("noise");
  });

  it("sends a supplier's problem to the provider", () => {
    expect(outOfScopeGuidance("utility_supplier")).toContain("contact them directly");
  });

  it("points the tenant's own belongings to their insurance or the maker", () => {
    const line = outOfScopeGuidance("own_belongings");

    expect(line).toContain("contents insurance");
    expect(line).toContain("maker");
  });

  it("gives other topics a generic line with no noise or police advice", () => {
    const line = outOfScopeGuidance("other");

    expect(line).not.toContain("noise");
    expect(line).not.toContain("101");
  });

  it("keeps the neighbour line when no topic was named (fixtures from before triage-v9)", () => {
    expect(outOfScopeGuidance(null)).toBe(outOfScopeGuidance("neighbour"));
  });

  it("always invites a report of anything in the flat that needs repairing", () => {
    expect(outOfScopeGuidance("crime")).toContain("tell us and we will sort it");
  });
});
