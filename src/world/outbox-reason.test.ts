import { describe, expect, it } from "vitest";
import { type CallResult, classifyOutcome } from "./outbox-outcome";
import { resultReason } from "./outbox-reason";

function response(status: number, body: unknown = null): CallResult {
  return { type: "response", status, body, retryAfter: null };
}

const TIMEOUT: CallResult = {
  type: "no_response",
  timedOut: true,
  message: "TimeoutError: The operation was aborted due to timeout",
};

/** The reason for `result`, as the outbox would classify it on `attempts`. */
function reasonFor(kind: Parameters<typeof classifyOutcome>[0], result: CallResult, attempts = 1) {
  const counts = { attempts, ambiguousFailures: attempts };
  return resultReason(classifyOutcome(kind, result, counts), result);
}

describe("resultReason", () => {
  it("names a 429 and the hinted wait", () => {
    const rateLimited = response(429, { error: "rate_limited", hint: "retry in 9 seconds" });

    expect(reasonFor("send_message", rateLimited)).toBe("429, retry in 9s");
  });

  it("calls our own call timeout a timeout", () => {
    expect(reasonFor("create_case", TIMEOUT)).toBe("timeout");
  });

  it("keeps the message of any other call that got no response", () => {
    const offline: CallResult = {
      type: "no_response",
      timedOut: false,
      message: "TypeError: fetch failed",
    };

    expect(reasonFor("create_case", offline)).toBe("no response: TypeError: fetch failed");
  });

  it("names the status and the world's hint for a failed call", () => {
    const invalid = response(400, { error: "validation_failed", hint: "shorten the title" });

    expect(reasonFor("patch_case", invalid)).toBe("HTTP 400: shorten the title");
  });

  it("falls back to the world's error code when there is no hint", () => {
    expect(reasonFor("patch_case", response(404, { error: "not_found" }))).toBe(
      "HTTP 404: not_found",
    );
  });

  it("names the cause and the backoff for a patch that will be retried", () => {
    expect(reasonFor("patch_case", response(503), 2)).toBe("HTTP 503, retry in 2s");
  });
});
