import { describe, expect, it } from "vitest";
import { fakeClock } from "../testing/fakes";
import { createLimiter } from "./limiter";

describe("limiter", () => {
  it("lets up to `perMinute` calls through at once, then asks to wait", () => {
    const clock = fakeClock();
    const limiter = createLimiter({ perMinute: 3, now: clock.now });

    const results = [limiter.tryTake(), limiter.tryTake(), limiter.tryTake(), limiter.tryTake()];

    expect(results.slice(0, 3)).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(results[3]).toEqual({ ok: false, waitMs: 20_000 });
  });

  it("refills evenly over a minute", () => {
    const clock = fakeClock();
    const limiter = createLimiter({ perMinute: 6, now: clock.now });
    for (let i = 0; i < 6; i++) limiter.tryTake();

    clock.advance(9_999);
    expect(limiter.tryTake().ok).toBe(false);

    clock.advance(1);
    expect(limiter.tryTake()).toEqual({ ok: true });
  });

  it("never holds more than one minute's worth of tokens", () => {
    const clock = fakeClock();
    const limiter = createLimiter({ perMinute: 2, now: clock.now });

    clock.advance(10 * 60_000);
    const results = [limiter.tryTake(), limiter.tryTake(), limiter.tryTake()];

    expect(results.map((result) => result.ok)).toEqual([true, true, false]);
  });

  it("blocks every call until a pauseUntil deadline, even with tokens left", () => {
    const clock = fakeClock();
    const limiter = createLimiter({ perMinute: 10, now: clock.now });

    limiter.pauseUntil(clock.now() + 5_000);

    expect(limiter.tryTake()).toEqual({ ok: false, waitMs: 5_000 });
    clock.advance(5_000);
    expect(limiter.tryTake()).toEqual({ ok: true });
  });
});
