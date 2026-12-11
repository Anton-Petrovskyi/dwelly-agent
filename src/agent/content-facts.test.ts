import { describe, expect, it } from "vitest";
import { cases } from "../db/schema";
import { contractorStage } from "../testing/contractor-stage";
import { outboxRows, worldEvent } from "../testing/fakes";

const ZOE = { id: "tenant_zoe", role: "tenant", name: "Zoe Lam" };
const fromZoe = (cursor: number, payload: Record<string, unknown>) =>
  worldEvent(`evt_${cursor}`, cursor, { actor: ZOE, payload });

describe("content facts: messages with nothing in them", () => {
  it("asks a new sender once what is wrong, opens no case, and ignores more empty messages", async () => {
    const stage = contractorStage();

    await stage.deliver(fromZoe(2, {}));
    await stage.deliver(fromZoe(3, { subject: "", body: "   " }));

    const toZoe = outboxRows(stage.db).filter((row) =>
      JSON.stringify(row.request).includes(ZOE.id),
    );
    expect(toZoe.map((row) => row.idempotencyKey)).toEqual([
      "evt_2:message:sender:ask_whats_wrong",
    ]);
    expect(stage.db.select().from(cases).all()).toHaveLength(1); // only the seeded case
  });
});
