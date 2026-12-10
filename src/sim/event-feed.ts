// The world's event feed: entries wait in a schedule ordered by sim time and are released
// (given an id and a cursor) once their time comes. Cursors grow by a seeded random gap of
// 1 to MAX_CURSOR_GAP, like the real feed's gaps, so a run is reproducible yet an agent that
// computes cursors instead of storing `next_cursor` fails.

import type { components } from "../world/openapi.gen";
import type { TimelineEntry } from "./scenario-schema";
import type { SimClock } from "./sim-clock";

type Schemas = components["schemas"];

// ASSUMED: gaps between cursors are 1 to 3. The spec only says cursors are strictly increasing
// and not contiguous; the real gap size is unknown.
const MAX_CURSOR_GAP = 3;

export class EventFeed {
  private readonly scheduled: TimelineEntry[] = [];
  private readonly released: Schemas["Event"][] = [];
  private readonly clock: SimClock;
  private readonly random: () => number;
  private lastCursor = 0;

  /** `seed` fixes the cursor gaps, so a run is reproducible. */
  constructor(clock: SimClock, seed: number) {
    this.clock = clock;
    this.random = seededRandom(seed);
  }

  /** Inserts after every entry due at the same time, so same-time events keep their order. */
  schedule(entry: TimelineEntry): void {
    const index = this.scheduled.findIndex((other) => other.at_ms > entry.at_ms);
    const position = index === -1 ? this.scheduled.length : index;
    this.scheduled.splice(position, 0, entry);
  }

  /** Releases every entry whose sim time has come and returns them, oldest first. */
  releaseDue(): TimelineEntry[] {
    const simMs = this.clock.simMs();
    const due: TimelineEntry[] = [];
    let next = this.scheduled[0];
    while (next !== undefined && next.at_ms <= simMs) {
      this.scheduled.shift();
      this.release(next);
      due.push(next);
      next = this.scheduled[0];
    }
    return due;
  }

  /** Events with cursor > after, oldest first. `next_cursor` echoes `after` when nothing is new. */
  eventsAfter(after: number | undefined, limit: number): Schemas["EventsResponse"] {
    const newer = this.released.filter((event) => after === undefined || event.cursor > after);
    const events = newer.slice(0, limit);
    const last = events.at(-1);
    // ASSUMED: with no `after` and no events yet, next_cursor is 0.
    const nextCursor = last?.cursor ?? after ?? 0;
    return { events, next_cursor: nextCursor };
  }

  pendingCount(): number {
    return this.scheduled.length;
  }

  private release(entry: TimelineEntry): void {
    this.lastCursor += 1 + Math.floor(this.random() * MAX_CURSOR_GAP);
    this.released.push({
      id: `evt_${this.lastCursor}`,
      cursor: this.lastCursor,
      type: entry.type,
      channel: entry.channel,
      actor: entry.actor,
      sim_ms: entry.at_ms,
      occurred_at: this.clock.timestampAt(entry.at_ms),
      payload: entry.payload,
    });
  }
}

/** A small linear congruential generator: deterministic numbers in [0, 1) from a seed. */
function seededRandom(seed: number): () => number {
  const modulus = 2 ** 32;
  let state = seed % modulus;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % modulus;
    return state / modulus;
  };
}
