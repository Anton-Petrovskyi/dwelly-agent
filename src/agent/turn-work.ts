// The work the agent starts itself each loop turn, not because an event arrived: fire the waits
// that fell due by the world's sim time, raise an order for each case waiting for one, then
// tell each reporter whose case a person must now look at.
// Timers go first, so a contractor let go for silence is replaced in the same turn. Both
// composition roots build it from the same services as the handlers.

import type { Db } from "../db/client";
import type { Outbox } from "../world/outbox";
import { tellReportersOfHumanReview } from "./human-review";
import { raisePendingOrders } from "./raise-orders";
import { currentSimMs } from "./sim-clock";
import { checkTimers } from "./timers";
import type { StageServices, TurnContext } from "./turn-context";

export type TurnWork = (deps: {
  db: Db;
  outbox: Pick<Outbox, "enqueue">;
  now: () => number;
}) => Promise<void>;

export function agentTurnWork(services: StageServices): TurnWork {
  return ({ db, outbox, now }) =>
    runTurnWork({ db, outbox, now, services, simMs: currentSimMs(db, now()) });
}

/** One turn's work at the sim time given; an empty or stale directory is re-read first. */
export async function runTurnWork(turn: TurnContext): Promise<void> {
  await turn.services.directory.refresh();
  await checkTimers(turn);
  await raisePendingOrders(turn);
  tellReportersOfHumanReview(turn);
}
