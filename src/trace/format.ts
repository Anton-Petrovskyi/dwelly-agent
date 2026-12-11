// Turns trace rows into a timeline a person can read in a terminal: when it happened (wall
// clock and sim clock), which step, a one-line summary, then the data compacted underneath.
// Trace data is whatever the step wrote, so summaries read fields defensively.

import { MS_PER_SECOND } from "../lib/time";
import { attentionCodesIn, plainWords } from "./attention-reasons";
import { formatUsd } from "./spend";
import type { TraceRow } from "./store";

const MAX_DATA_CHARS = 400;
const STEP_COLUMN_WIDTH = 24;
const SECONDS_PER_MINUTE = 60;

type Summariser = (data: unknown) => string;

const SUMMARIES: Readonly<Record<string, Summariser>> = {
  "event.received": (data) =>
    `${str(data, "type")} via ${str(data, "channel")} from ${actorLabel(field(data, "actor"))}`,
  "event.invalid": (data) => `rejected envelope: ${firstLine(str(data, "error"))}`,
  "event.unexpected_shape": (data) => list(field(data, "issues")),
  "event.discovered": (data) =>
    `${str(data, "type")} from ${str(data, "actorRole")}, payload keys: ${list(field(data, "payloadKeys"))}`,
  "event.processed": (data) => `outcome ${str(data, "outcome")}`,
  "event.failed": (data) => `handler threw: ${str(data, "error")}`,
  "outbox.enqueued": (data) => `${str(data, "kind")} queued (key ${str(data, "key")})`,
  "outbox.attempt": (data) => `${str(data, "kind")} attempt ${str(data, "attempt")}`,
  "outbox.result": (data) =>
    withReason(`${str(data, "kind")} → ${str(field(data, "outcome"), "status")}`, data),
  "outbox.recovered": (data) =>
    `${str(data, "kind")} was in flight at restart → ${str(data, "to")}`,
  "poll.failed": (data) =>
    `read failed (${str(field(data, "failure"), "reason")}), retry in ${str(data, "waitMs")}ms`,
  "poll.world_reset": (data) =>
    `feed went back from cursor ${str(data, "storedCursor")} to ${str(data, "nextCursor")}: stopped`,
  "agent.lock_taken_over": (data) =>
    `took over the lock of dead agent pid ${str(data, "stalePid")}`,
  "llm.understand": understandSummary,
  "intake.ack_filtered": () => "acknowledgement only: read by code, no model call",
  "intake.ack_kept": () => "acknowledgement, but we await this sender: the model reads it",
  "intake.greeting": (data) => `${str(data, "kind")} only, read by code → ${str(data, "route")}`,
  "llm.draft": (data) =>
    withError(
      `${str(data, "purpose")} to ${str(data, "to")}, written by ${str(data, "source")}`,
      data,
    ),
  "route.decided": (data) => `→ ${str(data, "caseId")} (${list(field(data, "reasons"))})`,
  "policy.decided": (data) =>
    `${list(field(data, "actions")) || "no action"} → ${str(data, "nextStage")} (${list(field(data, "reasons"))})`,
  "case.opened": (data) => `opened: ${str(data, "title")}`,
  "case.created_in_world": (data) => `world case ${str(data, "worldCaseId")}`,
  "case.needs_attention": (data) => attentionCodesIn(data).map(withWords).join("; "),
  "message.skipped": (data) => `${str(data, "purpose")} to ${str(data, "to")}: ${str(data, "why")}`,
  "event.system": (data) => `${str(data, "type")}: ${str(data, "reason")}`,
  "contractor.chosen": (data) =>
    `${str(data, "chosen")}: ${str(first(field(data, "ranked")), "reason")} ${stageMove(data)}`,
  "work_order.decided": (data) => `${str(data, "workOrderId")}: ${stageMove(data)}`,
  "work_order.created_in_world": (data) => `world order ${str(data, "worldWorkOrderId")}`,
  "work_order.outcome_unknown": (data) => `${str(data, "workOrderId")}: ${str(data, "why")}`,
  "timer.fired": (data) => `${str(data, "kind")} round ${str(data, "round")}: ${stageMove(data)}`,
  "timer.stale": (data) => `${str(data, "timerId")} cancelled: ${str(data, "why")}`,
  "work_order.recorded": (data) => `${str(data, "workOrderId")}: ${list(field(data, "facts"))}`,
  "turn_work.failed": (data) => str(data, "error"),
};

/** "message:reporter:contractor_assigned → awaiting_quote (CONTRACTOR_ACCEPTED)". */
function stageMove(data: unknown): string {
  const actions = list(field(data, "actions")) || "no message";
  return `${actions} → ${str(data, "nextStage")} (${list(field(data, "reasons"))})`;
}

/** "CREATE_CASE_UNKNOWN (creating the world case got no clear answer; …)". */
function withWords(code: string): string {
  return `${code} (${plainWords(code)})`;
}

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : undefined;
}

/**
 * "high, contractor (plumber) by gemini-3.5-flash in 2100ms, 5400 tokens, $0.0061, escalated:
 * URGENT", or the failure.
 */
function understandSummary(data: unknown): string {
  const model = str(data, "model");
  if (field(data, "ok") !== true) {
    return `not understood by ${model} after ${str(data, "attempts")} attempts: ${str(data, "error")}`;
  }
  const value = field(data, "value");
  const trade = field(value, "trade");
  const tradeText = typeof trade === "string" ? trade : "no trade";
  const judgement = `${str(value, "urgency")}, ${str(value, "recommended_path")} (${tradeText})`;
  const cost = `${str(data, "latencyMs")}ms, ${str(field(data, "usage"), "totalTokens")} tokens`;
  return `${judgement} by ${model} in ${cost}${spentText(data)}${escalationText(data)}`;
}

/** ", $0.0061" when the trace carries a priced cost. */
function spentText(data: unknown): string {
  const cost = field(data, "costUsd");
  return typeof cost === "number" ? `, ${formatUsd(cost)}` : "";
}

/** ", escalated: URGENT, MENTIONS_MONEY" when the cascade asked the strong model. */
function escalationText(data: unknown): string {
  if (field(data, "escalated") !== true) {
    return "";
  }
  return `, escalated: ${list(field(data, "escalationReasons"))}`;
}

export function formatTimeline(rows: TraceRow[]): string {
  if (rows.length === 0) {
    return "No traces found.";
  }
  return rows.map(formatRow).join("\n");
}

function formatRow(row: TraceRow): string {
  const wallTime = row.createdAt.slice(11, 23); // HH:MM:SS.mmm (UTC)
  const step = row.step.padEnd(STEP_COLUMN_WIDTH);
  const header = `${wallTime}  sim ${simClock(row.simMs)}  ${step} ${summarise(row)}`;
  return `${header.trimEnd()}\n    ${compact(row.data)}`;
}

export function summarise(row: TraceRow): string {
  const summariser = SUMMARIES[row.step];
  return summariser === undefined ? "" : summariser(row.data);
}

/** Sim time as mm:ss; minutes keep counting past 59. */
export function simClock(simMs: number | null): string {
  if (simMs === null) {
    return "--:--";
  }
  const totalSeconds = Math.floor(simMs / MS_PER_SECOND);
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

function compact(data: unknown): string {
  const json = JSON.stringify(data) ?? "null";
  return json.length > MAX_DATA_CHARS ? `${json.slice(0, MAX_DATA_CHARS)}…` : json;
}

export function field(data: unknown, key: string): unknown {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  return (data as Record<string, unknown>)[key];
}

/** A field as display text, "?" when missing. */
export function str(data: unknown, key: string): string {
  return text(field(data, key));
}

function text(value: unknown): string {
  return value === undefined || value === null ? "?" : String(value);
}

function list(value: unknown): string {
  return Array.isArray(value) ? value.join(", ") : text(value);
}

function actorLabel(actor: unknown): string {
  if (actor === null || actor === undefined) {
    return "the system";
  }
  return `${str(actor, "role")} ${str(actor, "name")}`;
}

/** Appends the step's own "reason" field in brackets, when it wrote one. */
function withReason(summary: string, data: unknown): string {
  const reason = field(data, "reason");
  return typeof reason === "string" ? `${summary} (${reason})` : summary;
}

/** Appends why a template stood in, when the step wrote an error. */
function withError(summary: string, data: unknown): string {
  const error = field(data, "error");
  return typeof error === "string" ? `${summary} (${firstLine(error)})` : summary;
}

function firstLine(value: string): string {
  return value.split("\n")[0] ?? "";
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}
