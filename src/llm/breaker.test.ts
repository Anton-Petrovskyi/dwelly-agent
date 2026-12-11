import { describe, expect, it } from "vitest";
import { fakeClock } from "../testing/fakes";
import { BREAKER_FAILURES, BREAKER_OPEN_MS, createBreaker } from "./breaker";

function failedTimes(breaker: ReturnType<typeof createBreaker>, times: number) {
  return Array.from({ length: times }, () => breaker.record(false));
}

describe("createBreaker", () => {
  it("allows calls while closed and opens on the fifth failure in a row", () => {
    const breaker = createBreaker(fakeClock().now);

    const changes = failedTimes(breaker, BREAKER_FAILURES);

    expect(changes).toEqual([undefined, undefined, undefined, undefined, "opened"]);
    expect(breaker.isOpen()).toBe(true);
  });

  it("starts the count again after a success", () => {
    const breaker = createBreaker(fakeClock().now);

    failedTimes(breaker, BREAKER_FAILURES - 1);
    breaker.record(true);
    failedTimes(breaker, BREAKER_FAILURES - 1);

    expect(breaker.permit()).toEqual({ allowed: true });
  });

  it("refuses every call for the open period of wall time, and says when to try again", () => {
    const clock = fakeClock();
    const breaker = createBreaker(clock.now);
    failedTimes(breaker, BREAKER_FAILURES);
    const openedAt = clock.now();
    clock.advance(10_000);

    expect(breaker.permit()).toEqual({
      allowed: false,
      retryAtMs: openedAt + BREAKER_OPEN_MS,
      outageMs: 10_000,
    });
  });

  it("allows one probe after the open period, and closes when it succeeds", () => {
    const clock = fakeClock();
    const breaker = createBreaker(clock.now);
    failedTimes(breaker, BREAKER_FAILURES);
    clock.advance(BREAKER_OPEN_MS);

    expect(breaker.permit()).toEqual({ allowed: true });
    expect(breaker.permit()).toMatchObject({ allowed: false });
    expect(breaker.record(true)).toBe("closed");
    expect(breaker.isOpen()).toBe(false);
  });

  it("opens again at once when the probe fails, and counts the outage from its start", () => {
    const clock = fakeClock();
    const breaker = createBreaker(clock.now);
    failedTimes(breaker, BREAKER_FAILURES);
    clock.advance(BREAKER_OPEN_MS);
    breaker.permit();

    expect(breaker.record(false)).toBe("opened");
    clock.advance(1_000);
    expect(breaker.permit()).toMatchObject({ allowed: false, outageMs: BREAKER_OPEN_MS + 1_000 });
  });
});
