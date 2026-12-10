// What the agent does with each event, chosen by event type. Phase 1 has no business
// handlers: every event goes to discovery, which records what the live world actually sends
// so real handlers can be written from evidence. Handlers live in a `type → handler` registry
// (Registry/Strategy), so later phases add entries without touching the loop. Handlers act on
// the world only through the outbox.

import type { Logger } from "pino";
import type { Config } from "../config/env";
import type { Db } from "../db/client";
import type { TraceSink } from "../trace/store";
import type { Outbox } from "../world/outbox";
import type { StoredEvent } from "./event-store";

export type HandlerContext = {
  db: Db;
  outbox: Outbox;
  /** Records a trace step for the event being handled. */
  trace: TraceSink;
  logger: Logger;
  config: Config;
  now: () => number;
};

export type HandlerResult = { outcome: "handled" | "unrecognised" };

type Handler = (event: StoredEvent, ctx: HandlerContext) => Promise<HandlerResult>;

/** Event type → handler. Types missing here fall back to discovery. */
export type HandlerRegistry = Readonly<Record<string, Handler>>;

/** The registry both composition roots run. Phase 1 has none: every type goes to discovery. */
export const AGENT_HANDLERS: HandlerRegistry = {};

export function handlerFor(registry: HandlerRegistry, type: string): Handler {
  return registry[type] ?? discoveryHandler;
}

const discoveryHandler: Handler = async (event, ctx) => {
  ctx.trace("event.discovered", {
    type: event.type,
    channel: event.channel,
    actorRole: event.actorRole,
    payloadKeys: Object.keys(event.payload),
  });
  return { outcome: "unrecognised" };
};
