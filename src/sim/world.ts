// The fake world, kept in memory and driven by an injected clock, so tests can jump through
// sim time without waiting. This class only wires its parts together: the event feed, the
// records the agent creates, the cast of actors and the fault gate. Events are released
// lazily: app.ts calls catchUp() per request. The sim's parts are classes because each one is
// in-memory state plus the rules that change it. ASSUMED behaviour is marked in each part.

import type { components } from "../world/openapi.gen";
import { Cast } from "./cast";
import { EventFeed } from "./event-feed";
import { FaultGate, type MutationRejection } from "./fault-gate";
import { Records } from "./records";
import type { Scenario } from "./scenario-schema";
import { createSimClock, type SimClock } from "./sim-clock";

type Schemas = components["schemas"];

const DEFAULT_REACTION_DELAY_MS = 2000;

export type MutationOperation =
  | "create_case"
  | "patch_case"
  | "create_work_order"
  | "patch_work_order"
  | "send_message";

type MutationLogEntry = {
  sim_ms: number;
  operation: MutationOperation;
  method: string;
  path: string;
  status: number;
  body: unknown;
};

type SimWorldOptions = {
  scenario: Scenario;
  now: () => number;
  /** Sim-ms per wall-ms. 10 makes ten sim-seconds pass every real second. */
  speed?: number;
  /** Seeds the cursor gaps, so a run is reproducible. */
  seed?: number;
};

export class SimWorld {
  readonly contractors: Schemas["Contractor"][];
  readonly records: Records;
  private readonly clock: SimClock;
  private readonly feed: EventFeed;
  private readonly gate: FaultGate;
  private readonly mutationLog: MutationLogEntry[] = [];

  constructor({ scenario, now, speed = 1, seed = 1 }: SimWorldOptions) {
    this.clock = createSimClock(now, speed);
    this.feed = new EventFeed(this.clock, seed);
    for (const entry of scenario.timeline) {
      this.feed.schedule(entry);
    }
    const cast = new Cast(scenario);
    this.contractors = cast.contractors;
    this.gate = new FaultGate(scenario.faults ?? {}, this.clock, now);
    this.records = new Records({
      scenario,
      clock: this.clock,
      feed: this.feed,
      cast,
      reactionDelayMs: scenario.reaction_delay_ms ?? DEFAULT_REACTION_DELAY_MS,
    });
  }

  simMs(): number {
    return this.clock.simMs();
  }

  /** Releases every scheduled event whose sim time has come. The app calls it before each request. */
  catchUp(): void {
    for (const entry of this.feed.releaseDue()) {
      this.records.applyReleased(entry);
    }
  }

  /** Scheduled events not yet released. */
  pendingEventCount(): number {
    return this.feed.pendingCount();
  }

  eventsAfter(after: number | undefined, limit: number): Schemas["EventsResponse"] {
    return this.feed.eventsAfter(after, limit);
  }

  admitMutation(): MutationRejection | undefined {
    return this.gate.admit();
  }

  recordMutation(entry: Omit<MutationLogEntry, "sim_ms">): void {
    this.mutationLog.push({ sim_ms: this.simMs(), ...entry });
  }

  /** Everything a scenario assertion may want to inspect (served at GET /_sim/state). */
  snapshot() {
    return {
      sim_ms: this.simMs(),
      pending_events: this.pendingEventCount(),
      cases: [...this.records.cases.values()],
      work_orders: [...this.records.workOrders.values()],
      sent_messages: this.records.sentMessages,
      mutations: this.mutationLog,
    };
  }
}
