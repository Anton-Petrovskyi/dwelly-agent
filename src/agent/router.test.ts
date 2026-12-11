import { describe, expect, it } from "vitest";
import type { Understanding } from "../llm/understanding";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import type { CaseRow } from "./case-store";
import { type RouteInput, routeMessage } from "./router";

function caseRow(id: string, overrides: Partial<CaseRow> = {}): CaseRow {
  const at = "2026-12-10T09:00:00.000Z";
  return {
    id,
    worldCaseId: `world-${id}`,
    title: `Problem ${id}`,
    urgency: "medium",
    status: "open",
    stage: "selecting_contractor",
    propertyId: null,
    openedByEventId: `evt-${id}`,
    needsAttention: false,
    job: null,
    relatedCaseId: null,
    hazards: null,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

const LEAK = caseRow("case-1");
const NOISE = caseRow("case-2", { worldCaseId: null, stage: "out_of_scope" });

function route(understanding: Partial<Understanding>, overrides: Partial<RouteInput> = {}) {
  return routeMessage({
    actorRole: "tenant",
    namedWorldCaseId: undefined,
    workOrderCaseIds: [],
    ownCase: undefined,
    open: [LEAK, NOISE],
    closed: [],
    understanding: { ...LEAK_UNDERSTANDING, ...understanding },
    ...overrides,
  });
}

describe("router: reporters", () => {
  it("keeps a tenant writing about their case on it", () => {
    expect(route({ related_case_id: "case-1" }, { ownCase: LEAK })).toEqual({
      caseId: "case-1",
      reasons: ["ROUTE_OWN_CASE"],
    });
  });

  it("keeps a tenant's thank-you on their case", () => {
    const thanks = { is_maintenance_report: false, requires_response: false };

    expect(route(thanks, { ownCase: LEAK }).caseId).toBe("case-1");
  });

  it("gives a tenant's different problem a new case", () => {
    expect(route({ related_case_id: null }, { ownCase: LEAK })).toEqual({
      caseId: undefined,
      reasons: ["ROUTE_NEW_PROBLEM"],
    });
  });

  it("treats a report while we wait on the tenant's time or sign-off as their answer", () => {
    const scheduling = caseRow("case-4", { stage: "scheduling" });
    const resolved = caseRow("case-5", { stage: "resolved" });

    expect(route({}, { ownCase: scheduling }).reasons).toEqual(["ROUTE_ANSWER_TO_OUR_QUESTION"]);
    expect(route({}, { ownCase: resolved }).reasons).toEqual(["ROUTE_ANSWER_TO_OUR_QUESTION"]);
  });

  it("treats a report after our questions as the answer, even when no case is named", () => {
    const clarifying = caseRow("case-3", { worldCaseId: null, stage: "clarifying" });

    expect(route({}, { ownCase: clarifying }).reasons).toEqual(["ROUTE_ANSWER_TO_OUR_QUESTION"]);
  });

  it("links a neighbour describing the same problem, never a duplicate", () => {
    expect(route({ related_case_id: "case-1" })).toEqual({
      caseId: "case-1",
      reasons: ["ROUTE_LINKED_NEIGHBOUR"],
    });
  });

  it("ignores a case id we never listed, traces it, and opens a new case", () => {
    expect(route({ related_case_id: "case-99" })).toEqual({
      caseId: undefined,
      reasons: ["ROUTE_UNKNOWN_CASE_ID_IGNORED", "ROUTE_NEW_REPORT"],
    });
  });
});

describe("router: landlords and contractors", () => {
  const landlord = { actorRole: "landlord" };

  it("prefers the world case the message names", () => {
    const second = caseRow("case-3");

    const routed = route(
      {},
      { ...landlord, open: [LEAK, second], namedWorldCaseId: "world-case-3" },
    );

    expect(routed).toEqual({ caseId: "case-3", reasons: ["ROUTE_NAMED_CASE"] });
  });

  it("routes a contractor to the case of their work order, before the case a payload names", () => {
    const open = [LEAK, caseRow("case-3")];
    const contractor = { actorRole: "contractor", open, namedWorldCaseId: "world-case-1" };

    const routed = route({}, { ...contractor, workOrderCaseIds: ["case-3"] });

    expect(routed).toEqual({ caseId: "case-3", reasons: ["ROUTE_CONTRACTOR_WORK_ORDER"] });
  });

  it("uses the only case the world knows about, ignoring cases it never saw", () => {
    expect(route({}, landlord)).toEqual({ caseId: "case-1", reasons: ["ROUTE_ONLY_OPEN_CASE"] });
  });

  it("uses the case awaiting the landlord", () => {
    const waiting = caseRow("case-3", { stage: "awaiting_landlord" });

    expect(route({}, { ...landlord, open: [LEAK, waiting] }).reasons).toEqual([
      "ROUTE_AWAITING_LANDLORD",
    ]);
  });

  it("routes a landlord's answer to the case the LLM matched, not the one awaiting them", () => {
    const waiting = caseRow("case-1", { stage: "awaiting_landlord" });
    const other = caseRow("case-3", { stage: "awaiting_quote" });
    const open = [waiting, other];

    expect(route({ related_case_id: "case-3" }, { ...landlord, open })).toEqual({
      caseId: "case-3",
      reasons: ["ROUTE_LLM_MATCH"],
    });
    expect(route({ related_case_id: "case-1" }, { ...landlord, open }).caseId).toBe("case-1");
    expect(route({}, { ...landlord, open }).reasons).toEqual(["ROUTE_AWAITING_LANDLORD"]);
  });

  it("routes a contractor with several live orders by the case named, then the LLM, never by recency", () => {
    const open = [LEAK, caseRow("case-3"), caseRow("case-4")];
    const contractor = { actorRole: "contractor", open, workOrderCaseIds: ["case-3", "case-1"] };

    const named = route({}, { ...contractor, namedWorldCaseId: "world-case-1" });
    const matched = route({ related_case_id: "case-1" }, contractor);
    const unclear = route({}, contractor);

    expect(named).toEqual({ caseId: "case-1", reasons: ["ROUTE_NAMED_CASE"] });
    expect(matched).toEqual({ caseId: "case-1", reasons: ["ROUTE_LLM_MATCH"] });
    expect(unclear).toEqual({ caseId: undefined, reasons: ["ROUTE_NO_CASE"] });
  });

  it("falls back to the LLM's match, else no case", () => {
    const open = [LEAK, caseRow("case-3")];

    expect(route({ related_case_id: "case-3" }, { ...landlord, open }).caseId).toBe("case-3");
    expect(route({}, { ...landlord, open })).toEqual({
      caseId: undefined,
      reasons: ["ROUTE_NO_CASE"],
    });
  });

  it("routes a landlord to the improvement request we passed them, though it is not in the world", () => {
    const wish = caseRow("case-4", { worldCaseId: null, stage: "improvement_request" });

    expect(route({}, { ...landlord, open: [wish, NOISE] })).toEqual({
      caseId: "case-4",
      reasons: ["ROUTE_ONLY_OPEN_CASE"],
    });
    expect(route({}, { actorRole: "contractor", open: [wish] }).caseId).toBeUndefined();
  });
});

describe("router: a problem that came back", () => {
  const CLOSED = caseRow("case-9", { stage: "closed", status: "closed" });
  const closed = [{ caseRow: CLOSED, closedSimMs: 0, contractorId: "c_A" }];

  it("links a new case to the closed case the understanding names", () => {
    const again = route({ recurrence_of_case_id: "case-9" }, { closed });

    expect(again).toEqual({
      caseId: undefined,
      relatedCaseId: "case-9",
      reasons: ["ROUTE_NEW_REPORT", "RECURRENCE_OF_CLOSED_CASE"],
    });
  });

  it("ignores a recurrence id we never listed", () => {
    const again = route({ recurrence_of_case_id: "case-77" }, { closed });

    expect(again.relatedCaseId).toBeUndefined();
    expect(again.reasons).toEqual(["ROUTE_NEW_REPORT", "ROUTE_UNKNOWN_CASE_ID_IGNORED"]);
  });

  it("keeps a message about the sender's own open case on it, recurrence or not", () => {
    const again = route(
      { recurrence_of_case_id: "case-9", related_case_id: "case-1" },
      {
        ownCase: LEAK,
        closed,
      },
    );

    expect(again).toMatchObject({ caseId: "case-1", relatedCaseId: undefined });
  });
});
