// The outbox's one judgement call: given what a world-changing call returned, what happens to
// the row next? Kept pure (no db, no clock) so every row of the decision table is a unit test.
// The rule that matters most: a create or a message is not idempotent, so after an ambiguous
// failure we mark it `unknown` and never resend it blindly. Patches are safe to repeat, up to
// a cap on ambiguous failures; a 429 means "not executed", so it never spends that budget.

import { z } from "zod";
import { backoffMs } from "../lib/backoff";
import { MS_PER_SECOND } from "../lib/time";
import type { ApiError } from "./client";
import type { OutboxKind } from "./outbox-types";

/** Is repeating this call harmless? A Record, so a new kind cannot be added without deciding. */
const IDEMPOTENT: Readonly<Record<OutboxKind, boolean>> = {
  create_case: false,
  create_work_order: false,
  send_message: false,
  patch_case: true,
  patch_work_order: true,
};

const MAX_AMBIGUOUS_FAILURES = 5;
const RETRY_CAP_MS = 60_000;
const MIN_RATE_LIMIT_WAIT_MS = 1_000;
const SERVER_ERROR_MIN_STATUS = 500;
/** The number right after "in" or "after", as in "retry in 12 seconds" or "after 3s". */
const HINT_WAIT_PATTERN = /\b(?:in|after)\s+(\d+(?:\.\d+)?)\s*(?:s|secs?|seconds?)\b/i;

/** What one call produced: an HTTP response, or no response at all (timeout, network). */
export type CallResult =
  | { type: "response"; status: number; body: unknown; retryAfter: string | null }
  | { type: "no_response"; timedOut: boolean; message: string };

export type Outcome =
  | { status: "succeeded" }
  | { status: "pending"; retryInMs: number; rateLimited: boolean }
  | { status: "blocked_session_ended" }
  | { status: "failed"; reason: string }
  | { status: "unknown"; reason: string };

/** How often the row has been tried; both counts include the call that produced the result. */
export type CallCounts = { attempts: number; ambiguousFailures: number };

export function isIdempotent(kind: OutboxKind): boolean {
  return IDEMPOTENT[kind];
}

/** No response, or a 5xx: the world may or may not have carried the call out. */
export function isAmbiguous(result: CallResult): boolean {
  return result.type === "no_response" || result.status >= SERVER_ERROR_MIN_STATUS;
}

export function classifyOutcome(kind: OutboxKind, result: CallResult, counts: CallCounts): Outcome {
  if (result.type === "no_response") {
    return ambiguousOutcome(kind, counts.ambiguousFailures, result.message);
  }
  const { status } = result;
  if (status >= 200 && status < 300) {
    return { status: "succeeded" };
  }
  if (status === 429) {
    const retryInMs = rateLimitWaitMs(result, counts.attempts);
    return { status: "pending", retryInMs, rateLimited: true };
  }
  if (status === 403) {
    return { status: "blocked_session_ended" };
  }
  if (isAmbiguous(result)) {
    return ambiguousOutcome(kind, counts.ambiguousFailures, `HTTP ${status}`);
  }
  return { status: "failed", reason: `HTTP ${status}` };
}

/** Seconds from a hint such as "retry in 12 seconds", or undefined if it names no wait. */
export function hintSeconds(hint: string | undefined): number | undefined {
  if (hint === undefined) {
    return undefined;
  }
  const match = HINT_WAIT_PATTERN.exec(hint);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/** The call may or may not have happened in the world. */
function ambiguousOutcome(kind: OutboxKind, failures: number, reason: string): Outcome {
  if (!isIdempotent(kind)) {
    return { status: "unknown", reason };
  }
  if (failures >= MAX_AMBIGUOUS_FAILURES) {
    return { status: "failed", reason: `${reason} after ${failures} attempts` };
  }
  return { status: "pending", retryInMs: backoffMs(failures, RETRY_CAP_MS), rateLimited: false };
}

/** The world's hint wins, then the Retry-After header, then our own backoff; never under 1s. */
function rateLimitWaitMs(
  result: { body: unknown; retryAfter: string | null },
  attempts: number,
): number {
  const seconds =
    hintSeconds(worldError(result.body)?.hint) ?? retryAfterSeconds(result.retryAfter);
  const waitMs =
    seconds === undefined ? backoffMs(attempts, RETRY_CAP_MS) : seconds * MS_PER_SECOND;
  return Math.max(MIN_RATE_LIMIT_WAIT_MS, waitMs);
}

const worldErrorSchema: z.ZodType<ApiError> = z.object({
  error: z.string(),
  details: z.unknown().optional(),
  hint: z.string().optional(),
});

/** The world's `{ error, details?, hint? }` body, or undefined if the body is something else. */
export function worldError(body: unknown): ApiError | undefined {
  const parsed = worldErrorSchema.safeParse(body);
  return parsed.success ? parsed.data : undefined;
}

/** Only the delay-seconds form of Retry-After; an HTTP date falls back to backoff. */
function retryAfterSeconds(header: string | null): number | undefined {
  if (header === null || header.trim() === "") {
    return undefined;
  }
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}
