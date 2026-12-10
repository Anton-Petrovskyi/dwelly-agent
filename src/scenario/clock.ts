// The clock a scenario run shares between the sim and the agent. The virtual clock moves only
// when the agent sleeps, so a run jumps through every wait at once and repeats exactly;
// the real clock is for watching a run live (`bun run scenario <name> --speed N`).

import { setImmediate as nextTurn } from "node:timers/promises";
import { type Sleep, sleepUnlessAborted } from "../lib/sleep";

export type Clock = {
  now: () => number;
  sleep: Sleep;
};

/** Each sleep still yields one turn, so pending I/O (the sim's HTTP replies) can run. */
export function virtualClock(startMs = Date.now()): Clock {
  let current = startMs;
  return {
    now: () => current,
    sleep: async (ms) => {
      current += ms;
      await nextTurn();
    },
  };
}

export function realClock(): Clock {
  return { now: Date.now, sleep: sleepUnlessAborted };
}
