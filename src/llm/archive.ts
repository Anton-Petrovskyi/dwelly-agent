// The archive of past cases (GET /history/cases) is the rubric the triage prompt learns from.
// It comes from the world, so it is validated here like any other inbound data; only the
// fields the prompt and the evals use are required, and extra fields are ignored.

import { z } from "zod";
import { URGENCIES } from "./understanding";

const RESOLUTION_STATUSES = ["resolved", "closed_out_of_scope", "escalated_externally"] as const;

const archiveMessageSchema = z.object({
  from: z.string(),
  name: z.string(),
  body: z.string(),
});

const archiveCaseSchema = z.object({
  id: z.string(),
  title: z.string(),
  messages: z.array(archiveMessageSchema),
  classification: z.object({ urgency: z.enum(URGENCIES), rationale: z.string() }),
  contractor: z.object({ trade: z.string().nullable() }).nullable(),
  cost_gbp: z.number().nullable().optional(),
  resolution: z.object({ status: z.enum(RESOLUTION_STATUSES), summary: z.string() }),
});

export const archiveSchema = z.object({ cases: z.array(archiveCaseSchema) });

export type ArchiveCase = z.output<typeof archiveCaseSchema>;
type ArchiveMessage = z.output<typeof archiveMessageSchema>;

/** What the people reporting the problem wrote (tenants and neighbours), in order. */
export function tenantReports(archiveCase: ArchiveCase): ArchiveMessage[] {
  return archiveCase.messages.filter((message) => message.from === "tenant");
}
