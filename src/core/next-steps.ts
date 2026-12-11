// What we tell people happens next, and where a case stands, in our own words. These are facts
// the policy hands the drafter, so a message never promises more than code has decided. The
// timings are our targets per urgency, phrased as aims, not guarantees.

import type { OutOfScopeTopic, Urgency } from "../llm/understanding";
import type { Stage } from "./stages";

const NEXT_STEP_BY_URGENCY: Readonly<Record<Urgency, string>> = {
  emergency:
    "We are arranging an emergency call-out now and will update you as soon as someone is confirmed.",
  high: "We are arranging a contractor as a priority and aim to confirm who is coming and when within 24 hours.",
  medium:
    "We will book a contractor for a routine visit, usually within a few working days, and confirm the time with you.",
  low: "We will arrange this for a routine visit and confirm the time with you.",
};

export const EXTERNAL_NEXT_STEP =
  "Once you are safe, the emergency service will take it from there. We have logged this with " +
  "your landlord and will check in with you.";

export const DEFERRED_NEXT_STEP =
  "We have logged it against the property for the next redecoration, so nothing needs to happen now.";

export const SELF_FIX_NEXT_STEP = "If it doesn't sort it, just reply and we will send someone out.";

export const ASSIGNED_NEXT_STEP =
  "We will confirm the visit time with you as soon as it is agreed.";

export const DELAY_NEXT_STEP =
  "The first contractor we asked can't take the job, so we are arranging another one now and " +
  "will tell you who is coming as soon as they confirm.";

/** No contractor fits: honest about it, and a person takes over. */
export const HOLDING_NEXT_STEP =
  "We haven't yet found a suitable contractor for this, so a member of our team is arranging " +
  "it personally and will update you.";

const IF_IN_THE_FLAT =
  "If anything in the flat itself needs repairing, tell us and we will sort it.";

/**
 * Where to turn for what isn't ours to repair, by what it is about (the model names the topic,
 * code picks the words). Neighbour noise is archive case 11.
 */
const OUT_OF_SCOPE_GUIDANCE: Readonly<Record<OutOfScopeTopic, string>> = {
  neighbour:
    "If it's a neighbour issue such as noise, keep a noise diary (dates, times and what you " +
    "hear) and contact your council's environmental health team, who deal with noise nuisance.",
  own_belongings:
    "Your own belongings and appliances aren't covered by the landlord's repairs, so your " +
    "contents insurance or the maker (or the shop's warranty) is the best place to start.",
  crime:
    "Please report it to the police on 101, or call 999 if it is happening now or anyone is " +
    "in danger. Ask for a crime reference number, which your insurer will need.",
  utility_supplier:
    "This is one for your provider (your broadband, gas or electricity supplier), so please " +
    "contact them directly; their number is on your bill or their website.",
  other:
    "This isn't something we handle as a repair, but your council or the relevant service " +
    "should be able to help.",
};

/**
 * The guidance line for an out-of-scope topic. No topic (an understanding from before triage-v9
 * named one) keeps the neighbour line it always had, so older fixtures read the same.
 */
export function outOfScopeGuidance(topic: OutOfScopeTopic | null): string {
  return `${OUT_OF_SCOPE_GUIDANCE[topic ?? "neighbour"]} ${IF_IN_THE_FLAT}`;
}

/** An improvement request: not ours to decide, so it goes to the landlord (who decides). */
export const IMPROVEMENT_TENANT_NEXT_STEP =
  "That's a decision for your landlord, so we've passed your request on and will let you know " +
  "what they say.";

/** The same, when no landlord is known: a person passes it on (and the case is flagged). */
export const IMPROVEMENT_TEAM_NEXT_STEP =
  "That's a decision for your landlord, so a member of our team will pass it on to them and " +
  "let you know what they say.";

export const IMPROVEMENT_LANDLORD_NEXT_STEP =
  "Nothing is broken, so we haven't booked anyone. Please let us know whether you'd like to " +
  "consider it; nothing will be arranged until you decide.";

/** Where a case stands, for a reply to someone asking about it. */
const STATUS_BY_STAGE: Partial<Record<Stage, string>> = {
  clarifying: "We are waiting for a couple of details from you before we book anyone.",
  case_open: "Your report is logged and we are arranging the next step.",
  selecting_contractor: "Your report is logged and we are arranging a contractor now.",
  awaiting_acceptance:
    "We have asked a contractor to take the job and are waiting for them to confirm.",
  awaiting_quote: "A contractor has taken the job; we will confirm the visit time with you.",
  awaiting_landlord:
    "The contractor has quoted and we are getting the go-ahead; we will confirm the visit time with you.",
  scheduling: "The repair is approved and we are agreeing a visit time.",
  scheduled: "The visit is booked for the agreed time.",
  in_progress: "The contractor is on the job.",
  resolved: "The contractor has reported the work as done.",
  closed: "This case is closed.",
  escalated_external: "This is with the emergency service; please follow their advice.",
  out_of_scope: "This isn't a fault we can repair, but the guidance we sent still stands.",
  self_fix_guidance: "If the steps we sent haven't sorted it, tell us and we will send someone.",
  deferred_cosmetic: "This is logged for the next redecoration.",
  improvement_request:
    "Your request is with your landlord to decide; we will let you know what they say.",
};

const DEFAULT_STATUS = "Your report is logged and we are on it.";

export function nextStepFor(urgency: Urgency): string {
  return NEXT_STEP_BY_URGENCY[urgency];
}

export function stageStatus(stage: Stage): string {
  return STATUS_BY_STAGE[stage] ?? DEFAULT_STATUS;
}
