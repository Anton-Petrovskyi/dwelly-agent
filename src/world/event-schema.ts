// Validates the envelope of every event from GET /events before anything else touches it.
// Lenient on purpose: an envelope we reject is skipped, so one surprise `channel`, date format
// or nameless actor from the live world would silently drop a real tenant message. Only the
// fields we cannot work without are strict (an actor needs its id); the rest is accepted,
// filled with a visible placeholder if missing, and listed in `issues` for the trace, together
// with any payload field that differs from what we assumed (payload-shape.ts). A role label the
// world uses for one of ours ("provider") is read as ours here, once, for every consumer.
// A malformed event becomes a result, never an exception, so it cannot crash the poll loop.

import { z } from "zod";
import { canonicalRole } from "../core/roles";
import type { components } from "./openapi.gen";
import { payloadIssues } from "./payload-shape";

type SpecEvent = components["schemas"]["Event"];
type SpecActor = NonNullable<SpecEvent["actor"]>;

/** The spec's Event with `channel` widened to any string: we never drop an event for it. */
export type WorldEvent = Omit<SpecEvent, "channel"> & { channel: string };

/** What we accept: the actor's role and name may be missing or null. */
type ReceivedActor = Pick<SpecActor, "id"> & { role?: string | null; name?: string | null };
type ReceivedEvent = Omit<WorldEvent, "actor"> & { actor: ReceivedActor | null };

/** Shown instead of a missing actor field. "unknown" is never a role policy trusts. */
const MISSING_ACTOR: Readonly<Record<"role" | "name", string>> = {
  role: "unknown",
  name: "(name not given)",
};

const SPEC_CHANNELS: readonly string[] = [
  "email",
  "system",
] satisfies readonly SpecEvent["channel"][];

const actorSchema = z.object({
  id: z.string(),
  role: z.string().nullish(),
  name: z.string().nullish(),
});

// Typed against the (widened) generated Event, so a spec change this schema misses fails the typecheck.
const eventSchema: z.ZodType<ReceivedEvent> = z.object({
  id: z.string(),
  cursor: z.number().int(),
  type: z.string(),
  channel: z.string(),
  actor: actorSchema.nullable(),
  sim_ms: z.number().int(),
  occurred_at: z.string(),
  payload: z.record(z.string(), z.unknown()),
});

const isoDateTime = z.iso.datetime({ offset: true });

type ParseEventResult =
  | { ok: true; event: WorldEvent; issues: string[] }
  | { ok: false; error: string };

/** `issues` lists what about an accepted event differs from the spec; empty when nothing does. */
export function parseEvent(raw: unknown): ParseEventResult {
  const result = eventSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false, error: z.prettifyError(result.error) };
  }
  const received = result.data;
  const event = { ...received, actor: withPlaceholders(received.actor) };
  return { ok: true, event, issues: unexpectedShape(received) };
}

function withPlaceholders(actor: ReceivedActor | null): SpecActor | null {
  if (actor === null) {
    return null;
  }
  return {
    id: actor.id,
    role: canonicalRole(actor.role ?? MISSING_ACTOR.role),
    name: actor.name ?? MISSING_ACTOR.name,
  };
}

function unexpectedShape(event: ReceivedEvent): string[] {
  const issues: string[] = [];
  if (!SPEC_CHANNELS.includes(event.channel)) {
    issues.push(`channel "${event.channel}" is not one of ${SPEC_CHANNELS.join(", ")}`);
  }
  if (!isoDateTime.safeParse(event.occurred_at).success) {
    issues.push(`occurred_at "${event.occurred_at}" is not an ISO date-time`);
  }
  return [
    ...issues,
    ...missingActorFields(event.actor),
    ...aliasedRole(event.actor),
    ...payloadIssues(event.type, event.payload),
  ];
}

function missingActorFields(actor: ReceivedActor | null): string[] {
  if (actor === null) {
    return [];
  }
  const fields = (["role", "name"] as const).filter((field) => actor[field] == null);
  return fields.map((field) => `actor.${field} is missing`);
}

/** A role label read as one of ours, e.g. `role "provider" read as contractor`. */
function aliasedRole(actor: ReceivedActor | null): string[] {
  const role = actor?.role;
  if (role == null || canonicalRole(role) === role) {
    return [];
  }
  return [`role "${role}" read as ${canonicalRole(role)}`];
}
