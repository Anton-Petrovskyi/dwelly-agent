import { describe, expect, it } from "vitest";
import { simApp, tenantMessage, VALID_CASE } from "../testing/sim-app";
import type { components } from "../world/openapi.gen";

type Schemas = components["schemas"];

describe("rate limit", () => {
  it("answers 429 with a seconds hint past the per-minute limit, and recovers after the window", async () => {
    const sim = simApp({ faults: { rate_limit_per_minute: 2 } });
    await sim.createCase();
    sim.advance(10_000);
    await sim.createCase();

    const limited = await sim.call("POST", "/cases", VALID_CASE);
    expect(limited.status).toBe(429);
    expect(limited.body.error).toBe("rate_limited");
    expect(limited.body.hint).toMatch(/retry in 50 seconds/);

    sim.advance(50_000);
    expect((await sim.call("POST", "/cases", VALID_CASE)).status).toBe(201);
  });

  it("never limits reads", async () => {
    const sim = simApp({ faults: { rate_limit_per_minute: 1 } });
    await sim.createCase();
    expect((await sim.call("POST", "/cases", VALID_CASE)).status).toBe(429);

    for (let poll = 0; poll < 20; poll++) {
      expect((await sim.call("GET", "/events")).status).toBe(200);
    }
  });

  it("answers 429 to every mutation during a storm, then works again", async () => {
    const sim = simApp({ faults: { rate_limit_storm: { from_ms: 1000, to_ms: 13_000 } } });
    sim.advance(1000);

    const during = await sim.call("POST", "/cases", VALID_CASE);
    expect(during.status).toBe(429);
    expect(during.body.hint).toMatch(/retry in 12 seconds/);

    sim.advance(12_000);
    expect((await sim.call("POST", "/cases", VALID_CASE)).status).toBe(201);
  });
});

describe("session end", () => {
  it("answers 403 session_ended to mutations after the session ends, while reads still work", async () => {
    const sim = simApp({ timeline: [tenantMessage(0)], faults: { session_ends_at_ms: 10_000 } });
    sim.advance(10_000);

    const mutation = await sim.call("POST", "/cases", VALID_CASE);
    const read = await sim.call<Schemas["EventsResponse"]>("GET", "/events");

    expect(mutation.status).toBe(403);
    expect(mutation.body.error).toBe("session_ended");
    expect(read.status).toBe(200);
    expect(read.body.events).toHaveLength(1);
  });
});
