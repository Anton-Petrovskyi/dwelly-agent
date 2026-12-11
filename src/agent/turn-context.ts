// What the work the agent starts itself (firing timers, raising orders) gets each loop turn: the
// db, the clocks, the drafter and directory, and a way to queue intents under its own cause.
// Nothing here is caused by an event, so each step names its cause (a timer, a raise) and
// every idempotency key is derived from it.

import type { Db } from "../db/client";
import type { Drafter } from "../llm/draft-types";
import type { TraceSink } from "../trace/store";
import type { Outbox } from "../world/outbox";
import { type Cause, traceForCause } from "./cause";
import type { Directory } from "./directory";
import type { Enqueue } from "./send-message";
import type { StageContext } from "./stage-commit";

/** What the contractor stage needs from outside: a drafter and the contractor directory. */
export type StageServices = { draft: Drafter; directory: Directory };

export type TurnContext = {
  db: Db;
  now: () => number;
  /** The world's sim time at the start of this turn (src/agent/sim-clock.ts). */
  simMs: number;
  services: StageServices;
  outbox: Pick<Outbox, "enqueue">;
};

/** Intents caused by `cause`, keyed `<cause.key>:<localKey>` and traced at its sim time. */
function enqueueFor(turn: TurnContext, cause: Cause): Enqueue {
  return (localKey, intent) =>
    turn.outbox.enqueue({
      ...intent,
      idempotencyKey: `${cause.key}:${localKey}`,
      causeSimMs: cause.simMs,
    });
}

export function stageContextFor(turn: TurnContext, cause: Cause): StageContext {
  return { db: turn.db, enqueue: enqueueFor(turn, cause), now: turn.now };
}

/** Traces steps about one case for this cause, such as how each draft was written. */
export function traceSinkFor(turn: TurnContext, cause: Cause, caseId: string): TraceSink {
  const trace = traceForCause(turn.db, cause, caseId);
  return (step, data) => trace(step, data, turn.now());
}
