// Turns trace rows into a timeline a person can read in a terminal: when it happened (wall
// clock and sim clock), which step, a one-line summary, then the data compacted underneath.
// Trace data is whatever the step wrote, so summaries read fields defensively.

import { MS_PER_SECOND } from "../lib/time";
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
};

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

function summarise(row: TraceRow): string {
  const summariser = SUMMARIES[row.step];
  return summariser === undefined ? "" : summariser(row.data);
}

/** Sim time as mm:ss; minutes keep counting past 59. */
function simClock(simMs: number | null): string {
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

function field(data: unknown, key: string): unknown {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  return (data as Record<string, unknown>)[key];
}

/** A field as display text, "?" when missing. */
function str(data: unknown, key: string): string {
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

function firstLine(value: string): string {
  return value.split("\n")[0] ?? "";
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}
