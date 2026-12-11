import { describe, expect, it } from "vitest";
import { cases } from "../db/schema";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import { outboxRows } from "../testing/fakes";
import { message, messageAgent, scripted, understood } from "../testing/message-agent";
import { tracesFor } from "../trace/store";

const TENANT = { id: "tenant_hannah", role: "tenant", name: "Hannah Whitlow" };
const LANDLORD = { id: "landlord_1", role: "landlord", name: "Ms Whitlow" };

const DISHWASHER: Understanding = {
  ...LEAK_UNDERSTANDING,
  issue_summary: "The tenant would like a dishwasher installed in the kitchen.",
  is_maintenance_report: false,
  is_property_fault: false,
  urgency: "low",
  recommended_path: "improvement_request",
  trade: null,
};
const NOTE: Understanding = {
  ...LEAK_UNDERSTANDING,
  is_maintenance_report: false,
  requires_response: false,
  message_kind: "case_follow_up",
};

const ASK = "Could you install a dishwasher?";
const HELLO = "Hello, I'm the landlord for Flat 2.";
const ANSWER = "Happy to look at a dishwasher, let's talk.";

function improvementAgent() {
  return messageAgent(
    scripted({
      [ASK]: understood(DISHWASHER),
      [HELLO]: understood(NOTE),
      [ANSWER]: understood(NOTE),
    }).understand,
  );
}

function sentTo(rows: ReturnType<typeof outboxRows>): string[] {
  return rows.map((row) => `${row.kind}:${(row.request as { actorId?: string }).actorId}`);
}

function policyReasons(db: ReturnType<typeof improvementAgent>["db"], eventId: string) {
  const policy = tracesFor(db, eventId).find((trace) => trace.step === "policy.decided");
  const data = policy?.data as { reasons: string[] } | undefined;
  return data?.reasons ?? [];
}

describe("improvement requests", () => {
  it("with a landlord known: no world case, no work order; the landlord gets one message, the tenant is told", async () => {
    const { db, deliver } = improvementAgent();
    await deliver(message(1, LANDLORD, { body: HELLO }));

    await deliver(message(2, TENANT, { body: ASK }));

    expect(sentTo(outboxRows(db))).toEqual([
      "send_message:tenant_hannah",
      "send_message:landlord_1",
    ]);
    expect(db.select().from(cases).all()).toMatchObject([
      { id: "case-1", stage: "improvement_request", worldCaseId: null, needsAttention: false },
    ]);
    expect(policyReasons(db, "evt_2")).toEqual(["IMPROVEMENT_PASSED_TO_LANDLORD"]);
  });

  it("with no landlord known: the tenant hears a person will pass it on, and the case is flagged NO_LANDLORD_KNOWN", async () => {
    const { db, deliver } = improvementAgent();

    await deliver(message(1, TENANT, { body: ASK }));

    const rows = outboxRows(db);
    expect(sentTo(rows)).toEqual(["send_message:tenant_hannah"]);
    const body = JSON.stringify(rows[0]?.request);
    expect(body).toContain("a member of our team will pass it on to them");
    expect(body).not.toContain("we've passed your request on");
    expect(db.select().from(cases).all()).toMatchObject([{ needsAttention: true }]);
    expect(policyReasons(db, "evt_1")).toContain("NO_LANDLORD_KNOWN");
  });

  it("routes the landlord's answer to the improvement case and hands it to a person", async () => {
    const { db, deliver } = improvementAgent();
    await deliver(message(1, LANDLORD, { body: HELLO }));
    await deliver(message(2, TENANT, { body: ASK }));

    await deliver(message(3, LANDLORD, { body: ANSWER }));

    expect(db.select().from(cases).all()).toMatchObject([
      { stage: "improvement_request", needsAttention: true },
    ]);
    expect(policyReasons(db, "evt_3")).toContain("IMPROVEMENT_LANDLORD_REPLIED");
    expect(outboxRows(db).map((row) => row.kind)).not.toContain("create_work_order");
  });
});
