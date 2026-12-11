// Runs one eval set through the understanding the agent uses: the strong model alone
// (`baseline`) or the cheap-then-strong cascade (`cascade`), on whichever models the caller
// built. The models are parameters, so a test runs the whole thing on fake models for free.
// Archive cases are scored leave-one-out: the case being scored is never among the examples.

import type { Reasoning } from "../../src/config/env";
import type { ArchiveCase } from "../../src/llm/archive";
import { type CascadeResult, cascadeUnderstander, type TierService } from "../../src/llm/cascade";
import type { ChatModel } from "../../src/llm/model";
import type { UnderstandInput } from "../../src/llm/prompts/message";
import {
  buildTriageSystem,
  TRIAGE_PROMPT_VERSION,
  type TriagePrompt,
} from "../../src/llm/prompts/triage";
import { understandMessage } from "../../src/llm/understand";
import { DEFAULT_CONTRACTORS } from "../../src/sim/default-contractors";
import { type EvalCase, inputFor } from "./eval-cases";
import type { RunRecord } from "./report";
import { type CaseResult, checkAnswer, summarise } from "./score";

export const EVAL_CONFIGS = ["baseline", "cascade"] as const;
export type EvalConfig = (typeof EVAL_CONFIGS)[number];

const CONCURRENCY = 3;

/** What runs: the config, its models (`understand` is used by the cascade only), the reasoning. */
export type ModelChoice = {
  config: EvalConfig;
  understand: ChatModel;
  escalate: ChatModel;
  reasoning: Reasoning;
  sleep: (ms: number) => Promise<void>;
};

type Understander = (input: UnderstandInput) => Promise<CascadeResult>;

export type SetRun = {
  set: string;
  cases: EvalCase[];
  archive: ArchiveCase[];
  choice: ModelChoice;
};

export async function runSet(run: SetRun): Promise<RunRecord> {
  const startedAt = new Date().toISOString();
  const trades = directoryTrades(run.cases);
  const results = await mapConcurrently(run.cases, (evalCase) =>
    scoreCase(evalCase, { ...run, trades }),
  );
  const { config, understand, escalate, reasoning } = run.choice;
  const models = config === "cascade" ? [understand.modelId, escalate.modelId] : [escalate.modelId];
  return {
    set: run.set,
    config,
    models,
    reasoning,
    promptVersion: TRIAGE_PROMPT_VERSION,
    startedAt,
    summary: summarise(results),
    results,
  };
}

/** The agent's understanding for one prompt: the strong tier alone, or the cascade. */
function understanderFor(choice: ModelChoice, system: TriagePrompt, trades: string[]) {
  const tier = (model: ChatModel): TierService => ({
    model: model.modelId,
    understand: (input) =>
      understandMessage(input, {
        model,
        system,
        trades,
        reasoning: choice.reasoning,
        now: Date.now,
        sleep: choice.sleep,
      }),
  });
  const strong = tier(choice.escalate);
  const understand: Understander =
    choice.config === "cascade"
      ? cascadeUnderstander({ cheap: tier(choice.understand), strong })
      : cascadeUnderstander({ strong });
  return understand;
}

async function scoreCase(evalCase: EvalCase, run: SetRun & { trades: string[] }) {
  const excludeIds = run.set === "archive" ? [evalCase.id] : [];
  const system = buildTriageSystem({ archive: run.archive, trades: run.trades, excludeIds });
  const result = await understanderFor(run.choice, system, run.trades)(inputFor(evalCase));
  const got = result.ok ? result.value : undefined;
  const scored: CaseResult = {
    evalCase,
    got,
    error: result.ok ? undefined : result.error,
    checks: checkAnswer(evalCase, got),
    latencyMs: result.latencyMs,
    usage: usageOfCalls(result),
    tier: result.tier,
    escalationReasons: result.escalationReasons,
    calls: result.calls.filter((call) => !call.held).length,
    costUsd: result.costUsd,
  };
  return scored;
}

/** Tokens of every tier's call, the one whose answer was used and the one it replaced. */
function usageOfCalls(result: CascadeResult) {
  const sum = (key: "inputTokens" | "outputTokens" | "totalTokens" | "cachedInputTokens") =>
    result.calls.reduce((total, call) => total + (call.usage?.[key] ?? 0), 0);
  return {
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    totalTokens: sum("totalTokens"),
    cachedInputTokens: sum("cachedInputTokens"),
  };
}

/**
 * The live directory's trades as the sim serves them, plus any trade a case expects: the
 * holdout tests trades the archive never used, which a live directory would list.
 */
function directoryTrades(cases: readonly EvalCase[]): string[] {
  const expected = cases.flatMap((evalCase) => evalCase.expected.trade ?? []);
  const directory = DEFAULT_CONTRACTORS.map((contractor) => contractor.trade);
  return [...new Set([...directory, ...expected])].sort();
}

/** Runs `work` on every item, at most CONCURRENCY at a time, keeping the input order. */
async function mapConcurrently<T, R>(items: readonly T[], work: (item: T) => Promise<R>) {
  const results: R[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}
