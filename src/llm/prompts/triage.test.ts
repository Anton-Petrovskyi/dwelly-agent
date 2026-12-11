import { describe, expect, it } from "vitest";
import type { ArchiveCase } from "../archive";
import { buildFewShot, buildTriageSystem, TRIAGE_PROMPT_VERSION } from "./triage";

function archiveCase(id: string, body: string): ArchiveCase {
  return {
    id,
    title: `Title of ${id}`,
    messages: [
      { from: "tenant", name: "Priya Shah", body },
      { from: "manager", name: "Dwelly Property Team", body: `Manager reply in ${id}` },
      { from: "contractor", name: "FlowFix", body: `Contractor report in ${id}` },
    ],
    classification: { urgency: "medium", rationale: `Rationale of ${id}` },
    contractor: { trade: "plumber" },
    resolution: { status: "resolved", summary: `Summary of ${id}` },
  };
}

const ARCHIVE = [
  archiveCase("case-01", "The tap drips."),
  archiveCase("case-02", "The sink drains slowly."),
];

describe("buildFewShot", () => {
  it("shows each case's tenant reports, then the judgement and how it was handled", () => {
    const examples = buildFewShot(ARCHIVE);

    expect(examples).toContain('Priya Shah: "The tap drips."');
    expect(examples).toContain("Urgency: medium. Why: Rationale of case-01");
    expect(examples).toContain("Handled: contractor (plumber). Outcome: Summary of case-01");
  });

  it("leaves out manager and contractor messages", () => {
    const examples = buildFewShot(ARCHIVE);

    expect(examples).not.toContain("Manager reply");
    expect(examples).not.toContain("Contractor report");
  });

  it("leaves out the excluded case entirely (leave-one-out)", () => {
    const examples = buildFewShot(ARCHIVE, { excludeIds: ["case-01"] });

    expect(examples).not.toContain("case-01");
    expect(examples).not.toContain("The tap drips.");
    expect(examples).toContain("The sink drains slowly.");
  });
});

describe("buildTriageSystem", () => {
  it("names the known trades and identifies itself by version and hash", () => {
    const prompt = buildTriageSystem({ archive: ARCHIVE, trades: ["plumber", "roofer"] });

    expect(prompt.text).toContain("Known trades in our contractor directory: plumber, roofer.");
    expect(prompt.version).toBe(TRIAGE_PROMPT_VERSION);
    expect(prompt.hash).toMatch(/^[0-9a-f]{12}$/);
  });

  it("gets a different hash when its examples change", () => {
    const all = buildTriageSystem({ archive: ARCHIVE, trades: ["plumber"] });
    const leftOut = buildTriageSystem({
      archive: ARCHIVE,
      trades: ["plumber"],
      excludeIds: ["case-02"],
    });

    expect(leftOut.hash).not.toBe(all.hash);
    expect(leftOut.text).not.toContain("case-02");
  });
});
