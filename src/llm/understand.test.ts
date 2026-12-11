import { describe, expect, it } from "vitest";
import { fakeModel, LEAK_UNDERSTANDING } from "../testing/fake-model";
import { fakeClock } from "../testing/fakes";
import { understandMessage } from "./understand";

const SYSTEM = { text: "Triage rubric.", version: "triage-test", hash: "abc123abc123" };
const INPUT = {
  role: "tenant",
  name: "Priya Shah",
  channel: "email",
  body: "Water under the sink.",
};

function deps(replies: Parameters<typeof fakeModel>[0]) {
  const sleep = async () => {};
  return {
    model: fakeModel(replies),
    system: SYSTEM,
    trades: ["plumber"],
    now: fakeClock().now,
    sleep,
  };
}

describe("understandMessage", () => {
  it("returns the understanding with the prompt it sent: system by version and hash, user in full", async () => {
    const result = await understandMessage(INPUT, deps([LEAK_UNDERSTANDING]));

    expect(result).toMatchObject({ ok: true, value: LEAK_UNDERSTANDING, model: "fake-model" });
    expect(result.prompt.systemVersion).toBe("triage-test");
    expect(result.prompt.systemHash).toBe("abc123abc123");
    expect(result.prompt.user).toContain("Water under the sink.");
  });

  it("asks for the configured reasoning level (minimal by default in the agent)", async () => {
    const call = { ...deps([LEAK_UNDERSTANDING]), reasoning: "minimal" as const };

    await understandMessage(INPUT, call);

    expect(call.model.doGenerateCalls[0]?.reasoning).toBe("minimal");
  });

  it("leaves reasoning to the provider when none is configured", async () => {
    const call = deps([LEAK_UNDERSTANDING]);

    await understandMessage(INPUT, call);

    expect(call.model.doGenerateCalls[0]?.reasoning).toBeUndefined();
  });

  it("treats a trade outside the directory as a failed answer and retries", async () => {
    const roofer = { ...LEAK_UNDERSTANDING, trade: "roofer" };

    const result = await understandMessage(INPUT, deps([roofer, roofer]));

    expect(result).toMatchObject({ ok: false, attempts: 2 });
  });
});
