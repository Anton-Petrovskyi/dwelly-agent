import { describe, expect, it } from "vitest";
import { timers } from "../db/schema";
import { SimWorld } from "../sim/world";
import { fakeOutbox } from "../testing/fakes";
import { virtualClock } from "./clock";
import type { RunningSim } from "./harness";
import { parseRunnerScenario } from "./scenario-file";
import { settleWatch } from "./settle";

const SPEED = 10;
const HOUR = 3_600_000;

function quietRun() {
  const clock = virtualClock();
  const scenario = parseRunnerScenario({
    name: "settle-test",
    description: "Quiet.",
    timeline: [],
  });
  const world = new SimWorld({ scenario, now: clock.now, speed: SPEED });
  const sim: RunningSim = { scenario, world, url: "", speed: SPEED, close: async () => {} };
  const { db, outbox } = fakeOutbox([]);
  return { clock, sim, db, outbox };
}

describe("settle watch", () => {
  it("counts a run whose only remaining work is a case in needs_attention as settled", async () => {
    const { clock, sim, db, outbox } = quietRun();
    // The landlord never answered: the last wait fired long after the scripted timeline.
    const at = new Date(0).toISOString();
    db.insert(timers)
      .values({
        id: "landlord_silent:evt_9:2",
        caseId: "case_1",
        kind: "landlord_silent",
        actorId: "landlord_1",
        round: 2,
        waitMs: 4 * HOUR,
        dueSimMs: 8 * HOUR,
        status: "fired",
        createdAt: at,
        updatedAt: at,
      })
      .run();
    await clock.sleep((8 * HOUR) / SPEED, new AbortController().signal);
    const watch = settleWatch(sim, clock);

    const stops: boolean[] = [];
    for (let pause = 0; pause < 20 && !stops.at(-1); pause += 1) {
      stops.push(watch.onPause({ db, outbox }));
      await clock.sleep(250, new AbortController().signal);
    }

    expect(stops.at(-1)).toBe(true);
    expect(watch.timedOut()).toBe(false);
  });
});
