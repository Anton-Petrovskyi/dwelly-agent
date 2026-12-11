import { describe, expect, it } from "vitest";
import { freshDb } from "../testing/fakes";
import { formatUsd, modelSpendUsd } from "./spend";
import { recordTrace } from "./store";

const AT = Date.parse("2026-12-10T09:15:30.250Z");

describe("modelSpendUsd", () => {
  it("adds the cost of every llm.* trace, counting unpriced calls as nothing", () => {
    const db = freshDb();
    recordTrace(db, { step: "llm.understand", data: { costUsd: 0.002 } }, AT);
    recordTrace(db, { step: "llm.draft", data: { costUsd: 0.0005 } }, AT);
    recordTrace(db, { step: "llm.understand", data: { costUsd: null } }, AT);
    recordTrace(db, { step: "policy.decided", data: { costUsd: 9 } }, AT);

    expect(modelSpendUsd(db)).toBeCloseTo(0.0025);
    expect(formatUsd(modelSpendUsd(db))).toBe("$0.0025");
  });

  it("is zero for a run that never called a model", () => {
    expect(modelSpendUsd(freshDb())).toBe(0);
  });
});
