// `bun run llm:check`: proves the LLM setup works before anything depends on it. It checks the
// key is set (never printing it), lists the Gemini models this key can use, checks that every
// configured model (understand, escalate, draft) is one of them, and spends one output token on
// a probe call to each.

import { generateText } from "ai";
import { z } from "zod";
import { type LlmConfig, loadLlmConfig } from "../config/env";
import { describeError } from "../lib/describe-error";
import { createModel } from "./model";

const MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000";
const PROBE_TIMEOUT_MS = 30_000;

const modelListSchema = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      supportedGenerationMethods: z.array(z.string()).default([]),
    }),
  ),
});

async function main(): Promise<void> {
  const llm = loadLlmConfig();
  if (llm.geminiApiKey === undefined) {
    throw new Error("GEMINI_API_KEY is not set (add it to .env)");
  }
  const configured = [...new Set(Object.values(llm.models))];
  console.log(`Key: present. Provider: ${llm.provider}. Models: ${configured.join(", ")}`);
  const models = await listGenerativeModels(llm.geminiApiKey);
  console.log(`\nModels that support generateContent (${models.length}):`);
  for (const id of models) console.log(`  ${id}`);
  const missing = configured.filter((id) => !models.includes(id));
  if (missing.length > 0) {
    throw new Error(`Not in the list above: ${missing.join(", ")}`);
  }
  for (const id of configured) await probe(llm, id);
  console.log("\nllm:check PASSED");
}

/** Model ids (without the "models/" prefix) that can generate content. */
async function listGenerativeModels(apiKey: string): Promise<string[]> {
  const response = await fetch(MODELS_URL, { headers: { "x-goog-api-key": apiKey } });
  if (!response.ok) {
    throw new Error(`Listing models failed: HTTP ${response.status} ${await response.text()}`);
  }
  const { models } = modelListSchema.parse(await response.json());
  return models
    .filter((model) => model.supportedGenerationMethods.includes("generateContent"))
    .map((model) => model.name.replace(/^models\//, ""))
    .sort();
}

async function probe(llm: LlmConfig, modelId: string): Promise<void> {
  const startedAt = Date.now();
  const result = await generateText({
    model: createModel(llm, modelId),
    prompt: "Reply with the single word OK.",
    maxOutputTokens: 1,
    maxRetries: 0,
    timeout: PROBE_TIMEOUT_MS,
  });
  const latencyMs = Date.now() - startedAt;
  console.log(
    `\nProbe ${modelId}: ${latencyMs}ms, finish ${result.finishReason}, text "${result.text}"`,
  );
  console.log(`Usage: ${JSON.stringify(result.usage)}`);
}

main().catch((error: unknown) => {
  console.error(`llm:check FAILED: ${describeError(error)}`);
  process.exitCode = 1;
});
