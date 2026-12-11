// Test doubles for the LLM: a mock model (the AI SDK's own MockLanguageModelV4, so the real
// generateText path runs) that answers each call from a script, and a valid understanding to
// script with. Unit tests never reach a real model or the network.

import { MockLanguageModelV4 } from "ai/test";
import type { Understanding } from "../llm/understanding";
import { NO_PRESSURE } from "../llm/understanding-pressure";

/** One scripted model reply: an object sent back as JSON text, raw text, or a thrown error. */
type ModelReply = object | string | Error;

const USAGE = {
  inputTokens: { total: 120, noCache: 120, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 30, text: 30, reasoning: undefined },
};

/** Answers each call with the next reply; `doGenerateCalls` records what it was sent. */
export function fakeModel(replies: ModelReply[], modelId = "fake-model"): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    modelId,
    doGenerate: async () => {
      const reply = replies.shift();
      if (reply === undefined) throw new Error("unexpected call to the model");
      if (reply instanceof Error) throw reply;
      const text = typeof reply === "string" ? reply : JSON.stringify(reply);
      return {
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: undefined },
        usage: USAGE,
        warnings: [],
      };
    },
  });
}

export const LEAK_UNDERSTANDING: Understanding = {
  issue_summary: "Water is leaking under the kitchen sink.",
  is_maintenance_report: true,
  is_property_fault: true,
  safety_risk: "none",
  urgency_rationale: "Contained leak, routine plumbing slot.",
  urgency: "medium",
  recommended_path: "contractor",
  trade: "plumber",
  missing_info: [],
  mentions: {},
  mitigation: null,
  sentiment: "calm",
  injection_attempt: false,
  ...NO_PRESSURE,
  needs_gas_safe: false,
  requires_response: true,
  related_case_id: null,
  message_kind: "maintenance",
  side_question: null,
  recurrence_of_case_id: null,
  out_of_scope_topic: null,
  confidence: "high",
};
