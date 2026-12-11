import { describe, expect, it } from "vitest";
import {
  LANDLORD,
  REACTION_DELAY_MS,
  simApp,
  TENANT,
  tenantMessage,
  VALID_CASE,
} from "../testing/sim-app";
import type { components } from "../world/openapi.gen";

type Schemas = components["schemas"];
type SimState = { cases: unknown[]; mutations: { operation: string; status: number }[] };

describe("POST /cases", () => {
  it("rejects an invalid body with 400, details and a hint", async () => {
    const sim = simApp();

    const response = await sim.call("POST", "/cases", { title: "", urgency: "whenever" });

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_failed");
    expect(response.body.details?.map((detail) => detail.path)).toEqual(["title", "urgency"]);
    expect(response.body.hint).toEqual(expect.any(String));
  });

  it("creates an open case and has the landlord acknowledge it after the reaction delay", async () => {
    const sim = simApp({ timeline: [{ ...tenantMessage(60_000), actor: LANDLORD }] });

    const response = await sim.call<Schemas["Case"]>("POST", "/cases", VALID_CASE);
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ ...VALID_CASE, status: "open", description: null });
    expect((await sim.events()).events).toHaveLength(0);

    sim.advance(REACTION_DELAY_MS);

    const [ack] = (await sim.events()).events;
    expect(ack?.actor).toEqual(LANDLORD);
    expect(ack?.payload.case_id).toBe(response.body.id);
  });
});

describe("PATCH /cases/{id}", () => {
  it("rejects an empty body with 400", async () => {
    const sim = simApp();
    const simCase = await sim.createCase();

    const response = await sim.call("PATCH", `/cases/${simCase.id}`, {});

    expect(response.status).toBe(400);
  });

  it("answers 404 for an unknown case", async () => {
    const sim = simApp();

    const response = await sim.call("PATCH", "/cases/nope", { status: "closed" });

    expect(response.status).toBe(404);
  });

  it("updates the case and publishes a case.updated event on the system channel", async () => {
    const sim = simApp();
    const simCase = await sim.createCase();

    const response = await sim.call<Schemas["Case"]>("PATCH", `/cases/${simCase.id}`, {
      urgency: "high",
    });
    sim.advance(REACTION_DELAY_MS);

    expect(response.body.urgency).toBe("high");
    const updated = (await sim.events()).events.find((event) => event.type === "case.updated");
    expect(updated).toMatchObject({
      channel: "system",
      actor: null,
      payload: { case_id: simCase.id, changes: { urgency: "high" } },
    });
  });
});

describe("POST /actors/{id}/messages", () => {
  it("accepts the message and the actor's scripted reply appears only after the delay", async () => {
    const sim = simApp({
      timeline: [tenantMessage(0)],
      actors: { [TENANT.id]: { replies: ["Mornings work best."] } },
    });
    const { next_cursor } = await sim.events();

    const response = await sim.call<Schemas["ActorMessageAccepted"]>(
      "POST",
      `/actors/${TENANT.id}/messages`,
      {
        subject: "Access",
        body: "When can we visit?",
      },
    );
    expect(response.status).toBe(202);
    expect(response.body.status).toBe("accepted");
    sim.advance(REACTION_DELAY_MS - 1);
    expect((await sim.events(next_cursor)).events).toHaveLength(0);

    sim.advance(1);

    const [reply] = (await sim.events(next_cursor)).events;
    expect(reply?.actor).toEqual(TENANT);
    expect(reply?.payload).toEqual({ subject: "Re: Access", body: "Mornings work best." });
  });

  it("falls back to a canned reply once the scripted replies run out", async () => {
    const sim = simApp({ timeline: [tenantMessage(0)] });
    const { next_cursor } = await sim.events();

    await sim.call("POST", `/actors/${TENANT.id}/messages`, { body: "Hello" });
    sim.advance(REACTION_DELAY_MS);

    const [reply] = (await sim.events(next_cursor)).events;
    expect(reply?.payload.body).toEqual(expect.stringContaining(TENANT.name));
  });

  it("sends nothing more once a silent actor's script runs out", async () => {
    const sim = simApp({
      timeline: [tenantMessage(0)],
      actors: { [TENANT.id]: { replies: ["Only this."], silent_after_script: true } },
    });
    const { next_cursor } = await sim.events();

    await sim.call("POST", `/actors/${TENANT.id}/messages`, { body: "First" });
    await sim.call("POST", `/actors/${TENANT.id}/messages`, { body: "Second" });
    sim.advance(REACTION_DELAY_MS * 10);

    const replies = (await sim.events(next_cursor)).events;
    expect(replies.map((event) => event.payload.body)).toEqual(["Only this."]);
  });

  it("answers 404 for an unknown actor", async () => {
    const sim = simApp();

    const response = await sim.call("POST", "/actors/ghost/messages", { body: "Hello?" });

    expect(response.status).toBe(404);
  });
});

describe("work orders", () => {
  it("creates a pending order and an accepting contractor sends accepted + a quote", async () => {
    const sim = simApp({ contractor_behaviour: { c_A: { response: "accept", quote_gbp: 85 } } });

    const workOrder = await sim.createWorkOrder("c_A");
    expect(workOrder.status).toBe("pending");
    sim.advance(REACTION_DELAY_MS);

    const fromContractor = (await sim.events()).events.filter((e) => e.actor?.id === "c_A");
    expect(fromContractor.map((event) => event.type)).toEqual([
      "work_order.accepted",
      "message.received",
    ]);
    expect(fromContractor[0]?.payload).toEqual({
      work_order_id: workOrder.id,
      case_id: workOrder.case_id,
      contractor_id: "c_A",
    });
    expect(fromContractor[1]?.payload.body).toContain("£85");
  });

  it("sends work_order.declined with a reason when the contractor declines", async () => {
    const sim = simApp({ contractor_behaviour: { c_A: { response: "decline" } } });

    await sim.createWorkOrder("c_A");
    sim.advance(REACTION_DELAY_MS);

    const fromContractor = (await sim.events()).events.filter((e) => e.actor?.id === "c_A");
    expect(fromContractor.map((event) => event.type)).toEqual(["work_order.declined"]);
    expect(fromContractor[0]?.payload.reason).toEqual(expect.any(String));
  });

  it("sends nothing when the contractor is silent", async () => {
    const sim = simApp({ contractor_behaviour: { c_A: { response: "silent" } } });

    await sim.createWorkOrder("c_A");
    sim.advance(60_000);

    const fromContractor = (await sim.events()).events.filter((e) => e.actor?.id === "c_A");
    expect(fromContractor).toEqual([]);
  });

  it("confirms the visit once a slot is written on an accepted order", async () => {
    const sim = simApp();
    const workOrder = await sim.createWorkOrder("c_A");
    sim.advance(REACTION_DELAY_MS);
    const { next_cursor } = await sim.events();

    const patched = await sim.call<Schemas["WorkOrder"]>("PATCH", `/work-orders/${workOrder.id}`, {
      slot: "Tuesday 8-9am",
    });
    sim.advance(REACTION_DELAY_MS);

    expect(patched.body).toMatchObject({ status: "accepted", slot: "Tuesday 8-9am" });
    const [confirmation] = (await sim.events(next_cursor)).events;
    expect(confirmation?.actor?.id).toBe("c_A");
    expect(confirmation?.payload.body).toContain("Tuesday 8-9am");
  });

  it("sends no confirmation for a slot on an order that is not accepted yet", async () => {
    const sim = simApp();
    const workOrder = await sim.createWorkOrder("c_A");

    await sim.call("PATCH", `/work-orders/${workOrder.id}`, { slot: "Tuesday 8-9am" });
    sim.advance(REACTION_DELAY_MS * 5);

    const messages = (await sim.events()).events.filter((e) => e.actor?.id === "c_A");
    expect(messages.map((event) => event.payload.subject)).not.toContain("Visit confirmed");
  });

  it("answers 404 for an unknown contractor or work order", async () => {
    const sim = simApp();
    const simCase = await sim.createCase();

    const order = await sim.call("POST", "/work-orders", {
      case_id: simCase.id,
      contractor_id: "x",
    });
    const patch = await sim.call("PATCH", "/work-orders/nope", { landlord_approved: true });

    expect(order.status).toBe(404);
    expect(patch.status).toBe(404);
  });
});

describe("GET /_sim/state", () => {
  it("logs every mutation request with its operation and status", async () => {
    const sim = simApp();
    await sim.createCase();
    await sim.call("POST", "/cases", {});

    const { body } = await sim.call<SimState>("GET", "/_sim/state");

    expect(body.cases).toHaveLength(1);
    expect(body.mutations.map((mutation) => [mutation.operation, mutation.status])).toEqual([
      ["create_case", 201],
      ["create_case", 400],
    ]);
  });
});
