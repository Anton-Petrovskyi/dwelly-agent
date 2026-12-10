// Sim time for the fake world, derived from an injected wall clock and a speed, so tests can
// jump through sim time without waiting. Every part of the world (feed, records, faults)
// reads time from here, so "what time is it in the world?" has one answer.

import { isoAt, MS_PER_SECOND } from "../lib/time";

export type SimClock = {
  simMs: () => number;
  /** ASSUMED: wall-clock dates advance with sim time from the moment the world started. */
  timestampAt: (simMs: number) => string;
  /** Real seconds until sim time reaches `simMs`, at least 1 (what a 429 hint names). */
  wallSecondsUntil: (simMs: number) => number;
};

/** `speed` is sim-ms per wall-ms: 10 makes ten sim-seconds pass every real second. */
export function createSimClock(now: () => number, speed: number): SimClock {
  const startMs = now();
  const simMs = () => Math.floor((now() - startMs) * speed);
  return {
    simMs,
    timestampAt: (atSimMs) => isoAt(startMs + atSimMs),
    wallSecondsUntil: (atSimMs) => {
      const wallMs = (atSimMs - simMs()) / speed;
      return Math.max(1, Math.ceil(wallMs / MS_PER_SECOND));
    },
  };
}
