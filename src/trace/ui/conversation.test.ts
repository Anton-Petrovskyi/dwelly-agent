import { describe, expect, it } from "vitest";
import { plainWords } from "../attention-reasons";
import type { TraceRow } from "../store";
import { buildConversation } from "./conversation";
import type { ConversationItem } from "./conversation-types";
import type { CaseRow, CaseSources, EventRow, OutboxRow } from "./queries";

const ISO = "2026-12-10T09:00:00.000Z";
const CASE_ID = "case-1";

function caseRow(overrides: Partial<CaseRow> = {}): CaseRow {
  return {
    id: CASE_ID,
    worldCaseId: "w-1",
    title: "Leak under the sink",
    urgency: "medium",
    status: "open",
    stage: "awaiting_quote",
    propertyId: null,
    openedByEventId: "evt_1",
    needsAttention: false,
    job: null,
    relatedCaseId: null,
    hazards: null,
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  };
}

function message(id: string, simMs: number, overrides: Partial<EventRow> = {}): EventRow {
  return {
    id,
    cursor: simMs,
    type: "message.received",
    channel: "email",
    actorId: "tenant_ruth",
    actorRole: "tenant",
    actorName: "Ruth Okafor",
    simMs,
    occurredAt: ISO,
    payload: { subject: `subject ${id}`, body: `body ${id}` },
    receivedAt: ISO,
    processedAt: ISO,
    outcome: "handled",
    caseId: CASE_ID,
    attempts: 0,
    retryAt: null,
    groupId: null,
    ...overrides,
  };
}

let traceId = 0;
function trace(step: string, simMs: number, data: object, eventId: string | null = null): TraceRow {
  traceId += 1;
  return { id: traceId, step, simMs, data, eventId, caseId: CASE_ID, createdAt: ISO };
}

function sent(id: string, eventId: string | null, overrides: Partial<OutboxRow> = {}): OutboxRow {
  return {
    id,
    idempotencyKey: `${eventId}:message:sender:case_opened`,
    kind: "send_message",
    caseId: CASE_ID,
    causedByEventId: eventId,
    request: { actorId: "tenant_ruth", body: { subject: "Logged", body: `reply ${id}` } },
    status: "succeeded",
    attempts: 1,
    ambiguousFailures: 0,
    nextAttemptAt: null,
    responseStatus: 201,
    responseBody: null,
    error: null,
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  };
}

function enqueued(outboxId: string, simMs: number, eventId: string | null): TraceRow {
  return trace("outbox.enqueued", simMs, { outboxId, kind: "send_message" }, eventId);
}

function sources(parts: Partial<CaseSources>): CaseSources {
  return {
    case: caseRow(),
    title: "case-1: Leak",
    events: [],
    traces: [],
    outbox: [],
    workOrders: [],
    messages: [],
    ...parts,
  };
}

function statusTexts(items: ConversationItem[]): string[] {
  return items.flatMap((item) => (item.kind === "status" ? [item.text] : []));
}

const CHOSEN = {
  chosen: "c_A",
  ranked: [{ contractorId: "c_A", name: "FlowFix Plumbing", reason: "#1: plumber, rating 4.8" }],
  stagePath: ["awaiting_acceptance"],
  reasons: ["CONTRACTOR_CHOSEN"],
};

describe("buildConversation", () => {
  it("puts messages in and out in sim-time order", () => {
    const later = message("evt_2", 60_000, { actorId: "landlord", actorRole: "landlord" });
    const conversation = buildConversation(
      sources({
        events: [later, message("evt_1", 1_000)],
        traces: [
          trace("event.received", 1_000, {}, "evt_1"),
          enqueued("o1", 1_000, "evt_1"),
          trace("event.received", 60_000, {}, "evt_2"),
        ],
        outbox: [sent("o1", "evt_1")],
      }),
    );

    const order = conversation.items.map((item) => `${item.kind}:${item.anchor}`);
    expect(order).toEqual(["in:event-evt_1", "out:outbox-o1", "in:event-evt_2"]);
  });

  it("turns stage changes, the contractor choice and work-order answers into status rows", () => {
    const conversation = buildConversation(
      sources({
        traces: [
          trace("policy.decided", 1_000, {
            stagePath: ["triage", "selecting_contractor"],
            reasons: ["CASE_OPENED_FOR_CONTRACTOR"],
          }),
          trace("case.created_in_world", 1_000, { worldCaseId: "w-1" }),
          trace("contractor.chosen", 2_000, CHOSEN),
          trace("work_order.created_in_world", 2_000, { workOrderId: "case-1/wo-1" }),
          trace("work_order.decided", 3_000, {
            contractorId: "c_A",
            stagePath: ["awaiting_quote"],
            reasons: ["CONTRACTOR_ACCEPTED"],
          }),
        ],
        workOrders: [],
      }),
    );

    expect(statusTexts(conversation.items)).toEqual([
      "Stage: new → triage → selecting_contractor",
      "Case opened in the world (w-1)",
      "Contractor chosen: FlowFix Plumbing (#1: plumber, rating 4.8)",
      "Stage: selecting_contractor → awaiting_acceptance",
      "Work order created (case-1/wo-1)",
      "Work order accepted by FlowFix Plumbing",
      "Stage: awaiting_acceptance → awaiting_quote",
    ]);
    expect(conversation.journey).toMatchObject({
      previous: ["triage", "selecting_contractor", "awaiting_acceptance"],
      current: "awaiting_quote",
    });
  });

  it("records cost, approval and slot facts, and a world case update", () => {
    const resolved = message("evt_9", 9_000, {
      type: "case.updated",
      caseId: null,
      payload: { case_id: "w-1", changes: { status: "resolved" } },
    });
    const facts = {
      facts: ["cost_estimate_gbp", "slot"],
      cost_estimate_gbp: 180,
      slot: "Thu 9-11",
    };
    const conversation = buildConversation(
      sources({ events: [resolved], traces: [trace("work_order.recorded", 5_000, facts)] }),
    );

    expect(statusTexts(conversation.items)).toEqual([
      "Cost recorded: £180",
      "Slot agreed: Thu 9-11",
      "World case updated: status → resolved",
    ]);
  });

  it("leaves outbox noise, intake steps and the model's internals out of the thread", () => {
    const conversation = buildConversation(
      sources({
        traces: [
          trace("intake.screened", 1_000, { reasons: ["SCREEN_CLEAN"] }),
          trace("llm.understand", 1_000, { ok: true }),
          trace("outbox.attempt", 1_000, { kind: "patch_case" }),
          trace("outbox.result", 1_000, { kind: "patch_case" }),
          trace("event.processed", 1_000, { outcome: "handled" }),
        ],
        outbox: [sent("o2", "evt_1", { kind: "patch_case", request: { body: {} } })],
      }),
    );

    expect(conversation.items).toEqual([]);
  });

  it("marks a message a dry run never sent as 'not sent (dry run)' and names its writer", () => {
    const conversation = buildConversation(
      sources({
        traces: [
          trace(
            "llm.draft",
            1_000,
            { to: "tenant_ruth", purpose: "case_opened", source: "template" },
            "evt_1",
          ),
          enqueued("o1", 1_000, "evt_1"),
        ],
        outbox: [sent("o1", "evt_1", { status: "skipped_dry_run" })],
        messages: [
          {
            id: "evt_1:message:sender:case_opened",
            caseId: CASE_ID,
            actorId: "tenant_ruth",
            stage: "selecting_contractor",
            purpose: "case_opened",
            proactive: false,
            simMs: 1_000,
            empathy: false,
            createdAt: ISO,
          },
        ],
      }),
    );

    expect(conversation.items).toMatchObject([
      {
        kind: "out",
        delivery: "not sent (dry run)",
        purpose: "case_opened",
        writtenBy: "template",
      },
    ]);
  });

  it("shows a flagged case's reasons in plain words, in the header and as a status row", () => {
    const silent = {
      kind: "landlord_silent",
      round: 2,
      stagePath: [],
      reasons: ["LANDLORD_SILENT_NEEDS_ATTENTION"],
    };
    const conversation = buildConversation(
      sources({
        case: caseRow({ needsAttention: true }),
        traces: [trace("timer.fired", 50_000, silent)],
      }),
    );

    const words = plainWords("LANDLORD_SILENT_NEEDS_ATTENTION");
    expect(conversation.header.attention).toEqual([
      { code: "LANDLORD_SILENT_NEEDS_ATTENTION", words },
    ]);
    expect(conversation.items).toMatchObject([
      { kind: "status", flag: true, text: `Flagged for a person: ${words}` },
    ]);
  });

  it("names a chase sent by a timer and a contractor let go", () => {
    const chase = {
      kind: "contractor_silent",
      round: 1,
      stagePath: [],
      reasons: ["CHASE_CONTRACTOR_SILENT"],
    };
    const release = { ...chase, round: 2, reasons: ["ABANDON_CONTRACTOR_SILENT"] };
    const conversation = buildConversation(
      sources({
        traces: [trace("timer.fired", 1_000, chase), trace("timer.fired", 2_000, release)],
      }),
    );

    expect(statusTexts(conversation.items)).toEqual([
      "Chase sent: the contractor has not answered the work order",
      "Contractor let go: no answer, even after a chase",
    ]);
  });

  it("keeps a step traced with an older sim time after the step that caused it", () => {
    const conversation = buildConversation(
      sources({
        traces: [
          trace("contractor.chosen", 21_000, { ...CHOSEN, stagePath: [] }),
          trace("work_order.created_in_world", 1_000, { workOrderId: "case-1/wo-1" }),
        ],
      }),
    );

    expect(conversation.items.map((item) => item.simMs)).toEqual([21_000, 21_000]);
  });

  it("marks a fragment merged by the debounce", () => {
    const conversation = buildConversation(
      sources({
        events: [
          message("evt_5", 1_000, { groupId: "evt_5" }),
          message("evt_6", 2_000, { groupId: "evt_5" }),
          message("evt_7", 3_000),
        ],
      }),
    );

    expect(conversation.items.map((item) => item.kind === "in" && item.merged)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("fills the header from the case and its latest work order", () => {
    const order = {
      id: "case-1/wo-1",
      worldWorkOrderId: "wo-w",
      caseId: CASE_ID,
      contractorId: "c_A",
      status: "accepted" as const,
      slot: "Thu 9-11",
      proposedSlot: null,
      costEstimateGbp: 180,
      optionCostsGbp: null,
      landlordApproved: true,
      createdAt: ISO,
      updatedAt: ISO,
    };
    const conversation = buildConversation(
      sources({ workOrders: [order], traces: [trace("contractor.chosen", 1_000, CHOSEN)] }),
    );

    expect(conversation.header).toMatchObject({
      contractor: "FlowFix Plumbing",
      slot: "Thu 9-11",
      cost: "£180",
      approved: "approved",
      attention: [],
    });
  });
});
