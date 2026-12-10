// Puts an outbox outcome into words, so "why is this row pending/failed?" is answered where
// people look: the one-line `error` kept on a row that ended badly, and the short reason on
// every `outbox.result` trace (e.g. "429, retry in 9s", "timeout", "HTTP 400: <hint>").
// Pure: the decision itself is made in outbox-outcome.ts.

import { MS_PER_SECOND } from "../lib/time";
import { type CallResult, type Outcome, worldError } from "./outbox-outcome";

/** The final statuses a row reaches without calling the world. */
export type NotSentStatus = "skipped_dry_run" | "blocked_session_ended";

/** Why a row was settled without a call, for the same trace summary. */
export const NOT_SENT_REASON: Readonly<Record<NotSentStatus, string>> = {
  skipped_dry_run: "dry run, not sent",
  blocked_session_ended: "session already ended, not sent",
};

/** The row's `error`: the outcome's reason plus the world's error code and hint, if any. */
export function rowError(outcome: Outcome, result: CallResult): string | null {
  if (outcome.status !== "failed" && outcome.status !== "unknown") {
    return null;
  }
  if (result.type === "no_response") {
    return outcome.reason;
  }
  const body = worldError(result.body);
  const parts = [outcome.reason, body?.error, body?.hint && `hint: ${body.hint}`];
  return parts.filter(Boolean).join(" | ");
}

/** Why the call ended this way, for the `outbox.result` trace summary. */
export function resultReason(outcome: Outcome, result: CallResult): string {
  if (outcome.status === "pending") {
    const cause = outcome.rateLimited ? "429" : callCause(result);
    return `${cause}, retry in ${outcome.retryInMs / MS_PER_SECOND}s`;
  }
  const said = result.type === "response" ? worldError(result.body) : undefined;
  const words = said?.hint ?? said?.error;
  return words === undefined ? callCause(result) : `${callCause(result)}: ${words}`;
}

function callCause(result: CallResult): string {
  if (result.type === "response") {
    return `HTTP ${result.status}`;
  }
  if (result.timedOut) {
    return "timeout";
  }
  return `no response: ${result.message}`;
}
