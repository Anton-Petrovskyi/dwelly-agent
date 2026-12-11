// What time is it in the world? The feed only tells us `sim_ms` when an event happens, and the
// world may run faster than real time, so between events we extrapolate: the latest event's
// sim time, plus the wall time since we received it times the world's observed speed. Timers
// ("has the contractor been quiet for an hour?") are judged against this. Pure: no IO, no clock.

/** One event as we saw it: its sim time and the wall time we stored it at. */
export type Observed = { simMs: number; receivedAtMs: number };

/** One poll that stored events: when, and the latest sim time among them. */
type PollSample = { receivedAtMs: number; simMs: number };

/**
 * ASSUMED: the world never runs slower than real time. Receiving lags the world by up to a
 * poll interval, which makes the estimate low, so it is clamped to at least real time.
 */
const MIN_SPEED = 1;
/**
 * A sanity bound: a burst of old events (a catch-up) can look like a world running thousands of
 * times faster. Too low only makes our waits longer in wall time; too high fires them early.
 */
const MAX_SPEED = 100;
const DEFAULT_SPEED = 1;
/** Two polls give one interval of sim time over wall time; fewer give no speed at all. */
const MIN_POLLS = 2;

/**
 * Sim-ms per wall-ms between the first and last poll in the window (oldest to newest), or the
 * default until two polls have stored events. Events stored by one poll share their wall time,
 * so a poll counts once, by its latest event: a backlog read in one go is not mistaken for
 * speed. ASSUMED: the world keeps one speed; a window of recent events follows a change.
 */
export function estimateSpeed(window: readonly Observed[]): number {
  const polls = pollSamples(window);
  const first = polls[0];
  const last = polls.at(-1);
  if (polls.length < MIN_POLLS || first === undefined || last === undefined) {
    return DEFAULT_SPEED;
  }
  const speed = (last.simMs - first.simMs) / (last.receivedAtMs - first.receivedAtMs);
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
}

/** The world's sim time now, from the latest event and the speed; 0 before any event. */
export function simNow(latest: Observed | undefined, speed: number, nowMs: number): number {
  if (latest === undefined) {
    return 0;
  }
  const sinceMs = Math.max(0, nowMs - latest.receivedAtMs);
  return latest.simMs + Math.floor(sinceMs * speed);
}

/** One sample per poll (events stored together share their wall time), oldest first. */
function pollSamples(window: readonly Observed[]): PollSample[] {
  const latestByPoll = new Map<number, number>();
  for (const { receivedAtMs, simMs } of window) {
    latestByPoll.set(receivedAtMs, Math.max(simMs, latestByPoll.get(receivedAtMs) ?? simMs));
  }
  return [...latestByPoll]
    .map(([receivedAtMs, simMs]) => ({ receivedAtMs, simMs }))
    .sort((a, b) => a.receivedAtMs - b.receivedAtMs);
}
