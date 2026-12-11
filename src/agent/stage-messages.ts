// Drafts the messages a contractor-stage step decided on. Each names its recipient by role (the
// reporter, the contractor on the order, the landlord we wait on); the caller says who those
// people are. Every message is about the case, so the case title is its summary. A message
// whose recipient is unknown is dropped and traced, as for a message decision.

import type { MessageAction } from "../core/decision";
import { CONTRACTOR_ROLE } from "../core/roles";
import type { Drafter } from "../llm/draft-types";
import type { TraceSink } from "../trace/store";
import type { CaseRow, Person } from "./case-store";
import { draftTo, type Parties, partyFor, type ReadyMessage } from "./outgoing";

const DEFAULT_CONTRACTOR_NAME = "the contractor";

type StageMessageDeps = { draft: Drafter; trace: TraceSink };

export async function prepareStageMessages(
  messages: readonly MessageAction[],
  about: { caseRow: CaseRow; parties: Parties },
  deps: StageMessageDeps,
): Promise<ReadyMessage[]> {
  const ready: ReadyMessage[] = [];
  for (const action of messages) {
    const recipient = partyFor(action, about.parties);
    if (recipient === undefined) {
      deps.trace("message.skipped", { to: action.to, purpose: action.purpose, why: "no actor id" });
      continue;
    }
    ready.push(await draftTo(recipient, action, { issueSummary: about.caseRow.title, ...deps }));
  }
  return ready;
}

/** A contractor as a recipient, named from the directory, else as the event named them. */
export function contractorPerson(
  contractorId: string,
  directory: readonly { id: string; name: string }[],
  fallbackName = DEFAULT_CONTRACTOR_NAME,
): Person {
  const listed = directory.find((contractor) => contractor.id === contractorId);
  return {
    actorId: contractorId,
    name: listed?.name ?? fallbackName,
    role: CONTRACTOR_ROLE,
  };
}
