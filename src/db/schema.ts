// The agent's own memory. The world has no GET /cases or GET /work-orders, so this database is
// the source of truth for what we created, and it is what makes the agent crash-safe: the
// event store, the cursor and the outbox let a restart resume exactly where it stopped.
// Timestamps are ISO strings; JSON columns are text with mode "json".

import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { SafetyRisk } from "../llm/understanding";
import {
  CASE_STATUSES,
  EVENT_OUTCOMES,
  INTAKE_KINDS,
  OUTBOX_KINDS,
  OUTBOX_STATUSES,
  TIMER_KINDS,
  TIMER_STATUSES,
  URGENCIES,
  WORK_ORDER_STATUSES,
} from "./schema-values";

/** Every event we have received, keyed by the world's event id (dedup on re-delivery). */
export const events = sqliteTable("events", {
  id: text("id").primaryKey(),
  cursor: integer("cursor").notNull(),
  type: text("type").notNull(),
  channel: text("channel").notNull(),
  actorId: text("actor_id"),
  actorRole: text("actor_role"),
  actorName: text("actor_name"),
  simMs: integer("sim_ms").notNull(),
  occurredAt: text("occurred_at").notNull(),
  payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  receivedAt: text("received_at").notNull(),
  processedAt: text("processed_at"),
  outcome: text("outcome", { enum: EVENT_OUTCOMES }),
  /** Our case this event was routed to, so a case's conversation can be replayed as context. */
  caseId: text("case_id"),
  /** Failed tries at handling it (the LLM was down); it stays pending until `retryAt`. */
  attempts: integer("attempts").notNull().default(0),
  retryAt: text("retry_at"),
  /** The first event of the burst of fragments it was merged with (src/agent/debounce.ts). */
  groupId: text("group_id"),
});

/** Small key/value facts about the run, such as `cursor` and `session_ended`. */
export const agentState = sqliteTable("agent_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * One real-world problem. Our id is `case-<n>`; `worldCaseId` stays null on paths that never
 * create a world case (out of scope, self-fix, clarifying). The event that opened it makes
 * opening idempotent and names the reporter.
 */
export const cases = sqliteTable("cases", {
  id: text("id").primaryKey(),
  worldCaseId: text("world_case_id").unique(),
  title: text("title").notNull(),
  urgency: text("urgency", { enum: URGENCIES }).notNull(),
  status: text("status", { enum: CASE_STATUSES }).notNull(),
  stage: text("stage").notNull(),
  propertyId: text("property_id"),
  openedByEventId: text("opened_by_event_id").unique(),
  /** Set when creating the world case ended badly (unknown or failed): a person must look. */
  needsAttention: integer("needs_attention", { mode: "boolean" }).notNull().default(false),
  /** What the job needs from a contractor, saved when the case enters contractor selection. */
  job: text("job", { mode: "json" }).$type<{
    trade: string | null;
    needsGasSafe: boolean;
    security: boolean;
    /** A contractor the tenant asked for by name, as written (only a preference). */
    requestedContractor?: string;
  }>(),
  /** The closed case whose problem came back, when this one is a recurrence of it. */
  relatedCaseId: text("related_case_id"),
  /** Every hazard reported on the case so far (src/core/hazards.ts); null on older rows. */
  hazards: text("hazards", { mode: "json" }).$type<SafetyRisk[]>(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * Slot, cost and approval are unknown when an order is raised, so they start null. Our id is
 * `<caseId>/wo-<n>` (the case's n-th order), so raising it again after a crash is a no-op.
 */
export const workOrders = sqliteTable("work_orders", {
  id: text("id").primaryKey(),
  worldWorkOrderId: text("world_work_order_id").unique(),
  caseId: text("case_id")
    .notNull()
    .references(() => cases.id),
  contractorId: text("contractor_id").notNull(),
  status: text("status", { enum: WORK_ORDER_STATUSES }).notNull(),
  slot: text("slot"),
  /** A visit time one side proposed and the other has not agreed yet; `slot` once agreed. */
  proposedSlot: text("proposed_slot"),
  costEstimateGbp: real("cost_estimate_gbp"),
  /** The prices of the options we set out to the landlord: an approval may pick only these. */
  optionCostsGbp: text("option_costs_gbp", { mode: "json" }).$type<number[]>(),
  landlordApproved: integer("landlord_approved", { mode: "boolean" }),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * Links a world actor (tenant, neighbour, landlord, contractor) to a case we discuss with them;
 * the id is `<actorId>:<caseId>`. A neighbour reporting the same problem becomes a link here.
 */
export const conversations = sqliteTable("conversations", {
  id: text("id").primaryKey(),
  actorId: text("actor_id").notNull(),
  actorRole: text("actor_role").notNull(),
  caseId: text("case_id").references(() => cases.id),
  createdAt: text("created_at").notNull(),
});

/**
 * Every message we sent about a case, with the stage it was sent in: the message budget
 * (proactive messages per actor per stage) is counted here. The id is the outbox key.
 */
export const caseMessages = sqliteTable("case_messages", {
  id: text("id").primaryKey(),
  caseId: text("case_id")
    .notNull()
    .references(() => cases.id),
  actorId: text("actor_id").notNull(),
  stage: text("stage").notNull(),
  purpose: text("purpose").notNull(),
  proactive: integer("proactive", { mode: "boolean" }).notNull(),
  /** Sim time it was queued at: a status update is not repeated within a window of sim time. */
  simMs: integer("sim_ms"),
  /** It opened with an empathy line: one per reporter per stage (src/core/empathy.ts). */
  empathy: integer("empathy", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
});

/** Every world-changing call: the intent is recorded before the call, the result after it. */
export const outbox = sqliteTable("outbox", {
  id: text("id").primaryKey(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  kind: text("kind", { enum: OUTBOX_KINDS }).notNull(),
  caseId: text("case_id"),
  causedByEventId: text("caused_by_event_id"),
  request: text("request", { mode: "json" }).$type<unknown>().notNull(),
  status: text("status", { enum: OUTBOX_STATUSES }).notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  /** Calls with no response or a 5xx. Only these spend a patch's retry budget; 429s do not. */
  ambiguousFailures: integer("ambiguous_failures").notNull().default(0),
  nextAttemptAt: text("next_attempt_at"),
  responseStatus: integer("response_status"),
  responseBody: text("response_body", { mode: "json" }).$type<unknown>(),
  error: text("error"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * A wait on someone, in sim time, kept here so it survives a restart. The id is
 * `<kind>:<subject>:<round>`, so starting the same wait twice is a no-op. A reply cancels it.
 */
export const timers = sqliteTable(
  "timers",
  {
    id: text("id").primaryKey(),
    caseId: text("case_id")
      .notNull()
      .references(() => cases.id),
    kind: text("kind", { enum: TIMER_KINDS }).notNull(),
    /** Who we are waiting on. */
    actorId: text("actor_id").notNull(),
    workOrderId: text("work_order_id"),
    /** What the wait is about, in its id: the order, or the request that started it. */
    subject: text("subject"),
    /** 1 for the first wait (a chase or reminder follows), 2 for the wait after it. */
    round: integer("round").notNull(),
    waitMs: integer("wait_ms").notNull(),
    dueSimMs: integer("due_sim_ms").notNull(),
    status: text("status", { enum: TIMER_STATUSES }).notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("timers_status_due_idx").on(table.status, table.dueSimMs)],
);

/**
 * A landlord's standing spend limit ("go ahead up to £150 without asking"), one per landlord:
 * a quote it covers is approved without asking again, on this case and later ones.
 */
export const landlordCaps = sqliteTable("landlord_caps", {
  landlordId: text("landlord_id").primaryKey(),
  capGbp: real("cap_gbp").notNull(),
  setByEventId: text("set_by_event_id").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * What the intake did with each inbound message that costs or protects the model budget, in
 * sim time: the throttle counts these rows (src/core/throttle.ts).
 */
export const intakeLog = sqliteTable(
  "intake_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    eventId: text("event_id").notNull(),
    actorId: text("actor_id"),
    kind: text("kind", { enum: INTAKE_KINDS }).notNull(),
    simMs: integer("sim_ms").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("intake_log_sim_ms_idx").on(table.simMs)],
);

/** One row per decision step, so "why did it do that?" is a query, not a guess. */
export const traces = sqliteTable(
  "traces",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    eventId: text("event_id"),
    caseId: text("case_id"),
    step: text("step").notNull(),
    data: text("data", { mode: "json" }).$type<unknown>().notNull(),
    simMs: integer("sim_ms"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("traces_event_id_idx").on(table.eventId),
    index("traces_case_id_idx").on(table.caseId),
  ],
);
