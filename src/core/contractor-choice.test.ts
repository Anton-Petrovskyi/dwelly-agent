import { describe, expect, it } from "vitest";
import { type ChoiceInput, type Contractor, chooseContractors } from "./contractor-choice";

const FLOWFIX: Contractor = {
  id: "c_A",
  name: "FlowFix Plumbing Ltd",
  trade: "plumber",
  rating: 4.8,
  availability: "Mon-Sat 7am-7pm; same-day emergency call-outs",
};
const THAMES: Contractor = {
  id: "c_B",
  name: "Thames & Vale Plumbing",
  trade: "plumber",
  rating: 4.6,
  availability: "Gas Safe registered. Weekdays 8am-6pm, next-day slots usually free",
};
const BUDGET: Contractor = {
  id: "c_E",
  name: "Budget Plumb & Drain",
  trade: "plumber",
  rating: 4.9,
  availability: "Usually booked 3-4 days ahead",
};
const SECUREFIT: Contractor = {
  id: "c_D",
  name: "SecureFit Locks",
  trade: "locksmith",
  rating: 4.3,
  availability: "24/7",
};
const DIRECTORY = [FLOWFIX, THAMES, BUDGET, SECUREFIT];
const WARRANTY = "WARRANTY_CONTRACTOR_FIRST" as const;
const REQUESTED = "REQUESTED_CONTRACTOR_FIRST" as const;

function choose(overrides: Partial<ChoiceInput> = {}) {
  return chooseContractors({
    contractors: DIRECTORY,
    job: { trade: "plumber", needsGasSafe: false, security: false },
    urgency: "high",
    excluded: [],
    ...overrides,
  });
}

const ids = (choice: ReturnType<typeof choose>) => choice.ranked.map((c) => c.contractorId);

describe("contractor choice", () => {
  it("ranks by fit for the urgency first: a better-rated plumber booked days ahead comes last", () => {
    const choice = choose();

    expect(ids(choice)).toEqual(["c_A", "c_B", "c_E"]);
    expect(choice.ranked[0]?.reason).toBe("#1: plumber, same_day fits high urgency, rating 4.8");
  });

  it("lets the rating decide among equal fits for routine work", () => {
    expect(ids(choose({ urgency: "medium" }))).toEqual(["c_E", "c_A", "c_B"]);
  });

  it("gives a boiler job only to a Gas Safe plumber, even over a higher rating", () => {
    const choice = choose({ job: { trade: "plumber", needsGasSafe: true, security: false } });

    expect(ids(choice)).toEqual(["c_B"]);
    expect(choice.rejected).toContainEqual({
      contractorId: "c_A",
      name: "FlowFix Plumbing Ltd",
      reason: "not Gas Safe registered, and the job needs it",
    });
  });

  it("reads 'gas engineer' as a Gas Safe plumber, matching trades case-insensitively", () => {
    const choice = choose({ job: { trade: "Gas Engineer", needsGasSafe: false, security: false } });

    expect(ids(choice)).toEqual(["c_B"]);
  });

  it("sends a home that can't be secured to a locksmith, whatever trade was named", () => {
    const choice = choose({ job: { trade: "carpenter", needsGasSafe: false, security: true } });

    expect(ids(choice)).toEqual(["c_D"]);
  });

  it("leaves out contractors who declined the case or were let go for silence, saying why", () => {
    const choice = choose({
      excluded: [
        { contractorId: "c_A", why: "declined" },
        { contractorId: "c_B", why: "silent" },
      ],
    });

    expect(ids(choice)).toEqual(["c_E"]);
    expect(choice.rejected.map((c) => c.reason)).toEqual([
      "declined this case",
      "let go on this case after going silent",
      "trade locksmith, the job needs plumber",
    ]);
  });

  it("finds nobody for a trade the directory lacks, or a job with no trade", () => {
    expect(
      choose({ job: { trade: "roofer", needsGasSafe: false, security: false } }).ranked,
    ).toEqual([]);
    expect(choose({ job: { trade: null, needsGasSafe: false, security: false } }).ranked).toEqual(
      [],
    );
  });

  it("asks the contractor who did the earlier work first, under warranty, and says so", () => {
    const why = "did the work on case-1, closed within 90 days: asked first (warranty)";

    const choice = choose({ preferred: [{ contractorId: "c_E", why, reason: WARRANTY }] });

    expect(choice.ranked.map((ranked) => ranked.contractorId)[0]).toBe("c_E");
    expect(choice.ranked[0]?.reason).toContain("(warranty)");
    expect(choice.ranked[1]?.reason).not.toContain("warranty");
  });

  it("ignores the warranty preference when that contractor no longer fits", () => {
    const preferred = [{ contractorId: "c_E", why: "warranty", reason: WARRANTY }];
    const declined = [{ contractorId: "c_E", why: "declined" as const }];

    const choice = choose({ preferred, excluded: declined });

    expect(choice.ranked.map((ranked) => ranked.contractorId)).not.toContain("c_E");
  });

  it("puts the warranty contractor before the one the tenant asked for when both fit", () => {
    const preferred = [
      { contractorId: "c_E", why: "warranty", reason: WARRANTY },
      { contractorId: "c_B", why: "asked for by name", reason: REQUESTED },
    ];

    const choice = choose({ preferred });

    expect(choice.ranked.map((ranked) => ranked.contractorId)[0]).toBe("c_E");
  });

  it("asks the contractor the tenant named first when the warranty one is out of the running", () => {
    const preferred = [
      { contractorId: "c_E", why: "warranty", reason: WARRANTY },
      { contractorId: "c_B", why: "asked for by name", reason: REQUESTED },
    ];
    const declined = [{ contractorId: "c_E", why: "declined" as const }];

    const choice = choose({ preferred, excluded: declined });

    expect(choice.ranked[0]?.contractorId).toBe("c_B");
    expect(choice.ranked[0]?.reason).toContain("asked for by name");
  });
});
