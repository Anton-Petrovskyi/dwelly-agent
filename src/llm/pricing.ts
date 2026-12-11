// What a model call cost, so every `llm.*` trace and every eval run can say it in dollars: the
// cascade exists to cut this number, and it must be visible to be judged. Prices are USD per 1M
// tokens; thinking tokens are billed as output (the AI SDK counts them in outputTokens).
// Source: aistudio.google.com/docs/pricing, read 2026-12-10 (paid tier, prompts up to 200k).

import type { TokenUsage } from "./structured";

const TOKENS_PER_MILLION = 1_000_000;

type Price = { input: number; output: number };

const PRICES_USD_PER_MILLION: Readonly<Record<string, Price>> = {
  // ASSUMED: 3.5 Flash is no longer listed; priced like 3.6 Flash, an upper bound.
  "gemini-3.5-flash": { input: 0.75, output: 3.75 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },
};

/**
 * The call's cost in USD, or null for a model we have no price for (a fixture, a new model).
 * Cached input tokens are charged at the full input price: an upper bound.
 */
export function costUsd(model: string, usage: TokenUsage): number | null {
  const price = PRICES_USD_PER_MILLION[model];
  if (price === undefined) {
    return null;
  }
  const input = (usage.inputTokens / TOKENS_PER_MILLION) * price.input;
  const output = (usage.outputTokens / TOKENS_PER_MILLION) * price.output;
  return input + output;
}

/** The sum of known costs; null only when none of them is known. */
export function totalCostUsd(costs: readonly (number | null)[]): number | null {
  const known = costs.filter((cost) => cost !== null);
  return known.length === 0 ? null : known.reduce((sum, cost) => sum + cost, 0);
}
