// Our side of a conversation: each message we queued for a case, with whom it went to, why,
// what it said, whether it was delivered, and whether a template or the model wrote it.

import { field } from "../format";
import type { TraceRow } from "../store";
import { anchorFor } from "./anchors";
import {
  type ConversationContext,
  LAST_SEQ,
  partyLabel,
  placeAtTrace,
} from "./conversation-context";
import type { OutboundMessage } from "./conversation-types";
import type { OutboxRow } from "./queries";

type SendRequest = { actorId?: string; body?: { subject?: string; body?: string } };
type Placement = Pick<OutboundMessage, "simMs" | "sortMs" | "seq">;
type DraftQuery = { row: OutboxRow; to: string; purpose: string | null; before: number };

/** Outbox status → what a reader needs to know about delivery. */
const DELIVERY: Readonly<Record<string, string>> = {
  succeeded: "sent",
  pending: "queued",
  in_flight: "queued",
  unknown: "unknown",
  failed: "failed",
  skipped_dry_run: "not sent (dry run)",
  blocked_session_ended: "not sent (session ended)",
};

/** `llm.draft`'s `source` → who wrote the words. */
const WRITERS: Readonly<Record<string, string>> = { template: "template", llm: "model" };

/** `enqueued` is the row's `outbox.enqueued` trace, when it has one. */
export function ourMessage(
  ctx: ConversationContext,
  row: OutboxRow,
  enqueued: TraceRow | undefined,
): OutboundMessage {
  const request = row.request as SendRequest;
  const to = request.actorId ?? "?";
  const purpose = ctx.sources.messages.find((sent) => sent.id === row.idempotencyKey)?.purpose;
  const query = { row, to, purpose: purpose ?? null, before: enqueued?.id ?? LAST_SEQ };
  return {
    kind: "out",
    ...placement(ctx, row, enqueued),
    anchor: anchorFor.outbox(row.id),
    toId: to,
    to: partyLabel(ctx, to),
    purpose: purpose ?? null,
    subject: request.body?.subject ?? "",
    body: request.body?.body ?? "",
    delivery: DELIVERY[row.status] ?? row.status,
    writtenBy: writtenBy(ctx, query),
  };
}

/**
 * Sorted at its enqueue trace, else at its cause. Shown at the sim time we noted when queuing
 * it: the enqueue trace of a timer's message carries the sim time of the last event instead.
 */
function placement(ctx: ConversationContext, row: OutboxRow, enqueued?: TraceRow): Placement {
  const noted = ctx.sources.messages.find((sent) => sent.id === row.idempotencyKey)?.simMs;
  if (enqueued !== undefined) {
    const atTrace = placeAtTrace(ctx, enqueued);
    return { ...atTrace, simMs: noted ?? atTrace.simMs };
  }
  const cause = ctx.sources.events.find((event) => event.id === row.causedByEventId)?.simMs;
  const simMs = noted ?? cause ?? null;
  return { simMs, sortMs: simMs ?? LAST_SEQ, seq: LAST_SEQ };
}

/** The source named by the last matching `llm.draft` trace before the message was queued. */
function writtenBy(ctx: ConversationContext, query: DraftQuery): string | null {
  const drafts = ctx.sources.traces.filter(
    (trace) =>
      trace.step === "llm.draft" &&
      trace.id < query.before &&
      trace.eventId === query.row.causedByEventId &&
      field(trace.data, "to") === query.to &&
      field(trace.data, "purpose") === query.purpose,
  );
  const source = field(drafts.at(-1)?.data, "source");
  return typeof source === "string" ? (WRITERS[source] ?? source) : null;
}
