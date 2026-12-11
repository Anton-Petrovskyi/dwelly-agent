import { describe, expect, it } from "vitest";
import { LEAK_UNDERSTANDING } from "../testing/fake-model";
import { fakeClock } from "../testing/fakes";
import { BREAKER_FAILURES, createBreaker } from "./breaker";
import { cascadeUnderstander, type TierService } from "./cascade";
import type { UnderstandInput } from "./prompts/message";
import type { UnderstandResult } from "./understand";
import type { Understanding } from "./understanding";

const CHEAP_MODEL = "gemini-3.5-flash-lite";
const STRONG_MODEL = "gemini-3.5-flash";
const USAGE = { inputTokens: 1_000_000, outputTokens: 0, totalTokens: 1_000_000 };
const PROMPT = { systemVersion: "v", systemHash: "h", user: "u" };
const TAP: UnderstandInput = {
  role: "tenant",
  name: "Priya Shah",
  channel: "email",
  body: "The kitchen tap drips.",
};

type Reply = Partial<Understanding> | "fail";

/** A tier that answers from a script and counts its calls. */
function tier(model: string, replies: Reply[]): TierService & { calls: number } {
  const service = {
    model,
    calls: 0,
    understand: async (): Promise<UnderstandResult> => {
      service.calls += 1;
      const reply = replies.shift() ?? {};
      if (reply === "fail") {
        return { ok: false, error: "boom", model, latencyMs: 5, attempts: 2, prompt: PROMPT };
      }
      const value = { ...LEAK_UNDERSTANDING, ...reply };
      return { ok: true, value, model, latencyMs: 5, usage: USAGE, attempts: 1, prompt: PROMPT };
    },
  };
  return service;
}

function cascade(cheapReplies: Reply[], strongReplies: Reply[] = [{}]) {
  const cheap = tier(CHEAP_MODEL, cheapReplies);
  const strong = tier(STRONG_MODEL, strongReplies);
  return { cheap, strong, understand: cascadeUnderstander({ cheap, strong }) };
}

describe("cascadeUnderstander", () => {
  it("keeps a routine cheap answer: one cheap call, no escalation, its cost traced", async () => {
    const run = cascade([{}]);

    const result = await run.understand(TAP);

    expect(result).toMatchObject({ ok: true, tier: "cheap", model: CHEAP_MODEL, escalated: false });
    expect(result.escalationReasons).toEqual([]);
    expect(result.costUsd).toBeCloseTo(0.3);
    expect(run.strong.calls).toBe(0);
  });

  it.each([
    ["an urgent reading", { urgency: "high" }, "URGENT"],
    ["a safety risk", { safety_risk: "injury" }, "SAFETY_RISK"],
    ["a stated cost", { mentions: { cost_gbp: 180 } }, "MENTIONS_MONEY"],
    ["an approval", { mentions: { approval: "approve" } }, "MENTIONS_MONEY"],
    ["an unsure answer", { confidence: "low" }, "LOW_CONFIDENCE"],
  ] as const)(
    "re-reads %s on the strong model, whose answer replaces the cheap one",
    async (_, reply, reason) => {
      const run = cascade([reply], [{ issue_summary: "strong reading" }]);

      const result = await run.understand(TAP);

      expect(result).toMatchObject({ tier: "strong", model: STRONG_MODEL, escalated: true });
      expect(result.escalationReasons).toContain(reason);
      expect(result.ok && result.value.issue_summary).toBe("strong reading");
      expect(result.costUsd).toBeCloseTo(0.3 + 0.75);
    },
  );

  it("escalates a cheap call that failed or broke the schema", async () => {
    const run = cascade(["fail"]);

    const result = await run.understand(TAP);

    expect(result).toMatchObject({ ok: true, tier: "strong", escalationReasons: ["CHEAP_FAILED"] });
  });

  it("skips the cheap call when code already knows: a hazard word, money waiting, a landlord", async () => {
    const gas = cascade([]);
    const quote = cascade([]);
    const landlord = cascade([]);

    const smell = await gas.understand({ ...TAP, body: "I can smell gas in the hall" });
    const waiting = { id: "case-1", title: "Tap", stage: "awaiting_quote" };
    const quoted = await quote.understand({ ...TAP, caseFacts: waiting });
    const approved = await landlord.understand({ ...TAP, role: "landlord" });

    expect(smell.escalationReasons).toEqual(["SAFETY_KEYWORD"]);
    expect(quoted.escalationReasons).toEqual(["CASE_AWAITS_MONEY"]);
    expect(approved.escalationReasons).toEqual(["LANDLORD_SENDER"]);
    expect(gas.cheap.calls + quote.cheap.calls + landlord.cheap.calls).toBe(0);
    expect(smell.calls).toEqual([expect.objectContaining({ tier: "strong", ok: true })]);
  });

  it("falls back to a valid cheap answer when the strong tier fails", async () => {
    const run = cascade([{ urgency: "emergency" }], ["fail"]);

    const result = await run.understand(TAP);

    expect(result).toMatchObject({ ok: true, tier: "cheap", escalated: true });
    expect(result.calls.map((call) => [call.tier, call.ok])).toEqual([
      ["cheap", true],
      ["strong", false],
    ]);
  });

  it("asks the cheap tier after all when a pre-escalated message finds the strong tier down", async () => {
    const run = cascade([{}], ["fail"]);

    const result = await run.understand({ ...TAP, role: "landlord" });

    expect(result).toMatchObject({ ok: true, tier: "cheap" });
    expect(result.calls.map((call) => call.tier)).toEqual(["strong", "cheap"]);
  });

  it("reports a failure only when no tier could read the message", async () => {
    const run = cascade(["fail"], ["fail"]);

    const result = await run.understand(TAP);

    expect(result).toMatchObject({ ok: false, tier: "strong", costUsd: null });
  });

  it("with no cheap tier (cascade off), reads everything on the strong model alone", async () => {
    const strong = tier(STRONG_MODEL, [{ urgency: "high" }]);

    const result = await cascadeUnderstander({ strong })(TAP);

    expect(result).toMatchObject({ tier: "strong", escalated: false, escalationReasons: [] });
    expect(strong.calls).toBe(1);
  });
});

describe("cascadeUnderstander breakers per tier", () => {
  it("stops calling a cheap tier that keeps failing and sends messages straight to the strong one", async () => {
    const clock = fakeClock();
    const failures: Reply[] = Array.from({ length: BREAKER_FAILURES }, () => "fail");
    const cheap = Object.assign(tier(CHEAP_MODEL, failures), { breaker: createBreaker(clock.now) });
    const strong = Object.assign(tier(STRONG_MODEL, []), { breaker: createBreaker(clock.now) });
    const understand = cascadeUnderstander({ cheap, strong });
    for (let call = 0; call < BREAKER_FAILURES; call += 1) await understand(TAP);
    const cheapCallsBefore = cheap.calls;

    const result = await understand(TAP);

    expect(cheapCallsBefore).toBe(BREAKER_FAILURES);
    expect(result).toMatchObject({ ok: true, tier: "strong", escalationReasons: ["CHEAP_FAILED"] });
    expect(result.calls[0]).toMatchObject({ tier: "cheap", held: true });
  });
});
