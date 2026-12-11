import { describe, expect, it } from "vitest";
import { availabilityOf, FIT_MATCH, fitScore } from "./availability";

describe("availability: reading the directory's free text", () => {
  it.each([
    ["24/7 for lock-outs and unsecured doors or windows", "same_day"],
    ["Mon-Sat 7am-7pm; same-day emergency call-outs", "same_day"],
    ["Mon-Fri 8am-5pm; emergency call-outs until 10pm", "same_day"],
    ["Gas Safe registered. Weekdays 8am-6pm, next-day slots usually free", "next_day"],
    ["Can usually come tomorrow", "next_day"],
    ["Usually booked 3-4 days ahead; no evenings or weekends", "this_week"],
    ["Thursdays only", "this_week"],
    ["Booked up for the month", "unknown"],
    ["", "unknown"],
  ])("reads %j as %s", (text, expected) => {
    expect(availabilityOf(text)).toBe(expected);
  });

  it("needs the same day for an emergency, and ranks unknown above a known mismatch", () => {
    expect(fitScore("same_day", "emergency")).toBe(FIT_MATCH);
    expect(fitScore("unknown", "emergency")).toBeLessThan(fitScore("next_day", "emergency"));
    expect(fitScore("unknown", "emergency")).toBeGreaterThan(FIT_MATCH);
  });

  it("takes the same or the next day for high urgency, and any known slot for routine work", () => {
    expect(fitScore("next_day", "high")).toBe(FIT_MATCH);
    expect(fitScore("this_week", "high")).toBeGreaterThan(fitScore("unknown", "high"));
    expect(fitScore("this_week", "medium")).toBe(FIT_MATCH);
  });
});
