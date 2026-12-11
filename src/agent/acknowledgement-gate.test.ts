import { describe, expect, it } from "vitest";
import type { Stage } from "../core/stages";
import { message, messageAgent, scripted } from "../testing/message-agent";
import { recentTraces } from "../trace/store";
import { updateCase } from "./case-store";

const ANN = { id: "tenant_ann", role: "tenant", name: "Ann Lee" };
const LANDLORD = { id: "landlord_lee", role: "landlord", name: "Lee Park" };
const REPORT = "Water is leaking under the kitchen sink.";

/** Ann reports a leak (case-1), which is then put in `stage`; returns the agent and its model log. */
async function caseIn(stage: Stage) {
  const model = scripted({});
  const agent = messageAgent(model.understand);
  await agent.deliver(message(1, ANN, { body: REPORT }));
  updateCase(agent.db, "case-1", { stage }, agent.clock.now());
  model.inputs.length = 0;
  return { ...agent, inputs: model.inputs };
}

function steps(db: Parameters<typeof recentTraces>[0]): string[] {
  return recentTraces(db, 500).map((trace) => trace.step);
}

describe("acknowledgement gate", () => {
  it("reads a tenant's plain thanks without the model, as a no-reply acknowledgement", async () => {
    const { db, deliver, inputs } = await caseIn("awaiting_quote");

    await deliver(message(2, ANN, { subject: "Re: Your repair", body: "Thanks so much!" }));

    expect(inputs).toEqual([]);
    expect(steps(db)).toContain("intake.ack_filtered");
    const decided = recentTraces(db, 500).filter((trace) => trace.step === "policy.decided");
    expect(JSON.stringify(decided.at(-1)?.data)).toContain("NO_REPLY_ACKNOWLEDGEMENT");
  });

  it("sends a tenant's 'ok' to the model while a proposed visit time waits on their answer", async () => {
    const { db, deliver, inputs } = await caseIn("scheduling");

    await deliver(message(2, ANN, { body: "ok" }));

    expect(inputs.map((input) => input.body)).toEqual(["ok"]);
    expect(steps(db)).toContain("intake.ack_kept");
  });

  it("sends a landlord's 'ok' to the model while an approval request waits on them", async () => {
    const { deliver, inputs } = await caseIn("awaiting_landlord");

    await deliver(message(2, LANDLORD, { body: "ok" }));

    expect(inputs.map((input) => input.body)).toEqual(["ok"]);
  });

  it("reads a landlord's thanks without the model when no approval is pending", async () => {
    const { deliver, inputs } = await caseIn("scheduled");

    await deliver(message(2, LANDLORD, { body: "Thanks, noted." }));

    expect(inputs).toEqual([]);
  });

  it("sends anything beyond thanks to the model", async () => {
    const { deliver, inputs } = await caseIn("awaiting_quote");

    await deliver(message(2, ANN, { body: "Thanks, but it's leaking faster now" }));

    expect(inputs).toHaveLength(1);
  });
});
