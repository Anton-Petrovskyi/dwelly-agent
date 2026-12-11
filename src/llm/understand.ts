// Understands one inbound message as Zod-validated facts (see understanding.ts), using the
// triage prompt built from the archive. It returns the prompt it sent alongside the result,
// so the caller can trace exactly what the model saw. Failures come back as values. How hard
// the model thinks is the caller's choice (LLM_UNDERSTAND_REASONING): thinking is billed as output.

import type { Reasoning } from "../config/env";
import type { ChatModel } from "./model";
import { buildMessagePrompt, type UnderstandInput } from "./prompts/message";
import type { TriagePrompt } from "./prompts/triage";
import { generateStructured, type StructuredDeps, type StructuredResult } from "./structured";
import { type Understanding, understandingSchemaFor } from "./understanding";

export type UnderstandDeps = StructuredDeps & {
  model: ChatModel;
  system: TriagePrompt;
  /** The contractor directory's trades; `trade` must be one of them. */
  trades: readonly string[];
  /** Left out: the provider's default. */
  reasoning?: Reasoning;
};

/** What the model was sent: the system prompt by version and hash, the user part in full. */
type SentPrompt = { systemVersion: string; systemHash: string; user: string };

export type UnderstandResult = StructuredResult<Understanding> & { prompt: SentPrompt };

export async function understandMessage(
  input: UnderstandInput,
  deps: UnderstandDeps,
): Promise<UnderstandResult> {
  const user = buildMessagePrompt(input);
  const request = {
    model: deps.model,
    schema: understandingSchemaFor(deps.trades),
    system: deps.system.text,
    prompt: user,
    reasoning: deps.reasoning,
  };
  const result = await generateStructured(request, deps);
  const prompt = { systemVersion: deps.system.version, systemHash: deps.system.hash, user };
  return { ...result, prompt };
}
