// The services an offline scenario run uses: messages understood from the scenario's fixtures,
// replies from the plain templates (behind the same circuit breaker the agent uses), and the contractor directory and archive (for cost norms)
// read from the sim the same way the agent reads the live world's. The runner and the end-to-end tests share it.
// The fixtures go through the same tier wrapper as the real models, so LLM_CASCADE=true proves
// the cascade's wiring offline: both tiers answer from the fixtures, escalations are traced.

import type { Logger } from "pino";
import { openDirectory } from "../agent/directory";
import type { AgentServices } from "../agent/handlers";
import { costNormsOf, loadArchive, loadDirectory } from "../agent/knowledge";
import type { Config } from "../config/env";
import { createBreaker } from "../llm/breaker";
import { cascadeUnderstander, type TierService } from "../llm/cascade";
import { templateDrafter } from "../llm/draft";
import { createWorldClient } from "../world/client";
import { fixtureUnderstander } from "./fixture-understander";
import type { RunnerScenario } from "./scenario-file";

type OfflineDeps = { config: Config; logger: Logger; now: () => number };

export async function offlineServices(
  scenario: RunnerScenario,
  { config, logger, now }: OfflineDeps,
): Promise<AgentServices> {
  const client = createWorldClient({ baseUrl: config.worldUrl, token: config.worldToken });
  const directory = await openDirectory({
    load: () => loadDirectory({ client, logger }),
    now,
    logger,
  });
  const costNorms = costNormsOf(await loadArchive({ client, logger }));
  const fixtures: TierService = {
    model: "fixture",
    understand: fixtureUnderstander(scenario, now),
  };
  const tiers = config.llm.cascade ? { cheap: fixtures, strong: fixtures } : { strong: fixtures };
  const understand = cascadeUnderstander(tiers);
  const breaker = createBreaker(now);
  return { understand, draft: templateDrafter, breaker, directory, costNorms };
}
