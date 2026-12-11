// The lookups the parts of a conversation share: who an actor id is, and where a trace sits in
// the thread. Built once per page from the case's sources, so each part stays a small function.

import { field } from "../format";
import type { TraceRow } from "../store";
import { anchorFor } from "./anchors";
import type { Placed } from "./conversation-types";
import type { CaseSources } from "./queries";

type Party = { name: string; role: string };

export type ConversationContext = {
  sources: CaseSources;
  parties: Map<string, Party>;
  /** A trace's sim time for sorting: the latest sim time seen up to it, in trace-id order. */
  orderMs: Map<number, number>;
  /** The first trace of each event: an event sorts where the agent first saw it. */
  firstTraceOf: Map<string, number>;
};

/** Sorts after everything the agent traced, when a row has no trace to sort by. */
export const LAST_SEQ = Number.MAX_SAFE_INTEGER;

const RECEIVED_STEP = "event.received";

export function conversationContext(sources: CaseSources): ConversationContext {
  const firstTraceOf = new Map<string, number>();
  for (const row of sources.traces) {
    if (row.eventId !== null && !firstTraceOf.has(row.eventId))
      firstTraceOf.set(row.eventId, row.id);
  }
  return {
    sources,
    parties: partiesOf(sources),
    orderMs: runningMaxSimMs(sources.traces),
    firstTraceOf,
  };
}

/**
 * Where a status row or our message sits: at its trace, shown at its sorting time, since an
 * outbox hook's trace can carry an older sim time than the step that caused it.
 */
export function placeAtTrace(ctx: ConversationContext, row: TraceRow): Placed {
  const sortMs = ctx.orderMs.get(row.id) ?? row.simMs ?? 0;
  return { simMs: sortMs, sortMs, seq: row.id, anchor: anchorFor.trace(row.id) };
}

/** "FlowFix Plumbing Ltd (contractor)", or the bare id when we never learnt a name. */
export function partyLabel(ctx: ConversationContext, actorId: string): string {
  const party = ctx.parties.get(actorId);
  return party === undefined ? actorId : `${party.name} (${party.role})`;
}

export function partyName(ctx: ConversationContext, actorId: string): string {
  return ctx.parties.get(actorId)?.name ?? actorId;
}

/**
 * Traces are written in the order the agent worked, but a few carry an older sim time (an
 * outbox hook reports the sim time of the last event it saw). The running maximum keeps "work
 * order created" after "contractor chosen".
 */
function runningMaxSimMs(traces: TraceRow[]): Map<number, number> {
  const orderMs = new Map<number, number>();
  let latest = 0;
  for (const row of [...traces].sort((a, b) => a.id - b.id)) {
    // Receiving an event is not working on it: a later arrival must not drag earlier work along.
    if (row.step !== RECEIVED_STEP) latest = Math.max(latest, row.simMs ?? latest);
    orderMs.set(row.id, Math.max(latest, row.simMs ?? 0));
  }
  return orderMs;
}

/** Names from the events' senders, then from the contractor rankings we traced. */
function partiesOf(sources: CaseSources): Map<string, Party> {
  const parties = new Map<string, Party>();
  for (const row of rankedContractors(sources.traces)) {
    parties.set(row.id, { name: row.name, role: "contractor" });
  }
  for (const event of sources.events) {
    if (event.actorId !== null && event.actorName !== null) {
      parties.set(event.actorId, { name: event.actorName, role: event.actorRole ?? "?" });
    }
  }
  return parties;
}

function rankedContractors(traces: TraceRow[]): { id: string; name: string }[] {
  const ranked = traces
    .filter((row) => row.step === "contractor.chosen")
    .flatMap((row) => asList(field(row.data, "ranked")));
  return ranked.flatMap((entry) => {
    const id = field(entry, "contractorId");
    const name = field(entry, "name");
    return typeof id === "string" && typeof name === "string" ? [{ id, name }] : [];
  });
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
