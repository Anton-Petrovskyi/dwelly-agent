// What every per-kind outbox hook is given, and the one thing several of them do: flag our case
// for a person. Kept apart so the case hooks (outbox-cases.ts) and the work-order hooks
// (outbox-work-orders.ts) share it without importing each other.

import { eq } from "drizzle-orm";
import type { Queryable } from "../db/client";
import { cases } from "../db/schema";
import { type OutboxRow, traceRow } from "./outbox-store";

/**
 * What a hook needs: the transaction the row's result commits in, what came back, and when
 * (`simMs`: the sending turn's sim time, for the hook's traces).
 */
export type HookContext = {
  tx: Queryable;
  row: OutboxRow;
  body: unknown;
  nowMs: number;
  simMs: number | undefined;
};
/** The two ways a call can end without succeeding that a hook may act on. */
export type GiveUpStatus = "failed" | "unknown";

/** Why an outbox result needs a person; the trace UI puts each code into plain words. */
export type OutboxAttentionCode =
  | "CREATE_CASE_UNKNOWN"
  | "CREATE_CASE_FAILED"
  | "CREATED_CASE_WITHOUT_ID"
  | "WORK_ORDER_REFUSED"
  | "WORK_ORDER_WITHOUT_ID"
  | "WORK_ORDER_ROW_UNREADABLE";

export function flagNeedsAttention(
  { tx, row, nowMs, simMs }: HookContext,
  code: OutboxAttentionCode,
): void {
  if (row.caseId === null) {
    return;
  }
  tx.update(cases).set({ needsAttention: true }).where(eq(cases.id, row.caseId)).run();
  const data = { reasons: [code] };
  traceRow(tx, row, { step: "case.needs_attention", data, simMs }, nowMs);
}
