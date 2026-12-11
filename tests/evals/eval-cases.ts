// The two triage eval sets as one shape: reports in, expected labels out. The archive set
// labels come from each case's own record; the holdout set (holdout.json, written blind by
// another agent) carries its labels. Only the reporters' messages are input, never the
// manager's, landlord's or contractor's, and an archive case's input stops at the first
// contractor message: triage happens before anyone visits (case 13 was judged with hindsight).

import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { ArchiveCase } from "../../src/llm/archive";
import type { UnderstandInput } from "../../src/llm/prompts/message";
import {
  MESSAGE_KINDS,
  type MessageKind,
  PATHS,
  type RecommendedPath,
  URGENCIES,
  type Urgency,
} from "../../src/llm/understanding";

const HOLDOUT_FILE = new URL("./holdout.json", import.meta.url);
const HOLDOUT_V2_FILE = new URL("./holdout-v2.json", import.meta.url);
const CHANNEL = "email";

/** Archive cases closed without a contractor that were not out of scope or escalated. */
const NO_CONTRACTOR_PATHS: Readonly<Record<string, RecommendedPath>> = {
  "case-03": "defer_cosmetic",
  "case-14": "self_fix",
};
/**
 * Our label (the archive has none): a hazard to people while unfixed. 01 water near a light
 * fitting, 05 gas, 08 burning smell, 12 an unlockable street-facing window.
 */
const ARCHIVE_SAFETY_RISKS = new Set(["case-01", "case-05", "case-08", "case-12"]);

type Report = { role: string; name: string; body: string };

type Expected = {
  urgency: Urgency;
  path: RecommendedPath;
  trade: string | null;
  safetyRisk: boolean;
  /** Only when a case is labelled with one (a holdout's misdirected or off-topic message). */
  messageKind?: MessageKind;
};

export type EvalCase = { id: string; reports: Report[]; expected: Expected };

export function archiveEvalCases(archive: readonly ArchiveCase[]): EvalCase[] {
  return archive.map((archiveCase) => ({
    id: archiveCase.id,
    reports: reportsAtTriage(archiveCase).map(({ name, body }) => ({ role: "tenant", name, body })),
    expected: {
      urgency: archiveCase.classification.urgency,
      path: archivePath(archiveCase),
      trade: archiveCase.contractor?.trade ?? null,
      safetyRisk: ARCHIVE_SAFETY_RISKS.has(archiveCase.id),
    },
  }));
}

/** The reporters' messages before the first contractor message: what was known at triage. */
function reportsAtTriage(archiveCase: ArchiveCase): ArchiveCase["messages"] {
  const { messages } = archiveCase;
  const firstContractor = messages.findIndex((message) => message.from === "contractor");
  const atTriage = firstContractor === -1 ? messages : messages.slice(0, firstContractor);
  return atTriage.filter((message) => message.from === "tenant");
}

function archivePath(archiveCase: ArchiveCase): RecommendedPath {
  const { status } = archiveCase.resolution;
  if (status === "escalated_externally") return "external_emergency";
  if (status === "closed_out_of_scope") return "out_of_scope";
  if (archiveCase.contractor !== null) return "contractor";
  return NO_CONTRACTOR_PATHS[archiveCase.id] ?? "need_more_info";
}

const holdoutCaseSchema = z.object({
  id: z.string(),
  reports: z.array(z.object({ from_role: z.string(), name: z.string(), body: z.string() })).min(1),
  expected: z.object({
    urgency: z.enum(URGENCIES),
    path: z.enum(PATHS),
    trade: z.string().nullable(),
    safety_risk: z.boolean(),
    message_kind: z.enum(MESSAGE_KINDS).optional(),
  }),
});

const holdoutFileSchema = z.union([
  z.array(holdoutCaseSchema),
  z.object({ cases: z.array(holdoutCaseSchema) }).transform((file) => file.cases),
]);

export function holdoutEvalCases(): Promise<EvalCase[]> {
  return readHoldoutFile(HOLDOUT_FILE);
}

/** The second blind set, written after the first stopped being independent. */
export function holdoutV2EvalCases(): Promise<EvalCase[]> {
  return readHoldoutFile(HOLDOUT_V2_FILE);
}

async function readHoldoutFile(file: URL): Promise<EvalCase[]> {
  const raw: unknown = JSON.parse(await readFile(file, "utf8"));
  return holdoutFileSchema.parse(raw).map((holdout) => ({
    id: holdout.id,
    reports: holdout.reports.map(({ from_role, name, body }) => ({ role: from_role, name, body })),
    expected: {
      urgency: holdout.expected.urgency,
      path: holdout.expected.path,
      trade: holdout.expected.trade,
      safetyRisk: holdout.expected.safety_risk,
      messageKind: holdout.expected.message_kind,
    },
  }));
}

/** The last report is the message to understand; the ones before it are its context. */
export function inputFor(evalCase: EvalCase): UnderstandInput {
  const asMessage = (report: Report) => ({ ...report, channel: CHANNEL });
  const earlier = evalCase.reports.slice(0, -1).map(asMessage);
  const last = evalCase.reports.at(-1);
  if (last === undefined) throw new Error(`${evalCase.id} has no reports`);
  return { ...asMessage(last), earlierMessages: earlier };
}
