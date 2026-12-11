// Decides when a scenario run is over, and feeds the scenario's test-only outbox seeds in as
// sim time reaches them. A run is over once it has been quiet for SETTLE_MS: every scripted
// event and seed released, nothing left unprocessed, nothing waiting in the outbox, no timer
// still pending. A quiet run whose last work flagged a case for a person (needs_attention) has
// settled: nothing is left for the agent to do. A busy run that overruns the scenario (or its
// latest timer) by MAX_OVERRUN_CLOCK_MS of clock time stops anyway and counts as not settled.
// While the only work left is a timer not yet due, each rest skips up to five sim-minutes
// ahead, so hours of waiting play out in about a hundred turns at any speed.

import { inArray } from "drizzle-orm";
import { pendingEvents } from "../agent/event-store";
import { pendingTimers } from "../agent/timer-store";
import type { Db } from "../db/client";
import { outbox as outboxTable, timers } from "../db/schema";
import type { TimelineEntry } from "../sim/scenario-schema";
import type { SimWorld } from "../sim/world";
import type { Outbox } from "../world/outbox";
import type { OutboxIntent } from "../world/outbox-types";
import type { Clock } from "./clock";
import type { RunningSim } from "./harness";
import type { SeedIntent } from "./scenario-file";

const SETTLE_MS = 2_000;
/** Every message waits a quiet window (src/agent/debounce.ts), so a long chain of replies needs room. */
const MAX_OVERRUN_CLOCK_MS = 300_000;
const BUSY_OUTBOX_STATUSES = ["pending", "in_flight"] as const;
const LIVE_TIMER_STATUSES = ["pending", "fired"] as const;
/** How far one rest may skip while only timers are left: a wait fires at most this late. */
const FAST_FORWARD_SIM_MS = 5 * 60_000;

type Agent = { db: Db; outbox: Outbox };
/** Runs whenever the loop is about to wait; returning true stops the run there. */
export type PauseHook = (agent: Agent) => boolean;
/** How long (clock ms) to rest when the loop asked for `ms`. */
export type RestHook = (agent: Agent, ms: number) => number;

export function settleWatch(sim: RunningSim, clock: Clock) {
  const { scenario, world } = sim;
  const seeds = scenario.seed_outbox ?? [];
  const overrunSimMs = MAX_OVERRUN_CLOCK_MS * sim.speed;
  const scriptedUntil = lastScriptedMs(scenario.timeline, seeds);
  let quietSince: number | undefined;
  let timedOut = false;

  const onPause: PauseHook = ({ db, outbox }) => {
    const simMs = world.simMs();
    offerDueSeeds(outbox, seeds, simMs);
    if (isQuiet(world, db, seeds, simMs)) {
      quietSince ??= clock.now();
      return clock.now() - quietSince >= SETTLE_MS;
    }
    quietSince = undefined;
    if (simMs > Math.max(scriptedUntil, latestTimerDue(db)) + overrunSimMs) {
      timedOut = true;
      return true;
    }
    return false;
  };
  const restFor: RestHook = ({ db }, ms) => {
    const onlyTimers = isIdle(world, db, seeds, world.simMs()) && pendingTimers(db).length > 0;
    return onlyTimers ? Math.max(ms, FAST_FORWARD_SIM_MS / sim.speed) : ms;
  };
  return { onPause, restFor, timedOut: () => timedOut };
}

/** Nothing left to do at all, timers included. */
function isQuiet(world: SimWorld, db: Db, seeds: SeedIntent[], simMs: number): boolean {
  return isIdle(world, db, seeds, simMs) && pendingTimers(db).length === 0;
}

/** Nothing to do right now; cheap in-memory checks first, the db only after them. */
function isIdle(world: SimWorld, db: Db, seeds: SeedIntent[], simMs: number): boolean {
  if (world.pendingEventCount() > 0) return false;
  if (seeds.some((seed) => seed.at_ms > simMs)) return false;
  return pendingEvents(db).length === 0 && !outboxBusy(db);
}

/** The sim time the last pending or fired timer is due; work it caused may still be running. */
function latestTimerDue(db: Db): number {
  const live = db
    .select({ dueSimMs: timers.dueSimMs })
    .from(timers)
    .where(inArray(timers.status, LIVE_TIMER_STATUSES))
    .all();
  return Math.max(0, ...live.map((timer) => timer.dueSimMs));
}

function outboxBusy(db: Db): boolean {
  const busy = db
    .select({ id: outboxTable.id })
    .from(outboxTable)
    .where(inArray(outboxTable.status, BUSY_OUTBOX_STATUSES))
    .get();
  return busy !== undefined;
}

/** Enqueue is idempotent by key, so offering a seed at every pause (and after a restart) is safe. */
function offerDueSeeds(outbox: Outbox, seeds: SeedIntent[], simMs: number): void {
  seeds.forEach((seed, index) => {
    if (seed.at_ms <= simMs) {
      outbox.enqueue(seedIntent(seed, index));
    }
  });
}

/** The idempotency key of the scenario's `index`-th seed. */
export function seedKey(index: number): string {
  return `seed:${index}`;
}

function seedIntent(seed: SeedIntent, index: number): OutboxIntent {
  const idempotencyKey = seedKey(index);
  if (seed.kind === "create_case") {
    return { kind: "create_case", idempotencyKey, request: { body: seed.body } };
  }
  return {
    kind: "send_message",
    idempotencyKey,
    request: { actorId: seed.actor_id, body: seed.body },
  };
}

function lastScriptedMs(timeline: TimelineEntry[], seeds: SeedIntent[]): number {
  const scripted = [...timeline, ...seeds];
  return Math.max(0, ...scripted.map((entry) => entry.at_ms));
}
