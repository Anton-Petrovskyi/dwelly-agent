// Which of our cases does a message belong to? One real-world problem must stay one case: a
// tenant writing again stays on their case, a neighbour describing the same problem is linked
// to it (never a duplicate), and a different problem gets a case of its own. The LLM may name a
// case (`related_case_id`), but only one of the open cases we listed counts; likewise a problem
// that came back (`recurrence_of_case_id`) links the new case to one of the sender's recently
// closed cases we listed. Pure: the caller reads the candidates from the db.

import { CONTRACTOR_ROLE, LANDLORD_ROLE } from "../core/roles";
import type { Understanding } from "../llm/understanding";
import type { CaseRow } from "./case-store";
import type { CaseContext } from "./conversation";

export type RouteReason =
  | "ROUTE_OWN_CASE"
  | "ROUTE_ANSWER_TO_OUR_QUESTION"
  | "ROUTE_NEW_PROBLEM"
  | "ROUTE_NEW_REPORT"
  | "ROUTE_LINKED_NEIGHBOUR"
  | "ROUTE_NAMED_CASE"
  | "ROUTE_CONTRACTOR_WORK_ORDER"
  | "ROUTE_AWAITING_LANDLORD"
  | "ROUTE_ONLY_OPEN_CASE"
  | "ROUTE_LLM_MATCH"
  | "ROUTE_NO_CASE"
  | "ROUTE_UNKNOWN_CASE_ID_IGNORED"
  | "RECURRENCE_OF_CLOSED_CASE";

/**
 * `caseId` undefined: no case yet (a reporter's new problem) or none at all (anyone else).
 * `relatedCaseId`: the closed case a new one is a recurrence of.
 */
export type Route = { caseId: string | undefined; reasons: RouteReason[]; relatedCaseId?: string };

export type RouteInput = CaseContext & {
  actorRole: string;
  /** A world case id the payload names (ASSUMED: the world's own messages carry `case_id`). */
  namedWorldCaseId: string | undefined;
  /** For a contractor: the cases of their pending or accepted work orders. */
  workOrderCaseIds: readonly string[];
  understanding: Understanding;
};

const COUNTERPARTY_ROLES = [LANDLORD_ROLE, CONTRACTOR_ROLE];
/** Our own case, never in the world, that we passed to the landlord to decide. */
const IMPROVEMENT_STAGE = "improvement_request";
/**
 * Stages where we are waiting for the reporter: their next report answers us (our questions,
 * self-fix steps, a proposed visit time, or whether the finished work holds).
 */
const AWAITING_REPORTER = ["clarifying", "self_fix_guidance", "scheduling", "resolved"];

export function routeMessage(input: RouteInput): Route {
  const match = llmMatch(input);
  if (COUNTERPARTY_ROLES.includes(input.actorRole)) {
    const route = routeCounterparty(input, match.caseRow);
    return { ...route, reasons: [...match.reasons, ...route.reasons] };
  }
  const route = routeReporter(input, match.caseRow);
  const recurrence = route.caseId === undefined ? recurrenceOf(input) : NO_RECURRENCE;
  const reasons = [...match.reasons, ...route.reasons, ...recurrence.reasons];
  return { ...route, reasons, relatedCaseId: recurrence.relatedCaseId };
}

const NO_RECURRENCE = { relatedCaseId: undefined, reasons: [] };

/** A new case for a problem that came back: linked to the closed case named, if we listed it. */
function recurrenceOf({ understanding, closed }: RouteInput) {
  const id = understanding.recurrence_of_case_id;
  if (id === null) {
    return NO_RECURRENCE;
  }
  const listed = closed.find((row) => row.caseRow.id === id);
  if (listed === undefined) {
    return { relatedCaseId: undefined, reasons: ["ROUTE_UNKNOWN_CASE_ID_IGNORED" as const] };
  }
  return { relatedCaseId: id, reasons: ["RECURRENCE_OF_CLOSED_CASE" as const] };
}

/** The open case the understanding names; an id we never listed is ignored and traced. */
function llmMatch({ understanding, open }: RouteInput) {
  const id = understanding.related_case_id;
  if (id === null) {
    return { caseRow: undefined, reasons: [] };
  }
  const caseRow = open.find((row) => row.id === id);
  const reasons: RouteReason[] = caseRow === undefined ? ["ROUTE_UNKNOWN_CASE_ID_IGNORED"] : [];
  return { caseRow, reasons };
}

function routeReporter(input: RouteInput, matched: CaseRow | undefined): Route {
  const { ownCase, understanding } = input;
  if (ownCase === undefined) {
    return matched === undefined
      ? to(undefined, "ROUTE_NEW_REPORT")
      : to(matched, "ROUTE_LINKED_NEIGHBOUR");
  }
  if (matched !== undefined && matched.id !== ownCase.id) {
    return to(matched, "ROUTE_LINKED_NEIGHBOUR");
  }
  if (matched !== undefined || !understanding.is_maintenance_report) {
    return to(ownCase, "ROUTE_OWN_CASE");
  }
  if (AWAITING_REPORTER.includes(ownCase.stage)) {
    return to(ownCase, "ROUTE_ANSWER_TO_OUR_QUESTION");
  }
  return to(undefined, "ROUTE_NEW_PROBLEM");
}

/**
 * Landlords and contractors only know cases that exist in the world, and a landlord also the
 * improvement requests we passed to them. A contractor writes about the job we gave them, so
 * their work orders decide first. What the message itself points at (the case it names, then
 * the LLM's match) beats a guess from stage or recency.
 */
function routeCounterparty(input: RouteInput, matched: CaseRow | undefined): Route {
  const known = input.open.filter((row) => knownTo(input.actorRole, row));
  const ordered = routeByOrders(input, known, matched);
  if (ordered !== undefined) return ordered;
  const named = known.find((row) => row.worldCaseId === input.namedWorldCaseId);
  if (named !== undefined) return to(named, "ROUTE_NAMED_CASE");
  const matchedKnown = known.find((row) => row.id === matched?.id);
  if (matchedKnown !== undefined) return to(matchedKnown, "ROUTE_LLM_MATCH");
  const awaiting = known.filter((row) => row.stage === "awaiting_landlord");
  if (input.actorRole === LANDLORD_ROLE && awaiting.length === 1) {
    return to(awaiting[0], "ROUTE_AWAITING_LANDLORD");
  }
  if (known.length === 1) return to(known[0], "ROUTE_ONLY_OPEN_CASE");
  return to(undefined, "ROUTE_NO_CASE");
}

/** A case the counterparty knows of: one in the world, or an improvement told to a landlord. */
function knownTo(actorRole: string, row: CaseRow): boolean {
  const toldLandlord = actorRole === LANDLORD_ROLE && row.stage === IMPROVEMENT_STAGE;
  return row.worldCaseId !== null || toldLandlord;
}

/**
 * Among a contractor's own order cases: the one named, then the LLM's match, then their only
 * one. With several and no pointer, undefined: the newest order is not a reason.
 */
function routeByOrders(input: RouteInput, inWorld: CaseRow[], matched: CaseRow | undefined) {
  const theirs = inWorld.filter((row) => input.workOrderCaseIds.includes(row.id));
  const named = theirs.find((row) => row.worldCaseId === input.namedWorldCaseId);
  if (named !== undefined) return to(named, "ROUTE_NAMED_CASE");
  const llm = theirs.find((row) => row.id === matched?.id);
  if (llm !== undefined) return to(llm, "ROUTE_LLM_MATCH");
  return theirs.length === 1 ? to(theirs[0], "ROUTE_CONTRACTOR_WORK_ORDER") : undefined;
}

function to(caseRow: CaseRow | undefined, reason: RouteReason): Route {
  return { caseId: caseRow?.id, reasons: [reason] };
}
