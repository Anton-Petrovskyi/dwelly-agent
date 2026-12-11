// Our cases in SQLite: which are open, which one an actor is talking to us about, who
// reported each, and the messages we sent per stage (for the message budget). The world has no
// GET /cases, so this is the source of truth. Writers take the db or an open transaction, so a
// decision's changes commit together.

import { and, asc, count, desc, eq, gte, inArray, max } from "drizzle-orm";
import { TENANT_ROLE, UNKNOWN_NAME } from "../core/roles";
import { isFinished, isStage, type Stage } from "../core/stages";
import type { Queryable } from "../db/client";
import { caseMessages, cases, conversations, events } from "../db/schema";
import { isoAt } from "../lib/time";

export type CaseRow = typeof cases.$inferSelect;
type CaseChanges = Partial<
  Pick<CaseRow, "stage" | "title" | "urgency" | "status" | "job" | "needsAttention" | "hazards">
>;
type NewCase = Pick<CaseRow, "title" | "urgency" | "stage"> & {
  openedByEventId: string;
  hazards?: CaseRow["hazards"];
  /** The closed case this one is a recurrence of. */
  relatedCaseId?: string;
};
type Link = { actorId: string; actorRole: string; caseId: string };
type SentMessage = { key: string; caseId: string; actorId: string; stage: Stage } & {
  purpose: string;
  proactive: boolean;
  simMs: number;
  empathy?: boolean;
};
export type Person = { actorId: string; name: string; role: string };

/** A stored stage we don't know (an older or newer build wrote it) is treated as case_open. */
export function stageOf(row: CaseRow): Stage {
  return isStage(row.stage) ? row.stage : "case_open";
}

/** Cases still in play, oldest first: the candidates a message may be about. */
export function openCases(db: Queryable): CaseRow[] {
  const rows = db.select().from(cases).orderBy(asc(cases.createdAt), asc(cases.id)).all();
  return rows.filter((row) => !isFinished(stageOf(row)));
}

export function findCase(db: Queryable, id: string): CaseRow | undefined {
  return db.select().from(cases).where(eq(cases.id, id)).get();
}

/** The open case this actor most recently talked to us about, if any. */
export function currentCaseOf(db: Queryable, actorId: string): CaseRow | undefined {
  const linked = db
    .select({ caseId: conversations.caseId })
    .from(conversations)
    .where(eq(conversations.actorId, actorId))
    .orderBy(desc(conversations.createdAt))
    .all();
  const open = new Map(openCases(db).map((row) => [row.id, row]));
  return linked.map((link) => open.get(link.caseId ?? "")).find((row) => row !== undefined);
}

/** Our next id, `case-<n>`: short and readable in traces and scenario files. */
function nextCaseId(db: Queryable): string {
  const row = db.select({ total: count() }).from(cases).get();
  return `case-${(row?.total ?? 0) + 1}`;
}

/** Opens a case for the event, or returns the one it already opened (a re-run after a crash). */
export function openCase(db: Queryable, input: NewCase, nowMs: number): CaseRow {
  const existing = db
    .select()
    .from(cases)
    .where(eq(cases.openedByEventId, input.openedByEventId))
    .get();
  if (existing !== undefined) {
    return existing;
  }
  const at = isoAt(nowMs);
  const row = {
    ...input,
    id: nextCaseId(db),
    status: "open" as const,
    createdAt: at,
    updatedAt: at,
  };
  return db.insert(cases).values(row).returning().get();
}

export function updateCase(db: Queryable, id: string, changes: CaseChanges, nowMs: number): void {
  db.update(cases)
    .set({ ...changes, updatedAt: isoAt(nowMs) })
    .where(eq(cases.id, id))
    .run();
}

/** Records that this actor talks to us about this case; linking twice is a no-op. */
export function linkActor(db: Queryable, link: Link, nowMs: number): void {
  db.insert(conversations)
    .values({ id: `${link.actorId}:${link.caseId}`, ...link, createdAt: isoAt(nowMs) })
    .onConflictDoNothing()
    .run();
}

export function assignEventToCase(db: Queryable, eventId: string, caseId: string): void {
  db.update(events).set({ caseId }).where(eq(events.id, eventId)).run();
}

/** Whoever sent the event that opened the case. */
export function reporterOf(db: Queryable, row: CaseRow): Person | undefined {
  if (row.openedByEventId === null) {
    return undefined;
  }
  const opening = db.select().from(events).where(eq(events.id, row.openedByEventId)).get();
  if (opening?.actorId == null) {
    return undefined;
  }
  return {
    actorId: opening.actorId,
    name: opening.actorName ?? UNKNOWN_NAME,
    role: opening.actorRole ?? TENANT_ROLE,
  };
}

export function recordSentMessage(db: Queryable, sent: SentMessage, nowMs: number): void {
  const { key, ...rest } = sent;
  db.insert(caseMessages)
    .values({ id: key, ...rest, createdAt: isoAt(nowMs) })
    .onConflictDoNothing()
    .run();
}

/** Proactive messages this actor has had from us about this case in this stage. */
export function proactiveCount(db: Queryable, caseId: string, actorId: string, stage: Stage) {
  const row = db
    .select({ total: count() })
    .from(caseMessages)
    .where(and(inStage({ caseId, actorId, stage }), eq(caseMessages.proactive, true)))
    .get();
  return row?.total ?? 0;
}

/** One actor's messages on a case in one stage; `sinceSimMs` and `purposes` narrow them. */
type InStage = { caseId: string; actorId: string; stage: Stage };
type RecentSent = InStage & { sinceSimMs: number; purposes: readonly string[] };

/** How many messages with these purposes this actor got on the case, in this stage, lately. */
export function countSentSince(db: Queryable, recent: RecentSent): number {
  const row = db
    .select({ total: count() })
    .from(caseMessages)
    .where(
      and(
        inStage(recent),
        inArray(caseMessages.purpose, [...recent.purposes]),
        gte(caseMessages.simMs, recent.sinceSimMs),
      ),
    )
    .get();
  return row?.total ?? 0;
}

/** Did this actor already get a message opening with an empathy line in this stage? */
export function hadEmpathyLine(db: Queryable, about: InStage): boolean {
  const row = db
    .select({ id: caseMessages.id })
    .from(caseMessages)
    .where(and(inStage(about), eq(caseMessages.empathy, true)))
    .get();
  return row !== undefined;
}

function inStage({ caseId, actorId, stage }: InStage) {
  return and(
    eq(caseMessages.caseId, caseId),
    eq(caseMessages.actorId, actorId),
    eq(caseMessages.stage, stage),
  );
}

/**
 * Purposes of the messages we sent about this case (since `sinceIso`, if given): what we have
 * already asked or said.
 */
export function sentPurposes(db: Queryable, caseId: string, sinceIso?: string): string[] {
  const onCase = eq(caseMessages.caseId, caseId);
  const rows = db
    .select({ purpose: caseMessages.purpose })
    .from(caseMessages)
    .where(sinceIso === undefined ? onCase : and(onCase, gte(caseMessages.createdAt, sinceIso)))
    .all();
  return rows.map((row) => row.purpose);
}

/** When we last sent a message with this purpose on the case, if ever. */
export function lastSentAt(db: Queryable, caseId: string, purpose: string): string | undefined {
  const row = db
    .select({ at: max(caseMessages.createdAt) })
    .from(caseMessages)
    .where(and(eq(caseMessages.caseId, caseId), eq(caseMessages.purpose, purpose)))
    .get();
  return row?.at ?? undefined;
}
