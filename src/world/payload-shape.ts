// The payload fields the agent reads were guessed from the spec (it types payload as "any
// object"), so each guess is checked at the parse edge, where the event arrives. A payload that
// fails the strict shape is still read leniently by its handler; this only puts the surprise on
// the record (`event.unexpected_shape`), tagged so `bun run trace --surprises` can group it.

import { z } from "zod";

/** "lenient": the strict shape failed; "assumed": one assumed field; "envelope": anything else. */
export type IssueTag = "lenient" | "assumed" | "envelope";

const LENIENT_PREFIX = "lenient: ";
const ASSUMED_PREFIX = "ASSUMED: ";

type FieldRule = { required: boolean };
const REQUIRED: FieldRule = { required: true };
const OPTIONAL: FieldRule = { required: false };

/** ASSUMED: `{ work_order_id, case_id, contractor_id, reason? }` (src/agent/work-order-events.ts). */
const WORK_ORDER_ANSWER = {
  work_order_id: REQUIRED,
  case_id: REQUIRED,
  contractor_id: REQUIRED,
  reason: OPTIONAL,
};

/** Every assumed field is a string; event types not listed here are not judged. */
const ASSUMED_PAYLOADS: Readonly<Record<string, Readonly<Record<string, FieldRule>>>> = {
  // ASSUMED: `{ subject?, body, case_id? }` (src/agent/conversation.ts, message-handler.ts).
  "message.received": { subject: OPTIONAL, body: REQUIRED, case_id: OPTIONAL },
  "work_order.accepted": WORK_ORDER_ANSWER,
  "work_order.declined": WORK_ORDER_ANSWER,
};

/** What about this payload differs from the shape we assumed; empty when nothing does. */
export function payloadIssues(type: string, payload: Record<string, unknown>): string[] {
  const rules = ASSUMED_PAYLOADS[type];
  if (rules === undefined) {
    return [];
  }
  const strict = strictSchema(rules).safeParse(payload);
  if (strict.success) {
    return [];
  }
  const fieldIssues = Object.entries(rules).flatMap(([name, rule]) =>
    fieldIssue({ type, name, rule, value: payload[name] }),
  );
  return [lenientIssue(type, unexpectedKeys(strict.error)), ...fieldIssues];
}

export function issueTag(issue: string): IssueTag {
  if (issue.startsWith(LENIENT_PREFIX)) {
    return "lenient";
  }
  return issue.startsWith(ASSUMED_PREFIX) ? "assumed" : "envelope";
}

function strictSchema(rules: Readonly<Record<string, FieldRule>>) {
  const shape = Object.fromEntries(
    Object.entries(rules).map(([name, rule]) => [
      name,
      rule.required ? z.string() : z.string().optional(),
    ]),
  );
  return z.strictObject(shape);
}

function unexpectedKeys(error: z.ZodError): string[] {
  return error.issues.flatMap((issue) => (issue.code === "unrecognized_keys" ? issue.keys : []));
}

function lenientIssue(type: string, extraKeys: string[]): string {
  const extra = extraKeys.length === 0 ? "" : ` (unexpected keys: ${extraKeys.join(", ")})`;
  return `${LENIENT_PREFIX}${type} payload is not the assumed shape, read leniently${extra}`;
}

type Field = { type: string; name: string; rule: FieldRule; value: unknown };

function fieldIssue({ type, name, rule, value }: Field): string[] {
  const where = `${ASSUMED_PREFIX}${type} payload.${name}`;
  if (value === undefined) {
    return rule.required ? [`${where} is missing`] : [];
  }
  if (typeof value === "string") {
    return [];
  }
  return [`${where} is ${value === null ? "null" : typeof value}, not string`];
}
