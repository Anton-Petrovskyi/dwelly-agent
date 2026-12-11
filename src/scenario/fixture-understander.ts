// Scenarios must run offline and repeat exactly, so by default the runner understands messages
// from fixtures instead of the LLM: a timeline entry may carry an `understanding`, and so may a
// body listed in `understandings` (a scripted reply, a quote the sim writes); the message with
// the same body text gets it. Any other message (a canned reply, say) gets a neutral default
// that leads nowhere: no report, and no reply needed. Bodies are matched as the model sees
// them (cleaned, screened, cut to length). A burst the agent merged (fragments joined with
// newlines) is matched whole first; failing that, it reads as its latest scripted fragment,
// the way a model reads "Great, thanks.\nThursday is fine" as the answer about Thursday. `llm_outage` makes every call fail for a stretch of the run's
// clock, to play out a model outage. `--llm real` swaps this for the real understander.

import { messageText } from "../agent/conversation";
import type { Understander } from "../agent/message-handler";
import { modelView } from "../core/screen";
import { buildMessagePrompt } from "../llm/prompts/message";
import type { Understanding } from "../llm/understanding";
import { NO_PRESSURE } from "../llm/understanding-pressure";
import type { RunnerScenario } from "./scenario-file";

const FIXTURE = "fixture";

const NEUTRAL_UNDERSTANDING: Understanding = {
  issue_summary: "No understanding scripted for this message.",
  is_maintenance_report: false,
  is_property_fault: false,
  safety_risk: "none",
  urgency_rationale: "Neutral fixture default.",
  urgency: "low",
  recommended_path: "need_more_info",
  trade: null,
  missing_info: [],
  mentions: {},
  mitigation: null,
  sentiment: "calm",
  injection_attempt: false,
  ...NO_PRESSURE,
  needs_gas_safe: false,
  requires_response: false,
  related_case_id: null,
  message_kind: "case_follow_up",
  side_question: null,
  recurrence_of_case_id: null,
  out_of_scope_topic: null,
  confidence: "high",
};

/** `now` is the run's clock; an outage is timed from when this understander is built. */
export function fixtureUnderstander(scenario: RunnerScenario, now: () => number): Understander {
  const byBody = fixturesByBody(scenario);
  const startedAtMs = now();
  const outage = scenario.llm_outage;
  return async (input) => {
    const prompt = { systemVersion: FIXTURE, systemHash: FIXTURE, user: buildMessagePrompt(input) };
    const sinceStartMs = now() - startedAtMs;
    if (outage !== undefined && sinceStartMs >= outage.from_ms && sinceStartMs < outage.to_ms) {
      return {
        ok: false,
        error: "fixture outage",
        model: FIXTURE,
        latencyMs: 0,
        attempts: 1,
        prompt,
      };
    }
    return {
      ok: true,
      value: fixtureFor(byBody, input.body) ?? NEUTRAL_UNDERSTANDING,
      model: FIXTURE,
      latencyMs: 0,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      attempts: 1,
      prompt,
    };
  };
}

/** The whole body's fixture, else the one of the latest-ending run of lines that has one. */
function fixtureFor(byBody: Map<string, Understanding>, body: string): Understanding | undefined {
  const whole = byBody.get(body);
  if (whole !== undefined) {
    return whole;
  }
  const lines = body.split("\n");
  for (let end = lines.length; end > 0; end -= 1) {
    for (let start = 0; start < end; start += 1) {
      const fixture = byBody.get(lines.slice(start, end).join("\n"));
      if (fixture !== undefined) return fixture;
    }
  }
  return undefined;
}

function fixturesByBody(scenario: RunnerScenario): Map<string, Understanding> {
  const fixtures = new Map<string, Understanding>();
  for (const entry of scenario.timeline) {
    if (entry.understanding !== undefined) {
      fixtures.set(modelView(messageText(entry.payload).body).text, entry.understanding);
    }
  }
  for (const scripted of scenario.understandings ?? []) {
    fixtures.set(modelView(scripted.body).text, scripted.understanding);
  }
  return fixtures;
}
