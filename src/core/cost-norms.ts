// What a job of each trade usually costs, from the archive of past cases: the median, so one
// big job doesn't move it. A quote far above it (or a very large one for routine work) is
// flagged to the landlord with the comparison, so a £1,450 tap repair is never asked about as
// if it were ordinary. Code computes it; the model never judges a price. Pure: no IO.

import type { Urgency } from "../llm/understanding";

/** Trade → median past cost in GBP. */
export type CostNorms = ReadonlyMap<string, number>;

export type PastJob = { trade: string | null; costGbp: number | null };

/** "Far" above the norm: more than this many times it. */
const OUTLIER_MULTIPLE = 3;
/** A routine job quoted above this is flagged whatever the trade's norm. */
const ROUTINE_CEILING_GBP = 1_000;

export function costNormsFrom(jobs: readonly PastJob[]): CostNorms {
  const byTrade = new Map<string, number[]>();
  for (const { trade, costGbp } of jobs) {
    if (trade === null || costGbp === null || costGbp <= 0) continue;
    byTrade.set(trade, [...(byTrade.get(trade) ?? []), costGbp]);
  }
  return new Map([...byTrade].map(([trade, costs]) => [trade, median(costs)]));
}

type Quote = { costGbp: number; normGbp: number | undefined; urgency: Urgency | undefined };

/** More than three times the norm, or over £1,000 for anything but an emergency. */
export function isOutlierQuote({ costGbp, normGbp, urgency }: Quote): boolean {
  if (normGbp !== undefined && costGbp > OUTLIER_MULTIPLE * normGbp) {
    return true;
  }
  return urgency !== "emergency" && costGbp > ROUTINE_CEILING_GBP;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  if (sorted.length % 2 === 1) {
    return upper;
  }
  return ((sorted[middle - 1] ?? upper) + upper) / 2;
}
