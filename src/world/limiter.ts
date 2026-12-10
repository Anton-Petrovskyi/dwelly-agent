// Our own brake on world-changing calls. The world's real per-minute limit is unknown, so we
// stay under a budget we choose (MUTATIONS_PER_MINUTE) instead of learning it from 429s.
// A Token Bucket allows short bursts and refills evenly over a minute; `pauseUntil` lets a
// 429 stop every mutation until the world says we may try again. Reads never go through here.

const MS_PER_MINUTE = 60_000;

type TakeResult = { ok: true } | { ok: false; waitMs: number };

export type Limiter = {
  tryTake: () => TakeResult;
  pauseUntil: (epochMs: number) => void;
};

type LimiterOptions = { perMinute: number; now: () => number };

export function createLimiter({ perMinute, now }: LimiterOptions): Limiter {
  const refillPerMs = perMinute / MS_PER_MINUTE;
  let tokens = perMinute;
  let lastRefillAt = now();
  let pausedUntil = 0;

  function refill(at: number): void {
    tokens = Math.min(perMinute, tokens + (at - lastRefillAt) * refillPerMs);
    lastRefillAt = at;
  }

  function tryTake(): TakeResult {
    const at = now();
    if (at < pausedUntil) {
      return { ok: false, waitMs: pausedUntil - at };
    }
    refill(at);
    if (tokens < 1) {
      return { ok: false, waitMs: Math.ceil((1 - tokens) / refillPerMs) };
    }
    tokens -= 1;
    return { ok: true };
  }

  function pauseUntil(epochMs: number): void {
    pausedUntil = Math.max(pausedUntil, epochMs);
  }

  return { tryTake, pauseUntil };
}
