import { describe, expect, it } from "vitest";
import { archiveBodies, scenarioBodies } from "../testing/message-texts";
import {
  answerGreeting,
  GREETING_REPLY,
  greetingKind,
  greetingRoute,
  HOURS_REPLY,
} from "./greeting";
import { GAS_EMERGENCY_LINE } from "./safety-advice";

const body = (text: string) => ({ body: text });

describe("greetingKind", () => {
  it.each([
    "hi",
    "Hello?",
    "hello anybody here?",
    "Hey, anyone there??",
    "are you there?",
    "Good morning",
    "Is anyone available?",
    "Hello, can someone help me please?",
  ])("reads %j as a greeting", (text) => {
    expect(greetingKind(body(text))).toBe("greeting");
  });

  it.each([
    "are you working today?",
    "What are your working hours?",
    "is anyone available at the weekend?",
    "Are you open on Sundays?",
    "what are your opening hours",
  ])("reads %j as a question about our hours", (text) => {
    expect(greetingKind(body(text))).toBe("service_hours");
  });

  it.each([
    "who do I call out of hours?",
    "What number do I call in an emergency?",
    "Who should I contact after hours?",
    "whats the number for emergencies?",
  ])("reads %j as a question about emergency contacts", (text) => {
    expect(greetingKind(body(text))).toBe("emergency_contact");
  });

  it.each([
    "hello, my boiler is broken",
    "Hi, there's water coming through the ceiling",
    "anyone there? I smell gas",
    "are you working on my case?",
    "hello? urgent!",
    "EMERGENCY",
    "what time?",
    "Thanks",
    "ok",
    "",
  ])("sends %j to the model: it says more than hello", (text) => {
    expect(greetingKind(body(text))).toBeUndefined();
  });

  it("drops the sender's own name: 'Hi, Ann here'", () => {
    expect(greetingKind(body("Hi, Ann here"), "Ann Lee")).toBe("greeting");
    expect(greetingKind(body("Hi, Ann here"), "Priya Shah")).toBeUndefined();
  });

  it("reads a new subject as content, but not a reply marker or a greeting", () => {
    expect(greetingKind({ subject: "Re: Your repair", body: "hello?" })).toBe("greeting");
    expect(greetingKind({ subject: "Hello", body: "anyone there?" })).toBe("greeting");
    expect(greetingKind({ subject: "Leaking tap", body: "hello?" })).toBeUndefined();
  });
});

describe("greetingRoute", () => {
  const tenant = (openCaseStage?: "scheduled" | "clarifying" | "scheduling" | "resolved") => ({
    role: "tenant",
    openCaseStage,
  });

  it("answers a sender with no open case with the fixed reply", () => {
    expect(greetingRoute("greeting", tenant())).toBe("reply");
    expect(greetingRoute("service_hours", tenant())).toBe("reply");
  });

  it("reads 'hello?' from a sender with an open case as a status chaser", () => {
    expect(greetingRoute("greeting", tenant("scheduled"))).toBe("status_chaser");
  });

  it("still answers an hours question from a sender with an open case", () => {
    expect(greetingRoute("service_hours", tenant("scheduled"))).toBe("reply");
    expect(greetingRoute("emergency_contact", tenant("scheduled"))).toBe("reply");
  });

  it("lets the model read it while the case waits on the sender, or after the work is done", () => {
    expect(greetingRoute("greeting", tenant("clarifying"))).toBe("model");
    expect(greetingRoute("service_hours", tenant("scheduling"))).toBe("model");
    expect(greetingRoute("greeting", tenant("resolved"))).toBe("model");
  });

  it("lets the model read landlords and contractors: they write about a job", () => {
    expect(greetingRoute("greeting", { role: "landlord", openCaseStage: undefined })).toBe("model");
    expect(greetingRoute("greeting", { role: "contractor", openCaseStage: undefined })).toBe(
      "model",
    );
  });
});

describe("answerGreeting", () => {
  it("answers a greeting with the greeting text", () => {
    expect(answerGreeting("greeting", false)).toEqual({
      lines: [GREETING_REPLY],
      reasons: ["GREETING_REPLIED"],
    });
  });

  it("answers an hours question with the hours text", () => {
    expect(answerGreeting("service_hours", false)).toEqual({
      lines: [HOURS_REPLY],
      reasons: ["SERVICE_HOURS_REPLIED"],
    });
  });

  it("opens an emergency-contact answer with the code-written emergency numbers", () => {
    const answer = answerGreeting("emergency_contact", false);

    const [safety, hours] = answer.lines ?? [];
    expect(safety).toContain(GAS_EMERGENCY_LINE);
    expect(safety).toContain("105");
    expect(safety).toContain("999");
    expect(hours).toBe(HOURS_REPLY);
    expect(answer.reasons).toEqual(["SERVICE_HOURS_REPLIED", "EMERGENCY_CONTACTS_GIVEN"]);
  });

  it("sends nothing to a sender who had one within the window", () => {
    expect(answerGreeting("greeting", true)).toEqual({
      lines: undefined,
      reasons: ["GREETING_REPLIED", "MESSAGE_BUDGET_EXHAUSTED"],
    });
  });
});

/**
 * Every message the scenarios hold that is only a greeting or an hours question. chaser-burst's
 * "HELLO??" is a fragment the debounce merges with "This is URGENT…", so it is never read alone.
 */
const KNOWN_GREETINGS = [
  "HELLO??",
  "hello anybody here?",
  "hello?",
  "hi",
  "what are your working hours?",
];

describe("greetingKind on real text", () => {
  it("reads no message of the archive (docs/api/history.json) as a greeting", () => {
    const matched = archiveBodies().filter((text) => greetingKind(body(text)) !== undefined);

    expect(matched).toEqual([]);
  });

  it("reads only the scenarios' bare greetings as greetings, nothing with content", () => {
    const texts = scenarioBodies();

    const matched = new Set(texts.filter((text) => greetingKind(body(text)) !== undefined));

    expect(texts.length).toBeGreaterThan(100);
    expect([...matched].sort()).toEqual([...KNOWN_GREETINGS].sort());
  });
});
