import { describe, expect, it } from "vitest";
import { freshDb } from "../testing/fakes";
import { formatTimeline } from "./format";
import { recentTraces, recordTrace, tracesFor } from "./store";

const AT = Date.parse("2026-12-10T09:15:30.250Z");

describe("trace store", () => {
  it("finds traces by event id or by case id, oldest first", () => {
    const db = freshDb();
    recordTrace(db, { step: "event.received", eventId: "evt_1", data: {} }, AT);
    recordTrace(db, { step: "outbox.enqueued", eventId: "evt_1", caseId: "case_9", data: {} }, AT);
    recordTrace(db, { step: "event.received", eventId: "evt_2", data: {} }, AT);

    expect(tracesFor(db, "evt_1").map((t) => t.step)).toEqual([
      "event.received",
      "outbox.enqueued",
    ]);
    expect(tracesFor(db, "case_9").map((t) => t.eventId)).toEqual(["evt_1"]);
  });

  it("returns the most recent traces as a timeline (oldest of them first)", () => {
    const db = freshDb();
    for (const step of ["a", "b", "c"]) {
      recordTrace(db, { step, data: {} }, AT);
    }

    expect(recentTraces(db, 2).map((t) => t.step)).toEqual(["b", "c"]);
  });
});

describe("formatTimeline", () => {
  it("prints wall time, sim time as mm:ss, the step, a summary and the compact data", () => {
    const db = freshDb();
    const data = {
      type: "message.received",
      cursor: 4,
      channel: "email",
      actor: { id: "tenant-1", role: "tenant", name: "Priya Shah" },
    };
    recordTrace(db, { step: "event.received", eventId: "evt_1", simMs: 125_000, data }, AT);

    const output = formatTimeline(tracesFor(db, "evt_1"));

    expect(output).toBe(
      [
        "09:15:30.250  sim 02:05  event.received           message.received via email from tenant Priya Shah",
        `    ${JSON.stringify(data)}`,
      ].join("\n"),
    );
  });

  it("shows --:-- without a sim time and no summary for an unknown step", () => {
    const db = freshDb();
    recordTrace(db, { step: "custom.step", data: { x: 1 } }, AT);

    expect(formatTimeline(recentTraces(db, 1))).toBe(
      '09:15:30.250  sim --:--  custom.step\n    {"x":1}',
    );
  });

  it("says so when there are no traces", () => {
    expect(formatTimeline([])).toBe("No traces found.");
  });
});
