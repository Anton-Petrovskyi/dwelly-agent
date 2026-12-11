// Facts about a message's content that code checks itself rather than asking the model: whether
// it has any readable text at all, and whether we already asked this sender (with no case
// open) what is wrong. The policy uses both so that empty or garbled messages never open a case
// or start a conversation (no-content.ts).

import { and, eq, like } from "drizzle-orm";
import { z } from "zod";
import type { Queryable } from "../db/client";
import { outbox } from "../db/schema";
import type { StoredEvent } from "./event-store";
import { messageKey } from "./send-message";

const ASK_KEY_SUFFIX = `%:${messageKey("sender", "ask_whats_wrong")}`;
const sentToSchema = z.object({ actorId: z.string() });

export type ContentFacts = { blankMessage: boolean; askedWhatsWrong: boolean };

export function contentFactsFor(db: Queryable, event: StoredEvent): ContentFacts {
  return {
    blankMessage: isBlank(event.payload),
    askedWhatsWrong: event.actorId !== null && askedBefore(db, event.actorId),
  };
}

/** No subject or body with any text in it (an odd shape is not blank: the model reads it). */
function isBlank(payload: Record<string, unknown>): boolean {
  const { subject, body } = payload;
  const blank = (value: unknown) =>
    value === undefined || value === null || (typeof value === "string" && value.trim() === "");
  return blank(subject) && blank(body);
}

function askedBefore(db: Queryable, actorId: string): boolean {
  const rows = db
    .select({ request: outbox.request })
    .from(outbox)
    .where(and(eq(outbox.kind, "send_message"), like(outbox.idempotencyKey, ASK_KEY_SUFFIX)))
    .all();
  return rows.some((row) => sentToSchema.safeParse(row.request).data?.actorId === actorId);
}
