// What the understander sees besides the new message: the conversation so far on the sender's
// current case (their messages, a neighbour's, and what we wrote back), our facts on that case
// and the sender's recently closed cases (src/agent/case-memory.ts), and the open cases the
// message might be about. With that, "it didn't work" or "the stain below is spreading" can be
// read against the right problem. Everything we sent on the case counts, whatever caused it (a
// reply, a timer's reminder, a raise's notice), ordered by when it was stored. Inbound text is
// shown as the code screen leaves it (src/core/screen.ts): cleaned, attacks removed, cut short.

import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Contractor } from "../core/contractor-choice";
import { canonicalRole, UNKNOWN_ROLE } from "../core/roles";
import { modelView } from "../core/screen";
import { sanitiseText } from "../core/screen-text";
import type { Queryable } from "../db/client";
import { events, outbox } from "../db/schema";
import type { OpenCase, UnderstandInput } from "../llm/prompts/message";
import { asClosedCase, type ClosedCaseRow, caseFactsOf, recentlyClosedOf } from "./case-memory";
import { type CaseRow, currentCaseOf, openCases } from "./case-store";
import type { StoredEvent } from "./event-store";

const MESSAGE_RECEIVED = "message.received";
const OUR_NAME = "Dwelly Property Team";
const OUR_ROLE = "manager";
/** Enough history to read a reply in context, without an ever-growing prompt. */
const MAX_EARLIER_MESSAGES = 10;

type Message = NonNullable<UnderstandInput["earlierMessages"]>[number];
type Timed = { at: number; message: Message };

const sentRequestSchema = z.object({
  body: z.object({ subject: z.string().optional(), body: z.string() }),
});

/** The sender's current case, every open case and the sender's recently closed ones. */
export type CaseContext = {
  ownCase: CaseRow | undefined;
  open: CaseRow[];
  closed: ClosedCaseRow[];
};

export function caseContextFor(db: Queryable, event: StoredEvent): CaseContext {
  if (event.actorId === null) {
    return { ownCase: undefined, open: openCases(db), closed: [] };
  }
  const ownCase = currentCaseOf(db, event.actorId);
  const closed = recentlyClosedOf(db, event.actorId, event.simMs);
  return { ownCase, open: openCases(db), closed };
}

type Known = { context: CaseContext; contractors: readonly Contractor[] };

export function understandInputFor(
  db: Queryable,
  event: StoredEvent,
  { context, contractors }: Known,
): UnderstandInput {
  const { ownCase } = context;
  const closedCases = context.closed.map((row) => asClosedCase(row, event.simMs, contractors));
  return {
    ...inboundMessage(event),
    earlierMessages: ownCase === undefined ? [] : caseHistory(db, ownCase.id),
    openCases: context.open.map(asOpenCase),
    caseFacts: ownCase === undefined ? undefined : caseFactsOf(db, ownCase, contractors),
    closedCases,
  };
}

/**
 * ASSUMED: a message payload is `{ subject?: string, body: string }`. When `body` is not a
 * string, the whole payload's JSON stands in for it, so an odd shape is still read, not lost.
 */
export function messageText(payload: Record<string, unknown>): { subject?: string; body: string } {
  const { subject, body } = payload;
  const text = typeof body === "string" ? body : JSON.stringify(payload);
  return typeof subject === "string" ? { subject, body: text } : { body: text };
}

/** The subject and body apart, control and invisible characters dropped: for the code filters. */
export function readableMessage(payload: Record<string, unknown>): ReturnType<typeof messageText> {
  const { subject, body } = messageText(payload);
  const clean = { body: sanitiseText(body) };
  return subject === undefined ? clean : { subject: sanitiseText(subject), ...clean };
}

/** The subject and body as plain text: control and invisible characters dropped. */
export function readableText(payload: Record<string, unknown>): string {
  const { subject, body } = messageText(payload);
  return sanitiseText(subject === undefined ? body : `${subject}\n${body}`);
}

/** The message as the model sees it: cleaned, screened ("[removed]") and cut to length. */
function inboundMessage(event: StoredEvent): Message {
  const { subject, body } = messageText(event.payload);
  const shown = subject === undefined ? {} : { subject: modelView(subject).text };
  return {
    role: canonicalRole(event.actorRole ?? UNKNOWN_ROLE),
    name: event.actorName ?? UNKNOWN_ROLE,
    channel: event.channel,
    ...shown,
    body: modelView(body).text,
  };
}

function asOpenCase(row: CaseRow): OpenCase {
  return { id: row.id, urgency: row.urgency, summary: row.title };
}

/**
 * The case's messages by when we stored them, ours included, most recent last. Ties (a batch
 * and the replies to it share a clock reading) keep theirs first, then ours in queue order.
 */
function caseHistory(db: Queryable, caseId: string): Message[] {
  const timeline = [...inboundOn(db, caseId), ...sentOn(db, caseId)];
  timeline.sort((a, b) => a.at - b.at); // stable: the order within each list is kept
  return timeline.slice(-MAX_EARLIER_MESSAGES).map((entry) => entry.message);
}

function inboundOn(db: Queryable, caseId: string): Timed[] {
  const rows = db
    .select()
    .from(events)
    .where(and(eq(events.caseId, caseId), eq(events.type, MESSAGE_RECEIVED)))
    .orderBy(asc(events.cursor))
    .all();
  return rows.map((row) => ({ at: Date.parse(row.receivedAt), message: inboundMessage(row) }));
}

function sentOn(db: Queryable, caseId: string): Timed[] {
  const rows = db
    .select({ request: outbox.request, createdAt: outbox.createdAt })
    .from(outbox)
    .where(and(eq(outbox.caseId, caseId), eq(outbox.kind, "send_message")))
    .orderBy(asc(outbox.createdAt), sql`rowid`)
    .all();
  return rows.flatMap((row) => {
    const sent = sentRequestSchema.safeParse(row.request);
    if (!sent.success) return [];
    const message = { role: OUR_ROLE, name: OUR_NAME, channel: "email", ...sent.data.body };
    return [{ at: Date.parse(row.createdAt), message }];
  });
}
