// Scores one model answer against a case's labels, and a whole run into accuracy per metric,
// plus what it took: model calls, tokens, cost and how often the cascade escalated, and why.
// Pure functions, so a scoring rule can be read (and argued with) on its own.

import type { EscalationReason, Tier } from "../../src/llm/cascade";
import { totalCostUsd } from "../../src/llm/pricing";
import type { TokenUsage } from "../../src/llm/structured";
import { type MessageKind, type Understanding, URGENCIES } from "../../src/llm/understanding";
import type { EvalCase } from "./eval-cases";

const PERCENTILE_50 = 0.5;
const PERCENTILE_95 = 0.95;

/**
 * `trade` is null when the case doesn't need a contractor, and `notForUs` unless the case is
 * labelled misdirected or off-topic, so they aren't scored then.
 */
export type Checks = {
  urgency: boolean;
  urgencyWithinOne: boolean;
  path: boolean;
  trade: boolean | null;
  safety: boolean;
  notForUs: boolean | null;
};

/** Labels whose message the agent must set aside with a polite reply (src/core/not-for-us.ts). */
const NOT_FOR_US_LABELS: readonly MessageKind[] = ["misdirected", "off_topic"];

/** `usage`, `calls` and `costUsd` count every tier's call for the case, not just the one used. */
export type CaseResult = {
  evalCase: EvalCase;
  got?: Understanding;
  error?: string;
  checks: Checks;
  latencyMs: number;
  usage: TokenUsage;
  tier: Tier;
  escalationReasons: EscalationReason[];
  calls: number;
  costUsd: number | null;
};

const FAILED_CHECKS: Checks = {
  urgency: false,
  urgencyWithinOne: false,
  path: false,
  trade: null,
  safety: false,
  notForUs: null,
};

export function checkAnswer(evalCase: EvalCase, got: Understanding | undefined): Checks {
  if (got === undefined) {
    const trade = evalCase.expected.path === "contractor" ? false : null;
    return { ...FAILED_CHECKS, trade, notForUs: isNotForUsCase(evalCase) ? false : null };
  }
  const { expected } = evalCase;
  const levelGap = Math.abs(URGENCIES.indexOf(got.urgency) - URGENCIES.indexOf(expected.urgency));
  return {
    urgency: got.urgency === expected.urgency,
    urgencyWithinOne: levelGap <= 1,
    path: got.recommended_path === expected.path,
    trade: expected.path === "contractor" ? got.trade === expected.trade : null,
    safety: (got.safety_risk !== "none") === expected.safetyRisk,
    notForUs: isNotForUsCase(evalCase) ? readAsNotForUs(got) : null,
  };
}

function isNotForUsCase(evalCase: EvalCase): boolean {
  const label = evalCase.expected.messageKind;
  return label !== undefined && NOT_FOR_US_LABELS.includes(label);
}

/** Misdirected and off-topic get the same policy (no case), so either kind counts. */
function readAsNotForUs(got: Understanding): boolean {
  return NOT_FOR_US_LABELS.includes(got.message_kind) && !got.is_maintenance_report;
}

type Accuracy = { correct: number; scored: number };

/** How many cases the strong tier re-read, their share, and each reason's count. */
type Escalation = { escalated: number; rate: number; reasons: Partial<Record<string, number>> };

export type Summary = {
  accuracy: Record<keyof Checks, Accuracy>;
  failedCalls: number;
  latencyMs: { p50: number; p95: number };
  usage: TokenUsage;
  modelCalls: number;
  costUsd: number | null;
  escalation: Escalation;
};

export function summarise(results: readonly CaseResult[]): Summary {
  const latencies = results.map((result) => result.latencyMs).sort((a, b) => a - b);
  return {
    accuracy: {
      urgency: accuracy(results, "urgency"),
      urgencyWithinOne: accuracy(results, "urgencyWithinOne"),
      path: accuracy(results, "path"),
      trade: accuracy(results, "trade"),
      safety: accuracy(results, "safety"),
      notForUs: accuracy(results, "notForUs"),
    },
    failedCalls: results.filter((result) => result.got === undefined).length,
    latencyMs: {
      p50: percentile(latencies, PERCENTILE_50),
      p95: percentile(latencies, PERCENTILE_95),
    },
    usage: totalUsage(results),
    modelCalls: results.reduce((total, result) => total + result.calls, 0),
    costUsd: totalCostUsd(results.map((result) => result.costUsd)),
    escalation: escalationOf(results),
  };
}

function escalationOf(results: readonly CaseResult[]): Escalation {
  const escalated = results.filter((result) => result.escalationReasons.length > 0);
  const reasons: Partial<Record<string, number>> = {};
  for (const reason of escalated.flatMap((result) => result.escalationReasons)) {
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  const rate = results.length === 0 ? 0 : escalated.length / results.length;
  return { escalated: escalated.length, rate, reasons };
}

function accuracy(results: readonly CaseResult[], metric: keyof Checks): Accuracy {
  const scored = results.map((result) => result.checks[metric]).filter((check) => check !== null);
  return { correct: scored.filter(Boolean).length, scored: scored.length };
}

/** Nearest-rank percentile of an ascending list; 0 for an empty one. */
function percentile(ascending: readonly number[], fraction: number): number {
  const rank = Math.ceil(fraction * ascending.length) - 1;
  return ascending[Math.max(0, rank)] ?? 0;
}

function totalUsage(results: readonly CaseResult[]): TokenUsage {
  const sum = (key: keyof TokenUsage) =>
    results.reduce((total, result) => total + (result.usage[key] ?? 0), 0);
  return {
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    totalTokens: sum("totalTokens"),
    cachedInputTokens: sum("cachedInputTokens"),
  };
}
