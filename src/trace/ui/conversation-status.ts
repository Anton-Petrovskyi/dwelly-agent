// The status lines of a conversation, each one thing in plain words: a step registry turns a
// trace into lines (`step → describe`), flags become "Flagged for a person" lines, and a world
// `case.updated` event becomes a line of its own. Steps not listed here stay on the full
// timeline only: outbox attempts, intake gates and the model's reading are noise in a dialogue.

import { attentionCodesIn, plainWords } from "../attention-reasons";
import { field, str } from "../format";
import type { TraceRow } from "../store";
import { anchorFor } from "./anchors";
import {
  type ConversationContext,
  LAST_SEQ,
  partyName,
  placeAtTrace,
} from "./conversation-context";
import { reasonsOf } from "./conversation-stages";
import type { StatusRow } from "./conversation-types";
import { timerText } from "./timer-words";

type Describe = (trace: TraceRow, ctx: ConversationContext) => string[];

const DESCRIBE: Readonly<Record<string, Describe>> = {
  "case.created_in_world": (trace) => [
    `Case opened in the world (${str(trace.data, "worldCaseId")})`,
  ],
  "contractor.chosen": contractorChosen,
  "work_order.created_in_world": (trace) => [
    `Work order created (${str(trace.data, "workOrderId")})`,
  ],
  "work_order.decided": workOrderAnswer,
  "work_order.recorded": recordedFacts,
  "timer.fired": (trace) => timerText(trace.data),
  "policy.decided": urgencyChange,
};

const UPDATED_EVENT = "case.updated";

export function traceStatusRows(ctx: ConversationContext, traces: TraceRow[]): StatusRow[] {
  return traces.flatMap((trace) => {
    const texts = DESCRIBE[trace.step]?.(trace, ctx) ?? [];
    const codes = reasonsOf(trace);
    return texts.map((text) => statusRow({ ...placeAtTrace(ctx, trace), text, codes }));
  });
}

/** One line the first time each attention code appears; later repeats add nothing new. */
export function flagRows(ctx: ConversationContext, traces: TraceRow[]): StatusRow[] {
  const seen = new Set<string>();
  return traces.flatMap((trace) => {
    const fresh = attentionCodesIn(trace.data).filter((code) => !seen.has(code));
    if (fresh.length === 0) {
      return [];
    }
    for (const code of fresh) seen.add(code);
    const text = `Flagged for a person: ${fresh.map(plainWords).join("; ")}`;
    return [{ ...statusRow({ ...placeAtTrace(ctx, trace), text, codes: fresh }), flag: true }];
  });
}

/** "World case updated: status → resolved". */
export function worldUpdateRows(ctx: ConversationContext): StatusRow[] {
  return ctx.sources.events
    .filter((event) => event.type === UPDATED_EVENT)
    .map((event) => {
      const changes = Object.entries(asRecord(event.payload.changes));
      const what = changes.map(([key, value]) => `${key} → ${String(value)}`).join(", ");
      const seq = ctx.firstTraceOf.get(event.id) ?? LAST_SEQ;
      const placed = { simMs: event.simMs, sortMs: event.simMs, seq };
      const anchor = anchorFor.event(event.id);
      return statusRow({
        ...placed,
        anchor,
        text: `World case updated: ${what}`,
        codes: [UPDATED_EVENT],
      });
    });
}

function statusRow(row: Omit<StatusRow, "kind" | "flag">): StatusRow {
  return { kind: "status", flag: false, ...row };
}

function contractorChosen(trace: TraceRow, ctx: ConversationContext): string[] {
  const chosen = field(trace.data, "chosen");
  if (typeof chosen !== "string") {
    return ["No contractor fits the job"];
  }
  const ranked = field(trace.data, "ranked");
  const best = Array.isArray(ranked) ? ranked[0] : undefined;
  return [`Contractor chosen: ${partyName(ctx, chosen)} (${str(best, "reason")})`];
}

function workOrderAnswer(trace: TraceRow, ctx: ConversationContext): string[] {
  const who = partyName(ctx, str(trace.data, "contractorId"));
  const reasons = reasonsOf(trace);
  if (reasons.includes("CONTRACTOR_ACCEPTED")) {
    return [`Work order accepted by ${who}`];
  }
  if (reasons.includes("CONTRACTOR_DECLINED")) {
    const why = field(trace.data, "why");
    return [`Work order declined by ${who}${typeof why === "string" ? `: ${why}` : ""}`];
  }
  return [`Work order answered by ${who}`];
}

const FACT_WORDS: Readonly<Record<string, (value: unknown) => string>> = {
  cost_estimate_gbp: (value) => `Cost recorded: £${String(value)}`,
  landlord_approved: (value) =>
    value === true ? "Landlord approval recorded" : "Landlord refusal recorded",
  slot: (value) => `Slot agreed: ${String(value)}`,
};

function recordedFacts(trace: TraceRow): string[] {
  const facts = field(trace.data, "facts");
  const names = Array.isArray(facts) ? facts.filter((fact) => typeof fact === "string") : [];
  return names.map((fact) => {
    const words = FACT_WORDS[fact];
    return words === undefined ? `Recorded: ${fact}` : words(field(trace.data, fact));
  });
}

const RAISED = "RETRIAGE_UP_NEW_FACTS";
const LOWERED = "URGENCY_LOWERED_MITIGATED";

/** "Urgency raised to emergency": the new level is in the case patch the same event queued. */
function urgencyChange(trace: TraceRow, ctx: ConversationContext): string[] {
  const direction = urgencyDirection(reasonsOf(trace));
  if (direction === undefined) {
    return [];
  }
  const level = urgencyPatchedBy(ctx, trace.eventId);
  return [`Urgency ${direction}${level === undefined ? "" : ` to ${level}`}`];
}

function urgencyDirection(reasons: string[]): string | undefined {
  if (reasons.includes(RAISED)) {
    return "raised";
  }
  return reasons.includes(LOWERED) ? "lowered" : undefined;
}

function urgencyPatchedBy(ctx: ConversationContext, eventId: string | null): string | undefined {
  const patch = ctx.sources.outbox.find(
    (row) => row.kind === "patch_case" && row.causedByEventId === eventId,
  );
  const urgency = field(field(patch?.request, "body"), "urgency");
  return typeof urgency === "string" ? urgency : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}
