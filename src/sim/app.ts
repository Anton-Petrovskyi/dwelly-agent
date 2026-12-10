// The fake world's HTTP face: the 8 operations of docs/api/openapi.json with the same paths,
// status codes and error shape {error, details?, hint?}, so the agent can't tell it from the
// real world. Each mutation passes one gate (session end, 429 storm, rate limit) and is logged.
// ASSUMED: error codes other than `validation_failed`, the hint wording, and the check order
// (auth → session end → rate limit → body validation → not found).

import { readFile } from "node:fs/promises";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import type { components } from "../world/openapi.gen";
import type { Records } from "./records";
import { apiError, invalidBody, type Reply, rejectionReply, replyOrNotFound } from "./replies";
import {
  actorMessageSchema,
  caseCreateSchema,
  casePatchSchema,
  eventsQuerySchema,
  workOrderCreateSchema,
  workOrderUpdateSchema,
} from "./request-schemas";
import type { MutationOperation, SimWorld } from "./world";

type Schemas = components["schemas"];

const HISTORY_FILE = new URL("../../docs/api/history.json", import.meta.url);
const MESSAGE_ACCEPTED: Schemas["ActorMessageAccepted"] = {
  status: "accepted",
  note: "Message accepted for delivery. The reply will arrive in your events feed.",
};

type SimAppOptions = { token: string };

export function createSimApp(world: SimWorld, { token }: SimAppOptions): Hono {
  const app = new Hono();
  app.use(requireToken(world, token));
  app.notFound((c) =>
    c.json(apiError("not_found", `No route for ${c.req.method} ${c.req.path}.`), 404),
  );
  addReadRoutes(app, world);
  addMutationRoutes(app, world);
  return app;
}

/** Checks the bearer token, then releases every due event before reading or changing state. */
function requireToken(world: SimWorld, token: string): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.header("Authorization") !== `Bearer ${token}`) {
      return c.json(
        apiError("unauthorized", "Send the header 'Authorization: Bearer <token>'."),
        401,
      );
    }
    world.catchUp();
    await next();
  };
}

function addReadRoutes(app: Hono, world: SimWorld): void {
  let historyJson: string | undefined; // the archive never changes, so it is read once
  app.get("/events", (c) => {
    const query = eventsQuerySchema.safeParse(c.req.query());
    if (!query.success) {
      const reply = invalidBody(query.error, "after is an integer cursor; limit is 1-500.");
      return c.json(reply.body, reply.status);
    }
    return c.json(world.eventsAfter(query.data.after, query.data.limit));
  });
  app.get("/contractors", (c) => {
    return c.json({ contractors: world.contractors } satisfies Schemas["ContractorsResponse"]);
  });
  app.get("/history/cases", async (c) => {
    historyJson ??= await readFile(HISTORY_FILE, "utf8");
    return c.body(historyJson, 200, { "Content-Type": "application/json" });
  });
  // Test-only: lets scenario assertions see what the agent did to the world.
  app.get("/_sim/state", (c) => c.json(world.snapshot()));
}

function addMutationRoutes(app: Hono, world: SimWorld): void {
  const { records } = world;
  app.post("/cases", (c) =>
    runMutation(c, world, "create_case", (body) => createCase(records, body)),
  );
  app.patch("/cases/:id", (c) =>
    runMutation(c, world, "patch_case", (body) => patchCase(records, c.req.param("id"), body)),
  );
  app.post("/work-orders", (c) =>
    runMutation(c, world, "create_work_order", (body) => createWorkOrder(records, body)),
  );
  app.patch("/work-orders/:id", (c) =>
    runMutation(c, world, "patch_work_order", (body) =>
      patchWorkOrder(records, c.req.param("id"), body),
    ),
  );
  app.post("/actors/:id/messages", (c) =>
    runMutation(c, world, "send_message", (body) => sendMessage(records, c.req.param("id"), body)),
  );
}

/** Gate → handler → mutation log. Every world-changing request goes through here. */
async function runMutation(
  c: Context,
  world: SimWorld,
  operation: MutationOperation,
  handle: (body: unknown) => Reply,
): Promise<Response> {
  const body = await readJsonBody(c);
  const rejection = world.admitMutation();
  const reply = rejection === undefined ? handle(body) : rejectionReply(rejection);
  world.recordMutation({
    operation,
    method: c.req.method,
    path: c.req.path,
    status: reply.status,
    body,
  });
  return c.json(reply.body, reply.status);
}

function createCase(records: Records, body: unknown): Reply {
  const input = caseCreateSchema.safeParse(body);
  if (!input.success) {
    return invalidBody(
      input.error,
      "Expected a CaseCreate body: {title, urgency, description?, property_id?}.",
    );
  }
  return { status: 201, body: records.createCase(input.data) };
}

function patchCase(records: Records, id: string, body: unknown): Reply {
  const changes = casePatchSchema.safeParse(body);
  if (!changes.success) {
    return invalidBody(changes.error, "Send at least one of: title, description, urgency, status.");
  }
  return replyOrNotFound(200, records.patchCase(id, changes.data));
}

function createWorkOrder(records: Records, body: unknown): Reply {
  const input = workOrderCreateSchema.safeParse(body);
  if (!input.success) {
    return invalidBody(
      input.error,
      "Expected {case_id, contractor_id, slot?, cost_estimate_gbp?}.",
    );
  }
  return replyOrNotFound(201, records.createWorkOrder(input.data));
}

function patchWorkOrder(records: Records, id: string, body: unknown): Reply {
  const changes = workOrderUpdateSchema.safeParse(body);
  if (!changes.success) {
    return invalidBody(
      changes.error,
      "Send at least one of: cost_estimate_gbp, landlord_approved, slot.",
    );
  }
  return replyOrNotFound(200, records.patchWorkOrder(id, changes.data));
}

function sendMessage(records: Records, actorId: string, body: unknown): Reply {
  const message = actorMessageSchema.safeParse(body);
  if (!message.success) {
    return invalidBody(message.error, "Expected {body, subject?}.");
  }
  const missing = records.sendMessage(actorId, message.data);
  return replyOrNotFound(202, missing ?? MESSAGE_ACCEPTED);
}

/** ASSUMED: a body that isn't JSON is treated as missing, so it fails validation with a 400. */
async function readJsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}
