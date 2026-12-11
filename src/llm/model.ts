// The one place that knows which LLM provider we use. Everything else takes a ChatModel, so
// switching provider (Anthropic later, if the user adds a key) is one registry entry here and
// one env value. This is the only file that imports a provider package.

import { createGoogle } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import type { LlmConfig } from "../config/env";

/** A model object (not a gateway id string), so callers can read `modelId` for traces. */
export type ChatModel = Exclude<LanguageModel, string>;

type ModelFactory = (llm: LlmConfig, modelId: string) => ChatModel;

const PROVIDERS: Readonly<Record<LlmConfig["provider"], ModelFactory>> = {
  google: googleModel,
};

/** One model of the configured provider; `modelId` is one of `llm.models` (or an eval's override). */
export function createModel(llm: LlmConfig, modelId: string): ChatModel {
  return PROVIDERS[llm.provider](llm, modelId);
}

function googleModel(llm: LlmConfig, modelId: string): ChatModel {
  if (llm.geminiApiKey === undefined) {
    throw new Error("GEMINI_API_KEY is required when LLM_PROVIDER=google");
  }
  return createGoogle({ apiKey: llm.geminiApiKey })(modelId);
}
