// Shared setup for the sim's HTTP tests: the real Hono app over a SimWorld on a hand-driven
// clock, so `advance` moves sim time and nothing ever waits for real. Requests go through
// `app.request`, so the auth, the gate and the JSON bodies are exercised as the agent sees them.

import type { Hono } from "hono";
import { createSimApp } from "../sim/app";
import type { Scenario, TimelineEntry } from "../sim/scenario-schema";
import { SimWorld } from "../sim/world";
import type { components } from "../world/openapi.gen";
import { fakeClock } from "./fakes";

type Schemas = components["schemas"];
type ErrorBody = {
  error: string;
  hint?: string;
  details?: { path: string; message: string }[];
};

const TOKEN = "test-token";
export const REACTION_DELAY_MS = 2000;
export const TENANT = { id: "tenant_1", role: "tenant", name: "Priya Shah" };
export const LANDLORD = { id: "landlord_1", role: "landlord", name: "Mr Hughes" };
export const VALID_CASE = { title: "Dripping tap", urgency: "medium" };

export function tenantMessage(atMs: number, body = "My tap drips"): TimelineEntry {
  return {
    at_ms: atMs,
    type: "message.received",
    channel: "email",
    actor: TENANT,
    payload: { body },
  };
}

/** A sim app for one test; `overrides` adds timeline entries, faults, scripts and so on. */
export function simApp(overrides: Partial<Scenario> = {}) {
  const clock = fakeClock();
  const scenario: Scenario = {
    name: "test",
    description: "test",
    timeline: [],
    reaction_delay_ms: REACTION_DELAY_MS,
    ...overrides,
  };
  const app = createSimApp(new SimWorld({ scenario, now: clock.now }), { token: TOKEN });
  const call = callerFor(app);
  return {
    app,
    call,
    advance: clock.advance,
    events: (after?: number) => readEvents(call, after),
    createCase: () => createCase(call),
    createWorkOrder: (contractorId: string) => createWorkOrder(call, contractorId),
  };
}

type Call = ReturnType<typeof callerFor>;

/** Test-only cast: each caller names the response shape it expects. */
function callerFor(app: Hono) {
  return async <T = ErrorBody>(method: string, path: string, body?: unknown, token = TOKEN) => {
    const response = await app.request(path, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as T };
  };
}

async function readEvents(call: Call, after?: number): Promise<Schemas["EventsResponse"]> {
  const query = after === undefined ? "" : `?after=${after}`;
  return (await call<Schemas["EventsResponse"]>("GET", `/events${query}`)).body;
}

async function createCase(call: Call): Promise<Schemas["Case"]> {
  return (await call<Schemas["Case"]>("POST", "/cases", VALID_CASE)).body;
}

async function createWorkOrder(call: Call, contractorId: string): Promise<Schemas["WorkOrder"]> {
  const simCase = await createCase(call);
  const body = { case_id: simCase.id, contractor_id: contractorId };
  return (await call<Schemas["WorkOrder"]>("POST", "/work-orders", body)).body;
}
