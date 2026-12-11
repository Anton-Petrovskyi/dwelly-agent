import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { MISDIRECTED_REPLY } from "../core/not-for-us";
import { cases, events } from "../db/schema";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import { outboxRows } from "../testing/fakes";
import { message, messageAgent, scripted, understood } from "../testing/message-agent";
import { recentTraces } from "../trace/store";

const PRIYA = { id: "tenant-1", role: "tenant", name: "Priya Shah" };
const HOUR_MS = 3_600_000;

function chatter(kind: Understanding["message_kind"]): Understanding {
  return {
    ...LEAK_UNDERSTANDING,
    issue_summary: "A personal note, not about the home.",
    is_maintenance_report: false,
    is_property_fault: false,
    trade: null,
    message_kind: kind,
  };
}

function setup() {
  const { understand } = scripted({
    "buy milk pls ❤️": understood(chatter("misdirected")),
    "Cheap loans, click now": understood(chatter("spam")),
  });
  return messageAgent(understand);
}

const bodies = (db: ReturnType<typeof setup>["db"]) =>
  outboxRows(db).map((row) => JSON.stringify(row.request));

describe("a message not meant for us", () => {
  it("leaves the sender's open case untouched and sends one polite fixed reply", async () => {
    const { db, deliver } = setup();
    await deliver(message(1, PRIYA, { body: "Water under the sink" }));
    const before = db.select().from(cases).get();
    const sentBefore = outboxRows(db).length;

    await deliver(message(2, PRIYA, { body: "buy milk pls ❤️" }));

    expect(db.select().from(cases).all()).toEqual([before]);
    const stored = db.select().from(events).where(eq(events.id, "evt_2")).get();
    expect(stored).toMatchObject({ caseId: null, outcome: "handled" });
    const replies = outboxRows(db).slice(sentBefore);
    expect(replies).toMatchObject([{ kind: "send_message", caseId: null }]);
    expect(JSON.stringify(replies[0]?.request)).toContain(MISDIRECTED_REPLY);
    const decided = recentTraces(db, 50).filter((trace) => trace.eventId === "evt_2");
    const policy = decided.find((trace) => trace.step === "policy.decided");
    expect(policy?.data).toMatchObject({ caseId: null, reasons: ["MISDIRECTED_MESSAGE"] });
  });

  it("replies at most once per sender per 24 sim-hours", async () => {
    const { db, deliver } = setup();

    await deliver(message(1, PRIYA, { body: "buy milk pls ❤️" }));
    await deliver({ ...message(2, PRIYA, { body: "buy milk pls ❤️" }), sim_ms: HOUR_MS });
    await deliver({ ...message(3, PRIYA, { body: "buy milk pls ❤️" }), sim_ms: 25 * HOUR_MS });

    expect(bodies(db).filter((body) => body.includes(MISDIRECTED_REPLY))).toHaveLength(2);
    expect(db.select().from(cases).all()).toEqual([]);
  });

  it("never answers spam and opens no case", async () => {
    const { db, deliver } = setup();

    await deliver(message(1, PRIYA, { body: "Cheap loans, click now" }));

    expect(outboxRows(db)).toEqual([]);
    expect(db.select().from(cases).all()).toEqual([]);
  });
});
