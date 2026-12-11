// The conversation view of one case: the dialogue with everyone involved, read like a chat log,
// with short status lines between the messages. Pure: the case's stored rows in, typed rows
// out, in sim-time order. The full timeline (timeline.ts) keeps every technical step.

import { field } from "../format";
import type { TraceRow } from "../store";
import { anchorFor } from "./anchors";
import { type ConversationContext, conversationContext, LAST_SEQ } from "./conversation-context";
import { caseHeader } from "./conversation-header";
import { stageRows, stagesPassed } from "./conversation-stages";
import { flagRows, traceStatusRows, worldUpdateRows } from "./conversation-status";
import type {
  Conversation,
  ConversationItem,
  InboundMessage,
  OutboundMessage,
} from "./conversation-types";
import { ourMessage } from "./our-messages";
import { senderId } from "./people";
import type { CaseSources, EventRow } from "./queries";
import { stageJourney } from "./stage-journey";

const MESSAGE_EVENT = "message.received";

export function buildConversation(sources: CaseSources): Conversation {
  const ctx = conversationContext(sources);
  const own = ownTraces(sources);
  const items: ConversationItem[] = [
    ...inboundMessages(ctx),
    ...outboundMessages(ctx),
    // A step's own line comes before the stage move it caused (the sort is stable).
    ...traceStatusRows(ctx, own),
    ...stageRows(ctx, own),
    ...flagRows(ctx, own),
    ...worldUpdateRows(ctx),
  ];
  return {
    caseId: sources.case.id,
    header: caseHeader(ctx),
    journey: stageJourney(stagesPassed(own), sources.case.stage),
    items: items.sort(inThreadOrder),
  };
}

/** The case's own traces, oldest first: a routed event's traces may also name another case. */
function ownTraces(sources: CaseSources): TraceRow[] {
  return sources.traces
    .filter((trace) => trace.caseId === sources.case.id)
    .sort((a, b) => a.id - b.id);
}

function inThreadOrder(a: ConversationItem, b: ConversationItem): number {
  return a.sortMs - b.sortMs || a.seq - b.seq;
}

/** Messages from others that were routed to this case, merged fragments included. */
function inboundMessages(ctx: ConversationContext): InboundMessage[] {
  const routed = ctx.sources.events.filter(
    (event) => event.type === MESSAGE_EVENT && event.caseId === ctx.sources.case.id,
  );
  return routed.map((event) => inboundMessage(ctx, event));
}

function inboundMessage(ctx: ConversationContext, event: EventRow): InboundMessage {
  return {
    kind: "in",
    simMs: event.simMs,
    sortMs: event.simMs,
    seq: ctx.firstTraceOf.get(event.id) ?? LAST_SEQ,
    anchor: anchorFor.event(event.id),
    actorId: senderId(event),
    role: event.actorRole ?? "unknown",
    name: event.actorName ?? event.actorId ?? "unknown",
    channel: event.channel,
    subject: text(event.payload.subject),
    body: text(event.payload.body),
    merged: event.groupId !== null,
  };
}

function outboundMessages(ctx: ConversationContext): OutboundMessage[] {
  const enqueued = new Map<string, TraceRow>();
  for (const trace of ctx.sources.traces) {
    if (trace.step === "outbox.enqueued")
      enqueued.set(String(field(trace.data, "outboxId")), trace);
  }
  return ctx.sources.outbox
    .filter((row) => row.kind === "send_message")
    .map((row) => ourMessage(ctx, row, enqueued.get(row.id)));
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
