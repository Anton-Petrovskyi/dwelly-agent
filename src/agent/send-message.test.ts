import { describe, expect, it } from "vitest";
import type { MessageAction } from "../core/decision";
import { freshDb, seedWorldCase } from "../testing/fakes";
import { tracesFor } from "../trace/store";
import type { EventIntent } from "../world/outbox-types";
import type { ReadyMessage } from "./outgoing";
import { enqueueMessage, messageKey } from "./send-message";

const TENANT = { actorId: "tenant_hannah", name: "Hannah", role: "tenant" };

function ready(action: Partial<MessageAction>): ReadyMessage {
  const base: MessageAction = {
    type: "message",
    to: "reporter",
    purpose: "contractor_delay",
    proactive: true,
    facts: {},
  };
  const drafted = {
    message: { subject: "Update", body: "An update." },
    source: "template" as const,
  };
  return { type: "send", action: { ...base, ...action }, recipient: TENANT, drafted };
}

/** Sends each message as its own cause (`timer:<n>`) in the same stage; returns the keys queued. */
function sendAll(messages: ReadyMessage[]) {
  const db = freshDb();
  seedWorldCase(db, "case-1", "world-1");
  const queued: string[] = [];
  const enqueue = (localKey: string, _intent: EventIntent) => queued.push(localKey);
  messages.forEach((message, index) => {
    const cause = { key: `timer:${index}`, eventId: `evt_${index}`, simMs: index };
    const sending = { message, caseId: "case-1", stage: "selecting_contractor" as const, cause };
    enqueueMessage({ db, enqueue, now: () => 0 }, sending);
  });
  return { db, queued };
}

describe("sending a message", () => {
  it("keys every message by recipient and purpose", () => {
    expect(messageKey("reporter", "contractor_delay")).toBe("message:reporter:contractor_delay");
  });

  it("drops a proactive update once the actor's budget for the stage is spent, and traces it", () => {
    const { db, queued } = sendAll([ready({}), ready({}), ready({})]);

    expect(queued).toHaveLength(2);
    const dropped = tracesFor(db, "evt_2").find((trace) => trace.step === "message.dropped");
    expect(dropped?.data).toMatchObject({
      to: "reporter",
      purpose: "contractor_delay",
      reasons: ["MESSAGE_BUDGET_EXHAUSTED"],
    });
  });

  it("never drops a safety message, a direct answer or a request the job needs", () => {
    const updates = [ready({}), ready({})];
    const exempt = [
      ready({ safetyBlock: "Switch off at the fuse box." }),
      ready({ purpose: "case_update", proactive: false }),
      ready({ to: "landlord", purpose: "approval_request" }),
    ];

    const { queued } = sendAll([...updates, ...exempt]);

    expect(queued).toHaveLength(5);
  });
});
