// `message.received`: gates → understand → route → decide → act. A pure acknowledgement or a
// greeting is read by code (acknowledgement-gate.ts, greeting-gate.ts); the intake gates (screen, throttle, breaker: intake.ts)
// decide whether the model is asked at all. The LLM understands
// (with the case's conversation, our facts on it, and the open and recently closed cases as
// context); a message not meant for us gets a fixed reply and touches no case (not-for-us-reply.ts);
// otherwise the router picks the case, the
// pure policy decides (with the case's job facts: order, cap, what we asked), the drafter
// phrases, and one transaction applies the decision. When the LLM fails, the event is tried
// again on a later turn; after the last try (at once if code spots a hazard) a holding reply
// goes out and a person is asked to look, never a guess. The understander and drafter are
// injected: the LLM in the agent, fixtures and templates offline.

import type { Contractor } from "../core/contractor-choice";
import type { CostNorms } from "../core/cost-norms";
import type { DecisionInput } from "../core/decision";
import { notForUsKind } from "../core/not-for-us";
import { decide } from "../core/policy";
import { requestedContractorFit } from "../core/requested-contractor";
import { safetyKeywordRisk } from "../core/safety-keywords";
import type { Breaker } from "../llm/breaker";
import type { Drafter } from "../llm/draft-types";
import type { UnderstandInput } from "../llm/prompts/message";
import type { UnderstandResult } from "../llm/understand";
import type { Understanding } from "../llm/understanding";
import { acknowledgementOnly } from "./acknowledgement-gate";
import { type CaseRow, findCase, type Person, reporterOf, stageOf } from "./case-store";
import { commitDecision } from "./commit-decision";
import { contentFactsFor } from "./content-facts";
import { type CaseContext, caseContextFor, readableText, understandInputFor } from "./conversation";
import type { Directory } from "./directory";
import type { StoredEvent } from "./event-store";
import { holdStatusUpdate, pressureFacts } from "./follow-ups";
import { readGreeting } from "./greeting-gate";
import type { Handler, HandlerContext, HandlerResult } from "./handlers";
import { afterModelCall, beforeModel } from "./intake";
import { holdForPerson } from "./intake-holds";
import { flagMissingLandlord, type JobContext, jobContextFor } from "./job-context";
import { replyNotForUs } from "./not-for-us-reply";
import { prepareActions } from "./outgoing";
import { routeMessage } from "./router";
import { namedWorldCaseId, roleOf, withDirectoryRole, workOrderCasesOf } from "./sender";

const UNDERSTAND_STEP = "llm.understand";
/** Tries at understanding one message, across turns, before a person is asked to look. */
const UNDERSTAND_ATTEMPTS = 3;

export type Understander = (input: UnderstandInput) => Promise<UnderstandResult>;

/**
 * The LLM side (or its offline stand-ins) and the breaker that guards it, the directory, and
 * what each trade usually costs.
 */
export type MessageServices = {
  understand: Understander;
  draft: Drafter;
  breaker: Breaker;
  directory: Directory;
  costNorms: CostNorms;
};

export function messageHandler(services: MessageServices): Handler {
  return async (received, ctx) => {
    const event = withDirectoryRole(received, services.directory.list(), ctx.trace);
    const context = caseContextFor(ctx.db, event);
    const byCode = await readByCode(services, { event, ctx, context });
    if (byCode !== undefined) {
      return byCode;
    }
    const gated = { event, ctx, breaker: services.breaker };
    const stopped = beforeModel(gated);
    if (stopped !== undefined) {
      return stopped;
    }
    const contractors = services.directory.list();
    const input = understandInputFor(ctx.db, event, { context, contractors });
    const result = await services.understand(input);
    ctx.trace(UNDERSTAND_STEP, { input, ...result });
    afterModelCall(gated, result.ok);
    if (!result.ok) {
      ctx.logger.warn({ error: result.error, attempts: event.attempts + 1 }, "not understood");
      return notUnderstood(ctx, event, context);
    }
    const understanding = result.value;
    const notForUs = notForUsKind({ actorRole: roleOf(event), understanding });
    if (notForUs !== undefined) {
      const injection = understanding.injection_attempt;
      return replyNotForUs(ctx, event, { kind: notForUs, injection });
    }
    await routeAndAct(services, { event, ctx, context, understanding });
    return { outcome: "handled" };
  };
}

/**
 * A message code reads alone, after the debounce merged its fragments: a plain thanks, or a
 * greeting (answered here, or a chaser on the sender's case). Undefined: it goes to the model.
 */
async function readByCode(
  services: MessageServices,
  read: Omit<Understood, "understanding">,
): Promise<HandlerResult | undefined> {
  const { event, ctx, context } = read;
  const acknowledged = acknowledgementOnly(ctx, event);
  const greeting =
    acknowledged === undefined ? readGreeting(ctx, event, context.ownCase) : undefined;
  if (greeting?.answered !== undefined) {
    return greeting.answered;
  }
  const understanding = acknowledged ?? greeting?.chaser;
  if (understanding === undefined) {
    return undefined;
  }
  await routeAndAct(services, { ...read, understanding });
  return { outcome: "handled" };
}

type Understood = {
  event: StoredEvent;
  ctx: HandlerContext;
  context: CaseContext;
  understanding: Understanding;
};

/** Which case it is about, what the job looks like there, then the decision and its commit. */
async function routeAndAct(services: MessageServices, understood: Understood): Promise<void> {
  const { event, ctx, context, understanding } = understood;
  const route = routeMessage({
    ...context,
    actorRole: roleOf(event),
    namedWorldCaseId: namedWorldCaseId(event),
    workOrderCaseIds: workOrderCasesOf(ctx.db, event),
    understanding,
  });
  const caseRow = route.caseId === undefined ? undefined : findCase(ctx.db, route.caseId);
  const known = { contractors: services.directory.list(), costNorms: services.costNorms };
  const job = jobContextFor(ctx.db, { caseRow, event }, known);
  const routed = { understanding, route, caseRow, job, contractors: known.contractors };
  await act({ event, ctx, draft: services.draft }, routed);
}

type Acting = { event: StoredEvent; ctx: HandlerContext; draft: Drafter };
type Routed = {
  understanding: Understanding;
  route: ReturnType<typeof routeMessage>;
  caseRow: CaseRow | undefined;
  job: JobContext;
  /** The live directory: a contractor the sender names is checked against it. */
  contractors: readonly Contractor[];
};

async function act({ event, ctx, draft }: Acting, routed: Routed): Promise<void> {
  const { understanding, caseRow, job } = routed;
  const reporter = caseRow === undefined ? undefined : reporterOf(ctx.db, caseRow);
  const decided = decide(decisionInputFor(ctx, event, { ...routed, reporter }));
  const decision = flagMissingLandlord(decided, job);
  const parties = { reporter, contractor: job.contractor, landlord: job.landlord };
  const ready = await prepareActions(
    { event, understanding, caseRow, parties, actions: decision.actions },
    { draft, trace: ctx.trace },
  );
  const { route } = routed;
  commitDecision(ctx, { event, understanding, route, caseRow, decision, ready, job });
}

type WithReporter = Routed & { reporter: Person | undefined };

function decisionInputFor(
  ctx: HandlerContext,
  event: StoredEvent,
  routed: WithReporter,
): DecisionInput {
  const { caseRow, understanding, reporter } = routed;
  const base = { actorRole: roleOf(event), understanding, job: routed.job.snapshot };
  const content = contentFactsFor(ctx.db, event);
  const requestedContractor = requestedContractorFit(understanding, routed.contractors);
  const noLandlordKnown = routed.job.landlord === undefined;
  const known = { requestedContractor, noLandlordKnown };
  if (caseRow === undefined) {
    // A new report: nobody else to tell.
    const facts = { senderIsReporter: true, ...known, ...content };
    return { ...base, case: { stage: "new", urgency: undefined }, facts };
  }
  const stage = stageOf(caseRow);
  const senderIsReporter = reporter === undefined || reporter.actorId === event.actorId;
  const about = { caseId: caseRow.id, stage };
  const holding = holdStatusUpdate(ctx.db, event, about);
  const { blankMessage } = content;
  const pressure = pressureFacts(ctx.db, event, about);
  const facts = {
    senderIsReporter,
    holdStatusUpdate: holding,
    blankMessage,
    ...known,
    ...pressure,
  };
  const hazards = caseRow.hazards ?? [];
  const snapshot = { stage, urgency: caseRow.urgency, trade: caseRow.job?.trade, hazards };
  return { ...base, case: snapshot, facts };
}

/**
 * Retried later; after the last try, the sender is told a person is looking (holding.ts). A
 * hazard code spots in the text is not left waiting for more tries: it is told at once.
 */
function notUnderstood(
  ctx: HandlerContext,
  event: StoredEvent,
  context: CaseContext,
): HandlerResult {
  const risk = safetyKeywordRisk(readableText(event.payload));
  if (risk === undefined && event.attempts + 1 < UNDERSTAND_ATTEMPTS) {
    return { outcome: "retry" };
  }
  const reasons = ["LLM_FAILED_HOLDING_REPLY"];
  return holdForPerson(ctx, event, {
    risk,
    reasons: risk === undefined ? reasons : [...reasons, "SAFETY_KEYWORD_FAST_PATH"],
    caseRow: knownCaseOf(ctx, event, context),
  });
}

/** The case the sender is plainly about, without reading the message: theirs, named, ordered. */
function knownCaseOf(ctx: HandlerContext, event: StoredEvent, context: CaseContext) {
  const named = namedWorldCaseId(event);
  const byName = context.open.find((row) => named !== undefined && row.worldCaseId === named);
  const theirs = workOrderCasesOf(ctx.db, event);
  const onlyOrder = theirs.length === 1 ? theirs[0] : undefined;
  const byOrder = onlyOrder === undefined ? undefined : findCase(ctx.db, onlyOrder);
  return context.ownCase ?? byName ?? byOrder;
}
