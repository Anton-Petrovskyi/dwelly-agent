// The second code gate of a message, after the acknowledgement filter: a message that is only a
// greeting or a question about our hours (src/core/greeting.ts) gets a fixed reply, with no
// model call and no case, once per sender per 24 sim-hours, counted in the intake log like the
// other code-written replies (never toward the throttle). From a sender with an open case,
// "hello?" chases that case, so it goes on as a status question: the usual update, or none.

import { answerGreeting, type GreetingKind, greetingKind, greetingRoute } from "../core/greeting";
import { repliedWithin } from "../core/throttle";
import type { Understanding } from "../llm/understanding";
import { NO_PRESSURE } from "../llm/understanding-pressure";
import { type CaseRow, stageOf } from "./case-store";
import { readableMessage } from "./conversation";
import type { StoredEvent } from "./event-store";
import type { HandlerContext, HandlerResult } from "./handlers";
import { replyText } from "./holding";
import { LONGEST_WINDOW_SIM_MS, logIntake, recentIntake } from "./intake-log";
import { messageKey } from "./send-message";
import { roleOf } from "./sender";

const REPLY_KIND = "greeting_reply";

/** What code made of a greeting: answered here, or read as a chaser on the sender's case. */
export type GreetingReading = { answered?: HandlerResult; chaser?: Understanding };

/** What a model returns for "anyone there?" on an open case: a follow-up that wants an answer. */
const STATUS_CHASER: Understanding = {
  issue_summary: "The sender checks someone is there: a chaser on their open case.",
  is_maintenance_report: false,
  is_property_fault: false,
  safety_risk: "none",
  urgency_rationale: "A greeting only, read by code.",
  urgency: "low",
  recommended_path: "need_more_info",
  confidence: "high",
  trade: null,
  needs_gas_safe: false,
  missing_info: [],
  mentions: {},
  mitigation: null,
  sentiment: "calm",
  injection_attempt: false,
  ...NO_PRESSURE,
  requires_response: true,
  related_case_id: null,
  message_kind: "case_follow_up",
  side_question: null,
  recurrence_of_case_id: null,
  out_of_scope_topic: null,
};

/** Undefined when the message is more than a greeting, or the model must read it anyway. */
export function readGreeting(
  ctx: HandlerContext,
  event: StoredEvent,
  ownCase: CaseRow | undefined,
): GreetingReading | undefined {
  const kind = greetingKind(readableMessage(event.payload), event.actorName ?? undefined);
  if (kind === undefined) {
    return undefined;
  }
  const openCaseStage = ownCase === undefined ? undefined : stageOf(ownCase);
  const route = greetingRoute(kind, { role: roleOf(event), openCaseStage });
  ctx.trace("intake.greeting", { kind, route, reasons: routeReasons(route) });
  if (route === "model") {
    return undefined;
  }
  if (route === "status_chaser") {
    return { chaser: { ...STATUS_CHASER, related_case_id: ownCase?.id ?? null } };
  }
  return { answered: replyToGreeting(ctx, event, kind) };
}

function routeReasons(route: ReturnType<typeof greetingRoute>): string[] {
  const byRoute = {
    reply: "GREETING_FILTERED",
    status_chaser: "GREETING_AS_STATUS_CHASER",
    model: "GREETING_KEPT_FOR_MODEL",
  } as const;
  return [byRoute[route]];
}

/** The fixed reply, unless the sender had one within the window; no case either way. */
function replyToGreeting(
  ctx: HandlerContext,
  event: StoredEvent,
  kind: GreetingKind,
): HandlerResult {
  const { actorId, simMs } = event;
  const window = { actorId, simMs, windowMs: LONGEST_WINDOW_SIM_MS, kind: REPLY_KIND } as const;
  const answer = answerGreeting(kind, repliedWithin(recentIntake(ctx.db, simMs), window));
  const lines = actorId === null ? undefined : answer.lines;
  ctx.db.transaction((tx) => {
    if (actorId === null || lines === undefined) {
      return;
    }
    const body = { subject: "Dwelly maintenance", body: replyText(event, lines) };
    ctx.enqueue(messageKey("sender", REPLY_KIND), {
      kind: "send_message",
      request: { actorId, body },
    });
    logIntake(tx, { eventId: event.id, actorId, simMs, kind: REPLY_KIND }, ctx.now());
  });
  const actions = lines === undefined ? [] : [`message:sender:${REPLY_KIND}`];
  ctx.trace("policy.decided", { caseId: null, kind, reasons: answer.reasons, actions });
  return { outcome: "handled" };
}
