// A small world for the contractor-stage tests: our case "case_1" (known to the world as
// "world-case-1", reported by tenant-1 in evt_1) waiting in selection for a plumber, the default
// directory, template drafting, and ways to run one loop turn's work or deliver events through
// the real handlers. Nothing calls the network: the outbox queues, and `send` answers from code.

import { eq } from "drizzle-orm";
import { markProcessed, storeBatch } from "../agent/event-store";
import { agentHandlers } from "../agent/handlers";
import type { Understander } from "../agent/message-handler";
import { processPending } from "../agent/process";
import { startTimer } from "../agent/timer-store";
import { runTurnWork } from "../agent/turn-work";
import { insertOrder } from "../agent/work-order-store";
import type { JobNeeds } from "../core/contractor-choice";
import { cases, workOrders } from "../db/schema";
import { createBreaker } from "../llm/breaker";
import { templateDrafter } from "../llm/draft";
import type { Understanding } from "../llm/understanding";
import { DEFAULT_CONTRACTORS } from "../sim/default-contractors";
import { LEAK_UNDERSTANDING } from "./fake-model";
import {
  type Answer,
  fakeOutbox,
  fixedDirectory,
  NO_HOLD,
  silentLogger,
  testConfig,
  worldEvent,
} from "./fakes";

const PLUMBING: JobNeeds = { trade: "plumber", needsGasSafe: false, security: false };
/** Reads every message as the leak report (needing no reply), changed by `overrides`. */
export function understoodAs(overrides: Partial<Understanding> = {}): Understander {
  return async () => ({
    ok: true,
    value: { ...LEAK_UNDERSTANDING, requires_response: false, ...overrides },
    model: "fake",
    latencyMs: 0,
    usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    attempts: 1,
    prompt: { systemVersion: "test", systemHash: "test", user: "" },
  });
}

export const CASE_ID = "case_1";

const SERVER_ERROR: Answer = () => new Response(null, { status: 500 });

/**
 * `understand` reads every delivered message; by default each is a leak report needing no reply.
 * `answer` is the world's reply to what `send` sends (a 500 unless given).
 */
export function contractorStage(
  job = PLUMBING,
  understand = understoodAs(),
  answer = SERVER_ERROR,
) {
  let turnSimMs = 0;
  const { db, clock, outbox } = fakeOutbox(answer, { simNow: () => turnSimMs });
  storeBatch(db, { events: [worldEvent("evt_1", 1)], nextCursor: 1 }, clock.now());
  markProcessed(db, "evt_1", "handled", clock.now());
  db.update(cases).set({ job, openedByEventId: "evt_1" }).where(eq(cases.id, CASE_ID)).run();
  const services = stageServices(understand, clock.now);
  const handlers = agentHandlers(services);
  const deps = { db, outbox, logger: silentLogger, config: testConfig(), now: clock.now, handlers };
  return {
    db,
    clock,
    outbox,
    /** One loop turn's own work, with the sim time pinned instead of estimated. */
    turn: (simMs: number) => {
      turnSimMs = simMs;
      return runTurnWork({ db, outbox, now: clock.now, simMs, services });
    },
    /** Sends what is due, as the loop does after the turn, at the last turn's sim time. */
    send: () => outbox.dispatchDue(),
    /** Stores these events and runs them through the agent's handlers. */
    deliver: async (...events: ReturnType<typeof worldEvent>[]) => {
      const last = events.at(-1)?.cursor ?? 0;
      storeBatch(db, { events, nextCursor: last }, clock.now());
      await processPending({ ...deps, hold: NO_HOLD });
    },
    /** A pending order for `contractorId`, known to the world as `world-<orderId>`. */
    seedOrder: (orderId: string, contractorId: string) => {
      insertOrder(db, { id: orderId, caseId: CASE_ID, contractorId }, clock.now());
      db.update(workOrders)
        .set({ worldWorkOrderId: `world-${orderId}` })
        .where(eq(workOrders.id, orderId))
        .run();
      db.update(cases).set({ stage: "awaiting_acceptance" }).where(eq(cases.id, CASE_ID)).run();
    },
    startTimer: (timer: Parameters<typeof startTimer>[1]) => startTimer(db, timer, clock.now()),
  };
}

/** Template drafting and the default directory: no model anywhere. */
function stageServices(understand: Understander, now: () => number) {
  return {
    understand,
    draft: templateDrafter,
    breaker: createBreaker(now),
    directory: fixedDirectory(DEFAULT_CONTRACTORS),
    costNorms: new Map(),
  };
}
