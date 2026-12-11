// A case's stage moves, read back out of its traces: every stage step (`policy.decided`,
// `work_order.decided`, `timer.fired`, `contractor.chosen`) records the `stagePath` it took.
// The conversation's stage rows and progress line and the cases list's popover all read them.

import { field } from "../format";
import type { TraceRow } from "../store";
import { type ConversationContext, placeAtTrace } from "./conversation-context";
import type { StatusRow } from "./conversation-types";

type StageTrace = Pick<TraceRow, "data">;
type StageMove<T> = { trace: T; from: string; path: string[] };

const FIRST_STAGE = "new";
const CLOSED = "closed";

/** Each move, from the stage before it, in the order of `traces` (oldest first). */
function stageMoves<T extends StageTrace>(traces: T[]): StageMove<T>[] {
  const moves: StageMove<T>[] = [];
  let from = FIRST_STAGE;
  for (const trace of traces) {
    const path = pathOf(trace.data, from);
    if (path.length > 0) {
      moves.push({ trace, from, path });
      from = path.at(-1) ?? from;
    }
  }
  return moves;
}

/** Every stage the case moved into, in order. */
export function stagesPassed(traces: StageTrace[]): string[] {
  return stageMoves(traces).flatMap((move) => move.path);
}

/** "Stage: awaiting_quote → awaiting_landlord", or "Case closed" on the last move. */
export function stageRows(ctx: ConversationContext, traces: TraceRow[]): StatusRow[] {
  return stageMoves(traces).map(({ trace, from, path }) => {
    const route = [from, ...path].join(" → ");
    const text = path.at(-1) === CLOSED ? `Case closed (${route})` : `Stage: ${route}`;
    return {
      kind: "status",
      ...placeAtTrace(ctx, trace),
      text,
      codes: reasonsOf(trace),
      flag: false,
    };
  });
}

/** The trace's reason codes, or its step name when it gave none. */
export function reasonsOf(trace: TraceRow): string[] {
  const reasons = field(trace.data, "reasons");
  const codes = Array.isArray(reasons) ? reasons.filter((code) => typeof code === "string") : [];
  return codes.length > 0 ? codes : [trace.step];
}

/** The traced `stagePath`; an older trace with only `nextStage` counts as one step. */
function pathOf(data: unknown, from: string): string[] {
  const path = field(data, "stagePath");
  if (Array.isArray(path)) {
    return path.filter((stage) => typeof stage === "string");
  }
  const next = field(data, "nextStage");
  return typeof next === "string" && next !== from ? [next] : [];
}
