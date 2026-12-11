// Understanding on two model tiers, to cut cost without losing safety: the cheap model reads a
// message first, and the strong model reads it again (its answer replaces the cheap one) when a
// wrong reading would be costly: a hazard named in the text, an urgent or unsafe reading, a
// failed answer, money in play, or the cheap model unsure. What code knows before any call (a
// hazard word, a case waiting on money, a landlord writing) skips the cheap call. Each tier has
// its own breaker, so one tier's outage sends work to the other instead of stalling it.

import { LANDLORD_ROLE } from "../core/roles";
import { safetyKeywordRisk } from "../core/safety-keywords";
import type { Breaker } from "./breaker";
import { costUsd, totalCostUsd } from "./pricing";
import { buildMessagePrompt, type UnderstandInput } from "./prompts/message";
import type { TokenUsage } from "./structured";
import type { UnderstandResult } from "./understand";
import type { Understanding } from "./understanding";

export type Tier = "cheap" | "strong";

export type EscalationReason =
  | "SAFETY_KEYWORD"
  | "CASE_AWAITS_MONEY"
  | "LANDLORD_SENDER"
  | "CHEAP_FAILED"
  | "URGENT"
  | "SAFETY_RISK"
  | "MENTIONS_MONEY"
  | "LOW_CONFIDENCE";

/** A tier's understander, the model it runs on, and (in the cascade) the tier's own breaker. */
export type TierService = {
  model: string;
  understand: (input: UnderstandInput) => Promise<UnderstandResult>;
  breaker?: Breaker;
};

/** Without `cheap`, every message goes to the strong tier alone (LLM_CASCADE=false). */
export type Tiers = { cheap?: TierService; strong: TierService };

/** One tier's call as the trace shows it; `held`: its breaker was open, so no call was made. */
type TierCall = {
  tier: Tier;
  model: string;
  ok: boolean;
  held: boolean;
  latencyMs: number;
  usage?: TokenUsage;
  costUsd: number | null;
};

/** The answer used, which tier gave it, why the strong tier was asked, and what it all cost. */
export type CascadeResult = UnderstandResult & {
  tier: Tier;
  escalated: boolean;
  escalationReasons: EscalationReason[];
  calls: TierCall[];
  costUsd: number | null;
};

type Attempt = { tier: Tier; result: UnderstandResult; held: boolean; costUsd: number | null };

const URGENT: readonly Understanding["urgency"][] = ["emergency", "high"];
const MONEY_STAGES: readonly string[] = ["awaiting_quote", "awaiting_landlord"];
const HELD_ERROR = "this tier's circuit breaker is open";

export function cascadeUnderstander(tiers: Tiers) {
  return async (input: UnderstandInput): Promise<CascadeResult> => {
    if (tiers.cheap === undefined) {
      const strong = await callTier("strong", tiers.strong, input);
      return finish(strong, [strong], []);
    }
    return understandOnTiers({ cheap: tiers.cheap, strong: tiers.strong }, input);
  };
}

/** Cheap first unless code already knows; strong when a reason holds; cheap again as a fallback. */
async function understandOnTiers(tiers: Required<Tiers>, input: UnderstandInput) {
  const early = reasonsBeforeCall(input);
  const cheap = early.length === 0 ? await callTier("cheap", tiers.cheap, input) : undefined;
  const reasons = cheap === undefined ? early : reasonsAfterCheap(cheap.result);
  if (cheap !== undefined && reasons.length === 0) {
    return finish(cheap, [cheap], reasons);
  }
  const strong = await callTier("strong", tiers.strong, input);
  const tried = cheap === undefined ? [strong] : [cheap, strong];
  if (strong.result.ok) {
    return finish(strong, tried, reasons);
  }
  // The strong tier failed: a valid cheap answer beats no answer (and a hazard still gets
  // its safety block from code either way).
  const fallback = cheap ?? (await callTier("cheap", tiers.cheap, input));
  const calls = cheap === undefined ? [...tried, fallback] : tried;
  return finish(fallback.result.ok ? fallback : strong, calls, reasons);
}

/** What code knows from the message and its case alone, before any model reads it. */
function reasonsBeforeCall(input: UnderstandInput): EscalationReason[] {
  const reasons: EscalationReason[] = [];
  const text = input.subject === undefined ? input.body : `${input.subject}\n${input.body}`;
  if (safetyKeywordRisk(text) !== undefined) reasons.push("SAFETY_KEYWORD");
  if (MONEY_STAGES.includes(input.caseFacts?.stage ?? "")) reasons.push("CASE_AWAITS_MONEY");
  if (input.role === LANDLORD_ROLE) reasons.push("LANDLORD_SENDER");
  return reasons;
}

/** Why the cheap answer is not enough on its own; empty when it can stand. */
function reasonsAfterCheap(result: UnderstandResult): EscalationReason[] {
  if (!result.ok) {
    return ["CHEAP_FAILED"];
  }
  const understanding = result.value;
  const reasons: EscalationReason[] = [];
  if (URGENT.includes(understanding.urgency)) reasons.push("URGENT");
  if (understanding.safety_risk !== "none") reasons.push("SAFETY_RISK");
  if (mentionsMoney(understanding)) reasons.push("MENTIONS_MONEY");
  if (understanding.confidence === "low") reasons.push("LOW_CONFIDENCE");
  return reasons;
}

function mentionsMoney({ mentions }: Understanding): boolean {
  const approval = mentions.approval !== undefined && mentions.approval !== "none";
  const priced = (mentions.options ?? []).some((option) => option.cost_gbp !== undefined);
  return mentions.cost_gbp !== undefined || mentions.cap_gbp !== undefined || approval || priced;
}

/** One tier's call, unless its breaker holds it back; the breaker hears how it went. */
async function callTier(tier: Tier, service: TierService, input: UnderstandInput) {
  const permit = service.breaker?.permit() ?? { allowed: true };
  if (!permit.allowed) {
    const attempt: Attempt = { tier, result: heldResult(service, input), held: true, costUsd: 0 };
    return attempt;
  }
  const result = await service.understand(input);
  service.breaker?.record(result.ok);
  const cost = result.ok ? costUsd(result.model, result.usage) : null;
  const attempt: Attempt = { tier, result, held: false, costUsd: cost };
  return attempt;
}

function heldResult(service: TierService, input: UnderstandInput): UnderstandResult {
  const prompt = { systemVersion: "none", systemHash: "none", user: buildMessagePrompt(input) };
  return { ok: false, error: HELD_ERROR, model: service.model, latencyMs: 0, attempts: 0, prompt };
}

function finish(used: Attempt, tried: Attempt[], reasons: EscalationReason[]): CascadeResult {
  return {
    ...used.result,
    tier: used.tier,
    escalated: reasons.length > 0,
    escalationReasons: reasons,
    calls: tried.map(asCall),
    costUsd: totalCostUsd(tried.map((attempt) => attempt.costUsd)),
  };
}

function asCall({ tier, result, held, costUsd: cost }: Attempt): TierCall {
  const usage = result.ok ? result.usage : undefined;
  const { model, latencyMs, ok } = result;
  return { tier, model, ok, held, latencyMs, usage, costUsd: cost };
}
