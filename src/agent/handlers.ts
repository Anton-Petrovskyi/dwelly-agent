// What the agent does with each event, chosen by event type. Types without a handler go to
// discovery, which records what the live world actually sends so real handlers can be written
// from evidence. Handlers live in a `type → handler` registry (Registry/Strategy), so later
// phases add entries without touching the loop. Handlers act on the world only through the
// outbox.

import type { Logger } from "pino";
import type { Config } from "../config/env";
import type { Db } from "../db/client";
import type { TraceSink } from "../trace/store";
import type { OutboxRow } from "../world/outbox-store";
import type { EventIntent } from "../world/outbox-types";
import type { StoredEvent } from "./event-store";
import { type MessageServices, messageHandler } from "./message-handler";
import type { StageServices } from "./turn-context";
import { workOrderHandlers } from "./work-order-events";

export type HandlerContext = {
  db: Db;
  /**
   * Queues a world-changing call caused by this event. The idempotency key is
   * `<eventId>:<localKey>`, so re-running the event after a crash queues nothing new.
   */
  enqueue: (localKey: string, intent: EventIntent) => OutboxRow;
  /** Records a trace step for the event being handled. */
  trace: TraceSink;
  logger: Logger;
  config: Config;
  now: () => number;
};

/**
 * `retry`: not handled yet (the LLM failed); the try is counted and the event tried again later.
 * `wait`: not tried at all (the LLM is known to be down); it waits until `untilMs`, uncounted.
 * `needs_attention`: the handler gave up and a person must look (it said so to the sender).
 * `throttled`: over the model budget; it never reached the model (src/core/throttle.ts).
 */
export type HandlerResult =
  | { outcome: "handled" | "unrecognised" | "needs_attention" | "retry" | "throttled" }
  | { outcome: "wait"; untilMs: number };

export type Handler = (event: StoredEvent, ctx: HandlerContext) => Promise<HandlerResult>;

/** Event type → handler. Types missing here fall back to discovery. */
export type HandlerRegistry = Readonly<Record<string, Handler>>;

/** The LLM side (or its offline stand-ins) and the contractor directory loaded at startup. */
export type AgentServices = MessageServices & StageServices;

/** The registry both composition roots run; they differ only in the services they pass. */
export function agentHandlers(services: AgentServices): HandlerRegistry {
  return {
    "message.received": messageHandler(services),
    ...workOrderHandlers(services),
    "case.updated": traceOnlyHandler,
  };
}

export function handlerFor(registry: HandlerRegistry, type: string): Handler {
  return registry[type] ?? discoveryHandler;
}

/** A system notice about something we did (our own case patch echoed back): traced, no action. */
const traceOnlyHandler: Handler = async (event, ctx) => {
  ctx.trace("event.system", {
    type: event.type,
    payload: event.payload,
    reason: "SYSTEM_EVENT_TRACE_ONLY",
  });
  return { outcome: "handled" };
};

const discoveryHandler: Handler = async (event, ctx) => {
  ctx.trace("event.discovered", {
    type: event.type,
    channel: event.channel,
    actorRole: event.actorRole,
    payloadKeys: Object.keys(event.payload),
  });
  return { outcome: "unrecognised" };
};
