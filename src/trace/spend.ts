// What this database's run has spent on the model so far: the sum of the `costUsd` every
// `llm.*` trace carries (src/llm/pricing.ts). The trace page's header and `trace --surprises`
// show it, so cost is watched the way failures are, not discovered on the bill.

import { like, sql } from "drizzle-orm";
import type { Queryable } from "../db/client";
import { traces } from "../db/schema";

const LLM_STEPS = "llm.%";
const DOLLAR_DECIMALS = 4;

/** USD; unpriced calls (fixtures, unknown models) count as nothing. */
export function modelSpendUsd(db: Queryable): number {
  const row = db
    .select({ total: sql<number | null>`sum(json_extract(${traces.data}, '$.costUsd'))` })
    .from(traces)
    .where(like(traces.step, LLM_STEPS))
    .get();
  return row?.total ?? 0;
}

/** "$0.0123". */
export function formatUsd(amount: number): string {
  return `$${amount.toFixed(DOLLAR_DECIMALS)}`;
}
