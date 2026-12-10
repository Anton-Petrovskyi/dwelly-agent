// The faults a scenario injects into world-changing requests, checked in one place before any
// mutation runs: the session end (403), a 429 storm over a window of sim time, and a rolling
// per-minute rate limit. Reads never pass through here; the world never limits them.

import { MS_PER_SECOND } from "../lib/time";
import type { Scenario } from "./scenario-schema";
import type { SimClock } from "./sim-clock";

// ASSUMED: the real limit is unknown; our agent budgets 20/min by default, so 30 rarely bites.
const DEFAULT_RATE_LIMIT_PER_MINUTE = 30;
const RATE_WINDOW_MS = 60_000;

type Faults = NonNullable<Scenario["faults"]>;

export type MutationRejection =
  | { reason: "session_ended" }
  | { reason: "rate_limited"; retryInSeconds: number };

export class FaultGate {
  private readonly faults: Faults;
  private readonly clock: SimClock;
  private readonly now: () => number;
  private admittedTimes: number[] = [];

  /** `now` is the wall clock: the rate window is in real time, the other faults in sim time. */
  constructor(faults: Faults, clock: SimClock, now: () => number) {
    this.faults = faults;
    this.clock = clock;
    this.now = now;
  }

  /** Decides whether a world-changing request may run now; counts it if so. */
  admit(): MutationRejection | undefined {
    const simMs = this.clock.simMs();
    const sessionEndsAt = this.faults.session_ends_at_ms;
    if (sessionEndsAt !== undefined && simMs >= sessionEndsAt) {
      return { reason: "session_ended" };
    }
    const storm = this.faults.rate_limit_storm;
    if (storm !== undefined && simMs >= storm.from_ms && simMs < storm.to_ms) {
      return { reason: "rate_limited", retryInSeconds: this.clock.wallSecondsUntil(storm.to_ms) };
    }
    return this.takeRateLimitSlot();
  }

  private takeRateLimitSlot(): MutationRejection | undefined {
    const now = this.now();
    const limit = this.faults.rate_limit_per_minute ?? DEFAULT_RATE_LIMIT_PER_MINUTE;
    // ASSUMED: a rolling window over wall-clock time, counting only requests that got through.
    this.admittedTimes = this.admittedTimes.filter((time) => now - time < RATE_WINDOW_MS);
    const oldest = this.admittedTimes[0];
    if (oldest !== undefined && this.admittedTimes.length >= limit) {
      const retryInSeconds = Math.ceil((oldest + RATE_WINDOW_MS - now) / MS_PER_SECOND);
      return { reason: "rate_limited", retryInSeconds };
    }
    this.admittedTimes.push(now);
    return undefined;
  }
}
