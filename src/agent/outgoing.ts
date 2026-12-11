// Gets the policy's actions ready to enqueue: each message action learns who it goes to (the
// sender, or one of the case's parties: its reporter, the contractor on the order, the
// landlord) and gets its text. Drafting may call the LLM, so it
// happens before the decision commits; every draft is traced with how it was written. A
// message with nobody to send it to is dropped and traced.

import type { Action, MessageAction } from "../core/decision";
import { factsForRole } from "../core/fact-access";
import { UNKNOWN_NAME, UNKNOWN_ROLE } from "../core/roles";
import { greetingFor } from "../llm/draft-lines";
import type { Drafter, DraftResult } from "../llm/draft-types";
import type { Understanding } from "../llm/understanding";
import type { TraceSink } from "../trace/store";
import type { CaseRow, Person } from "./case-store";
import type { StoredEvent } from "./event-store";

/** A message with its recipient and finished text. */
export type ReadyMessage = {
  type: "send";
  action: MessageAction;
  recipient: Person;
  drafted: DraftResult;
};

export type ReadyAction = Exclude<Action, MessageAction> | ReadyMessage;

/** The people a decision may write to besides the sender. */
export type Parties = { reporter?: Person; contractor?: Person; landlord?: Person };

type OutgoingInput = {
  event: StoredEvent;
  understanding: Understanding;
  caseRow: CaseRow | undefined;
  parties: Parties;
  actions: Action[];
};

type OutgoingDeps = { draft: Drafter; trace: TraceSink };

export async function prepareActions(
  input: OutgoingInput,
  deps: OutgoingDeps,
): Promise<ReadyAction[]> {
  const ready: ReadyAction[] = [];
  for (const action of input.actions) {
    if (action.type !== "message") {
      ready.push(action);
      continue;
    }
    const message = await prepareMessage(action, input, deps);
    if (message !== undefined) ready.push(message);
  }
  return ready;
}

async function prepareMessage(
  action: MessageAction,
  input: OutgoingInput,
  deps: OutgoingDeps,
): Promise<ReadyMessage | undefined> {
  const recipient = recipientOf(action, input);
  if (recipient === undefined) {
    deps.trace("message.skipped", { to: action.to, purpose: action.purpose, why: "no actor id" });
    return undefined;
  }
  const asked = action.to === "sender" ? input.understanding.side_question : null;
  const issueSummary = summaryFor(action, input);
  return draftTo(recipient, action, { issueSummary, sideQuestion: asked ?? undefined, ...deps });
}

/** `sideQuestion`: what the sender asked besides their report, for a reply to them. */
type DraftDeps = OutgoingDeps & { issueSummary: string; sideQuestion?: string };

/**
 * Drafts one message to a known recipient and traces how it was written. Only the facts the
 * recipient's role may know reach the drafter (src/core/fact-access.ts), template or model.
 */
export async function draftTo(
  recipient: Person,
  action: MessageAction,
  { issueSummary, sideQuestion, draft, trace }: DraftDeps,
): Promise<ReadyMessage> {
  const { facts, withheld } = factsForRole(recipient.role, action.facts);
  const drafted = await draft({
    purpose: action.purpose,
    recipientRole: recipient.role,
    facts: {
      ...facts,
      recipientName: recipient.name,
      greeting: greetingFor(recipient.name, recipient.role),
      issueSummary,
    },
    safetyBlock: action.safetyBlock,
    questions: action.questions,
    notice: action.notice,
    empathy: action.empathy,
    sideQuestion,
  });
  const { message, ...how } = drafted;
  trace("llm.draft", { to: recipient.actorId, purpose: action.purpose, withheld, ...how });
  return { type: "send", action, recipient, drafted };
}

function recipientOf(action: MessageAction, input: OutgoingInput): Person | undefined {
  return action.to === "sender" ? senderOf(input.event) : partyFor(action, input.parties);
}

/** The party a message names; the sender is not a party (only an event has one). */
export function partyFor(action: MessageAction, parties: Parties): Person | undefined {
  return action.to === "sender" ? undefined : parties[action.to];
}

function senderOf(event: StoredEvent): Person | undefined {
  if (event.actorId === null) {
    return undefined;
  }
  const role = event.actorRole ?? UNKNOWN_ROLE;
  return { actorId: event.actorId, name: event.actorName ?? UNKNOWN_NAME, role };
}

/**
 * The problem in one sentence: a sender reporting one hears about what they said; anyone else
 * (and a sender answering a question, cancelling or pushing back) about the case's problem.
 */
function summaryFor(action: MessageAction, input: OutgoingInput): string {
  const ownReport = action.to === "sender" && input.understanding.is_maintenance_report;
  if (ownReport || input.caseRow === undefined) {
    return input.understanding.issue_summary;
  }
  return input.caseRow.title;
}
