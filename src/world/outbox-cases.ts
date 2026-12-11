// Where outbox rows meet our cases. An intent names our case id (a work-order patch, our order
// id); the world's id is looked up only when the row is sent, because it exists only once the case's create_case succeeded (FIFO
// sends that first). Hooks by kind record what a finished call means for the case: a created
// case stores its world id; a create that ended unknown or failed flags the case
// `needs_attention`, traced, and is never re-POSTed. Work-order hooks live in
// outbox-work-orders.ts.

import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Queryable } from "../db/client";
import { cases } from "../db/schema";
import { flagNeedsAttention, type GiveUpStatus, type HookContext } from "./outbox-hooks";
import type { Outcome } from "./outbox-outcome";
import { type OutboxRow, traceRow } from "./outbox-store";
import type { OutboxKind } from "./outbox-types";
import {
  settleWorkOrderGiveUp,
  storeWorldWorkOrderId,
  worldWorkOrderPatch,
} from "./outbox-work-orders";

export type WorldCall = { ok: true; request: unknown } | { ok: false; reason: string };

type OnSuccess = (context: HookContext) => void;
type OnGiveUp = (context: HookContext, status: GiveUpStatus) => void;
/** Puts the case's world id where the kind's request needs it. */
type Resolver = (request: StoredRequest, worldCaseId: string) => unknown;
type StoredRequest = { body?: object };

const createdCaseSchema = z.object({ id: z.string().min(1) });

const ON_SUCCESS: Partial<Record<OutboxKind, OnSuccess>> = {
  create_case: storeWorldCaseId,
  create_work_order: storeWorldWorkOrderId,
};
const ON_GIVE_UP: Partial<Record<OutboxKind, OnGiveUp>> = {
  create_case: flagCaseCreateFailed,
  create_work_order: settleWorkOrderGiveUp,
};
const RESOLVERS: Partial<Record<OutboxKind, Resolver>> = {
  patch_case: (request, worldCaseId) => ({ ...request, caseId: worldCaseId }),
  // Our order id stays in the outbox row; the world gets only its own fields.
  create_work_order: (request, worldCaseId) => ({
    body: { ...request.body, case_id: worldCaseId },
  }),
};

/** Kinds whose world id is not the case's: they look it up themselves. */
const ROW_RESOLVERS: Partial<Record<OutboxKind, (db: Queryable, row: OutboxRow) => WorldCall>> = {
  patch_work_order: worldWorkOrderPatch,
};

/** The request as the world needs it, with its world ids filled in where needed. */
export function worldCallFor(db: Queryable, row: OutboxRow): WorldCall {
  const ownResolver = ROW_RESOLVERS[row.kind];
  if (ownResolver !== undefined) {
    return ownResolver(db, row);
  }
  const resolve = RESOLVERS[row.kind];
  if (resolve === undefined) {
    return { ok: true, request: row.request };
  }
  const worldCaseId = row.caseId === null ? null : worldCaseIdOf(db, row.caseId);
  if (worldCaseId === null) {
    return { ok: false, reason: `case ${row.caseId ?? "?"} has no world id (create_case failed)` };
  }
  return { ok: true, request: resolve(row.request as StoredRequest, worldCaseId) };
}

/** Runs the kind's hook for a call that succeeded, or that ended unknown or failed. */
export function afterOutcome(context: HookContext, outcome: Outcome): void {
  const { kind } = context.row;
  if (outcome.status === "succeeded") {
    ON_SUCCESS[kind]?.(context);
  } else if (outcome.status === "unknown" || outcome.status === "failed") {
    ON_GIVE_UP[kind]?.(context, outcome.status);
  }
}

function worldCaseIdOf(db: Queryable, caseId: string): string | null {
  const row = db
    .select({ worldCaseId: cases.worldCaseId })
    .from(cases)
    .where(eq(cases.id, caseId))
    .get();
  return row?.worldCaseId ?? null;
}

function storeWorldCaseId(context: HookContext): void {
  const { tx, row, body, nowMs, simMs } = context;
  if (row.caseId === null) {
    return; // a case created outside any case of ours (a test seed)
  }
  const parsed = createdCaseSchema.safeParse(body);
  if (!parsed.success) {
    flagNeedsAttention(context, "CREATED_CASE_WITHOUT_ID");
    return;
  }
  tx.update(cases).set({ worldCaseId: parsed.data.id }).where(eq(cases.id, row.caseId)).run();
  const data = { worldCaseId: parsed.data.id };
  traceRow(tx, row, { step: "case.created_in_world", data, simMs }, nowMs);
}

/**
 * Never re-POSTed: the API offers no lookup by our key or reference, and no feed event is
 * documented to echo a create, so after an `unknown` only a person can tell if the case exists.
 */
function flagCaseCreateFailed(context: HookContext, status: GiveUpStatus): void {
  flagNeedsAttention(context, status === "unknown" ? "CREATE_CASE_UNKNOWN" : "CREATE_CASE_FAILED");
}
