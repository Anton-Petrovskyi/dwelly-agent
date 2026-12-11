// The typed rows of a case's conversation view: messages from others (left), our messages
// (right) and short status lines (centred). The builder makes them from stored rows and the
// view only renders them, so the two can be read and tested apart.

import type { StageJourney } from "./stage-journey";

/** Where a row sits in the thread. `sortMs` and `seq` order it; `simMs` is what is shown. */
export type Placed = {
  simMs: number | null;
  /** Sim time to sort by: never earlier than a trace the agent wrote before this one. */
  sortMs: number;
  /** Ties within the same sim time keep the order the agent worked in (trace ids). */
  seq: number;
  /** The row's anchor on the full timeline. */
  anchor: string;
};

export type InboundMessage = Placed & {
  kind: "in";
  /** Who wrote it, as coloured on the page: the actor id, else the name. */
  actorId: string;
  role: string;
  name: string;
  channel: string;
  subject: string;
  body: string;
  /** Merged with other fragments by the debounce before it was read. */
  merged: boolean;
};

export type OutboundMessage = Placed & {
  kind: "out";
  /** The recipient's actor id; their colour edges the message. */
  toId: string;
  to: string;
  purpose: string | null;
  subject: string;
  body: string;
  /** sent, queued, unknown, failed, or "not sent (dry run)". */
  delivery: string;
  /** "template" or "model", when the matching `llm.draft` trace says so. */
  writtenBy: string | null;
};

export type StatusRow = Placed & {
  kind: "status";
  text: string;
  /** Reason codes beside the text; the trace step when the step gave none. */
  codes: string[];
  /** A line that flags the case for a person. */
  flag: boolean;
};

export type ConversationItem = InboundMessage | OutboundMessage | StatusRow;

export type AttentionReason = { code: string; words: string };

/** The header card. A field with no value is left undefined and not shown. */
export type CaseHeader = {
  title: string;
  urgency: string;
  stage: string;
  status: string;
  contractor?: string;
  slot?: string;
  cost?: string;
  approved?: string;
  /** Empty unless the case is flagged for a person. */
  attention: AttentionReason[];
};

export type Conversation = {
  caseId: string;
  header: CaseHeader;
  journey: StageJourney;
  items: ConversationItem[];
};
