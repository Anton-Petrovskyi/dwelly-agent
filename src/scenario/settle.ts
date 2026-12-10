// Decides when a scenario run is over, and feeds the scenario's test-only outbox seeds in as
// sim time reaches them. A run is over once it has been quiet for SETTLE_MS: every scripted
// event and seed released, nothing left unprocessed, nothing waiting in the outbox. A run that
// overruns the scenario by MAX_OVERRUN_SIM_MS stops anyway and counts as not settled.

import { inArray } from "drizzle-orm";
import { pendingEvents } from "../agent/event-store";
import type { Db } from "../db/client";
import { outbox as outboxTable } from "../db/schema";
import type { TimelineEntry } from "../sim/scenario-schema";
import type { SimWorld } from "../sim/world";
import type { Outbox } from "../world/outbox";
import type { OutboxIntent } from "../world/outbox-types";
import type { Clock } from "./clock";
import type { RunnerScenario, SeedIntent } from "./scenario-file";

const SETTLE_MS = 2_000;
const MAX_OVERRUN_SIM_MS = 120_000;
const BUSY_OUTBOX_STATUSES = ["pending", "in_flight"] as const;

/** Runs whenever the loop is about to wait; returning true stops the run there. */
export type PauseHook = (agent: { db: Db; outbox: Outbox }) => boolean;

export function settleWatch(scenario: RunnerScenario, world: SimWorld, clock: Clock) {
  const seeds = scenario.seed_outbox ?? [];
  const deadlineSimMs = lastScriptedMs(scenario.timeline, seeds) + MAX_OVERRUN_SIM_MS;
  let quietSince: number | undefined;
  let timedOut = false;

  const onPause: PauseHook = ({ db, outbox }) => {
    const simMs = world.simMs();
    offerDueSeeds(outbox, seeds, simMs);
    if (simMs > deadlineSimMs) {
      timedOut = true;
      return true;
    }
    if (!isQuiet(world, db, seeds, simMs)) {
      quietSince = undefined;
      return false;
    }
    quietSince ??= clock.now();
    return clock.now() - quietSince >= SETTLE_MS;
  };
  return { onPause, timedOut: () => timedOut };
}

/** Cheap in-memory checks first; the db is only read once the sim has nothing left to say. */
function isQuiet(world: SimWorld, db: Db, seeds: SeedIntent[], simMs: number): boolean {
  if (world.pendingEventCount() > 0) return false;
  if (seeds.some((seed) => seed.at_ms > simMs)) return false;
  return pendingEvents(db).length === 0 && !outboxBusy(db);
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
