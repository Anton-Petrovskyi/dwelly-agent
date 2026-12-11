import { describe, expect, it } from "vitest";
import type { MessageFacts } from "./decision";
import { factsForRole } from "./fact-access";

const EVERYTHING: MessageFacts = {
  urgency: "high",
  nextStep: "FlowFix will propose a time.",
  stageStatus: "Waiting for a quote.",
  whatChanged: "Water is now coming through the ceiling.",
  contractorName: "FlowFix Plumbing",
  costGbp: 180,
  quoteGbp: 150,
  capGbp: 200,
  normGbp: 90,
  slot: "Thursday 9-11am",
  diagnosis: "The landlord thinks £180 is steep.",
  options: ["Repair the valve: £60"],
  recommendation: "We recommend the repair.",
  workDone: "Replaced the valve.",
};

const keysFor = (role: string) => Object.keys(factsForRole(role, EVERYTHING).facts).sort();

describe("which facts each recipient may know", () => {
  it("gives a tenant no money, no landlord wording and no options", () => {
    expect(keysFor("tenant")).toEqual(
      [
        "contractorName",
        "nextStep",
        "slot",
        "stageStatus",
        "urgency",
        "whatChanged",
        "workDone",
      ].sort(),
    );
  });

  it("never lets the landlord's cap reach a tenant, and says it was held back", () => {
    const { facts, withheld } = factsForRole("tenant", { capGbp: 200, nextStep: "Booking." });
    expect(facts).toEqual({ nextStep: "Booking." });
    expect(withheld).toEqual(["capGbp"]);
  });

  it("gives a contractor their quote and the landlord's concern, but not the cap or our norms", () => {
    const keys = keysFor("contractor");
    expect(keys).toContain("costGbp");
    expect(keys).toContain("diagnosis");
    expect(keys).not.toContain("capGbp");
    expect(keys).not.toContain("normGbp");
    expect(keys).not.toContain("options");
    expect(keys).not.toContain("recommendation");
  });

  it("gives the landlord every fact", () => {
    expect(keysFor("landlord")).toEqual(Object.keys(EVERYTHING).sort());
  });

  it("treats an unknown role like a tenant: least privilege", () => {
    expect(keysFor("neighbour")).toEqual(keysFor("tenant"));
    expect(keysFor("unknown")).not.toContain("capGbp");
  });
});
