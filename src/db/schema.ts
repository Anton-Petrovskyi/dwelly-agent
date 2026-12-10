// The agent's own memory. The world has no GET /cases or GET /work-orders, so this database is
// the source of truth for what we created, and it is what makes the agent crash-safe: the
// event store, the cursor and the outbox let a restart resume exactly where it stopped.
// Timestamps are ISO strings; JSON columns are text with mode "json".

import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

// An envelope that fails validation is traced as `event.invalid` and never stored, so it has
// no outcome here.
const EVENT_OUTCOMES = ["handled", "unrecognised", "failed"] as const;
const URGENCIES = ["low", "medium", "high", "emergency"] as const;
const CASE_STATUSES = ["open", "in_progress", "resolved", "closed"] as const;
const WORK_ORDER_STATUSES = ["pending", "accepted", "declined"] as const;
const OUTBOX_KINDS = [
  "create_case",
  "patch_case",
  "create_work_order",
  "patch_work_order",
  "send_message",
] as const;
const OUTBOX_STATUSES = [
  "pending",
  "in_flight",
  "succeeded",
  "failed",
  "unknown",
  "skipped_dry_run",
  "blocked_session_ended",
] as const;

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
});

/** Small key/value facts about the run, such as `cursor` and `session_ended`. */
export const agentState = sqliteTable("agent_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const cases = sqliteTable("cases", {
  id: text("id").primaryKey(),
  worldCaseId: text("world_case_id").unique(),
  title: text("title").notNull(),
  urgency: text("urgency", { enum: URGENCIES }).notNull(),
  status: text("status", { enum: CASE_STATUSES }).notNull(),
  stage: text("stage").notNull(),
  propertyId: text("property_id"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** Slot, cost and approval are unknown when an order is raised, so they start null. */
export const workOrders = sqliteTable("work_orders", {
  id: text("id").primaryKey(),
  worldWorkOrderId: text("world_work_order_id").unique(),
  caseId: text("case_id")
    .notNull()
    .references(() => cases.id),
  contractorId: text("contractor_id").notNull(),
  status: text("status", { enum: WORK_ORDER_STATUSES }).notNull(),
  slot: text("slot"),
  costEstimateGbp: real("cost_estimate_gbp"),
  landlordApproved: integer("landlord_approved", { mode: "boolean" }),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** Links a world actor (tenant, landlord, contractor) to the case we are discussing with them. */
export const conversations = sqliteTable("conversations", {
  id: text("id").primaryKey(),
  actorId: text("actor_id").notNull(),
  actorRole: text("actor_role").notNull(),
  caseId: text("case_id").references(() => cases.id),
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
