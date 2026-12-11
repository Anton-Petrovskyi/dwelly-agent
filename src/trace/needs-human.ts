// Every case a person must look at, with why and for how long, for the trace page's "needs a
// human" panel and `bun run trace --surprises`. The reasons and the moment of flagging come from
// the case's traces (the flag itself is a boolean); "how long" is in sim time, measured up to
// the newest event we have stored, because the sim may run faster than the wall clock.

import { eq, inArray, max } from "drizzle-orm";
import type { Queryable } from "../db/client";
import { cases, events, traces } from "../db/schema";
import { MS_PER_SECOND } from "../lib/time";
import { attentionCodesIn } from "./attention-reasons";

export type NeedsHuman = {
  caseId: string;
  title: string;
  stage: string;
  /** Attention codes in the order they were traced, each once; empty if none was traced. */
  reasons: string[];
  /** Sim time of the first trace that gave a reason, if any. */
  flaggedSimMs: number | null;
  /** Sim time waited since then, up to the newest event we have stored. */
  waitedMs: number | null;
};

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

/** Flagged cases, the longest-waiting first (cases with no flag time last). */
export function needsHumanCases(db: Queryable): NeedsHuman[] {
  const flagged = db.select().from(cases).where(eq(cases.needsAttention, true)).all();
  if (flagged.length === 0) {
    return [];
  }
  const caseTraces = db
    .select()
    .from(traces)
    .where(
      inArray(
        traces.caseId,
        flagged.map((row) => row.id),
      ),
    )
    .orderBy(traces.id)
    .all();
  const nowSimMs = latestSimMs(db);
  const rows = flagged.map((row) => {
    const own = caseTraces.filter((trace) => trace.caseId === row.id);
    return { caseId: row.id, title: row.title, stage: row.stage, ...whyAndWhen(own, nowSimMs) };
  });
  return rows.sort(byLongestWait);
}

type Flag = Pick<NeedsHuman, "reasons" | "flaggedSimMs" | "waitedMs">;
type CaseTrace = { data: unknown; simMs: number | null };

/** The codes the case's traces gave, and the sim time of the first one that gave any. */
function whyAndWhen(caseTraces: CaseTrace[], now: number | null): Flag {
  const flagging = caseTraces.filter((trace) => attentionCodesIn(trace.data).length > 0);
  const reasons = [...new Set(flagging.flatMap((trace) => attentionCodesIn(trace.data)))];
  const flaggedSimMs = flagging.find((trace) => trace.simMs !== null)?.simMs ?? null;
  const waitedMs = flaggedSimMs === null || now === null ? null : Math.max(0, now - flaggedSimMs);
  return { reasons, flaggedSimMs, waitedMs };
}

function byLongestWait(a: NeedsHuman, b: NeedsHuman): number {
  return (b.waitedMs ?? -1) - (a.waitedMs ?? -1);
}

function latestSimMs(db: Queryable): number | null {
  return (
    db
      .select({ simMs: max(events.simMs) })
      .from(events)
      .get()?.simMs ?? null
  );
}

/** "3h 05m", "12m" or "40s" of sim time; "?" when unknown. */
export function simWait(ms: number | null): string {
  if (ms === null) {
    return "?";
  }
  const seconds = Math.floor(ms / MS_PER_SECOND);
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  if (minutes === 0) {
    return `${seconds}s`;
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const rest = String(minutes % MINUTES_PER_HOUR).padStart(2, "0");
  return hours === 0 ? `${minutes}m` : `${hours}h ${rest}m`;
}
