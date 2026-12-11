// Drafts the text of one outgoing message. The model phrases what the policy decided, from the
// facts given; the safety block (code) opens the message and the questions (from the
// understanding) close it, so neither can be paraphrased away; nor can the empathy line code
// puts after the greeting for an upset sender. Routine purposes never call the
// model (draft-routine.ts), every model draft is checked by code (draft-guard.ts), and when
// drafting fails or the guard rejects a draft, the purpose's plain template stands in.

import { z } from "zod";
import { checkDraft } from "./draft-guard";
import { SIGN_OFF } from "./draft-lines";
import { usesRoutineTemplate } from "./draft-routine";
import { templateMessage } from "./draft-templates";
import type { DraftedMessage, Drafter, DraftRequest, DraftResult } from "./draft-types";
import type { ChatModel } from "./model";
import { costUsd } from "./pricing";
import { buildDraftPrompt, DRAFT_SYSTEM } from "./prompts/draft";
import { generateStructured, type StructuredDeps } from "./structured";

const MAX_SUBJECT = 120;
/**
 * Drafting only words what code decided, so the model thinks little (the cost is mostly output
 * and thinking tokens). Portable AI SDK setting; Google maps it to its `thinkingLevel`.
 */
const DRAFT_REASONING = "low";
const MAX_BODY = 2_000;
const ROUTINE_TEMPLATE = "ROUTINE_TEMPLATE";
const GUARD_REJECTED = "DRAFT_GUARD_REJECTED";

const draftSchema = z.object({
  subject: z.string().min(1).max(MAX_SUBJECT).describe("A short, specific subject line."),
  body: z.string().min(1).max(MAX_BODY).describe("The email text, greeting to sign-off."),
});

export type DraftDeps = StructuredDeps & { model: ChatModel };

export async function draftMessage(request: DraftRequest, deps: DraftDeps): Promise<DraftResult> {
  if (usesRoutineTemplate(request)) {
    return { ...templateDraft(request), reasons: [ROUTINE_TEMPLATE] };
  }
  const result = await generateStructured(
    {
      model: deps.model,
      schema: draftSchema,
      system: DRAFT_SYSTEM,
      prompt: buildDraftPrompt(request),
      reasoning: DRAFT_REASONING,
    },
    deps,
  );
  const timing = { model: result.model, latencyMs: result.latencyMs };
  if (!result.ok) {
    return { ...templateDraft(request), ...timing, error: result.error, costUsd: null };
  }
  const spent = { usage: result.usage, costUsd: costUsd(result.model, result.usage) };
  const verdict = checkDraft(result.value, request);
  if (!verdict.ok) {
    const guard = { rule: verdict.rule, found: verdict.found };
    return { ...templateDraft(request), ...timing, ...spent, reasons: [GUARD_REJECTED], guard };
  }
  const message = withFixedText(request, result.value);
  return { message, source: "llm", ...timing, ...spent };
}

/** The drafter offline scenarios and tests use: the plain templates, no model. */
export const templateDrafter: Drafter = async (request) => templateDraft(request);

/** The plain template for the purpose: the fallback when drafting fails. */
function templateDraft(request: DraftRequest): DraftResult {
  const drafted = templateMessage(request.purpose, request.facts);
  return { message: withFixedText(request, drafted), source: "template", costUsd: 0 };
}

/**
 * The safety block first, the drafted text (with code's empathy line after its greeting), code's
 * notice, then the numbered questions; the sign-off, if the draft ends with it, moves to the very
 * end so the letter still reads in order.
 */
function withFixedText(request: DraftRequest, drafted: DraftedMessage): DraftedMessage {
  const questions = (request.questions ?? []).map((question, index) => `${index + 1}. ${question}`);
  const text = withEmpathy(request, drafted.body.trimEnd());
  const signed = text.endsWith(SIGN_OFF);
  const main = signed ? text.slice(0, -SIGN_OFF.length).trimEnd() : text;
  const parts = [
    request.safetyBlock,
    main,
    request.notice,
    questions.join("\n"),
    signed ? SIGN_OFF : undefined,
  ];
  const body = parts.filter((part) => part !== undefined && part !== "").join("\n\n");
  return { subject: drafted.subject, body };
}

/** Code's empathy line straight after the greeting, so it is the first thing they read from us. */
function withEmpathy(request: DraftRequest, body: string): string {
  const { empathy } = request;
  if (empathy === undefined) {
    return body;
  }
  const { greeting } = request.facts;
  if (!body.startsWith(greeting)) {
    return `${empathy}\n\n${body}`;
  }
  const rest = body.slice(greeting.length).trimStart();
  return `${greeting}\n\n${empathy}\n\n${rest}`;
}
