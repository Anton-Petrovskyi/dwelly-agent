import { describe, expect, it } from "vitest";
import { backoffMs } from "../lib/backoff";
import { type CallResult, classifyOutcome, hintSeconds } from "./outbox-outcome";

function response(status: number, body: unknown = null, retryAfter: string | null = null) {
  return { type: "response", status, body, retryAfter } satisfies CallResult;
}

const TIMEOUT: CallResult = {
  type: "no_response",
  timedOut: true,
  message: "TimeoutError: timed out",
};

describe("hintSeconds", () => {
  it("reads the wait out of a 'retry in N seconds' hint", () => {
    expect(hintSeconds("Slow down: retry in 12 seconds.")).toBe(12);
    expect(hintSeconds("Try again after 3s")).toBe(3);
    expect(hintSeconds("retry in 1 second")).toBe(1);
  });

  it("reads the wait after 'in' or 'after', not the first number in the hint", () => {
    expect(hintSeconds("Limit is 10 per 60 seconds; retry in 12 seconds")).toBe(12);
    expect(hintSeconds("10 per 60 seconds")).toBeUndefined();
  });

  it("returns undefined when the hint names no wait", () => {
    expect(hintSeconds("Too many requests")).toBeUndefined();
    expect(hintSeconds(undefined)).toBeUndefined();
  });
});

describe("backoffMs", () => {
  it("doubles from 1s and stops at the cap", () => {
    expect([1, 2, 3, 4, 7].map((failures) => backoffMs(failures, 30_000))).toEqual([
      1_000, 2_000, 4_000, 8_000, 30_000,
    ]);
  });
});

/** Counts for a call that was the n-th attempt and, if ambiguous, the n-th ambiguous failure. */
function nth(attempts: number, ambiguousFailures = attempts) {
  return { attempts, ambiguousFailures };
}

describe("classifyOutcome", () => {
  it("marks any 2xx as succeeded", () => {
    expect(classifyOutcome("create_case", response(201, { id: "c1" }), nth(1))).toEqual({
      status: "succeeded",
    });
    expect(classifyOutcome("send_message", response(202), nth(1)).status).toBe("succeeded");
  });

  it("retries a 429 after the hint's wait, even for a create (429 means not executed)", () => {
    const outcome = classifyOutcome(
      "create_case",
      response(429, { error: "rate_limited", hint: "retry in 12 seconds" }, "30"),
      nth(1),
    );

    expect(outcome).toEqual({ status: "pending", retryInMs: 12_000, rateLimited: true });
  });

  it("falls back to Retry-After, then to backoff, when a 429 has no usable hint", () => {
    const withHeader = classifyOutcome("patch_case", response(429, { error: "x" }, "7"), nth(1));
    const withNothing = classifyOutcome("patch_case", response(429, { error: "x" }), nth(3));

    expect(withHeader).toMatchObject({ status: "pending", retryInMs: 7_000 });
    expect(withNothing).toMatchObject({ status: "pending", retryInMs: 4_000 });
  });

  it("waits at least 1s on a 429, even when the hint says 0", () => {
    const outcome = classifyOutcome(
      "send_message",
      response(429, { error: "rate_limited", hint: "retry in 0 seconds" }),
      nth(1),
    );

    expect(outcome).toMatchObject({ status: "pending", retryInMs: 1_000 });
  });

  it("counts only ambiguous failures toward the cap, not attempts spent on 429s", () => {
    expect(classifyOutcome("patch_case", response(500), nth(5, 1)).status).toBe("pending");
  });

  it("treats 403 as the end of the session", () => {
    expect(classifyOutcome("patch_work_order", response(403), nth(1))).toEqual({
      status: "blocked_session_ended",
    });
  });

  it("fails a 400 or 404 without retrying", () => {
    expect(classifyOutcome("create_case", response(400), nth(1))).toEqual({
      status: "failed",
      reason: "HTTP 400",
    });
    expect(classifyOutcome("patch_case", response(404), nth(1)).status).toBe("failed");
  });

  it("marks a timeout, network error or 5xx on a non-idempotent call as unknown", () => {
    for (const kind of ["create_case", "create_work_order", "send_message"] as const) {
      expect(classifyOutcome(kind, TIMEOUT, nth(1)).status).toBe("unknown");
      expect(classifyOutcome(kind, response(503), nth(1)).status).toBe("unknown");
    }
  });

  it("retries a timeout or 5xx on a patch with backoff, then fails it after 5 attempts", () => {
    expect(classifyOutcome("patch_case", TIMEOUT, nth(2))).toEqual({
      status: "pending",
      retryInMs: 2_000,
      rateLimited: false,
    });
    expect(classifyOutcome("patch_work_order", response(500), nth(4)).status).toBe("pending");
    expect(classifyOutcome("patch_case", response(500), nth(5))).toEqual({
      status: "failed",
      reason: "HTTP 500 after 5 attempts",
    });
  });
});
