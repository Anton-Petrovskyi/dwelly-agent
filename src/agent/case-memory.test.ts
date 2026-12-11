import { describe, expect, it } from "vitest";
import { cases } from "../db/schema";
import { buildMessagePrompt } from "../llm/prompts/message";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import { message, messageAgent, scripted, understood } from "../testing/message-agent";
import { recentTraces } from "../trace/store";
import { RECENT_CLOSED_SIM_MS } from "./case-memory";
import { insertOrder, updateOrder } from "./work-order-store";

const PRIYA = { id: "tenant-1", role: "tenant", name: "Priya Shah" };
const DAY_MS = 24 * 3_600_000;
const AGAIN = "It's leaking again under the sink";

/** Priya's leak (case-1) with FlowFix's accepted order: closed, or still open at `scheduled`. */
async function priyasLeak(stage: "closed" | "scheduled", againAs = LEAK_UNDERSTANDING) {
  const recurrence = understood({ ...againAs, recurrence_of_case_id: "case-1" });
  const { understand, inputs } = scripted({ [AGAIN]: recurrence });
  const agent = messageAgent(understand);
  await agent.deliver(message(1, PRIYA, { body: "Water under the sink" }));
  insertOrder(agent.db, { id: "case-1/wo-1", caseId: "case-1", contractorId: "c_A" }, 0);
  updateOrder(agent.db, "case-1/wo-1", { status: "accepted", slot: "Thursday 9-11am" }, 0);
  agent.db.update(cases).set({ stage }).run();
  return { ...agent, inputs };
}

describe("what the understander remembers beyond the open conversation", () => {
  it("passes our facts on the sender's open case: stage, contractor, agreed time", async () => {
    const { deliver, inputs } = await priyasLeak("scheduled");

    await deliver({ ...message(2, PRIYA, { body: "What time is it again?" }), sim_ms: DAY_MS });

    expect(inputs[1]?.caseFacts).toMatchObject({
      id: "case-1",
      stage: "scheduled",
      contractor: "c_A",
      agreedSlot: "Thursday 9-11am",
    });
    const asked = inputs[1];
    expect(asked && buildMessagePrompt(asked)).toContain("agreed visit time: Thursday 9-11am");
  });

  it("lists the sender's recently closed cases, with who did the work", async () => {
    const { deliver, inputs } = await priyasLeak("closed");

    await deliver({ ...message(2, PRIYA, { body: AGAIN }), sim_ms: 10 * DAY_MS });

    expect(inputs[1]?.closedCases).toEqual([
      { id: "case-1", title: expect.any(String), closedDaysAgo: 9, contractor: "c_A" },
    ]);
    expect(inputs[1]?.caseFacts).toBeUndefined();
  });

  it("forgets cases closed more than 90 sim-days ago", async () => {
    const { deliver, inputs } = await priyasLeak("closed");

    await deliver({ ...message(2, PRIYA, { body: AGAIN }), sim_ms: RECENT_CLOSED_SIM_MS + 2_000 });

    expect(inputs[1]?.closedCases).toEqual([]);
  });

  it("opens a new case linked to the closed one when the problem came back", async () => {
    const { db, deliver } = await priyasLeak("closed");

    await deliver({ ...message(2, PRIYA, { body: AGAIN }), sim_ms: 10 * DAY_MS });

    const opened = db
      .select()
      .from(cases)
      .all()
      .find((row) => row.id === "case-2");
    expect(opened).toMatchObject({ relatedCaseId: "case-1" });
    const route = recentTraces(db, 50).find(
      (trace) => trace.step === "route.decided" && trace.eventId === "evt_2",
    );
    expect(route?.data).toMatchObject({
      reasons: ["ROUTE_NEW_REPORT", "RECURRENCE_OF_CLOSED_CASE"],
    });
  });
});
