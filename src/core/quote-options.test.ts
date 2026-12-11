import { describe, expect, it } from "vitest";
import type { QuoteOption } from "../llm/understanding";
import { summariseOptions } from "./quote-options";

function option(summary: string, cost: number | undefined, fixesForGood: boolean): QuoteOption {
  return { summary, cost_gbp: cost, fixes_for_good: fixesForGood, pros: "p", cons: "c" };
}

describe("quote options: one recommendation", () => {
  it("recommends the cheapest option that fixes the problem for good (archive case 07)", () => {
    const options = [
      option("Basic axial fan", 140, false),
      option("Sized fan with duct re-hang", 220, true),
      option("Premium fan", 300, true),
    ];

    const summary = summariseOptions(options, 220);

    expect(summary.recommendation).toBe(
      "We recommend Sized fan with duct re-hang (£220), because it is the cheapest option that fixes the problem for good.",
    );
    expect(summary.lines[0]).toBe("Basic axial fan (£140). Pros: p. Cons: c.");
  });

  it("falls back to the original quote when no option fixes the problem for good", () => {
    const summary = summariseOptions([option("Patch repair", 60, false)], 220);

    expect(summary.recommendation).toContain("the original quote of £220");
  });

  it("never claims the alternatives fall short when the contractor gave none", () => {
    const summary = summariseOptions([], 1450);

    expect(summary.lines).toEqual([]);
    expect(summary.recommendation).not.toContain("alternatives fixes");
    expect(summary.recommendation).toBe(
      "The contractor offered no alternatives to the original quote of £1,450.",
    );
  });

  it("ranks an option without a price after priced ones", () => {
    const options = [option("Unpriced fix", undefined, true), option("Priced fix", 180, true)];

    expect(summariseOptions(options, null).recommendation).toContain("Priced fix (£180)");
  });
});
