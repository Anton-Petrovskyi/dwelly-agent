// `bun run test:evals [--set archive|holdout|holdout-v2|all] [--config baseline|cascade]
// [--understand-model X] [--escalate-model Y]`: scores the real triage (the agent's own
// understanding code) against labelled cases. `baseline` reads every case on the strong model;
// `cascade` reads it on the cheap model and escalates as the agent would. It calls Gemini and
// costs money, so it runs by hand only. Models default to the env's (src/config/env.ts).

import { setTimeout as sleepFor } from "node:timers/promises";
import { parseArgs } from "node:util";
import { localArchive } from "../../src/agent/knowledge";
import { loadLlmConfig } from "../../src/config/env";
import { describeError } from "../../src/lib/describe-error";
import type { ArchiveCase } from "../../src/llm/archive";
import { createModel } from "../../src/llm/model";
import {
  archiveEvalCases,
  type EvalCase,
  holdoutEvalCases,
  holdoutV2EvalCases,
} from "./eval-cases";
import { printRun, saveRun } from "./report";
import { EVAL_CONFIGS, type EvalConfig, type ModelChoice, runSet } from "./run-set";

const SETS = ["archive", "holdout", "holdout-v2"] as const;
type SetName = (typeof SETS)[number];

type Options = {
  sets: SetName[];
  config: EvalConfig;
  understandModel?: string;
  escalateModel?: string;
};

async function main(): Promise<void> {
  const options = readOptions();
  const choice = modelChoice(options);
  const archive = await localArchive();
  for (const set of options.sets) {
    const cases = await casesFor(set, archive);
    const run = await runSet({ set, cases, archive, choice });
    printRun(run);
    console.log(`\nSaved ${await saveRun(run)}`);
  }
}

function modelChoice(options: Options): ModelChoice {
  const llm = loadLlmConfig();
  const understand = options.understandModel ?? llm.models.understand;
  const escalate = options.escalateModel ?? llm.models.escalate;
  return {
    config: options.config,
    understand: createModel(llm, understand),
    escalate: createModel(llm, escalate),
    reasoning: llm.understandReasoning,
    sleep: wait,
  };
}

async function casesFor(set: SetName, archive: ArchiveCase[]): Promise<EvalCase[]> {
  if (set === "archive") return archiveEvalCases(archive);
  if (set === "holdout") return holdoutEvalCases();
  return holdoutV2EvalCases();
}

async function wait(ms: number): Promise<void> {
  await sleepFor(ms);
}

function readOptions(): Options {
  const { values } = parseArgs({
    options: {
      set: { type: "string", default: "all" },
      config: { type: "string", default: "baseline" },
      "understand-model": { type: "string" },
      "escalate-model": { type: "string" },
    },
  });
  const config = EVAL_CONFIGS.find((name) => name === values.config);
  if (config === undefined) throw new Error("--config must be baseline or cascade");
  const models = {
    understandModel: values["understand-model"],
    escalateModel: values["escalate-model"],
  };
  return { sets: setsOf(values.set), config, ...models };
}

function setsOf(value: string): SetName[] {
  if (value === "all") return [...SETS];
  const set = SETS.find((name) => name === value);
  if (set === undefined) throw new Error("--set must be archive, holdout, holdout-v2 or all");
  return [set];
}

main().catch((error: unknown) => {
  console.error(describeError(error));
  process.exitCode = 1;
});
