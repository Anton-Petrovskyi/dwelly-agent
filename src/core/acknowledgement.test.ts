import { describe, expect, it } from "vitest";
import { archiveBodies, scenarioBodies } from "../testing/message-texts";
import { awaitsSender, isAcknowledgementOnly } from "./acknowledgement";

const body = (text: string) => ({ body: text });

describe("isAcknowledgementOnly", () => {
  it.each([
    "ok",
    "OK!",
    "Thanks",
    "Thank you very much.",
    "Noted",
    "Got it, thanks",
    "Cheers!",
    "Perfect 👍",
    "👍",
    "Thanks so much, that's great!",
  ])("filters %j", (text) => {
    expect(isAcknowledgementOnly(body(text))).toBe(true);
  });

  it("filters the sim's canned reply, whatever the sender is called", () => {
    const canned = body("Thanks, Sam Okafor here. Noted.");

    expect(isAcknowledgementOnly(canned, "Sam Okafor")).toBe(true);
  });

  it.each([
    "ok, but it's still dripping",
    "Thanks, Thursday 9am works",
    "ok?",
    "Thanks. Can someone come today?",
    "Approved, go ahead",
    "Got it but the water is back",
    "Thanks £180 is fine",
    "?",
    "🔥",
    "",
  ])("sends %j to the model: it says more than thanks", (text) => {
    expect(isAcknowledgementOnly(body(text))).toBe(false);
  });

  it("does not drop the name of someone else: only the sender's own", () => {
    expect(isAcknowledgementOnly(body("Thanks, Sam here."), "Priya Shah")).toBe(false);
  });

  it("reads a new subject as content, but not a reply marker", () => {
    expect(isAcknowledgementOnly({ subject: "Re: Extractor fan", body: "Thanks!" })).toBe(true);
    expect(isAcknowledgementOnly({ subject: "Boiler broken", body: "Thanks!" })).toBe(false);
  });
});

describe("awaitsSender", () => {
  it("waits on the landlord's answer to an approval request: their 'ok' is the approval", () => {
    expect(awaitsSender("landlord", ["awaiting_landlord"])).toBe(true);
    expect(awaitsSender("landlord", ["scheduled", "in_progress"])).toBe(false);
  });

  it("waits on a contractor to accept, quote, or give or confirm a visit time", () => {
    for (const stage of ["awaiting_acceptance", "awaiting_quote", "scheduling", "scheduled"]) {
      expect(awaitsSender("contractor", [stage as "scheduling"])).toBe(true);
    }
    expect(awaitsSender("contractor", ["in_progress"])).toBe(false);
  });

  it("waits on a tenant's answer to our questions or to a proposed slot", () => {
    expect(awaitsSender("tenant", ["scheduling"])).toBe(true);
    expect(awaitsSender("tenant", ["clarifying"])).toBe(true);
    expect(awaitsSender("tenant", ["awaiting_quote"])).toBe(false);
    expect(awaitsSender("tenant", [])).toBe(false);
  });
});

/** Every message the archive and the scenarios hold that is a pure acknowledgement. */
const KNOWN_ACKNOWLEDGEMENTS = ["Thanks so much, that's great!"];

describe("isAcknowledgementOnly on real text", () => {
  it("filters no message of the archive (docs/api/history.json)", () => {
    const filtered = archiveBodies().filter((text) => isAcknowledgementOnly(body(text)));

    expect(filtered).toEqual([]);
  });

  it("filters only the scenarios' pure acknowledgements, nothing with content", () => {
    const texts = scenarioBodies();

    const filtered = new Set(texts.filter((text) => isAcknowledgementOnly(body(text))));

    expect(texts.length).toBeGreaterThan(100);
    expect([...filtered]).toEqual(KNOWN_ACKNOWLEDGEMENTS);
  });
});
