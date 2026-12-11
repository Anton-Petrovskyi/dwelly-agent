import { describe, expect, it } from "vitest";
import type { Db } from "../../db/client";
import { cases, events, outbox } from "../../db/schema";
import { freshDb } from "../../testing/fakes";
import { recordTrace } from "../store";
import { createUiApp } from "./app";

const AT = Date.parse("2026-12-10T09:00:00.000Z");
const ISO = new Date(AT).toISOString();
const SCRIPT = "<script>alert(1)</script>";

function seed(db: Db): void {
  db.insert(cases)
    .values({
      id: "case-1",
      title: "Leak",
      urgency: "high",
      status: "open",
      stage: "case_open",
      openedByEventId: "evt_1",
      createdAt: ISO,
      updatedAt: ISO,
    })
    .run();
  const base = {
    type: "message.received",
    channel: "email",
    actorRole: "tenant",
    actorName: "Priya",
    occurredAt: ISO,
    receivedAt: ISO,
    caseId: "case-1",
    cursor: 1,
  };
  db.insert(events)
    .values({ ...base, id: "evt_2", simMs: 60_000, payload: { body: "later" } })
    .run();
  db.insert(events)
    .values({ ...base, id: "evt_1", simMs: 5_000, payload: { body: SCRIPT } })
    .run();
  db.insert(outbox)
    .values({
      id: "o1",
      idempotencyKey: "k1",
      kind: "send_message",
      caseId: "case-1",
      causedByEventId: "evt_1",
      request: { actorId: "t1", body: { body: "On it" } },
      status: "succeeded",
      createdAt: ISO,
      updatedAt: ISO,
    })
    .run();
  recordTrace(
    db,
    {
      step: "policy.decided",
      eventId: "evt_1",
      caseId: "case-1",
      simMs: 5_000,
      data: {
        actions: ["open_case"],
        nextStage: "case_open",
        stagePath: ["triage", "case_open"],
        reasons: ["safety.gas"],
      },
    },
    AT,
  );
}

/** A second case, flagged at sim 00:05 because its create ended unknown; the feed is at 01:00. */
function seedFlagged(db: Db): void {
  db.insert(cases)
    .values({
      id: "case-2",
      title: SCRIPT,
      urgency: "high",
      status: "open",
      stage: "case_open",
      needsAttention: true,
      createdAt: ISO,
      updatedAt: ISO,
    })
    .run();
  const flag = { step: "case.needs_attention", eventId: "evt_1", caseId: "case-2", simMs: 5_000 };
  recordTrace(db, { ...flag, data: { reasons: ["CREATE_CASE_UNKNOWN"] } }, AT);
}

function appWithSeed() {
  const db = freshDb();
  seed(db);
  return createUiApp({ db, worldKey: "abc" });
}

describe("trace ui", () => {
  it("lists cases", async () => {
    const res = await appWithSeed().request("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("/cases/case-1");
  });

  it("renders a tenant message as inert text, never as markup", async () => {
    const text = await (await appWithSeed().request("/cases/case-1")).text();
    expect(text).not.toContain(SCRIPT);
    expect(text).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("orders the case timeline by sim time and shows reason codes", async () => {
    const text = await (await appWithSeed().request("/cases/case-1?view=trace")).text();
    const positions = ["00:05", "On it", "01:00"].map((part) => text.indexOf(part));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(positions).not.toContain(-1);
    expect(text).toContain("safety.gas");
  });

  it("shows a needs-a-human panel: reason code in plain words, sim wait and a trace link", async () => {
    const db = freshDb();
    seed(db);
    seedFlagged(db);

    const text = await (await createUiApp({ db, worldKey: "abc" }).request("/")).text();

    const panel = text.slice(text.indexOf("Needs a human"));
    expect(panel).toContain("CREATE_CASE_UNKNOWN");
    expect(panel).toContain("creating the world case got no clear answer");
    expect(panel).toContain("55s");
    expect(panel).toContain('href="/cases/case-2"');
    expect(text).not.toContain(SCRIPT);
  });

  it("says when no case needs a human", async () => {
    const text = await (await appWithSeed().request("/")).text();

    expect(text).toContain("No case needs a human.");
  });

  it("opens a case on its conversation, with links to the full timeline", async () => {
    const text = await (await appWithSeed().request("/cases/case-1")).text();

    expect(text).toContain('aria-current="page">Conversation');
    expect(text).toContain('class="bubble from person-0"');
    expect(text).toContain('class="bubble ours person-us to-person-1"');
    expect(text).toContain('href="/cases/case-1?view=trace#event-evt_1"');
    expect(text).toContain('href="/cases/case-1?view=trace&amp;only=dialogue"');
    expect(text).not.toContain("http-equiv");
  });

  it("serves the full timeline with ?view=trace and keeps ?refresh in every toggle link", async () => {
    const text = await (await appWithSeed().request("/cases/case-1?view=trace&refresh")).text();

    expect(text).toContain('http-equiv="refresh"');
    expect(text).toContain('aria-current="page">Full timeline: all steps');
    expect(text).toContain('href="/cases/case-1?refresh"');
    expect(text).toContain('href="/cases/case-1?view=trace&amp;only=dialogue&amp;refresh"');
    expect(text).toContain('id="trace-1"');
    expect(text).toContain("policy.decided");
  });

  it("filters the full timeline to the dialogue only, in order, with escaped message blocks", async () => {
    const text = await (
      await appWithSeed().request("/cases/case-1?view=trace&only=dialogue")
    ).text();

    const rows = [...text.matchAll(/<details class="row (\w+)"/g)].map((match) => match[1]);
    expect(rows).toEqual(["in", "out", "in"]);
    expect(text).toContain('aria-current="page">Full timeline: dialogue only');
    expect(text).not.toContain("policy.decided");
    expect(text).toContain('<span class="msg in person-0">');
    expect(text).toContain('<span class="msg out person-us to-person-1">');
    expect(text).not.toContain(SCRIPT);
    expect(text).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    const positions = ["&lt;script&gt;", "On it", "later"].map((part) => text.indexOf(part));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("shows each case's journey in a popover on its stage cell", async () => {
    const db = freshDb();
    seed(db);
    seedFlagged(db);

    const text = await (await createUiApp({ db, worldKey: "abc" }).request("/")).text();

    expect(text).toContain('<td class="stage-cell" tabindex="0">case_open<div class="journey-pop"');
    expect(text).toContain(
      '<li class="done">✓ triage</li><li class="current" aria-current="step">case_open</li>',
    );
    expect(text).toContain('<li class="current needs-person" aria-current="step">case_open</li>');
  });

  it("serves an event's timeline and 404s on unknown ids", async () => {
    const app = appWithSeed();
    expect((await app.request("/events/evt_1")).status).toBe(200);
    expect((await app.request("/cases/nope")).status).toBe(404);
    expect((await app.request("/cases/nope?view=trace")).status).toBe(404);
    expect((await app.request("/events/nope")).status).toBe(404);
  });
});
