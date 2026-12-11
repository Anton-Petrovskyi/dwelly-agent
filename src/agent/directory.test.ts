import { describe, expect, it } from "vitest";
import type { Contractor } from "../core/contractor-choice";
import { fakeClock, silentLogger } from "../testing/fakes";
import { openDirectory } from "./directory";

const FLOWFIX: Contractor = {
  id: "c_A",
  name: "FlowFix Plumbing",
  trade: "plumber",
  rating: 4.6,
  availability: "Weekdays",
};
const MINUTE = 60_000;

/** A world whose directory answers with each list in turn (the last one repeats). */
function directoryWorld(answers: Contractor[][]) {
  let calls = 0;
  const load = async () => {
    calls += 1;
    return answers[Math.min(calls, answers.length) - 1] ?? [];
  };
  return { load, calls: () => calls };
}

describe("contractor directory", () => {
  it("retries an empty directory with backoff until it loads, never leaving the run without one", async () => {
    const clock = fakeClock();
    const world = directoryWorld([[], [], [FLOWFIX]]);
    const directory = await openDirectory({
      load: world.load,
      now: clock.now,
      logger: silentLogger,
    });
    expect(directory.list()).toEqual([]);

    await directory.refresh(); // backing off: not yet
    clock.advance(1_000);
    await directory.refresh(); // second try, still empty
    clock.advance(1_000);
    await directory.refresh(); // backing off 2s: not yet
    clock.advance(1_000);
    await directory.refresh();

    expect(world.calls()).toBe(3);
    expect(directory.list()).toEqual([FLOWFIX]);
  });

  it("reloads a directory older than its maximum age, and keeps the old list if the reload is empty", async () => {
    const clock = fakeClock();
    const moved = { ...FLOWFIX, availability: "Weekends only" };
    const world = directoryWorld([[FLOWFIX], [moved], []]);
    const directory = await openDirectory({
      load: world.load,
      now: clock.now,
      logger: silentLogger,
    });

    await directory.refresh();
    expect(world.calls()).toBe(1);
    clock.advance(11 * MINUTE);
    await directory.refresh();
    expect(directory.list()).toEqual([moved]);
    clock.advance(11 * MINUTE);
    await directory.refresh();

    expect(world.calls()).toBe(3);
    expect(directory.list()).toEqual([moved]);
  });
});
