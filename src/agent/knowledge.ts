// What the agent needs to know before it can understand messages, loaded once at startup: the
// archive of past cases (the triage prompt's examples) and the contractor directory (its trades
// narrow the triage answer, and contractor choice picks from it, so a trade the live world adds
// works without a code change). Both come from the world; if the archive can't be read, the
// copy in docs/api/history.json stands in. The archive also gives each trade's usual cost
// (cost-norms.ts). The directory is re-read during the run
// (directory.ts), so an empty one at startup is not empty for good.

import { readFile } from "node:fs/promises";
import type { Logger } from "pino";
import { z } from "zod";
import type { Contractor } from "../core/contractor-choice";
import { type CostNorms, costNormsFrom } from "../core/cost-norms";
import { describeError } from "../lib/describe-error";
import { type ArchiveCase, archiveSchema } from "../llm/archive";
import { WORLD_CALL_TIMEOUT_MS, type WorldClient } from "../world/client";
import { type Directory, openDirectory } from "./directory";

const LOCAL_ARCHIVE = new URL("../../docs/api/history.json", import.meta.url);

const directorySchema = z.object({
  contractors: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      trade: z.string().min(1),
      rating: z.number(),
      availability: z.string(),
    }),
  ),
});

type Knowledge = { archive: ArchiveCase[]; directory: Directory; costNorms: CostNorms };

type KnowledgeDeps = { client: WorldClient; logger: Logger };

export async function loadKnowledge(deps: KnowledgeDeps & { now: () => number }) {
  const archive = await loadArchive(deps);
  const directory = await openDirectory({ load: () => loadDirectory(deps), ...deps });
  const trades = tradesOf(directory.list());
  deps.logger.info({ archiveCases: archive.length, trades }, "knowledge loaded");
  const knowledge: Knowledge = { archive, directory, costNorms: costNormsOf(archive) };
  return knowledge;
}

/** The world's archive; the local copy when the world's can't be read. */
export async function loadArchive(deps: KnowledgeDeps): Promise<ArchiveCase[]> {
  return (await worldArchive(deps)) ?? (await localArchive());
}

/** What each trade's past jobs cost (the median), to spot a quote far above it. */
export function costNormsOf(archive: readonly ArchiveCase[]): CostNorms {
  const jobs = archive.map((past) => ({
    trade: past.contractor?.trade ?? null,
    costGbp: past.cost_gbp ?? null,
  }));
  return costNormsFrom(jobs);
}

/** The directory's distinct trades, sorted: what a triage answer may name. */
export function tradesOf(contractors: readonly Contractor[]): string[] {
  return [...new Set(contractors.map((contractor) => contractor.trade))].sort();
}

/** The local archive file: the fallback, and the evals' source. */
export async function localArchive(): Promise<ArchiveCase[]> {
  const raw: unknown = JSON.parse(await readFile(LOCAL_ARCHIVE, "utf8"));
  return archiveSchema.parse(raw).cases;
}

async function worldArchive({ client, logger }: KnowledgeDeps): Promise<ArchiveCase[] | undefined> {
  try {
    const signal = AbortSignal.timeout(WORLD_CALL_TIMEOUT_MS);
    const { data } = await client.GET("/history/cases", { signal });
    const parsed = archiveSchema.safeParse(data);
    if (parsed.success) return parsed.data.cases;
    logger.warn({ error: parsed.error.message }, "archive from the world is invalid; using local");
  } catch (error) {
    logger.warn({ error: describeError(error) }, "archive unreadable; using the local copy");
  }
  return undefined;
}

/** The contractor directory; empty (any trade accepted, nobody to choose) when unreadable. */
export async function loadDirectory({ client, logger }: KnowledgeDeps): Promise<Contractor[]> {
  try {
    const signal = AbortSignal.timeout(WORLD_CALL_TIMEOUT_MS);
    const { data } = await client.GET("/contractors", { signal });
    return directorySchema.parse(data).contractors;
  } catch (error) {
    logger.warn({ error: describeError(error) }, "contractor directory unreadable");
    return [];
  }
}
