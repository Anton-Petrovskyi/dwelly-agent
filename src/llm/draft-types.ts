// The drafting vocabulary shared by the LLM drafter, its prompt and the plain templates: what a
// draft is asked to say, and what comes back. Kept apart so the templates need not import the
// model code.

import type { MessageFacts, MessagePurpose } from "../core/decision";
import type { TokenUsage } from "./structured";

/** The policy's facts plus who we write to, how we greet them, and the problem in one sentence. */
export type DraftFacts = MessageFacts & {
  recipientName: string;
  /** The opening line, decided by code ("Hi Priya,", "Hello,"). */
  greeting: string;
  issueSummary: string;
};

export type DraftRequest = {
  purpose: MessagePurpose;
  recipientRole: string;
  facts: DraftFacts;
  /** Deterministic safety text placed before the drafted text, never written by the model. */
  safetyBlock?: string;
  /** Questions appended after the drafted text as a numbered list, verbatim. */
  questions?: string[];
  /** A line code adds verbatim after the drafted text, before the questions. */
  notice?: string;
  /** An empathy line code puts verbatim straight after the greeting. */
  empathy?: string;
  /** A question the sender asked besides their report: the model answers it, never a template. */
  sideQuestion?: string;
};

export type DraftedMessage = { subject: string; body: string };

/** The finished message, and how it was written (for the `llm.draft` trace). */
export type DraftResult = {
  message: DraftedMessage;
  source: "llm" | "template";
  model?: string;
  latencyMs?: number;
  usage?: TokenUsage;
  /** USD: 0 for a template, null when a failed call's cost is unknown (src/llm/pricing.ts). */
  costUsd?: number | null;
  /** Why the template stood in, when drafting failed. */
  error?: string;
  /** Why a template was used without failing: `ROUTINE_TEMPLATE`, `DRAFT_GUARD_REJECTED`. */
  reasons?: string[];
  /** The guard rule a rejected model draft broke, and the text that broke it. */
  guard?: { rule: string; found: string };
};

export type Drafter = (request: DraftRequest) => Promise<DraftResult>;
