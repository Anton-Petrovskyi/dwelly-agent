import { describe, expect, it } from "vitest";
import { simApp, tenantMessage } from "../testing/sim-app";
import type { components } from "../world/openapi.gen";

type Schemas = components["schemas"];

describe("GET /events", () => {
  it("gives strictly increasing cursors with gaps of 1 to 3 between them", async () => {
    const sim = simApp({ timeline: Array.from({ length: 20 }, () => tenantMessage(0)) });
    const cursors = (await sim.events()).events.map((event) => event.cursor);
    const gaps = cursors.slice(1).map((cursor, index) => cursor - (cursors[index] ?? 0));

    expect(cursors).toHaveLength(20);
    expect(gaps.every((gap) => gap >= 1 && gap <= 3)).toBe(true);
    expect(gaps.some((gap) => gap > 1)).toBe(true);
  });

  it("returns only events newer than `after`, oldest first", async () => {
    const sim = simApp({ timeline: [tenantMessage(0, "first"), tenantMessage(0, "second")] });
    const all = await sim.events();
    const first = all.events[0];

    const newer = await sim.events(first?.cursor);

    expect(newer.events.map((event) => event.payload.body)).toEqual(["second"]);
    expect(newer.next_cursor).toBe(all.next_cursor);
  });

  it("echoes `after` as next_cursor when there is nothing new", async () => {
    const sim = simApp({ timeline: [tenantMessage(0)] });
    const { next_cursor } = await sim.events();

    const empty = await sim.events(next_cursor);

    expect(empty).toEqual({ events: [], next_cursor });
  });

  it("returns at most `limit` events and points next_cursor at the last one returned", async () => {
    const sim = simApp({ timeline: [tenantMessage(0), tenantMessage(0), tenantMessage(0)] });

    const { body } = await sim.call<Schemas["EventsResponse"]>("GET", "/events?limit=2");

    expect(body.events).toHaveLength(2);
    expect(body.next_cursor).toBe(body.events[1]?.cursor);
  });

  it("rejects limit=0 with 400 validation_failed", async () => {
    const sim = simApp();

    const response = await sim.call("GET", "/events?limit=0");

    expect(response.status).toBe(400);
    expect(response.body.error).toBe("validation_failed");
  });

  it("shows a timeline event only once its sim time has come", async () => {
    const sim = simApp({ timeline: [tenantMessage(5000)] });
    expect((await sim.events()).events).toHaveLength(0);

    sim.advance(5000);

    const { events } = await sim.events();
    expect(events).toHaveLength(1);
    expect(events[0]?.sim_ms).toBe(5000);
    expect(events[0]?.id).toBe(`evt_${events[0]?.cursor}`);
  });
});

describe("authentication", () => {
  it("answers 401 to a wrong token", async () => {
    const sim = simApp();

    const response = await sim.call("GET", "/events", undefined, "wrong");

    expect(response.status).toBe(401);
    expect(response.body.error).toBe("unauthorized");
  });

  it("answers 401 when the Authorization header is missing", async () => {
    const sim = simApp();

    const response = await sim.app.request("/contractors");

    expect(response.status).toBe(401);
  });
});

describe("read endpoints", () => {
  it("serves the default contractor directory, including a fallback plumber", async () => {
    const sim = simApp();

    const { body } = await sim.call<Schemas["ContractorsResponse"]>("GET", "/contractors");

    const plumbers = body.contractors.filter((contractor) => contractor.trade === "plumber");
    expect(plumbers.length).toBeGreaterThanOrEqual(3);
  });

  it("serves the archive from docs/api/history.json", async () => {
    const sim = simApp();

    const { status, body } = await sim.call<Schemas["HistoryCasesResponse"]>(
      "GET",
      "/history/cases",
    );

    expect(status).toBe(200);
    expect(body.cases).toHaveLength(15);
  });
});
