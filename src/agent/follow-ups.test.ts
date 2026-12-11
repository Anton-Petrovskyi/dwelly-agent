import { describe, expect, it } from "vitest";
import { CASE_ID, contractorStage } from "../testing/contractor-stage";
import { recordSentMessage } from "./case-store";
import { holdStatusUpdate, pressureFacts } from "./follow-ups";

const HOUR_MS = 60 * 60_000;
const ABOUT = { caseId: CASE_ID, stage: "awaiting_landlord" as const };
const TENANT = "tenant-1";

type Sent = { purpose: string; simMs: number; empathy?: boolean; stage?: typeof ABOUT.stage };

function sentBefore(sent: Sent) {
  const stage = contractorStage();
  const row = {
    key: `evt_${sent.simMs}:message:sender:${sent.purpose}`,
    caseId: CASE_ID,
    actorId: TENANT,
    stage: sent.stage ?? ABOUT.stage,
    proactive: false,
    ...sent,
  };
  recordSentMessage(stage.db, row, stage.clock.now());
  return stage.db;
}

describe("pressure facts: how often a tenant has pressed us, and whether we showed empathy", () => {
  it("counts a calming reply in the same stage within a sim-day", () => {
    const db = sentBefore({ purpose: "priority_acknowledged", simMs: 0 });

    const facts = pressureFacts(db, { actorId: TENANT, simMs: 23 * HOUR_MS }, ABOUT);

    expect(facts.priorityReplies).toBe(1);
  });

  it("forgets it after a sim-day, so a new calming reply may go", () => {
    const db = sentBefore({ purpose: "priority_acknowledged", simMs: 0 });

    const facts = pressureFacts(db, { actorId: TENANT, simMs: 25 * HOUR_MS }, ABOUT);

    expect(facts.priorityReplies).toBe(0);
  });

  it("starts again in a new stage", () => {
    const db = sentBefore({ purpose: "priority_status", simMs: 0, stage: "awaiting_landlord" });

    const later = { ...ABOUT, stage: "scheduling" as const };
    const facts = pressureFacts(db, { actorId: TENANT, simMs: HOUR_MS }, later);

    expect(facts.priorityReplies).toBe(0);
  });

  it("knows an empathy line was already written in this stage", () => {
    const db = sentBefore({ purpose: "case_update", simMs: 0, empathy: true });

    expect(pressureFacts(db, { actorId: TENANT, simMs: HOUR_MS }, ABOUT).empathyShown).toBe(true);
  });

  it("holds a plain status update for 30 minutes after a calming reply", () => {
    const db = sentBefore({ purpose: "priority_acknowledged", simMs: 0 });

    expect(holdStatusUpdate(db, { actorId: TENANT, simMs: 10 * 60_000 }, ABOUT)).toBe(true);
  });
});
