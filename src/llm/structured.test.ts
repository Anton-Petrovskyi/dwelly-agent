import { APICallError } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { fakeModel } from "../testing/fake-model";
import { fakeClock } from "../testing/fakes";
import { generateStructured, retryDelayMs } from "./structured";

const schema = z.object({ answer: z.string() });

function harness() {
  const clock = fakeClock();
  const waits: number[] = [];
  const sleep = async (ms: number) => {
    waits.push(ms);
    clock.advance(ms);
  };
  return { deps: { now: clock.now, sleep }, waits };
}

function request(replies: Parameters<typeof fakeModel>[0]) {
  const model = fakeModel(replies);
  return { model, schema, system: "You answer.", prompt: "Question?" };
}

function rateLimited(responseBody: string, headers: Record<string, string> = {}): APICallError {
  return new APICallError({
    message: "Resource exhausted",
    url: "https://generativelanguage.googleapis.com",
    requestBodyValues: {},
    statusCode: 429,
    responseHeaders: headers,
    responseBody,
  });
}

describe("generateStructured", () => {
  it("returns the validated value with model, latency and token usage", async () => {
    const { deps } = harness();

    const result = await generateStructured(request([{ answer: "yes" }]), deps);

    expect(result).toEqual({
      ok: true,
      value: { answer: "yes" },
      model: "fake-model",
      latencyMs: 0,
      usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150, cachedInputTokens: 0 },
      attempts: 1,
    });
  });

  it("sends the system prompt as instructions and the prompt as the user message", async () => {
    const { deps } = harness();
    const call = request([{ answer: "yes" }]);

    await generateStructured(call, deps);

    const [sent] = call.model.doGenerateCalls;
    expect(JSON.stringify(sent?.prompt)).toContain("You answer.");
    expect(JSON.stringify(sent?.prompt)).toContain("Question?");
  });

  it("retries once after output that fails the schema, then succeeds", async () => {
    const { deps, waits } = harness();

    const result = await generateStructured(request([{ wrong: 1 }, { answer: "ok" }]), deps);

    expect(result).toMatchObject({ ok: true, value: { answer: "ok" }, attempts: 2 });
    expect(waits).toEqual([1000]);
  });

  it("gives up after one retry and returns an error instead of throwing", async () => {
    const { deps } = harness();
    const call = request([new Error("boom"), new Error("boom again"), { answer: "never" }]);

    const result = await generateStructured(call, deps);

    expect(result).toMatchObject({ ok: false, attempts: 2, model: "fake-model" });
    expect(result.ok === false && result.error).toContain("boom again");
    expect(call.model.doGenerateCalls).toHaveLength(2);
  });

  it("waits as long as a Gemini 429 asks before retrying, and counts the wait as latency", async () => {
    const { deps, waits } = harness();
    const tooMany = rateLimited('{"error":{"details":[{"retryDelay": "17s"}]}}');

    const result = await generateStructured(request([tooMany, { answer: "ok" }]), deps);

    expect(waits).toEqual([17_000]);
    expect(result).toMatchObject({ ok: true, latencyMs: 17_000 });
  });
});

describe("retryDelayMs", () => {
  it("prefers the Retry-After header of a 429", () => {
    expect(retryDelayMs(rateLimited("{}", { "retry-after": "3" }))).toBe(3000);
  });

  it("caps a 429's wait at one minute", () => {
    expect(retryDelayMs(rateLimited('{"retryDelay":"600s"}'))).toBe(60_000);
  });

  it("uses a short backoff for any other failure", () => {
    expect(retryDelayMs(new Error("socket hang up"))).toBe(1000);
  });
});
