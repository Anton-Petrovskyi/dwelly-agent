// Wires the real LLM services: the understander (the triage prompt built from the archive and
// the directory's trades, rebuilt only when a re-read of the directory changes them; on the
// strong model alone, or on the cheap-then-strong cascade with a breaker per tier) and the
// drafter on its own model, all on real time, behind one circuit breaker for "can we understand
// at all" (while it is open, drafting uses the plain templates: no model calls at all). Both
// composition roots that talk to an LLM (`bun run agent`, `bun run scenario --llm real`) use
// this, so they cannot drift apart.

import { setTimeout as sleepFor } from "node:timers/promises";
import type { Logger } from "pino";
import type { LlmConfig } from "../config/env";
import type { ArchiveCase } from "../llm/archive";
import { createBreaker } from "../llm/breaker";
import { cascadeUnderstander, type TierService } from "../llm/cascade";
import { draftMessage, templateDrafter } from "../llm/draft";
import { createModel } from "../llm/model";
import { buildTriageSystem, type TriagePrompt } from "../llm/prompts/triage";
import { understandMessage } from "../llm/understand";
import type { WorldClient } from "../world/client";
import type { Directory } from "./directory";
import type { AgentServices } from "./handlers";
import { loadKnowledge, tradesOf } from "./knowledge";

type LlmServicesDeps = {
  llm: LlmConfig;
  client: WorldClient;
  logger: Logger;
  now: () => number;
};

/** Reads the archive and the directory from the world; understands and drafts with the LLM. */
export async function llmServices(deps: LlmServicesDeps): Promise<AgentServices> {
  const { archive, directory, costNorms } = await loadKnowledge(deps);
  const systemFor = triageSystems(archive);
  const promptHash = systemFor(tradesOf(directory.list())).hash;
  const { models, cascade } = deps.llm;
  deps.logger.info({ models, cascade, promptHash }, "LLM services ready");
  const timing = { now: deps.now, sleep: wait };
  const draftModel = createModel(deps.llm, models.draft);
  const breaker = createBreaker(deps.now);
  const tierFor = (modelId: string) => tierService({ ...deps, modelId, directory, systemFor });
  // In the cascade each tier gets its own breaker; alone, the strong tier has the agent's.
  const guarded = (tier: TierService) => ({ ...tier, breaker: createBreaker(deps.now) });
  const understand = cascade
    ? cascadeUnderstander({
        cheap: guarded(tierFor(models.understand)),
        strong: guarded(tierFor(models.escalate)),
      })
    : cascadeUnderstander({ strong: tierFor(models.escalate) });
  return {
    breaker,
    understand,
    draft: (request) =>
      breaker.isOpen()
        ? templateDrafter(request)
        : draftMessage(request, { model: draftModel, ...timing }),
    directory,
    costNorms,
  };
}

type TierDeps = LlmServicesDeps & {
  modelId: string;
  directory: Directory;
  systemFor: (trades: string[]) => TriagePrompt;
};

/** One tier: understanding on one model, at the configured reasoning. */
function tierService(deps: TierDeps): TierService {
  const model = createModel(deps.llm, deps.modelId);
  const reasoning = deps.llm.understandReasoning;
  const timing = { now: deps.now, sleep: wait };
  return {
    model: model.modelId,
    understand: (input) => {
      const trades = tradesOf(deps.directory.list());
      const system = deps.systemFor(trades);
      return understandMessage(input, { model, system, trades, reasoning, ...timing });
    },
  };
}

/** The triage prompt for a set of trades, built again only when the trades change. */
function triageSystems(archive: ArchiveCase[]): (trades: string[]) => TriagePrompt {
  let built: { key: string; system: TriagePrompt } | undefined;
  return (trades) => {
    const key = trades.join("|");
    if (built?.key !== key) built = { key, system: buildTriageSystem({ archive, trades }) };
    return built.system;
  };
}

async function wait(ms: number): Promise<void> {
  await sleepFor(ms);
}
