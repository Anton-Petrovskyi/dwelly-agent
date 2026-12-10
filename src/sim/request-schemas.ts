// Zod mirrors of the request schemas in docs/api/openapi.json, with the same length, range
// and enum limits, so the sim rejects exactly what the real world would (the spec says it
// validates requests against these schemas). Each one is typed against the generated type,
// so a changed field fails the typecheck; the numeric limits are copied by hand and must be
// kept in step with the spec.

import { z } from "zod";
import type { components } from "../world/openapi.gen";

type Schemas = components["schemas"];

const MAX_TITLE = 300;
const MAX_SUBJECT = 300;
const MAX_TEXT = 10_000;
const MAX_PROPERTY_ID = 100;
const MAX_SLOT = 200;
const MAX_COST_GBP = 1_000_000;
const MAX_EVENTS_LIMIT = 500;
const DEFAULT_EVENTS_LIMIT = 100;

const urgency = z.enum(["low", "medium", "high", "emergency"]);
const costGbp = z.number().min(0).max(MAX_COST_GBP);
const atLeastOneField = (body: object) => Object.keys(body).length > 0;
const AT_LEAST_ONE_FIELD = "At least one field is required";

export const eventsQuerySchema = z.object({
  after: z.coerce.number().int().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_EVENTS_LIMIT).default(DEFAULT_EVENTS_LIMIT),
});

export const caseCreateSchema: z.ZodType<Schemas["CaseCreate"]> = z.object({
  title: z.string().min(1).max(MAX_TITLE),
  description: z.string().max(MAX_TEXT).optional(),
  urgency,
  property_id: z.string().max(MAX_PROPERTY_ID).optional(),
});

export const casePatchSchema: z.ZodType<Schemas["CasePatch"]> = z
  .object({
    title: z.string().min(1).max(MAX_TITLE).optional(),
    description: z.string().max(MAX_TEXT).optional(),
    urgency: urgency.optional(),
    status: z.enum(["open", "in_progress", "resolved", "closed"]).optional(),
  })
  .refine(atLeastOneField, AT_LEAST_ONE_FIELD);

export const workOrderCreateSchema: z.ZodType<Schemas["WorkOrderCreate"]> = z.object({
  case_id: z.uuid(),
  contractor_id: z.string().min(1),
  slot: z.string().max(MAX_SLOT).optional(),
  cost_estimate_gbp: costGbp.optional(),
});

export const workOrderUpdateSchema: z.ZodType<Schemas["WorkOrderUpdate"]> = z
  .object({
    cost_estimate_gbp: costGbp.optional(),
    landlord_approved: z.boolean().optional(),
    slot: z.string().min(1).max(MAX_SLOT).optional(),
  })
  .refine(atLeastOneField, AT_LEAST_ONE_FIELD);

export const actorMessageSchema: z.ZodType<Schemas["ActorMessage"]> = z.object({
  subject: z.string().max(MAX_SUBJECT).optional(),
  body: z.string().min(1).max(MAX_TEXT),
});
