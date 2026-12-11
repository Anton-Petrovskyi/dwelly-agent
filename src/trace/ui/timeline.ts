// Merges messages, traces, outbox rows and work orders of one case (or event) into a single
// list in sim-time order. Pure: rows in, items out. Trace steps read through the CLI's own
// summariser, so a step reads the same on screen and in the terminal.

import { simClock, summarise } from "../format";
import { anchorFor } from "./anchors";
import { senderId } from "./people";
import type { EventRow, OutboxRow, TimelineSources, WorkOrderRow } from "./queries";

export type ItemKind = "in" | "out" | "decision" | "llm" | "outbox" | "error" | "order" | "step";

/**
 * The words of a message row, shown as a block that is readable without expanding the row.
 * `actorId` is who wrote it, or for ours who it went to: the block takes their colour.
 */
export type MessageText = { subject: string; body: string; actorId: string };

export type TimelineItem = {
  simMs: number | null;
  time: string;
  kind: ItemKind;
  summary: string;
  raw: unknown;
  /** The row's id on the page, so the conversation view can link to it. */
  anchor: string;
  /** Set on messages only: one received from someone, or one we sent. */
  message?: MessageText;
};

type ItemInput = Omit<TimelineItem, "time">;

const ERROR_STEPS = new Set([
  "event.failed",
  "event.invalid",
  "poll.failed",
  "case.needs_attention",
]);
const DECISION_STEPS = new Set(["route.decided", "policy.decided", "case.opened"]);
const BAD_OUTBOX_STATUSES = new Set(["failed", "unknown"]);
const MESSAGE_EVENT = "message.received";

export function buildTimeline(sources: TimelineSources): TimelineItem[] {
  const simMsByEvent = new Map(sources.events.map((event) => [event.id, event.simMs]));
  const items = [
    ...sources.events.map(messageIn),
    ...sources.traces.filter((row) => row.step !== "event.received").map(traceItem),
    ...sources.outbox.map((row) => outboxItem(row, simMsByEvent, sources)),
    ...sources.workOrders.map(workOrderItem),
  ];
  return items.sort(bySimMs); // Array.sort is stable, so ties keep the order above.
}

/** The "Dialogue only" filter: the messages in and out, with every technical step hidden. */
export function dialogueOnly(items: TimelineItem[]): TimelineItem[] {
  return items.filter((item) => item.message !== undefined);
}

function bySimMs(a: TimelineItem, b: TimelineItem): number {
  return (a.simMs ?? Number.POSITIVE_INFINITY) - (b.simMs ?? Number.POSITIVE_INFINITY);
}

function item(input: ItemInput): TimelineItem {
  return { ...input, time: simClock(input.simMs) };
}

function messageIn(event: EventRow): TimelineItem {
  const who = `${event.actorName ?? "system"} (${event.actorRole ?? "none"})`;
  const subject = textField(event.payload, "subject");
  const body = textField(event.payload, "body");
  const anchor = anchorFor.event(event.id);
  if (event.type === MESSAGE_EVENT) {
    const summary = `${who} via ${event.channel}`;
    return item({
      simMs: event.simMs,
      kind: "in",
      summary,
      raw: event,
      anchor,
      message: { subject, body, actorId: senderId(event) },
    });
  }
  const text = [subject, body].filter((part) => part !== "").join(": ") || event.type;
  return item({ simMs: event.simMs, kind: "in", summary: `${who}: ${text}`, raw: event, anchor });
}

function textField(data: Record<string, unknown>, key: string): string {
  const value = data[key];
  return typeof value === "string" ? value : "";
}

function traceItem(row: TimelineSources["traces"][number]): TimelineItem {
  const summary = `${row.step}: ${summarise(row)}`;
  const anchor = anchorFor.trace(row.id);
  return item({ simMs: row.simMs, kind: traceKind(row.step), summary, raw: row.data, anchor });
}

function traceKind(step: string): ItemKind {
  if (ERROR_STEPS.has(step)) {
    return "error";
  }
  if (DECISION_STEPS.has(step)) {
    return "decision";
  }
  if (step.startsWith("llm.")) {
    return "llm";
  }
  return step.startsWith("outbox.") ? "outbox" : "step";
}

function outboxItem(
  row: OutboxRow,
  simMsByEvent: Map<string, number>,
  sources: TimelineSources,
): TimelineItem {
  const simMs = simMsByEvent.get(row.causedByEventId ?? "") ?? null;
  const status = `${row.status}${row.error === null ? "" : ` (${row.error})`}`;
  if (row.kind === "send_message") {
    return sentMessage(row, { simMs, status }, sources);
  }
  const kind = BAD_OUTBOX_STATUSES.has(row.status) ? "error" : "outbox";
  const anchor = anchorFor.outbox(row.id);
  return item({ simMs, kind, summary: `${row.kind}: ${status}`, raw: row, anchor });
}

type SendState = { simMs: number | null; status: string };

function sentMessage(row: OutboxRow, state: SendState, sources: TimelineSources): TimelineItem {
  const request = row.request as { actorId?: string; body?: { subject?: string; body?: string } };
  const purpose = sources.messages.find((message) => message.id === row.idempotencyKey)?.purpose;
  const head = `to ${request.actorId ?? "?"}${purpose === undefined ? "" : ` (${purpose})`}`;
  const message = {
    subject: request.body?.subject ?? "",
    body: request.body?.body ?? "",
    actorId: request.actorId ?? "?",
  };
  return item({
    simMs: state.simMs,
    kind: "out",
    summary: `${head} [${state.status}]`,
    raw: row,
    anchor: anchorFor.outbox(row.id),
    message,
  });
}

function workOrderItem(row: WorkOrderRow): TimelineItem {
  const cost = row.costEstimateGbp === null ? "no quote" : `quote £${row.costEstimateGbp}`;
  const approved =
    row.landlordApproved === null ? "approval open" : `approved ${row.landlordApproved}`;
  return item({
    simMs: null,
    kind: "order",
    summary: `work order ${row.id}: ${row.contractorId}, ${row.status}, ${cost}, ${approved}`,
    raw: row,
    anchor: anchorFor.workOrder(row.id),
  });
}
