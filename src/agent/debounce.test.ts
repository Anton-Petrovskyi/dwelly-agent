import { describe, expect, it } from "vitest";
import { freshDb, worldEvent } from "../testing/fakes";
import { dueWork, FRAGMENT_HOLD, MAX_HOLD_SIM_MS, QUIET_WINDOW_SIM_MS } from "./debounce";
import { pendingEvents, scheduleWait, storeBatch } from "./event-store";

const NOW_MS = Date.parse("2026-12-10T09:00:00.000Z");
const TENANT = { id: "tenant_a", role: "tenant", name: "Ann" };
const OTHER = { id: "tenant_b", role: "tenant", name: "Bo" };

type Fragment = { cursor: number; simMs: number; body: string; actor?: object; type?: string };

function pendingAfter(...fragments: Fragment[]) {
  const db = freshDb();
  const events = fragments.map(({ cursor, simMs, body, actor = TENANT, type }) =>
    worldEvent(`evt_${cursor}`, cursor, {
      actor,
      sim_ms: simMs,
      payload: { body },
      ...(type === undefined ? {} : { type }),
    }),
  );
  storeBatch(db, { events, nextCursor: fragments.length }, NOW_MS);
  return { db, pending: () => pendingEvents(db) };
}

const at = (simNowMs: number) => ({ nowMs: NOW_MS, simNowMs, hold: FRAGMENT_HOLD });

describe("dueWork", () => {
  it("holds a sender's fragments until they have been quiet for the quiet window", () => {
    const { pending } = pendingAfter(
      { cursor: 1, simMs: 0, body: "hi" },
      { cursor: 2, simMs: 3_000, body: "my" },
      { cursor: 3, simMs: 6_000, body: "kitchen tap" },
    );

    expect(dueWork(pending(), at(6_000 + QUIET_WINDOW_SIM_MS - 1))).toEqual([]);
  });

  it("then gives them as one message: the first event's id, the last one's time, bodies joined", () => {
    const { pending } = pendingAfter(
      { cursor: 1, simMs: 0, body: "hi" },
      { cursor: 2, simMs: 3_000, body: "my" },
      { cursor: 3, simMs: 6_000, body: "kitchen tap" },
    );

    const [item, ...rest] = dueWork(pending(), at(6_000 + QUIET_WINDOW_SIM_MS));

    expect(rest).toEqual([]);
    expect(item?.release).toBe("quiet");
    expect(item?.members.map((event) => event.id)).toEqual(["evt_1", "evt_2", "evt_3"]);
    expect(item?.event).toMatchObject({
      id: "evt_1",
      simMs: 6_000,
      payload: { body: "hi\nmy\nkitchen tap" },
    });
  });

  it("lets a group go once its first fragment is MAX_HOLD_SIM_MS old, even mid-typing", () => {
    const fragments = [0, 15_000, 30_000, 45_000].map((simMs, index) => ({
      cursor: index + 1,
      simMs,
      body: `part ${index + 1}`,
    }));
    const { pending } = pendingAfter(...fragments);

    const [item] = dueWork(pending(), at(MAX_HOLD_SIM_MS));

    expect(item?.release).toBe("max_hold");
    expect(item?.members).toHaveLength(4);
  });

  it("lets a group go at once when any fragment names a hazard", () => {
    const { pending } = pendingAfter(
      { cursor: 1, simMs: 0, body: "hi" },
      { cursor: 2, simMs: 1_000, body: "I can smell gas" },
    );

    const [item] = dueWork(pending(), at(1_000));

    expect(item?.release).toBe("safety");
    expect(item?.event.payload.body).toBe("hi\nI can smell gas");
  });

  it("splits a sender's messages where they went quiet, and lets the older group go", () => {
    const { pending } = pendingAfter(
      { cursor: 1, simMs: 0, body: "Tap is dripping" },
      { cursor: 2, simMs: 30_000, body: "any news?" },
    );

    const items = dueWork(pending(), at(31_000));

    expect(items.map((item) => [item.event.id, item.release])).toEqual([["evt_1", "closed"]]);
  });

  it("keeps senders apart and passes other events straight through, in feed order", () => {
    const { pending } = pendingAfter(
      { cursor: 1, simMs: 0, body: "Tap is dripping" },
      { cursor: 2, simMs: 1_000, body: "", type: "work_order.accepted" },
      { cursor: 3, simMs: 2_000, body: "Boiler is off", actor: OTHER },
    );

    const items = dueWork(pending(), at(2_000 + QUIET_WINDOW_SIM_MS));

    expect(items.map((item) => item.event.id)).toEqual(["evt_1", "evt_2", "evt_3"]);
  });

  it("waits for the retry time of every fragment in the group", () => {
    const { db, pending } = pendingAfter(
      { cursor: 1, simMs: 0, body: "Tap is dripping" },
      { cursor: 2, simMs: 1_000, body: "in the kitchen" },
    );
    scheduleWait(db, "evt_2", NOW_MS + 60_000);

    expect(dueWork(pending(), at(1_000 + QUIET_WINDOW_SIM_MS))).toEqual([]);
  });
});
