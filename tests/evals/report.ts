// Prints an eval run for a person (a table per case, then accuracy, latency, model calls,
// tokens, cost and escalations) and saves it as JSON under tests/evals/results, the evidence a
// prompt or model change is judged by. Costs come from src/llm/pricing.ts.

import { mkdir, writeFile } from "node:fs/promises";
import type { CaseResult, Checks, Summary } from "./score";

const RESULTS_DIR = new URL("./results/", import.meta.url);
const ID_WIDTH = 10;
/** urgency, path, trade, safety risk: wide enough for "external_emergency → external_emergency ✓". */
const COLUMN_WIDTHS = [26, 46, 30, 30];
const LABEL_WIDTH = 28;
const PERCENT = 100;

const METRIC_LABELS: Readonly<Record<keyof Checks, string>> = {
  urgency: "urgency (exact)",
  urgencyWithinOne: "urgency (within one level)",
  path: "path",
  trade: "trade (contractor cases)",
  safety: "safety risk",
  notForUs: "not for us (labelled cases)",
};

/** `models`: the strong model alone (baseline), or the cheap then the strong one (cascade). */
export type RunRecord = {
  set: string;
  config: string;
  models: string[];
  reasoning: string;
  promptVersion: string;
  startedAt: string;
  summary: Summary;
  results: CaseResult[];
};

export function printRun(run: RunRecord): void {
  const models = run.models.join(" → ");
  console.log(`\n${run.set} set, ${run.config} (${models}), reasoning ${run.reasoning}`);
  console.log(`prompt ${run.promptVersion}`);
  console.log(row("id", ["urgency", "path", "trade", "safety risk"]));
  for (const result of run.results) console.log(caseRow(result));
  printSummary(run);
}

function caseRow({ evalCase, got, error, checks }: CaseResult): string {
  if (got === undefined) return row(evalCase.id, [`call failed: ${error ?? "?"}`]);
  const { expected } = evalCase;
  return row(evalCase.id, [
    cell(expected.urgency, got.urgency, checks.urgency),
    cell(expected.path, got.recommended_path, checks.path),
    cell(String(expected.trade), String(got.trade), checks.trade),
    cell(String(expected.safetyRisk), got.safety_risk, checks.safety),
  ]);
}

/** "high → medium ✗"; no mark when the metric isn't scored for this case. */
function cell(expected: string, got: string, pass: boolean | null): string {
  return `${expected} → ${got}${mark(pass)}`;
}

function mark(pass: boolean | null): string {
  if (pass === null) return "";
  return pass ? " ✓" : " ✗";
}

function row(id: string, cells: string[]): string {
  const padded = cells.map((text, index) => text.padEnd(COLUMN_WIDTHS[index] ?? 0));
  return `  ${id.padEnd(ID_WIDTH)} ${padded.join("")}`.trimEnd();
}

function printSummary(run: RunRecord): void {
  const { summary } = run;
  console.log("");
  for (const [metric, label] of Object.entries(METRIC_LABELS)) {
    const { correct, scored } = summary.accuracy[metric as keyof Checks];
    line(label, `${correct}/${scored}`);
  }
  const { p50, p95 } = summary.latencyMs;
  const cost = summary.costUsd === null ? "unknown" : `$${summary.costUsd.toFixed(4)}`;
  line("failed answers", String(summary.failedCalls));
  line("latency", `p50 ${p50}ms, p95 ${p95}ms`);
  line("model calls", String(summary.modelCalls));
  line("tokens", tokensText(summary));
  line("estimated cost", cost);
  line("escalated", escalationText(summary, run.results.length));
}

/** "52000 (48000 in, 30000 of them cached; 4000 out)". */
function tokensText({ usage }: Summary): string {
  const cached = usage.cachedInputTokens ?? 0;
  const input = `${usage.inputTokens} in, ${cached} of them cached`;
  return `${usage.totalTokens} (${input}; ${usage.outputTokens} out)`;
}

/** "4/15 (27%): URGENT 3, SAFETY_KEYWORD 2". */
function escalationText({ escalation }: Summary, cases: number): string {
  const share = `${Math.round(escalation.rate * PERCENT)}%`;
  const counted = `${escalation.escalated}/${cases} (${share})`;
  const reasons = Object.entries(escalation.reasons).map(([reason, n]) => `${reason} ${n}`);
  return reasons.length === 0 ? counted : `${counted}: ${reasons.join(", ")}`;
}

function line(label: string, value: string): void {
  console.log(`  ${label.padEnd(LABEL_WIDTH)} ${value}`);
}

/** Saves the run as results/<date>-<set>-<config>-<models>.json and returns the file path. */
export async function saveRun(run: RunRecord): Promise<string> {
  await mkdir(RESULTS_DIR, { recursive: true });
  const stamp = run.startedAt.slice(0, 16).replace(":", ""); // e.g. 2026-12-10T1905
  const name = `${stamp}-${run.set}-${run.config}-${run.models.join("+")}.json`;
  const file = new URL(name, RESULTS_DIR);
  await writeFile(file, `${JSON.stringify(run, null, 2)}\n`);
  return file.pathname;
}
