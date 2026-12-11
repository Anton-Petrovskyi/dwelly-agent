import { describe, expect, it } from "vitest";
import { events } from "../db/schema";
import { fakeClock, freshDb, worldEvent } from "../testing/fakes";
import { pendingEvents, storeBatch } from "./event-store";

const clock = fakeClock();

describe("pendingEvents", () => {
  it('reads an event stored with role "provider" (before the fix) as from a contractor', () => {
    const db = freshDb();
    const actor = { id: "c_B", role: "contractor", name: "Thames & Vale Plumbing" };
    storeBatch(db, { events: [worldEvent("evt_1", 1, { actor })], nextCursor: 1 }, clock.now());
    db.update(events).set({ actorRole: "provider" }).run();

    const [event] = pendingEvents(db);

    expect(event?.actorRole).toBe("contractor");
  });

  it("stores the normalised role, so a new event never reaches the db as provider", () => {
    const db = freshDb();
    const actor = { id: "c_B", role: "provider", name: "Thames & Vale Plumbing" };

    storeBatch(db, { events: [worldEvent("evt_1", 1, { actor })], nextCursor: 1 }, clock.now());

    const stored = db.select({ role: events.actorRole }).from(events).get();
    expect(stored?.role).toBe("contractor");
  });
});
