import { describe, expect, it } from "vitest";
import { GREETING_REPLY, HOURS_REPLY } from "../core/greeting";
import type { Stage } from "../core/stages";
import { cases, intakeLog } from "../db/schema";
import { outboxRows } from "../testing/fakes";
import { message, messageAgent, scripted } from "../testing/message-agent";
import { recentTraces } from "../trace/store";
import { updateCase } from "./case-store";
import { FRAGMENT_HOLD, QUIET_WINDOW_SIM_MS } from "./debounce";

const ANN = { id: "tenant_ann", role: "tenant", name: "Ann Lee" };
const LANDLORD = { id: "landlord_lee", role: "landlord", name: "Lee Park" };
const REPORT = "Water is leaking under the kitchen sink.";
const HOUR_MS = 3_600_000;

type Db = ReturnType<typeof messageAgent>["db"];

/** Event `evt_<cursor>` from `actor` at `simMs`. */
function said(cursor: number, actor: object, body: string, simMs = cursor * 1_000) {
  return { ...message(cursor, actor, { body }), sim_ms: simMs };
}

function setup() {
  const model = scripted({});
  return { ...messageAgent(model.understand), inputs: model.inputs };
}

/** Ann reports a leak (case-1), which is then put in `stage`. */
async function caseIn(stage: Stage) {
  const agent = setup();
  await agent.deliver(said(1, ANN, REPORT));
  updateCase(agent.db, "case-1", { stage }, agent.clock.now());
  agent.inputs.length = 0;
  return agent;
}

function sentBodies(db: Db): string[] {
  return outboxRows(db)
    .filter((row) => row.kind === "send_message")
    .map((row) => (row.request as { body: { body: string } }).body.body);
}

function reasons(db: Db, step: string): unknown[] {
  return recentTraces(db, 500)
    .filter((trace) => trace.step === step)
    .flatMap((trace) => (trace.data as { reasons?: unknown[] }).reasons ?? []);
}

describe("greeting gate", () => {
  it("answers a bare greeting with the fixed reply: no model call, no case", async () => {
    const { db, deliver, inputs } = setup();

    await deliver(said(1, ANN, "hello anybody here?"));

    expect(inputs).toEqual([]);
    expect(db.select().from(cases).all()).toEqual([]);
    const [reply] = sentBodies(db);
    expect(reply?.startsWith("Hi Ann,")).toBe(true);
    expect(reply).toContain(GREETING_REPLY);
    expect(reasons(db, "intake.greeting")).toEqual(["GREETING_FILTERED"]);
    expect(reasons(db, "policy.decided")).toEqual(["GREETING_REPLIED"]);
  });

  it("answers an hours question with the hours text", async () => {
    const { db, deliver, inputs } = setup();

    await deliver(said(1, ANN, "what are your working hours?"));

    expect(inputs).toEqual([]);
    expect(sentBodies(db)[0]).toContain(HOURS_REPLY);
    expect(reasons(db, "policy.decided")).toEqual(["SERVICE_HOURS_REPLIED"]);
  });

  it("replies once per sender per 24 sim-hours, greeting or hours alike", async () => {
    const { db, deliver } = setup();

    await deliver(said(1, ANN, "hi"));
    await deliver(said(2, ANN, "what are your working hours?", HOUR_MS));
    await deliver(said(3, ANN, "hello?", 25 * HOUR_MS));

    expect(sentBodies(db)).toHaveLength(2);
    expect(reasons(db, "policy.decided")).toContain("MESSAGE_BUDGET_EXHAUSTED");
  });

  it("logs its reply in the intake log but never charges the sender's throttle", async () => {
    const { db, deliver } = setup();

    await deliver(said(1, ANN, "hi"), said(2, ANN, "hello?", 30_000));

    const kinds = db.select({ kind: intakeLog.kind }).from(intakeLog).all();
    expect(kinds).toEqual([{ kind: "greeting_reply" }]);
  });

  it("reads 'anyone there?' from a sender with an open case as a status chaser", async () => {
    const { db, deliver, inputs } = await caseIn("awaiting_quote");
    const sentBefore = sentBodies(db).length;

    await deliver(said(2, ANN, "anyone there?", 60_000));

    expect(inputs).toEqual([]);
    expect(reasons(db, "intake.greeting")).toEqual(["GREETING_AS_STATUS_CHASER"]);
    expect(reasons(db, "policy.decided")).toContain("CASE_UPDATE_REPLY");
    const update = sentBodies(db).slice(sentBefore);
    expect(update).toHaveLength(1);
    expect(update[0]).not.toContain(GREETING_REPLY);
    expect(db.select().from(cases).all()).toHaveLength(1);
  });

  it("lets the model read a greeting while the sender's case waits on their answer", async () => {
    const { deliver, inputs } = await caseIn("scheduling");

    await deliver(said(2, ANN, "hello?", 60_000));

    expect(inputs.map((input) => input.body)).toEqual(["hello?"]);
  });

  it("lets the model read a landlord's greeting", async () => {
    const { deliver, inputs } = setup();

    await deliver(said(1, LANDLORD, "Hello, anyone there?"));

    expect(inputs).toHaveLength(1);
  });

  it("runs after the debounce: 'hi' then a fault within the quiet window is one report", async () => {
    const model = scripted({});
    const { db, deliver, retry, clock } = messageAgent(model.understand, FRAGMENT_HOLD);

    await deliver(said(1, ANN, "hi"), said(2, ANN, "my tap is leaking", 6_000));
    clock.advance(QUIET_WINDOW_SIM_MS);
    await retry();

    expect(model.inputs.map((input) => input.body)).toEqual(["hi\nmy tap is leaking"]);
    expect(reasons(db, "intake.greeting")).toEqual([]);
    expect(sentBodies(db).join("\n")).not.toContain(GREETING_REPLY);
    expect(db.select().from(cases).all()).toHaveLength(1);
  });
});
