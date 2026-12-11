import { describe, expect, it } from "vitest";
import { markSessionEnded } from "../db/agent-state";
import { cases } from "../db/schema";
import { CASE_ID, contractorStage } from "../testing/contractor-stage";
import { outboxRows } from "../testing/fakes";
import { tracesFor } from "../trace/store";
import { recordSentMessage } from "./case-store";
import { HUMAN_REVIEW_LINE } from "./human-review";

const NOTICE_KEY = "attention:case_1:message:reporter:human_review";

/** case_1 in contractor selection, flagged for a person; no order, so nothing else is raised. */
function flaggedCase() {
  const stage = contractorStage();
  stage.db.update(cases).set({ needsAttention: true, stage: "awaiting_landlord" }).run();
  return stage;
}

describe("telling the reporter a person has taken over", () => {
  it("tells the reporter once, in code's words, when their case is flagged", async () => {
    const stage = flaggedCase();

    await stage.turn(60_000);
    await stage.turn(120_000);

    const rows = outboxRows(stage.db);
    expect(rows.map((row) => row.idempotencyKey)).toEqual([NOTICE_KEY]);
    expect(rows[0]?.request).toMatchObject({
      actorId: "tenant-1",
      body: { body: expect.stringContaining(HUMAN_REVIEW_LINE) },
    });
    const told = tracesFor(stage.db, CASE_ID).filter((t) => t.step === "case.reporter_told");
    expect(told.map((t) => t.data)).toEqual([{ reasons: ["TENANT_TOLD_HUMAN_REVIEW"] }]);
  });

  it("keeps the safety block when the case names a hazard", async () => {
    const stage = flaggedCase();
    stage.db.update(cases).set({ title: "Burning smell from the socket" }).run();

    await stage.turn(60_000);

    const body = JSON.stringify(outboxRows(stage.db)[0]?.request);
    expect(body).toContain("consumer unit");
    expect(body).toContain("looking at this personally");
  });

  it.each(["holding_reply", "improvement_for_team"])(
    "says nothing to a reporter who already heard a person is looking (%s)",
    async (purpose) => {
      const stage = flaggedCase();
      const sent = {
        key: `evt_1:message:sender:${purpose}`,
        caseId: CASE_ID,
        actorId: "tenant-1",
      };
      const about = { stage: "new" as const, purpose, proactive: false, simMs: 0 };
      recordSentMessage(stage.db, { ...sent, ...about }, stage.clock.now());

      await stage.turn(60_000);

      expect(outboxRows(stage.db)).toEqual([]);
    },
  );

  it("says nothing about cases that are not flagged, or once the session has ended", async () => {
    const quiet = contractorStage();
    quiet.db.update(cases).set({ stage: "awaiting_landlord" }).run();
    const ended = flaggedCase();
    markSessionEnded(ended.db);

    await quiet.turn(60_000);
    await ended.turn(60_000);

    expect(outboxRows(quiet.db)).toEqual([]);
    expect(outboxRows(ended.db)).toEqual([]);
  });
});
