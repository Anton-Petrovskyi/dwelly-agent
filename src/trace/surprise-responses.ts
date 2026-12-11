// Which world answers count as surprises: a mutation that got no response, a 5xx, or a 4xx
// other than 429 (a 429 is the limit we plan for, and is retried), plus every failed read of the
// event feed. Read from the `outbox.result` and `poll.failed` traces, so it needs no state.

import type { traces } from "../db/schema";
import { field, str } from "./format";

/** One sighting of a surprise: its group key and the event (or case) to trace it by. */
export type Sighting = { key: string; example: string | null };

type TraceRow = typeof traces.$inferSelect;

const RATE_LIMITED = 429;
const FIRST_ERROR_STATUS = 400;
const NOT_SUCCESS_MIN = 300;

export function worldResponseSightings(rows: TraceRow[]): Sighting[] {
  const outboxSightings = rows
    .filter((row) => row.step === "outbox.result")
    .flatMap((row) => {
      const key = unexpectedAnswer(field(row.data, "result"));
      return key === undefined
        ? []
        : [{ key: `${str(row.data, "kind")}: ${key}`, example: row.eventId }];
    });
  const pollSightings = rows
    .filter((row) => row.step === "poll.failed")
    .map((row) => ({
      key: `GET /events: ${pollFailure(field(row.data, "failure"))}`,
      example: null,
    }));
  return [...outboxSightings, ...pollSightings];
}

/** "no response (timeout)", "HTTP 404 not_found"; undefined for a 2xx, a 429 or no call. */
function unexpectedAnswer(result: unknown): string | undefined {
  if (field(result, "type") === "no_response") {
    return field(result, "timedOut") === true ? "no response (timeout)" : "no response";
  }
  const status = field(result, "status");
  if (typeof status !== "number" || status < NOT_SUCCESS_MIN || status === RATE_LIMITED) {
    return undefined;
  }
  return withErrorCode(`HTTP ${status}`, field(result, "body"));
}

function pollFailure(failure: unknown): string {
  const reason = str(failure, "reason");
  if (reason !== "http_error") {
    return reason;
  }
  const status = field(failure, "status");
  return typeof status === "number" && status >= FIRST_ERROR_STATUS
    ? withErrorCode(`HTTP ${status}`, field(failure, "body"))
    : reason;
}

/** Appends the world's machine-readable `error` code, when the body has one. */
function withErrorCode(text: string, body: unknown): string {
  const code = field(body, "error");
  return typeof code === "string" ? `${text} ${code}` : text;
}
