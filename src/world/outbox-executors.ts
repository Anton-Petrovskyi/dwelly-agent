// The one call that sends each kind of outbox intent. The executors are a `kind → executor`
// map (Strategy), so a new kind is its request in outbox-types.ts, one entry here and its
// idempotency decision in outbox-outcome.ts; the dispatcher never branches on kind. A call
// never throws: only no response at all (timeout, network) is `no_response`; any status we
// got is a response, even when its body is not JSON.

import { describeError } from "../lib/describe-error";
import { WORLD_CALL_TIMEOUT_MS, type WorldClient } from "./client";
import type { CallResult } from "./outbox-outcome";
import type { OutboxKind, WorldRequests } from "./outbox-types";

/** The part of an openapi-fetch result the outbox reads. */
type ExecutorResult = { response: Response; data?: unknown; error?: unknown };
/** Bodies come back as text, so a 2xx with a body that is not JSON is still a response. */
type CallInit = { signal: AbortSignal; parseAs: "text" };
type Executor<K extends OutboxKind> = (
  client: WorldClient,
  request: WorldRequests[K],
  init: CallInit,
) => Promise<ExecutorResult>;
type Executors = { [K in OutboxKind]: Executor<K> };

const WORLD_EXECUTORS: Executors = {
  create_case: (client, request, init) => client.POST("/cases", { body: request.body, ...init }),
  patch_case: (client, request, init) =>
    client.PATCH("/cases/{id}", {
      params: { path: { id: request.caseId } },
      body: request.body,
      ...init,
    }),
  create_work_order: (client, request, init) =>
    client.POST("/work-orders", { body: request.body, ...init }),
  patch_work_order: (client, request, init) =>
    client.PATCH("/work-orders/{id}", {
      params: { path: { id: request.workOrderId } },
      body: request.body,
      ...init,
    }),
  send_message: (client, request, init) =>
    client.POST("/actors/{id}/messages", {
      params: { path: { id: request.actorId } },
      body: request.body,
      ...init,
    }),
};

/** A stored intent's kind and its request with world ids filled in (outbox-cases.ts). */
type WorldCall = { kind: OutboxKind; request: unknown };

/** Sends one call with a timeout and reports what came back. */
export async function callWorld(client: WorldClient, intent: WorldCall): Promise<CallResult> {
  const signal = AbortSignal.timeout(WORLD_CALL_TIMEOUT_MS);
  try {
    // The request was written from a typed OutboxIntent of this same kind, then resolved.
    const request = intent.request as WorldRequests[typeof intent.kind];
    const init: CallInit = { signal, parseAs: "text" };
    const { response, data, error } = await execute(client, intent.kind, request, init);
    return {
      type: "response",
      status: response.status,
      body: typeof data === "string" ? parseBody(data) : (error ?? null),
      retryAfter: response.headers.get("retry-after"),
    };
  } catch (error) {
    return { type: "no_response", timedOut: signal.aborted, message: describeError(error) };
  }
}

function execute<K extends OutboxKind>(
  client: WorldClient,
  kind: K,
  request: WorldRequests[K],
  init: CallInit,
): Promise<ExecutorResult> {
  return WORLD_EXECUTORS[kind](client, request, init);
}

/** A 2xx body as JSON when it parses, as the raw text when not, and null when empty. */
function parseBody(text: string): unknown {
  if (text === "") {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
