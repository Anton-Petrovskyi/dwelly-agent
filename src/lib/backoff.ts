// One exponential backoff rule for every retry in the agent (failed polls, outbox retries),
// so "how long do we wait after the n-th failure?" has a single answer.

const BASE_DELAY_MS = 1000;

/** 1s after the first failure, doubling each time, never more than `capMs`. */
export function backoffMs(failures: number, capMs: number): number {
  const exponent = Math.max(0, failures - 1);
  return Math.min(BASE_DELAY_MS * 2 ** exponent, capMs);
}
