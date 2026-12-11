// The single door to the LLM: a schema in, a Zod-validated value (or an error) out, with the
// model, latency and tokens every trace needs. It retries once (after the wait a Gemini 429
// asks for, else a short backoff) and never throws, so a flaky model can't crash the loop.
// The SDK's own retries are off, so "one retry" means exactly one.

import { APICallError, generateText, type LanguageModelUsage, Output } from "ai";
import type { z } from "zod";
import type { Reasoning } from "../config/env";
import { describeError } from "../lib/describe-error";
import type { ChatModel } from "./model";

const MAX_ATTEMPTS = 2;
const BACKOFF_MS = 1_000;
const MAX_RATE_LIMIT_WAIT_MS = 60_000;
const CALL_TIMEOUT_MS = 60_000;
const HTTP_TOO_MANY_REQUESTS = 429;
const MS_PER_SECOND = 1_000;
/** Gemini puts the wait in the error body: `"retryDelay": "17s"`. */
const RETRY_DELAY_PATTERN = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/;

type StructuredRequest<T> = {
  model: ChatModel;
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  /** How hard the model thinks; left out, the provider's default. */
  reasoning?: Reasoning;
};

export type StructuredDeps = { now: () => number; sleep: (ms: number) => Promise<void> };

/** `cachedInputTokens`: the part of the input an implicit cache served (when reported). */
export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens?: number;
};

export type StructuredResult<T> =
  | { ok: true; value: T; model: string; latencyMs: number; usage: TokenUsage; attempts: number }
  | { ok: false; error: string; model: string; latencyMs: number; attempts: number };

type Attempt<T> = { ok: true; value: T; usage: TokenUsage } | { ok: false; error: unknown };

export async function generateStructured<T>(
  request: StructuredRequest<T>,
  deps: StructuredDeps,
): Promise<StructuredResult<T>> {
  const startedAt = deps.now();
  const model = request.model.modelId;
  let attempt = await callOnce(request);
  let attempts = 1;
  while (!attempt.ok && attempts < MAX_ATTEMPTS) {
    await deps.sleep(retryDelayMs(attempt.error));
    attempt = await callOnce(request);
    attempts += 1;
  }
  const latencyMs = deps.now() - startedAt;
  if (!attempt.ok) {
    return { ok: false, error: describeError(attempt.error), model, latencyMs, attempts };
  }
  return { ok: true, value: attempt.value, usage: attempt.usage, model, latencyMs, attempts };
}

async function callOnce<T>(request: StructuredRequest<T>): Promise<Attempt<T>> {
  try {
    const result = await generateText({
      model: request.model,
      instructions: request.system,
      prompt: request.prompt,
      output: Output.object({ schema: request.schema }),
      reasoning: request.reasoning,
      maxRetries: 0,
      timeout: CALL_TIMEOUT_MS,
    });
    return { ok: true, value: result.output, usage: tokenUsage(result.usage) };
  } catch (error) {
    return { ok: false, error };
  }
}

function tokenUsage(usage: LanguageModelUsage): TokenUsage {
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    totalTokens: usage.totalTokens ?? 0,
    cachedInputTokens: usage.inputTokenDetails.cacheReadTokens ?? 0,
  };
}

/** How long to wait before the retry: what a 429 asks for (capped), else a short backoff. */
export function retryDelayMs(error: unknown): number {
  if (!APICallError.isInstance(error) || error.statusCode !== HTTP_TOO_MANY_REQUESTS) {
    return BACKOFF_MS;
  }
  const askedMs = retryAfterHeaderMs(error) ?? retryDelayInBodyMs(error);
  return Math.min(askedMs ?? BACKOFF_MS, MAX_RATE_LIMIT_WAIT_MS);
}

function retryAfterHeaderMs(error: APICallError): number | undefined {
  const seconds = Number(error.responseHeaders?.["retry-after"]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * MS_PER_SECOND : undefined;
}

function retryDelayInBodyMs(error: APICallError): number | undefined {
  const match = RETRY_DELAY_PATTERN.exec(error.responseBody ?? "");
  return match?.[1] === undefined ? undefined : Number(match[1]) * MS_PER_SECOND;
}
