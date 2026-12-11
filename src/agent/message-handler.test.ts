import { describe, expect, it } from "vitest";
import { cases, conversations, events } from "../db/schema";
import { understandMessage } from "../llm/understand";
import { fakeModel, LEAK_UNDERSTANDING } from "../testing/fake-model";
import { outboxRows, worldEvent } from "../testing/fakes";
import {
  message,
  messageAgent,
  NOT_UNDERSTOOD,
  PROMPT,
  scripted,
  understood,
} from "../testing/message-agent";
import { recentTraces, tracesFor } from "../trace/store";
import { FRAGMENT_HOLD, QUIET_WINDOW_SIM_MS } from "./debounce";
import { insertOrder, setOrderStatus } from "./work-order-store";

const HANNAH = { id: "tenant_hannah", role: "tenant", name: "Hannah Whitlow" };
const JAMAL = { id: "tenant_jamal", role: "tenant", name: "Jamal Reid" };
const LANDLORD = { id: "landlord_1", role: "landlord", name: "Ms Whitlow" };
const FLOWFIX = { id: "c_flow", role: "contractor", name: "FlowFix Plumbing" };

const agent = messageAgent;

describe("message.received handler", () => {
  it("traces llm.understand with the input, prompt, output, model, latency and tokens", async () => {
    const { db, deliver } = agent(scripted({}).understand);

    await deliver(worldEvent("evt_1", 1));

    const step = recentTraces(db, 30).find((trace) => trace.step === "llm.understand");
    expect(step?.data).toMatchObject({
      input: { role: "tenant", name: "Priya Shah", subject: "Leak", body: "Water under the sink" },
      prompt: PROMPT,
      value: LEAK_UNDERSTANDING,
      latencyMs: 1200,
    });
  });

  it("keeps the event pending with backoff while the LLM fails, then holds it: one reply with safety lines, case flagged", async () => {
    const model = fakeModel(Array.from({ length: 10 }, () => new Error("Service unavailable")));
    const system = { text: "Triage rubric.", version: "triage-test", hash: "abc" };
    const { db, deliver, retry, clock } = agent((input) =>
      understandMessage(input, { model, system, trades: [], now: () => 0, sleep: async () => {} }),
    );

    await deliver(message(1, HANNAH, { body: "Something is wrong in the kitchen." }));
    expect(outboxRows(db)).toEqual([]);
    await retry(); // not due yet: the backoff holds it
    expect(model.doGenerateCalls).toHaveLength(2);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      clock.advance(60_000);
      await retry();
    }

    expect(model.doGenerateCalls).toHaveLength(6);
    const sent = outboxRows(db);
    expect(sent.map((row) => [row.kind, row.caseId])).toEqual([["send_message", "case-1"]]);
    const body = JSON.stringify(sent[0]?.request);
    expect(body).toContain("a person is looking at it now");
    expect(body).toContain("0800 111 999");
    expect(body).toContain("consumer unit");
    expect(db.select().from(cases).all()).toMatchObject([
      { id: "case-1", needsAttention: true, worldCaseId: null },
    ]);
    expect(recentTraces(db, 1)[0]?.data).toEqual({ outcome: "needs_attention" });
  });

  it("flags the sender's existing case instead of opening another when the LLM keeps failing", async () => {
    const { understand } = scripted({ "Any news?": NOT_UNDERSTOOD });
    const { db, deliver, retry, clock } = agent(understand);
    await deliver(message(1, HANNAH, { body: "Tiny leak under the sink." }));

    await deliver(message(2, HANNAH, { body: "Any news?" }));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      clock.advance(60_000);
      await retry();
    }

    expect(db.select().from(cases).all()).toMatchObject([{ id: "case-1", needsAttention: true }]);
    const keys = outboxRows(db).map((row) => row.idempotencyKey);
    expect(keys.filter((key) => key.startsWith("evt_2"))).toEqual([
      "evt_2:message:sender:holding_reply",
    ]);
  });

  it("opens case-1 for a new report: create_case then the reply, both naming our case", async () => {
    const { db, deliver } = agent(scripted({}).understand);

    await deliver(message(1, HANNAH, { body: "Tiny leak under the sink." }));

    expect(outboxRows(db).map((row) => [row.kind, row.caseId, row.idempotencyKey])).toEqual([
      ["create_case", "case-1", "evt_1:create_case"],
      ["send_message", "case-1", "evt_1:message:sender:case_opened"],
    ]);
    expect(db.select().from(cases).all()).toMatchObject([
      { id: "case-1", stage: "selecting_contractor", urgency: "medium", worldCaseId: null },
    ]);
    const steps = tracesFor(db, "case-1").map((trace) => trace.step);
    expect(steps).toEqual(
      expect.arrayContaining(["case.opened", "route.decided", "policy.decided"]),
    );
  });

  it("links a neighbour's report to the open case, raises it, and tells both tenants", async () => {
    const stain = { ...LEAK_UNDERSTANDING, urgency: "high" as const, related_case_id: "case-1" };
    const { understand, inputs } = scripted({ "A stain on my ceiling.": understood(stain) });
    const { db, deliver } = agent(understand);

    await deliver(message(1, HANNAH, { body: "Tiny leak under the sink." }));
    await deliver(message(2, JAMAL, { body: "A stain on my ceiling." }));

    expect(inputs[1]?.openCases).toEqual([
      { id: "case-1", urgency: "medium", summary: LEAK_UNDERSTANDING.issue_summary },
    ]);
    const later = outboxRows(db).slice(2);
    expect(later.map((row) => [row.kind, row.idempotencyKey])).toEqual([
      ["send_message", "evt_2:message:sender:linked_report"],
      ["patch_case", "evt_2:patch_case:urgency"],
      ["send_message", "evt_2:message:reporter:urgency_raised"],
    ]);
    expect(later[2]?.request).toMatchObject({ actorId: HANNAH.id });
    expect(db.select().from(cases).all()).toMatchObject([{ id: "case-1", urgency: "high" }]);
    expect(db.select().from(conversations).all()).toHaveLength(2);
  });

  it("gives the understander the conversation so far, our own replies included", async () => {
    const { understand, inputs } = scripted({});
    const { deliver } = agent(understand);

    await deliver(message(1, HANNAH, { body: "Tiny leak under the sink." }));
    await deliver(message(2, HANNAH, { body: "It's dripping faster now." }));

    expect(inputs[1]?.earlierMessages?.map((earlier) => earlier.role)).toEqual([
      "tenant",
      "manager",
    ]);
  });

  it("includes our messages no event caused (a timer's, a raise's) in the conversation, in time order", async () => {
    const { understand, inputs } = scripted({});
    const { deliver, outbox, clock } = agent(understand);
    await deliver(message(1, HANNAH, { body: "Tiny leak under the sink." }));
    clock.advance(1_000);
    const update = { subject: "Update", body: "FlowFix can't take it; we are asking another." };
    outbox.enqueue({
      kind: "send_message",
      idempotencyKey: "timer:contractor_silent:case-1/wo-1:2:message:reporter:contractor_delay",
      caseId: "case-1",
      request: { actorId: HANNAH.id, body: update },
    });
    clock.advance(1_000);

    await deliver(message(2, HANNAH, { body: "It's dripping faster now." }));

    const earlier = inputs[1]?.earlierMessages ?? [];
    expect(earlier.map((entry) => entry.role)).toEqual(["tenant", "manager", "manager"]);
    expect(earlier.at(-1)?.body).toBe(update.body);
  });

  it("understands a burst of chasers as one merged message, and repeats a status update at most every 30 sim-minutes", async () => {
    const chaser = { ...LEAK_UNDERSTANDING, is_maintenance_report: false, requires_response: true };
    const leak = { "Tiny leak under the sink.": understood(LEAK_UNDERSTANDING) };
    const { understand, inputs } = scripted(leak, understood(chaser));
    const { db, deliver, retry, clock } = agent(understand, FRAGMENT_HOLD);
    const thenQuiet = async (...events: ReturnType<typeof worldEvent>[]) => {
      await deliver(...events);
      clock.advance(QUIET_WINDOW_SIM_MS);
      await retry();
    };
    const chase = (cursor: number, simMs: number, body: string) => ({
      ...message(cursor, HANNAH, { body }),
      sim_ms: simMs,
    });

    await thenQuiet(chase(1, 0, "Tiny leak under the sink."));
    await thenQuiet(
      chase(2, 60_000, "?"),
      chase(3, 61_000, "HELLO??"),
      chase(4, 62_000, "Urgent!"),
    );
    await thenQuiet(chase(5, 10 * 60_000, "Any news?"));
    await thenQuiet(chase(6, 40 * 60_000, "Still waiting."));

    expect(inputs.map((input) => input.body)).toEqual([
      "Tiny leak under the sink.",
      "?\nHELLO??\nUrgent!",
      "Any news?",
      "Still waiting.",
    ]);
    const replies = outboxRows(db)
      .filter((row) => row.kind === "send_message")
      .map((row) => row.idempotencyKey);
    expect(replies).toEqual([
      "evt_1:message:sender:case_opened",
      "evt_2:message:sender:case_update",
      "evt_6:message:sender:case_update",
    ]);
    const policy = tracesFor(db, "evt_5").find((trace) => trace.step === "policy.decided");
    expect(policy?.data).toMatchObject({ reasons: ["COALESCED_FOLLOW_UPS"] });
    const merged = db.select({ id: events.id, groupId: events.groupId }).from(events).all();
    expect(merged.filter((row) => row.groupId === "evt_2").map((row) => row.id)).toEqual([
      "evt_2",
      "evt_3",
      "evt_4",
    ]);
  });

  it("routes the landlord's message by the case it names and sends nothing back", async () => {
    const landlordAck = {
      ...LEAK_UNDERSTANDING,
      is_maintenance_report: false,
      requires_response: false,
    };
    const { db, deliver } = agent(
      scripted({ "Thanks, keep me posted.": understood(landlordAck) }).understand,
    );
    await deliver(message(1, HANNAH, { body: "Tiny leak under the sink." }));
    db.update(cases).set({ worldCaseId: "world-9" }).run();

    await deliver(message(2, LANDLORD, { body: "Thanks, keep me posted.", case_id: "world-9" }));

    expect(outboxRows(db)).toHaveLength(2);
    const route = tracesFor(db, "evt_2").find((trace) => trace.step === "route.decided");
    expect(route?.data).toEqual({ caseId: "case-1", reasons: ["ROUTE_NAMED_CASE"] });
  });

  it("flags the case, traced NO_LANDLORD_KNOWN, when a quote needs a landlord nobody has heard from", async () => {
    const quote = {
      ...LEAK_UNDERSTANDING,
      is_maintenance_report: false,
      mentions: { cost_gbp: 150 },
    };
    const { db, deliver } = agent(scripted({ "Quote: £150.": understood(quote) }).understand);
    await deliver(message(1, HANNAH, { body: "Tiny leak under the sink." }));
    db.update(cases).set({ worldCaseId: "world-9", stage: "awaiting_quote" }).run();
    insertOrder(db, { id: "case-1/wo-1", caseId: "case-1", contractorId: FLOWFIX.id }, 0);
    setOrderStatus(db, "case-1/wo-1", "accepted", 0);

    await deliver(message(2, FLOWFIX, { body: "Quote: £150." }));

    expect(db.select().from(cases).all()).toMatchObject([{ id: "case-1", needsAttention: true }]);
    const policy = tracesFor(db, "evt_2").find((trace) => trace.step === "policy.decided");
    expect(policy?.data).toMatchObject({ reasons: expect.arrayContaining(["NO_LANDLORD_KNOWN"]) });
  });

  it("reads a payload whose body is not a string as the payload's JSON", async () => {
    const { understand, inputs } = scripted({});
    const { deliver } = agent(understand);

    await deliver(worldEvent("evt_1", 1, { payload: { text: "Boiler is off", urgent: true } }));

    expect(inputs[0]?.body).toBe('{"text":"Boiler is off","urgent":true}');
    expect(inputs[0]?.subject).toBeUndefined();
  });

  it("reads a message with no actor as from an unknown sender, and has nobody to reply to", async () => {
    const { understand, inputs } = scripted({});
    const { db, deliver } = agent(understand);

    await deliver(worldEvent("evt_1", 1, { actor: null }));

    expect(inputs[0]).toMatchObject({ role: "unknown", name: "unknown" });
    expect(outboxRows(db).map((row) => row.kind)).toEqual(["create_case"]);
  });
});
