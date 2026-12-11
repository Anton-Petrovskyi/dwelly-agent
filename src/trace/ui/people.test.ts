import { describe, expect, it } from "vitest";
import type { Db } from "../../db/client";
import { cases, events, outbox } from "../../db/schema";
import { freshDb } from "../../testing/fakes";
import { createUiApp } from "./app";

const ISO = "2026-12-10T09:00:00.000Z";

type Writer = { actorId: string; actorRole: string; actorName: string };

const TENANT: Writer = { actorId: "t1", actorRole: "tenant", actorName: "Ruth Okafor" };
const THAMES: Writer = { actorId: "c1", actorRole: "contractor", actorName: "Thames & Vale" };
const FLOWFIX: Writer = { actorId: "c2", actorRole: "contractor", actorName: "FlowFix" };
const LANDLORD: Writer = { actorId: "l1", actorRole: "landlord", actorName: "The landlord" };

/** The showcase's second case in brief: Thames & Vale declines, FlowFix takes the job. */
const THREAD: [Writer, number, string][] = [
  [TENANT, 1_000, "Water under the sink"],
  [THAMES, 3_000, "Sorry, fully booked"],
  [FLOWFIX, 5_000, "Can do Tuesday, £180"],
  [LANDLORD, 7_000, "Approved"],
  [TENANT, 9_000, "Thanks"],
];

/** Who we wrote to, and when: each just after the message it answers. */
const OURS: [string, number][] = [
  ["t1", 1_000],
  ["c1", 1_000],
  ["c2", 3_000],
  ["l1", 5_000],
];

function seedTwoContractors(db: Db): void {
  db.insert(cases)
    .values({
      id: "case-2",
      title: "Leak",
      urgency: "high",
      status: "open",
      stage: "case_open",
      createdAt: ISO,
      updatedAt: ISO,
    })
    .run();
  THREAD.forEach(([writer, simMs, body], index) => {
    db.insert(events)
      .values({
        ...writer,
        id: `evt_${index}`,
        type: "message.received",
        channel: "email",
        occurredAt: ISO,
        receivedAt: ISO,
        caseId: "case-2",
        cursor: index,
        simMs,
        payload: { body },
      })
      .run();
  });
  OURS.forEach(([actorId, simMs], index) => {
    const cause = THREAD.findIndex(([, at]) => at === simMs);
    db.insert(outbox)
      .values({
        id: `o${index}`,
        idempotencyKey: `k${index}`,
        kind: "send_message",
        caseId: "case-2",
        causedByEventId: `evt_${cause}`,
        request: { actorId, body: { body: `our note to ${actorId}` } },
        status: "succeeded",
        createdAt: ISO,
        updatedAt: ISO,
      })
      .run();
  });
}

async function pageText(path: string): Promise<string> {
  const db = freshDb();
  seedTwoContractors(db);
  return (await createUiApp({ db, worldKey: "abc" }).request(path)).text();
}

function bubbleClasses(text: string): string[] {
  return [...text.matchAll(/<div class="bubble ([^"]+)">/g)].map((match) => match[1] ?? "");
}

function messageBlockClasses(text: string): string[] {
  return [...text.matchAll(/<span class="msg ([^"]+)">/g)].map((match) => match[1] ?? "");
}

describe("person colours on a case page", () => {
  it("gives the two contractors different colours and marks our messages as ours", async () => {
    const classes = bubbleClasses(await pageText("/cases/case-2"));

    expect(classes).toContain("from person-1");
    expect(classes).toContain("from person-2");
    expect(classes.filter((name) => name.startsWith("ours"))).toEqual([
      "ours person-us to-person-0",
      "ours person-us to-person-1",
      "ours person-us to-person-2",
      "ours person-us to-person-3",
    ]);
  });

  it("keeps each person's colour the same in the conversation and the dialogue-only timeline", async () => {
    const conversation = bubbleClasses(await pageText("/cases/case-2"));
    const dialogue = messageBlockClasses(await pageText("/cases/case-2?view=trace&only=dialogue"));

    const theirs = (classes: string[], prefix: string) =>
      classes.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length));
    expect(theirs(dialogue, "in ")).toEqual(theirs(conversation, "from "));
    expect(new Set(theirs(dialogue, "out "))).toEqual(new Set(theirs(conversation, "ours ")));
    expect(theirs(dialogue, "in ")).toEqual([
      "person-0",
      "person-1",
      "person-2",
      "person-3",
      "person-0",
    ]);
  });

  it("lists every writer once in the legend, ending with us", async () => {
    for (const path of ["/cases/case-2", "/cases/case-2?view=trace&only=dialogue"]) {
      const text = await pageText(path);
      const legend = text.slice(text.indexOf('<p class="legend">'), text.indexOf("</p>"));

      const names = [...legend.matchAll(/<\/span>([^<]+)<\/span>/g)].map((match) => match[1]);
      expect(names).toEqual([
        "Ruth Okafor (tenant)",
        "Thames &amp; Vale (contractor)",
        "FlowFix (contractor)",
        "The landlord (landlord)",
        "Dwelly (us)",
      ]);
      expect(legend).toContain('class="who person-1"');
    }
  });

  it("shows no legend on the full timeline with every step", async () => {
    expect(await pageText("/cases/case-2?view=trace")).not.toContain('class="legend"');
  });
});
