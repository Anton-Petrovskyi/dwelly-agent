import { describe, expect, it } from "vitest";
import type { Contractor } from "../core/contractor-choice";
import { fakeClock, freshDb, worldEvent } from "../testing/fakes";
import { pendingEvents, storeBatch } from "./event-store";
import { withDirectoryRole } from "./sender";

const clock = fakeClock();

const DIRECTORY: Contractor[] = [
  {
    id: "c_B",
    name: "Thames & Vale Plumbing",
    trade: "plumber",
    rating: 4.6,
    availability: "next_day",
  },
];

/** One stored message from `actor`, read back the way the loop reads it. */
function storedFrom(actor: { id: string; role: string; name: string }) {
  const db = freshDb();
  storeBatch(db, { events: [worldEvent("evt_1", 1, { actor })], nextCursor: 1 }, clock.now());
  const [event] = pendingEvents(db);
  if (event === undefined) throw new Error("event not stored");
  return event;
}

function traceSpy() {
  const steps: { step: string; data: unknown }[] = [];
  return { steps, trace: (step: string, data: unknown) => steps.push({ step, data }) };
}

describe("withDirectoryRole", () => {
  it("reads a sender the contractor directory lists as a contractor, whatever their label", () => {
    const event = storedFrom({ id: "c_B", role: "supplier", name: "Thames & Vale Plumbing" });
    const spy = traceSpy();

    const read = withDirectoryRole(event, DIRECTORY, spy.trace);

    expect(read.actorRole).toBe("contractor");
    expect(spy.steps).toEqual([
      {
        step: "sender.role_from_directory",
        data: { actorId: "c_B", from: "supplier", to: "contractor" },
      },
    ]);
  });

  it("leaves a sender the directory does not list as they came, unknown included", () => {
    const event = storedFrom({ id: "x-1", role: "unknown", name: "Someone" });
    const spy = traceSpy();

    const read = withDirectoryRole(event, DIRECTORY, spy.trace);

    expect(read.actorRole).toBe("unknown");
    expect(spy.steps).toEqual([]);
  });
});
